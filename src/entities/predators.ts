import * as THREE from 'three';
import type {
  AudioCue,
  Biome,
  DangerInfo,
  MinimapBlip,
  ObstacleQuery,
  ParticleSystem,
  PredatorAlertState,
  PredatorKind,
  PreyTarget,
  SoundSystem,
  TerrainQuery,
} from '../types';
import { createPredatorMesh, type PredatorRig } from './predatorModels';

export interface PredatorUpdateCallbacks {
  onAttackPlayer: (damage: number, knockbackDir: THREE.Vector3, sourceLabel: string) => void;
  onAttackNpc: (
    goatId: string,
    damage: number,
    knockbackDir: THREE.Vector3,
    sourceLabel: string,
  ) => { hit: boolean; defeated: boolean; variant?: string };
  onTargetSwitched?: (sourceLabel: string, newTarget: 'player' | 'npc') => void;
}

const PREDATOR_OBSTACLE_RADIUS: Record<PredatorKind, number> = {
  wolf: 0.58,
  lion: 0.62,
  bear: 0.85,
};
const PREDATOR_OBSTACLE_HEIGHT: Record<PredatorKind, number> = {
  wolf: 1.2,
  lion: 1.25,
  bear: 1.8,
};

type PackRole = 'alpha' | 'flank_left' | 'flank_right' | 'pursuer';

interface SpeciesConfig {
  kind: PredatorKind;
  count: number;
  label: string;
  cue: AudioCue;
  maxSlope: number;
  patrolSpeed: number;
  chaseSpeed: number;
  retreatSpeed: number;
  detectRadius: number;
  loseRadius: number;
  attackRange: number;
  damage: number;
  attackCooldown: number;
  alertDuration: number;
  preferredBiomes: Biome[];
}

const SPECIES_CONFIG: Record<PredatorKind, SpeciesConfig> = {
  wolf: {
    kind: 'wolf',
    count: 4,
    label: 'Timber Wolf',
    cue: 'wolf_howl',
    maxSlope: 0.22,
    patrolSpeed: 4.6,
    chaseSpeed: 11.8,
    retreatSpeed: 6.2,
    detectRadius: 30,
    loseRadius: 46,
    attackRange: 2.35,
    damage: 16,
    attackCooldown: 1.25,
    alertDuration: 0.95,
    preferredBiomes: ['meadow', 'valley'],
  },
  lion: {
    kind: 'lion',
    count: 2,
    label: 'Mountain Lion',
    cue: 'lion_snarl',
    maxSlope: 0.76,
    patrolSpeed: 3.4,
    chaseSpeed: 9.6,
    retreatSpeed: 5.4,
    detectRadius: 28,
    loseRadius: 44,
    attackRange: 2.55,
    damage: 22,
    attackCooldown: 1.55,
    alertDuration: 0.85,
    preferredBiomes: ['rock', 'meadow'],
  },
  bear: {
    kind: 'bear',
    count: 2,
    label: 'Grizzly Bear',
    cue: 'bear_roar',
    maxSlope: 0.16,
    patrolSpeed: 2.8,
    chaseSpeed: 7.8,
    retreatSpeed: 4.1,
    detectRadius: 24,
    loseRadius: 38,
    attackRange: 2.95,
    damage: 32,
    attackCooldown: 1.85,
    alertDuration: 1.15,
    preferredBiomes: ['valley', 'meadow'],
  },
};

const SPAWN_ORDER: PredatorKind[] = ['wolf', 'lion', 'bear'];
const CLIFF_LOOKAHEAD = 1.6;
const CLIFF_FRUSTRATION_LIMIT = 3.0;
const MIN_WOLF_PACK_DIST_FROM_PLAYER = 46;
const MIN_LION_DIST_FROM_PLAYER = 42;
const MIN_BEAR_DIST_FROM_PLAYER = 44;

const WOLF_PACK_ROLES: PackRole[] = ['alpha', 'flank_left', 'flank_right', 'pursuer'];
const LION_STEEP_SLOPE_THRESHOLD = 0.45;
const LION_MAX_CLIMB_SPEED_3D = 7.5;
const LION_POUNCE_MIN_HORIZ = 2.2;
const LION_POUNCE_MAX_HORIZ = 10.5;
const LION_POUNCE_MIN_ELEV = 1.5;
const LION_POUNCE_DAMAGE = 26;
const LION_POUNCE_APEX = 2.0;

interface FootprintSpec {
  halfLen: number;
  halfWid: number;
  maxTiltRad: number;
}

const PREDATOR_FOOTPRINTS: Record<PredatorKind, FootprintSpec> = {
  wolf: { halfLen: 0.46, halfWid: 0.18, maxTiltRad: 0.62 },
  lion: { halfLen: 0.5, halfWid: 0.19, maxTiltRad: 1.12 },
  bear: { halfLen: 0.62, halfWid: 0.36, maxTiltRad: 0.55 },
};

interface PredatorEntity {
  id: string;
  kind: PredatorKind;
  cfg: SpeciesConfig;
  rig: PredatorRig;
  position: THREE.Vector3;
  home: THREE.Vector3;
  patrolTarget: THREE.Vector3;
  yaw: number;
  state: PredatorAlertState;
  stateTimer: number;
  attackTimer: number;
  attackHitApplied: boolean;
  attackCooldown: number;
  cliffBlockTimer: number;
  soundCooldown: number;
  patrolWaitTimer: number;
  strafeSign: 1 | -1;
  packRole?: PackRole;
  targetId: string | null;
  targetSwitchTimer: number;
  satedTimer: number;
  // Lion airborne dive-pounce state
  pounceActive: boolean;
  pounceStart: THREE.Vector3;
  pounceTarget: THREE.Vector3;
  pounceTimer: number;
  pounceDuration: number;
  pounceApex: number;
}

export class PredatorSystem {
  private readonly scene: THREE.Scene;
  private terrain: TerrainQuery;
  private readonly sound: SoundSystem;
  private readonly particles: ParticleSystem;
  private obstacles?: ObstacleQuery;
  private predators: PredatorEntity[] = [];
  private globalAudioCooldown = 0;

  private readonly lastTargetPos = new Map<string, THREE.Vector3>();
  private readonly targetVel = new Map<string, THREE.Vector3>();
  private readonly lastPlayerPos = new THREE.Vector3();
  private readonly zeroVel = new THREE.Vector3();

  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpLeft = new THREE.Vector3();
  private readonly tmpVFwd = new THREE.Vector3();
  private readonly tmpVLeft = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpFwdProj = new THREE.Vector3();
  private readonly tmpLeftProj = new THREE.Vector3();
  private readonly tmpBasis = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpFoot = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(
    scene: THREE.Scene,
    terrain: TerrainQuery,
    sound: SoundSystem,
    particles: ParticleSystem,
    obstacles?: ObstacleQuery,
  ) {
    this.scene = scene;
    this.terrain = terrain;
    this.sound = sound;
    this.particles = particles;
    this.obstacles = obstacles;
    this.spawnAll();
  }

  private createEntity(
    kind: PredatorKind,
    index: number,
    cfg: SpeciesConfig,
    x: number,
    z: number,
    yaw: number,
    packRole?: PackRole,
  ): PredatorEntity {
    const rig = createPredatorMesh(kind);
    const y = this.terrain.getHeightAt(x, z);
    const pos = new THREE.Vector3(x, y, z);
    if (
      this.obstacles?.resolveHorizontal(
        pos,
        PREDATOR_OBSTACLE_RADIUS[kind],
        PREDATOR_OBSTACLE_HEIGHT[kind],
      )
    ) {
      pos.y = this.terrain.getHeightAt(pos.x, pos.z);
    }

    rig.setAlertSymbol(null);
    this.scene.add(rig.group);

    const entity: PredatorEntity = {
      id: `${kind}_${index + 1}`,
      kind,
      cfg,
      rig,
      position: pos,
      home: pos.clone(),
      patrolTarget: pos.clone(),
      yaw,
      state: 'patrol',
      stateTimer: 0,
      attackTimer: 0,
      attackHitApplied: false,
      attackCooldown: 0,
      cliffBlockTimer: 0,
      soundCooldown: 0,
      patrolWaitTimer: 0.4 + Math.random() * 1.4,
      strafeSign: Math.random() < 0.5 ? 1 : -1,
      packRole,
      targetId: null,
      targetSwitchTimer: 0,
      satedTimer: 0,
      pounceActive: false,
      pounceStart: new THREE.Vector3(),
      pounceTarget: new THREE.Vector3(),
      pounceTimer: 0,
      pounceDuration: 0.55,
      pounceApex: LION_POUNCE_APEX,
    };

    this.alignMeshToTerrain(entity, 0, true);
    this.pickNewPatrolTarget(entity);
    this.predators.push(entity);
    return entity;
  }

  private spawnAll(): void {
    const spawn = this.terrain.spawnPoint ?? { x: 0, z: 32 };
    const worldLimit = Math.max(55, this.terrain.worldRadius - 12);
    const usedPositions: Array<{ x: number; z: number }> = [];

    for (const kind of SPAWN_ORDER) {
      const cfg = SPECIES_CONFIG[kind];

      if (kind === 'wolf') {
        // Spawn all 4 wolves together as one tight pack around a shared meadow/valley den
        const den = this.findSpawnSpot(
          spawn.x,
          spawn.z,
          worldLimit,
          cfg,
          -0.9,
          usedPositions,
          MIN_WOLF_PACK_DIST_FROM_PLAYER,
          4.0,
        );
        usedPositions.push({ x: den.x, z: den.z });

        const packYaw =
          Math.atan2(spawn.x - den.x, spawn.z - den.z) + (Math.random() - 0.5) * 0.9;
        const fwdX = Math.sin(packYaw);
        const fwdZ = Math.cos(packYaw);
        const leftX = Math.cos(packYaw);
        const leftZ = -Math.sin(packYaw);

        // Loose pack cluster offsets within 4-8m of the shared den
        const packOffsets: Array<{ fwd: number; left: number }> = [
          { fwd: 0, left: 0 }, // alpha
          { fwd: -2.4, left: 4.5 }, // flank_left (~5.1m)
          { fwd: -2.4, left: -4.5 }, // flank_right (~5.1m)
          { fwd: -5.8, left: 1.4 }, // pursuer (~6.0m)
        ];

        const packCoords: Array<{ x: number; z: number }> = [];
        for (let i = 0; i < cfg.count; i++) {
          const role = WOLF_PACK_ROLES[i] ?? 'pursuer';
          const off = packOffsets[i] ?? { fwd: -4.5, left: (i % 2 === 0 ? 1 : -1) * 4 };
          let wx = den.x + fwdX * off.fwd + leftX * off.left;
          let wz = den.z + fwdZ * off.fwd + leftZ * off.left;

          // Adjust gently if offset lands out of bounds or on a steep slope
          if (
            Math.hypot(wx, wz) > worldLimit ||
            this.terrain.getSlopeAt(wx, wz) > cfg.maxSlope
          ) {
            const best = this.findNearbyGentleSpot(den.x, den.z, worldLimit, cfg, 4.0, 7.6, packCoords);
            wx = best.x;
            wz = best.z;
          }

          packCoords.push({ x: wx, z: wz });
          usedPositions.push({ x: wx, z: wz });
          this.createEntity('wolf', i, cfg, wx, wz, packYaw + (Math.random() - 0.5) * 0.3, role);
        }
        continue;
      }

      if (kind === 'lion') {
        const seeds = [0.68, -2.25];
        for (let i = 0; i < cfg.count; i++) {
          const spot = this.findLionHighGroundSpot(
            spawn.x,
            spawn.z,
            worldLimit,
            cfg,
            seeds[i] ?? i * 2.4,
            usedPositions,
          );
          usedPositions.push({ x: spot.x, z: spot.z });
          const yaw =
            Math.atan2(spawn.x - spot.x, spawn.z - spot.z) + (Math.random() - 0.5) * 1.1;
          this.createEntity('lion', i, cfg, spot.x, spot.z, yaw);
        }
        continue;
      }

      // Grizzly bears: heavy lower-valley bruisers
      const bearSeeds = [2.05, -1.55];
      for (let i = 0; i < cfg.count; i++) {
        const spot = this.findSpawnSpot(
          spawn.x,
          spawn.z,
          worldLimit,
          cfg,
          bearSeeds[i] ?? i * 2.5,
          usedPositions,
          MIN_BEAR_DIST_FROM_PLAYER,
          CLIFF_LOOKAHEAD,
        );
        usedPositions.push({ x: spot.x, z: spot.z });
        const yaw =
          Math.atan2(spawn.x - spot.x, spawn.z - spot.z) + (Math.random() - 0.5) * 1.2;
        this.createEntity('bear', i, cfg, spot.x, spot.z, yaw);
      }
    }
  }

  private findNearbyGentleSpot(
    centerX: number,
    centerZ: number,
    worldLimit: number,
    cfg: SpeciesConfig,
    minR: number,
    maxR: number,
    existing: Array<{ x: number; z: number }>,
  ): { x: number; z: number } {
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2 + (i % 3) * 0.13;
      const r = minR + ((i * 7) % 10) / 10 * (maxR - minR);
      const x = centerX + Math.cos(a) * r;
      const z = centerZ + Math.sin(a) * r;
      if (Math.hypot(x, z) > worldLimit) continue;
      if (this.terrain.getSlopeAt(x, z) > cfg.maxSlope) continue;
      if (this.obstacles?.isInsideAny(x, this.terrain.getHeightAt(x, z), z, 1.2)) continue;
      let tooClose = false;
      for (const e of existing) {
        if (Math.hypot(x - e.x, z - e.z) < 2.4) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) return { x, z };
    }
    return { x: centerX + minR * 0.7, z: centerZ + minR * 0.7 };
  }

  private findLionHighGroundSpot(
    spawnX: number,
    spawnZ: number,
    worldLimit: number,
    cfg: SpeciesConfig,
    baseAngle: number,
    used: Array<{ x: number; z: number }>,
  ): { x: number; z: number } {
    const passes: Array<{
      minH: number;
      maxH: number;
      maxSlope: number;
      strictRock: boolean;
      minSpacing: number;
    }> = [
      { minH: 16, maxH: 38, maxSlope: 0.65, strictRock: true, minSpacing: 22 },
      { minH: 16, maxH: 38, maxSlope: 0.65, strictRock: false, minSpacing: 18 },
      { minH: 12, maxH: 46, maxSlope: 0.68, strictRock: false, minSpacing: 16 },
      { minH: 8, maxH: 60, maxSlope: cfg.maxSlope, strictRock: false, minSpacing: 12 },
    ];

    for (const pass of passes) {
      for (let attempt = 0; attempt < 260; attempt++) {
        const angleJitter = (attempt % 16) * 0.2 * (attempt % 2 === 0 ? 1 : -1);
        const angle = baseAngle + angleJitter + attempt * 0.045;
        const radius = 26 + (attempt % 12) * 5.2;
        const rClamped = Math.min(worldLimit, radius);
        const x = Math.cos(angle) * rClamped;
        const z = Math.sin(angle) * rClamped;

        if (Math.hypot(x, z) > worldLimit) continue;
        if (Math.hypot(x - spawnX, z - spawnZ) < MIN_LION_DIST_FROM_PLAYER) continue;

        const h = this.terrain.getHeightAt(x, z);
        if (h < pass.minH || h > pass.maxH) continue;

        const slope = this.terrain.getSlopeAt(x, z);
        if (slope > pass.maxSlope) continue;
        if (this.obstacles?.isInsideAny(x, h, z, 1.2)) continue;

        if (pass.strictRock) {
          const biome = this.terrain.getBiomeAt(x, z);
          if (biome !== 'rock' && biome !== 'meadow') continue;
        }

        let tooClose = false;
        for (const u of used) {
          if (Math.hypot(x - u.x, z - u.z) < pass.minSpacing) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;

        return { x, z };
      }
    }

    return this.findSpawnSpot(
      spawnX,
      spawnZ,
      worldLimit,
      cfg,
      baseAngle,
      used,
      MIN_LION_DIST_FROM_PLAYER,
      CLIFF_LOOKAHEAD,
    );
  }

  private findSpawnSpot(
    spawnX: number,
    spawnZ: number,
    worldLimit: number,
    cfg: SpeciesConfig,
    baseAngle: number,
    used: Array<{ x: number; z: number }>,
    minPlayerDist: number,
    neighborCheck: number,
  ): { x: number; z: number } {
    const safeSlope = cfg.maxSlope * 0.85;

    for (const strictBiome of [true, false]) {
      const slopeCap = strictBiome ? safeSlope : cfg.maxSlope;
      const minSpacing = strictBiome ? 20 : 12;

      for (let attempt = 0; attempt < 220; attempt++) {
        const angleJitter = (attempt % 12) * 0.24 * (attempt % 2 === 0 ? 1 : -1);
        const angle = baseAngle + angleJitter + attempt * 0.05;
        const radius =
          cfg.kind === 'wolf'
            ? 52 + (attempt % 8) * 5.2
            : 54 + (attempt % 7) * 5.8;

        const rClamped = Math.min(worldLimit, radius);
        const x = Math.cos(angle) * rClamped;
        const z = Math.sin(angle) * rClamped;

        if (Math.hypot(x - spawnX, z - spawnZ) < minPlayerDist) continue;
        if (Math.hypot(x, z) > worldLimit) continue;

        const slope = this.terrain.getSlopeAt(x, z);
        if (slope > slopeCap) continue;
        if (this.obstacles?.isInsideAny(x, this.terrain.getHeightAt(x, z), z, 1.2)) continue;

        if (
          this.terrain.getSlopeAt(x + neighborCheck, z) > cfg.maxSlope ||
          this.terrain.getSlopeAt(x - neighborCheck, z) > cfg.maxSlope ||
          this.terrain.getSlopeAt(x, z + neighborCheck) > cfg.maxSlope ||
          this.terrain.getSlopeAt(x, z - neighborCheck) > cfg.maxSlope
        ) {
          continue;
        }

        if (strictBiome) {
          const biome = this.terrain.getBiomeAt(x, z);
          if (!cfg.preferredBiomes.includes(biome)) continue;
        }

        let tooClose = false;
        for (const u of used) {
          if (Math.hypot(x - u.x, z - u.z) < minSpacing) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;

        return { x, z };
      }
    }

    for (let k = 0; k < 64; k++) {
      const angle = baseAngle + (k / 64) * Math.PI * 2;
      const dist = Math.min(worldLimit, minPlayerDist + 12 + (k % 4) * 7);
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;
      if (Math.hypot(x - spawnX, z - spawnZ) < minPlayerDist) continue;
      if (this.terrain.getSlopeAt(x, z) <= cfg.maxSlope) {
        return { x, z };
      }
    }

    const fallbackAngle = Math.atan2(-spawnZ, -spawnX) + baseAngle * 0.25;
    return {
      x: Math.cos(fallbackAngle) * Math.min(worldLimit, 56),
      z: Math.sin(fallbackAngle) * Math.min(worldLimit, 56),
    };
  }

  private getWolfAlpha(): PredatorEntity | null {
    for (const p of this.predators) {
      if (p.kind === 'wolf' && p.packRole === 'alpha') return p;
    }
    return null;
  }

  private choosePreyTarget(
    p: PredatorEntity,
    targets: readonly PreyTarget[],
    excludeId?: string | null,
    requireReachable = false,
  ): PreyTarget | null {
    const candidates: Array<{ target: PreyTarget; weight: number }> = [];
    let totalWeight = 0;

    for (const t of targets) {
      if (excludeId && t.id === excludeId) continue;
      const horizDist = Math.hypot(t.position.x - p.position.x, t.position.z - p.position.z);
      if (horizDist >= p.cfg.detectRadius) continue;
      if (Math.abs(t.position.y - p.position.y) >= 22) continue;

      const slope = this.terrain.getSlopeAt(t.position.x, t.position.z);
      const reachable = slope <= p.cfg.maxSlope && (p.kind === 'lion' || !t.onCliff);
      if (requireReachable && !reachable) continue;

      const baseWeight = 1 / Math.pow(Math.max(2.5, horizDist), 1.45);
      const weight = baseWeight * (reachable ? 1.65 : 0.45);
      candidates.push({ target: t, weight });
      totalWeight += weight;
    }

    if (candidates.length === 0 || totalWeight <= 0) return null;
    let r = Math.random() * totalWeight;
    for (const c of candidates) {
      r -= c.weight;
      if (r <= 0) return c.target;
    }
    return candidates[candidates.length - 1].target;
  }

  private rallyWolfPack(caller: PredatorEntity, targets: readonly PreyTarget[]): void {
    this.playCue(caller, 2.2, true);
    for (const other of this.predators) {
      if (other.kind !== 'wolf' || other === caller) continue;
      if (other.satedTimer > 0) continue;
      if (other.state === 'patrol' || other.state === 'retreat') {
        let assignedId = caller.targetId;
        if (assignedId) {
          const alt = this.choosePreyTarget(other, targets, assignedId, true);
          if (alt && Math.random() < 0.35) {
            assignedId = alt.id;
          }
        } else {
          assignedId = this.choosePreyTarget(other, targets)?.id ?? null;
        }
        other.targetId = assignedId;
        other.state = 'alert';
        // Slight stagger so packmates react organically right after the Alpha howl
        other.stateTimer = Math.random() * 0.2;
        other.cliffBlockTimer = 0;
        other.targetSwitchTimer = 1.2;
        other.rig.setAlertSymbol('?');
      }
    }
  }

  private pickNewPatrolTarget(p: PredatorEntity): void {
    const worldLimit = Math.max(40, this.terrain.worldRadius - 8);
    let bestX = p.home.x;
    let bestZ = p.home.z;
    let bestH = this.terrain.getHeightAt(bestX, bestZ);
    let found = false;

    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 6 + Math.random() * (p.kind === 'lion' ? 18 : 16);
      const tx = p.home.x + Math.cos(a) * r;
      const tz = p.home.z + Math.sin(a) * r;
      if (Math.hypot(tx, tz) > worldLimit) continue;
      if (this.terrain.getSlopeAt(tx, tz) > p.cfg.maxSlope) continue;

      const h = this.terrain.getHeightAt(tx, tz);
      if (p.kind === 'lion') {
        // Lions patrol higher ledges / ridge tops
        if (!found || h > bestH) {
          bestX = tx;
          bestZ = tz;
          bestH = h;
          found = true;
        }
      } else {
        p.patrolTarget.set(tx, h, tz);
        return;
      }
    }

    p.patrolTarget.set(bestX, bestH, bestZ);
  }

  private canStep(
    p: PredatorEntity,
    nextX: number,
    nextZ: number,
    dirX: number,
    dirZ: number,
  ): boolean {
    const worldLimit = this.terrain.worldRadius - 6;
    if (Math.hypot(nextX, nextZ) > worldLimit) return false;
    if (
      this.obstacles?.isInsideAny(
        nextX,
        this.terrain.getHeightAt(nextX, nextZ),
        nextZ,
        PREDATOR_OBSTACLE_RADIUS[p.kind],
      )
    ) {
      return false;
    }

    const currentSlope = this.terrain.getSlopeAt(p.position.x, p.position.z);
    const nextSlope = this.terrain.getSlopeAt(nextX, nextZ);
    const lookDist = p.kind === 'lion' ? 1.1 : CLIFF_LOOKAHEAD;
    const lookX = nextX + dirX * lookDist;
    const lookZ = nextZ + dirZ * lookDist;
    const aheadSlope = this.terrain.getSlopeAt(lookX, lookZ);

    if (nextSlope > p.cfg.maxSlope || aheadSlope > p.cfg.maxSlope) {
      if (currentSlope > p.cfg.maxSlope && nextSlope < currentSlope) {
        return true;
      }
      return false;
    }
    return true;
  }

  private tryMoveDirection(
    p: PredatorEntity,
    dirX: number,
    dirZ: number,
    speed: number,
    dt: number,
    allowSlide: boolean,
  ): boolean {
    const len = Math.hypot(dirX, dirZ);
    if (len < 1e-4) return false;
    const nx = dirX / len;
    const nz = dirZ / len;

    // Gentle separation (tighter within wolf pack so they stay cohesive)
    let sepX = 0;
    let sepZ = 0;
    for (const other of this.predators) {
      if (other === p) continue;
      const dx = p.position.x - other.position.x;
      const dz = p.position.z - other.position.z;
      const d = Math.hypot(dx, dz);
      const minSep = p.kind === 'wolf' && other.kind === 'wolf' ? 2.2 : 2.6;
      if (d > 0.01 && d < minSep) {
        const push = (minSep - d) / minSep;
        sepX += (dx / d) * push * 0.45;
        sepZ += (dz / d) * push * 0.45;
      }
    }

    const combX = nx + sepX;
    const combZ = nz + sepZ;
    const combLen = Math.hypot(combX, combZ) || 1;
    const mdx = combX / combLen;
    const mdz = combZ / combLen;

    let step = speed * dt;

    // Smoothly cap lion 3D climbing speed on steep cliff walls (~7.5 m/s)
    if (p.kind === 'lion') {
      const curSlope = this.terrain.getSlopeAt(p.position.x, p.position.z);
      const probeX = p.position.x + mdx * step;
      const probeZ = p.position.z + mdz * step;
      const probeY = this.terrain.getHeightAt(probeX, probeZ);
      const dh = probeY - p.position.y;
      if (curSlope > LION_STEEP_SLOPE_THRESHOLD || this.terrain.getSlopeAt(probeX, probeZ) > LION_STEEP_SLOPE_THRESHOLD) {
        const dist3D = Math.hypot(step, dh);
        const maxStep3D = LION_MAX_CLIMB_SPEED_3D * dt;
        if (dist3D > maxStep3D && dist3D > 1e-4) {
          step *= maxStep3D / dist3D;
        }
      }
    }

    const directX = p.position.x + mdx * step;
    const directZ = p.position.z + mdz * step;
    if (this.canStep(p, directX, directZ, mdx, mdz)) {
      p.position.x = directX;
      p.position.z = directZ;
      p.position.y = this.terrain.getHeightAt(directX, directZ);
      this.turnToward(p, Math.atan2(mdx, mdz), dt * 8.0);
      return true;
    }

    if (!allowSlide) return false;

    const baseAngle = Math.atan2(nx, nz);
    const offsets = [0.72, 1.22, 1.57, 1.95];
    for (const mag of offsets) {
      for (const s of [p.strafeSign, -p.strafeSign]) {
        const a = baseAngle + mag * s;
        const tx = Math.sin(a);
        const tz = Math.cos(a);
        const sx = p.position.x + tx * step * 0.85;
        const sz = p.position.z + tz * step * 0.85;
        if (this.canStep(p, sx, sz, tx, tz)) {
          p.position.x = sx;
          p.position.z = sz;
          p.position.y = this.terrain.getHeightAt(sx, sz);
          this.turnToward(p, Math.atan2(tx, tz), dt * 6.5);
          return false;
        }
      }
    }

    p.strafeSign = p.strafeSign === 1 ? -1 : 1;
    return false;
  }

  private turnToward(p: PredatorEntity, targetYaw: number, maxStep: number): void {
    let diff = targetYaw - p.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    p.yaw += diff * Math.min(1, maxStep);
  }

  private playCue(p: PredatorEntity, minCooldown = 2.4, force = false): void {
    if (p.soundCooldown > 0) return;
    if (!force && this.globalAudioCooldown > 0) return;

    const dist = Math.hypot(
      p.position.x - this.lastPlayerPos.x,
      p.position.z - this.lastPlayerPos.z,
    );
    let vol: number;
    let cooldown: number;
    if (p.targetId !== 'player') {
      if (dist > 28) return;
      vol = Math.max(0.12, (1 - dist / 28) * 0.45);
      cooldown = minCooldown * 2.2;
    } else {
      if (dist > 48) return;
      vol = dist <= 16 ? 1.0 : Math.max(0.18, 1 - (dist - 16) / 32);
      cooldown = minCooldown;
    }

    this.sound.play(p.cfg.cue, vol);
    p.soundCooldown = cooldown;
    this.globalAudioCooldown = p.targetId === 'player' ? 0.65 : 1.1;
  }

  private setState(
    p: PredatorEntity,
    next: PredatorAlertState,
    targets?: readonly PreyTarget[],
  ): void {
    if (p.state === next) return;
    const prev = p.state;
    p.state = next;
    p.stateTimer = 0;

    if (next === 'alert') {
      p.rig.setAlertSymbol('?');
      if (p.kind === 'wolf' && (prev === 'patrol' || prev === 'retreat') && targets) {
        this.rallyWolfPack(p, targets);
      } else {
        this.playCue(p, 2.4);
      }
    } else if (next === 'chase') {
      p.rig.setAlertSymbol('!');
      p.cliffBlockTimer = 0;
      p.targetSwitchTimer = 1.2;
    } else if (next === 'attack') {
      p.rig.setAlertSymbol('!');
      p.attackTimer = 0;
      p.attackHitApplied = false;
    } else if (next === 'retreat') {
      p.rig.setAlertSymbol(null);
      p.cliffBlockTimer = 0;
      p.pounceActive = false;
      p.targetId = null;
    } else {
      p.rig.setAlertSymbol(null);
      p.cliffBlockTimer = 0;
      p.pounceActive = false;
      p.targetId = null;
    }
  }

  private startLionPounce(p: PredatorEntity, target: PreyTarget): void {
    p.pounceActive = true;
    p.pounceStart.copy(p.position);

    const targetPos = target.position;
    const vel = this.targetVel.get(target.id) ?? this.zeroVel;

    // Lead slightly toward target's velocity so alert players can still dodge with Space/Shift
    let leadX = vel.x * 0.25;
    let leadZ = vel.z * 0.25;
    const leadLen = Math.hypot(leadX, leadZ);
    if (leadLen > 2.2) {
      leadX = (leadX / leadLen) * 2.2;
      leadZ = (leadZ / leadLen) * 2.2;
    }

    const tx = targetPos.x + leadX;
    const tz = targetPos.z + leadZ;
    const worldLimit = this.terrain.worldRadius - 6;
    const distOrigin = Math.hypot(tx, tz);
    const clampedX = distOrigin > worldLimit ? (tx / distOrigin) * worldLimit : tx;
    const clampedZ = distOrigin > worldLimit ? (tz / distOrigin) * worldLimit : tz;
    const ty = Math.max(targetPos.y, this.terrain.getHeightAt(clampedX, clampedZ));

    p.pounceTarget.set(clampedX, ty, clampedZ);
    p.pounceTimer = 0;
    const horizDist = Math.hypot(clampedX - p.position.x, clampedZ - p.position.z);
    p.pounceDuration = THREE.MathUtils.clamp(0.45 + horizDist * 0.016, 0.48, 0.62);
    p.pounceApex = LION_POUNCE_APEX;
    p.yaw = Math.atan2(clampedX - p.position.x, clampedZ - p.position.z);

    this.playCue(p, 0.9, true);
    this.setState(p, 'attack');
  }

  private applyAttackHit(
    p: PredatorEntity,
    target: PreyTarget,
    damage: number,
    knockbackDir: THREE.Vector3,
    label: string,
    callbacks: PredatorUpdateCallbacks,
  ): boolean {
    if (target.isPlayer) {
      callbacks.onAttackPlayer(damage, knockbackDir, label);
      this.particles.emitHit(
        new THREE.Vector3(target.position.x, target.position.y + 0.85, target.position.z),
      );
      return false;
    }
    const res = callbacks.onAttackNpc(target.id, damage, knockbackDir, label);
    if (res.defeated) {
      p.satedTimer = 7.0;
      p.targetId = null;
      p.pounceActive = false;
      this.setState(p, 'retreat');
      return true;
    }
    return false;
  }

  private alignMeshToTerrain(p: PredatorEntity, dt: number, snap = false): void {
    const fp = PREDATOR_FOOTPRINTS[p.kind];
    const { halfLen, halfWid, maxTiltRad } = fp;

    const sinY = Math.sin(p.yaw);
    const cosY = Math.cos(p.yaw);
    // Mesh convention: local +Z is forward, local +X is left (cross(+Y, +Z) = +X)
    this.tmpFwd.set(sinY, 0, cosY);
    this.tmpLeft.set(cosY, 0, -sinY);

    const cx = p.position.x;
    const cz = p.position.z;

    const hFL = this.terrain.getHeightAt(
      cx + this.tmpFwd.x * halfLen + this.tmpLeft.x * halfWid,
      cz + this.tmpFwd.z * halfLen + this.tmpLeft.z * halfWid,
    );
    const hFR = this.terrain.getHeightAt(
      cx + this.tmpFwd.x * halfLen - this.tmpLeft.x * halfWid,
      cz + this.tmpFwd.z * halfLen - this.tmpLeft.z * halfWid,
    );
    const hRL = this.terrain.getHeightAt(
      cx - this.tmpFwd.x * halfLen + this.tmpLeft.x * halfWid,
      cz - this.tmpFwd.z * halfLen + this.tmpLeft.z * halfWid,
    );
    const hRR = this.terrain.getHeightAt(
      cx - this.tmpFwd.x * halfLen - this.tmpLeft.x * halfWid,
      cz - this.tmpFwd.z * halfLen - this.tmpLeft.z * halfWid,
    );

    const spanLen = halfLen * 2;
    const spanWid = halfWid * 2;
    this.tmpVFwd.set(
      this.tmpFwd.x * spanLen,
      (hFL + hFR) * 0.5 - (hRL + hRR) * 0.5,
      this.tmpFwd.z * spanLen,
    );
    this.tmpVLeft.set(
      this.tmpLeft.x * spanWid,
      (hFL + hRL) * 0.5 - (hFR + hRR) * 0.5,
      this.tmpLeft.z * spanWid,
    );

    this.tmpNormal.crossVectors(this.tmpVFwd, this.tmpVLeft);
    if (this.tmpNormal.lengthSq() < 1e-8) {
      this.tmpNormal.set(0, 1, 0);
    } else {
      this.tmpNormal.normalize();
      if (this.tmpNormal.y < 0) this.tmpNormal.negate();
    }

    const tiltAngle = Math.acos(THREE.MathUtils.clamp(this.tmpNormal.y, -1, 1));
    if (tiltAngle > maxTiltRad) {
      const horizLen = Math.hypot(this.tmpNormal.x, this.tmpNormal.z);
      if (horizLen > 1e-6) {
        const s = Math.sin(maxTiltRad) / horizLen;
        this.tmpNormal.set(this.tmpNormal.x * s, Math.cos(maxTiltRad), this.tmpNormal.z * s);
      } else {
        this.tmpNormal.set(0, 1, 0);
      }
    }

    const dotFU = this.tmpFwd.dot(this.tmpNormal);
    this.tmpFwdProj.copy(this.tmpFwd).addScaledVector(this.tmpNormal, -dotFU);
    if (this.tmpFwdProj.lengthSq() < 1e-8) {
      this.tmpFwdProj.set(sinY, 0, cosY);
    } else {
      this.tmpFwdProj.normalize();
    }
    this.tmpLeftProj.crossVectors(this.tmpNormal, this.tmpFwdProj).normalize();

    this.tmpBasis.makeBasis(this.tmpLeftProj, this.tmpNormal, this.tmpFwdProj);
    this.tmpQuat.setFromRotationMatrix(this.tmpBasis);

    if (snap) {
      p.rig.group.quaternion.copy(this.tmpQuat);
    } else {
      p.rig.group.quaternion.slerp(this.tmpQuat, Math.min(1, dt * 10));
    }

    // Zero-clipping ground lift across all 4 rotated foot corners + center
    let minSafeY = this.terrain.getHeightAt(cx, cz);
    const corners: ReadonlyArray<[number, number]> = [
      [halfWid, halfLen],
      [-halfWid, halfLen],
      [halfWid, -halfLen],
      [-halfWid, -halfLen],
    ];
    for (let i = 0; i < corners.length; i++) {
      this.tmpFoot.set(corners[i][0], 0, corners[i][1]).applyQuaternion(p.rig.group.quaternion);
      const safe =
        this.terrain.getHeightAt(cx + this.tmpFoot.x, cz + this.tmpFoot.z) - this.tmpFoot.y;
      if (safe > minSafeY) minSafeY = safe;
    }

    p.rig.group.position.set(cx, Math.max(p.position.y, minSafeY) + 0.025, cz);
  }

  private computeChaseDirection(
    p: PredatorEntity,
    dx: number,
    dz: number,
    horizDist: number,
    playerPos: THREE.Vector3,
  ): { x: number; z: number } {
    if (p.kind === 'wolf' && p.packRole && p.packRole !== 'alpha') {
      // Flanking intercept angles that converge tightly inside 6m
      const baseAngle = Math.atan2(dx, dz);
      if (p.packRole === 'flank_left' || p.packRole === 'flank_right') {
        const sign = p.packRole === 'flank_left' ? 1 : -1;
        const converge = THREE.MathUtils.clamp((horizDist - 6.0) / 14.0, 0, 1);
        const angle = baseAngle + sign * THREE.MathUtils.degToRad(38) * converge;
        return { x: Math.sin(angle), z: Math.cos(angle) };
      }
      // Pursuer trails slightly offset to cut off player turns
      const converge = THREE.MathUtils.clamp((horizDist - 7.0) / 14.0, 0, 1);
      const angle = baseAngle + p.strafeSign * THREE.MathUtils.degToRad(18) * converge;
      return { x: Math.sin(angle), z: Math.cos(angle) };
    }

    if (p.kind === 'lion' && horizDist > 6.5 && p.position.y < playerPos.y + 3.2) {
      // Subtle high-ground stalking bias toward nearby ridges
      const baseAngle = Math.atan2(dx, dz);
      const leftAngle = baseAngle + 0.65;
      const rightAngle = baseAngle - 0.65;
      const probeDist = 5.5;
      const hDirect = this.terrain.getHeightAt(
        p.position.x + Math.sin(baseAngle) * probeDist,
        p.position.z + Math.cos(baseAngle) * probeDist,
      );
      const hLeft = this.terrain.getHeightAt(
        p.position.x + Math.sin(leftAngle) * probeDist,
        p.position.z + Math.cos(leftAngle) * probeDist,
      );
      const hRight = this.terrain.getHeightAt(
        p.position.x + Math.sin(rightAngle) * probeDist,
        p.position.z + Math.cos(rightAngle) * probeDist,
      );

      let chosen = baseAngle;
      if (hLeft > hDirect + 0.8 && hLeft >= hRight) {
        chosen = baseAngle + 0.36;
      } else if (hRight > hDirect + 0.8) {
        chosen = baseAngle - 0.36;
      }
      return { x: Math.sin(chosen), z: Math.cos(chosen) };
    }

    return { x: dx, z: dz };
  }

  update(
    dt: number,
    targets: readonly PreyTarget[],
    callbacks: PredatorUpdateCallbacks,
  ): void {
    const safeDt = Math.min(dt, 0.05);
    this.globalAudioCooldown = Math.max(0, this.globalAudioCooldown - safeDt);

    // Track smoothed per-target velocity for light pounce leading (ignore teleports)
    for (const t of targets) {
      if (t.isPlayer) {
        this.lastPlayerPos.copy(t.position);
      }
      const prev = this.lastTargetPos.get(t.id);
      let vel = this.targetVel.get(t.id);
      if (!vel) {
        vel = new THREE.Vector3();
        this.targetVel.set(t.id, vel);
      }
      if (prev && safeDt > 1e-4) {
        const vx = (t.position.x - prev.x) / safeDt;
        const vz = (t.position.z - prev.z) / safeDt;
        const speed = Math.hypot(vx, vz);
        if (speed < 28) {
          vel.x = THREE.MathUtils.lerp(vel.x, vx, 0.35);
          vel.z = THREE.MathUtils.lerp(vel.z, vz, 0.35);
        } else {
          vel.set(0, 0, 0);
        }
        prev.copy(t.position);
      } else {
        this.lastTargetPos.set(t.id, t.position.clone());
        vel.set(0, 0, 0);
      }
    }

    const alpha = this.getWolfAlpha();

    for (const p of this.predators) {
      p.stateTimer += safeDt;
      p.attackCooldown = Math.max(0, p.attackCooldown - safeDt);
      p.soundCooldown = Math.max(0, p.soundCooldown - safeDt);
      p.satedTimer = Math.max(0, p.satedTimer - safeDt);

      let activeTarget = p.targetId ? targets.find((t) => t.id === p.targetId) ?? null : null;
      let dx = activeTarget ? activeTarget.position.x - p.position.x : 0;
      let dz = activeTarget ? activeTarget.position.z - p.position.z : 0;
      let horizDist = activeTarget ? Math.hypot(dx, dz) : Infinity;
      let dy = activeTarget ? activeTarget.position.y - p.position.y : 0;
      let dist3D = activeTarget ? Math.hypot(dx, dy, dz) : Infinity;
      let targetSlope = activeTarget
        ? this.terrain.getSlopeAt(activeTarget.position.x, activeTarget.position.z)
        : 0;
      let targetUnreachableCliff = activeTarget
        ? p.kind === 'lion'
          ? targetSlope > p.cfg.maxSlope
          : activeTarget.onCliff || targetSlope > p.cfg.maxSlope
        : false;

      const syncActiveTarget = (next: PreyTarget | null): void => {
        activeTarget = next;
        if (next) {
          dx = next.position.x - p.position.x;
          dz = next.position.z - p.position.z;
          horizDist = Math.hypot(dx, dz);
          dy = next.position.y - p.position.y;
          dist3D = Math.hypot(dx, dy, dz);
          targetSlope = this.terrain.getSlopeAt(next.position.x, next.position.z);
          targetUnreachableCliff =
            p.kind === 'lion'
              ? targetSlope > p.cfg.maxSlope
              : next.onCliff || targetSlope > p.cfg.maxSlope;
        } else {
          dx = 0;
          dz = 0;
          horizDist = Infinity;
          dy = 0;
          dist3D = Infinity;
          targetSlope = 0;
          targetUnreachableCliff = false;
        }
      };

      let speedRatio = 0;

      switch (p.state) {
        case 'patrol': {
          if (p.satedTimer <= 0) {
            const spotted = this.choosePreyTarget(p, targets);
            if (spotted) {
              p.targetId = spotted.id;
              this.setState(p, 'alert', targets);
              break;
            }
          }

          // Wolf pack formation patrol: packmates flank loosely around Alpha
          if (
            p.kind === 'wolf' &&
            p.packRole &&
            p.packRole !== 'alpha' &&
            alpha &&
            alpha.state === 'patrol'
          ) {
            const fwdX = Math.sin(alpha.yaw);
            const fwdZ = Math.cos(alpha.yaw);
            const leftX = Math.cos(alpha.yaw);
            const leftZ = -Math.sin(alpha.yaw);
            const offFwd = p.packRole === 'pursuer' ? -5.8 : -2.4;
            const offLeft =
              p.packRole === 'flank_left'
                ? 4.4
                : p.packRole === 'flank_right'
                  ? -4.4
                  : 1.4;

            const tx = alpha.position.x + fwdX * offFwd + leftX * offLeft;
            const tz = alpha.position.z + fwdZ * offFwd + leftZ * offLeft;
            const pdx = tx - p.position.x;
            const pdz = tz - p.position.z;
            const pdist = Math.hypot(pdx, pdz);
            if (pdist > 1.8) {
              const catchupSpeed = pdist > 8 ? p.cfg.patrolSpeed * 1.45 : p.cfg.patrolSpeed;
              const moved = this.tryMoveDirection(p, pdx, pdz, catchupSpeed, safeDt, true);
              speedRatio = moved ? Math.min(1, catchupSpeed / p.cfg.chaseSpeed + 0.35) : 0.25;
            } else {
              this.turnToward(p, alpha.yaw, safeDt * 3.5);
              speedRatio = 0;
            }
            break;
          }

          if (p.patrolWaitTimer > 0) {
            p.patrolWaitTimer -= safeDt;
            speedRatio = 0;
          } else {
            const pdx = p.patrolTarget.x - p.position.x;
            const pdz = p.patrolTarget.z - p.position.z;
            const pdist = Math.hypot(pdx, pdz);
            if (pdist < 2.2) {
              p.patrolWaitTimer = p.kind === 'wolf' ? 0.9 + Math.random() * 1.4 : 1.4 + Math.random() * 2.4;
              this.pickNewPatrolTarget(p);
            } else {
              const moved = this.tryMoveDirection(p, pdx, pdz, p.cfg.patrolSpeed, safeDt, false);
              if (!moved) {
                this.pickNewPatrolTarget(p);
                p.patrolWaitTimer = 0.5;
              } else {
                speedRatio = 0.6;
              }
            }
          }
          break;
        }

        case 'alert': {
          if (!activeTarget) {
            const replacement = this.choosePreyTarget(p, targets);
            if (!replacement) {
              this.setState(p, 'patrol');
              break;
            }
            p.targetId = replacement.id;
            syncActiveTarget(replacement);
          }

          this.turnToward(p, Math.atan2(dx, dz), safeDt * 6.5);
          speedRatio = 0.1;

          // Keep wolf pack rallied even if another wolf triggered outside exact individual detectRadius
          const dropRadius = p.kind === 'wolf' ? p.cfg.loseRadius * 1.25 : p.cfg.loseRadius;
          if (horizDist > dropRadius) {
            const replacement = this.choosePreyTarget(p, targets);
            if (replacement) {
              p.targetId = replacement.id;
              syncActiveTarget(replacement);
            } else {
              this.setState(p, 'patrol');
            }
          } else if (p.stateTimer >= p.cfg.alertDuration) {
            this.setState(p, 'chase');
            const distToPlayer = Math.hypot(
              p.position.x - this.lastPlayerPos.x,
              p.position.z - this.lastPlayerPos.z,
            );
            if (p.targetId === 'player' || distToPlayer < 22) {
              this.playCue(p, 2.0);
            }
          }
          break;
        }

        case 'chase': {
          if (!activeTarget || horizDist > p.cfg.loseRadius) {
            const prevTargetId = p.targetId;
            const replacement = this.choosePreyTarget(p, targets);
            if (!replacement) {
              this.setState(p, 'retreat');
              break;
            }
            p.targetId = replacement.id;
            p.cliffBlockTimer = 0;
            p.targetSwitchTimer = 1.2;
            if (prevTargetId === 'player' && !replacement.isPlayer) {
              callbacks.onTargetSwitched?.(p.cfg.label, 'npc');
            } else if (prevTargetId !== 'player' && replacement.isPlayer) {
              callbacks.onTargetSwitched?.(p.cfg.label, 'player');
            }
            syncActiveTarget(replacement);
          }

          // Mid-chase decoy target switching!
          p.targetSwitchTimer -= safeDt;
          if (p.targetSwitchTimer <= 0 && activeTarget) {
            p.targetSwitchTimer = 1.2;
            const hasCloserAlt = targets.some((t) => {
              if (t.id === p.targetId) return false;
              const d = Math.hypot(t.position.x - p.position.x, t.position.z - p.position.z);
              if (d > 18 || d >= horizDist * 1.25) return false;
              if (Math.abs(t.position.y - p.position.y) >= 22) return false;
              const s = this.terrain.getSlopeAt(t.position.x, t.position.z);
              return s <= p.cfg.maxSlope && (p.kind === 'lion' || !t.onCliff);
            });
            if (hasCloserAlt) {
              const prevTargetId = p.targetId;
              const picked = this.choosePreyTarget(p, targets);
              if (picked && picked.id !== prevTargetId) {
                p.targetId = picked.id;
                p.cliffBlockTimer = 0;
                if (prevTargetId === 'player' && !picked.isPlayer) {
                  callbacks.onTargetSwitched?.(p.cfg.label, 'npc');
                } else if (prevTargetId !== 'player' && picked.isPlayer) {
                  callbacks.onTargetSwitched?.(p.cfg.label, 'player');
                }
                syncActiveTarget(picked);
              }
            }
          }

          if (!activeTarget) {
            this.setState(p, 'retreat');
            break;
          }

          // Mountain Lion airborne ambush pounce from high ground!
          if (
            p.kind === 'lion' &&
            !p.pounceActive &&
            p.attackCooldown <= 0 &&
            p.position.y > activeTarget.position.y + LION_POUNCE_MIN_ELEV &&
            horizDist >= LION_POUNCE_MIN_HORIZ &&
            horizDist <= LION_POUNCE_MAX_HORIZ
          ) {
            this.startLionPounce(p, activeTarget);
            speedRatio = 1.0;
            break;
          }

          // Standard close-quarters attack
          if (
            horizDist <= p.cfg.attackRange &&
            Math.abs(dy) <= (p.kind === 'lion' ? 2.6 : 2.35) &&
            p.attackCooldown <= 0
          ) {
            this.setState(p, 'attack');
            break;
          }

          const chaseVec = this.computeChaseDirection(p, dx, dz, horizDist, activeTarget.position);
          const movedDirect = this.tryMoveDirection(
            p,
            chaseVec.x,
            chaseVec.z,
            p.cfg.chaseSpeed,
            safeDt,
            true,
          );
          speedRatio = movedDirect ? 1.0 : 0.72;

          if (!movedDirect || (targetUnreachableCliff && dy > 1.8 && horizDist < 12)) {
            p.cliffBlockTimer += safeDt;
            if (!movedDirect) {
              this.turnToward(p, Math.atan2(dx, dz), safeDt * 4.5);
            }
            if (p.cliffBlockTimer > 0.55 && p.soundCooldown <= 0) {
              this.playCue(p, 1.8);
            }
            if (p.cliffBlockTimer >= CLIFF_FRUSTRATION_LIMIT) {
              this.setState(p, 'retreat');
            }
          } else {
            p.cliffBlockTimer = Math.max(0, p.cliffBlockTimer - safeDt * 1.6);
          }
          break;
        }

        case 'attack': {
          // Airborne 3D parabolic lion dive-pounce
          if (p.pounceActive) {
            p.pounceTimer += safeDt;
            const t = Math.min(1, p.pounceTimer / p.pounceDuration);
            const x = THREE.MathUtils.lerp(p.pounceStart.x, p.pounceTarget.x, t);
            const z = THREE.MathUtils.lerp(p.pounceStart.z, p.pounceTarget.z, t);
            const baseY = THREE.MathUtils.lerp(p.pounceStart.y, p.pounceTarget.y, t);
            const arc = 4 * p.pounceApex * t * (1 - t);
            const groundY = this.terrain.getHeightAt(x, z);
            p.position.set(x, Math.max(groundY + 0.05, baseY + arc), z);

            // Pitch nose smoothly along parabolic trajectory tangent
            const dHoriz =
              Math.hypot(p.pounceTarget.x - p.pounceStart.x, p.pounceTarget.z - p.pounceStart.z) ||
              0.01;
            const dyDt = p.pounceTarget.y - p.pounceStart.y + 4 * p.pounceApex * (1 - 2 * t);
            // Right-handed X rotation: negative X tilts +Z nose UP, positive tilts nose DOWN
            const divePitch = THREE.MathUtils.clamp(-Math.atan2(dyDt, dHoriz), -0.85, 0.85);
            this.tmpEuler.set(divePitch, p.yaw, 0, 'YXZ');
            p.rig.group.quaternion.setFromEuler(this.tmpEuler);
            p.rig.group.position.copy(p.position);

            let defeatedNpc = false;
            const curDist3D = activeTarget
              ? Math.hypot(
                  activeTarget.position.x - p.position.x,
                  activeTarget.position.y - p.position.y,
                  activeTarget.position.z - p.position.z,
                )
              : Infinity;
            if (activeTarget && !p.attackHitApplied && t >= 0.22 && curDist3D <= 2.6) {
              p.attackHitApplied = true;
              const hDist = Math.hypot(
                activeTarget.position.x - p.pounceStart.x,
                activeTarget.position.z - p.pounceStart.z,
              );
              if (hDist > 0.01) {
                this.tmpDir
                  .set(
                    (activeTarget.position.x - p.pounceStart.x) / hDist,
                    0.42,
                    (activeTarget.position.z - p.pounceStart.z) / hDist,
                  )
                  .normalize();
              } else {
                this.tmpDir.set(Math.sin(p.yaw), 0.42, Math.cos(p.yaw)).normalize();
              }
              defeatedNpc = this.applyAttackHit(
                p,
                activeTarget,
                LION_POUNCE_DAMAGE,
                this.tmpDir.clone(),
                'Mountain Lion Ambush',
                callbacks,
              );
            }

            if (defeatedNpc) {
              p.position.y = this.terrain.getHeightAt(p.position.x, p.position.z);
              p.attackCooldown = p.cfg.attackCooldown + 0.2;
              this.alignMeshToTerrain(p, safeDt, true);
              p.rig.updateAnimation(p.state, safeDt, 0.78);
              continue;
            }

            if (t >= 1) {
              p.pounceActive = false;
              p.position.y = this.terrain.getHeightAt(p.position.x, p.position.z);
              this.particles.emitDust(p.position);
              if (activeTarget && !p.attackHitApplied && curDist3D <= 2.85) {
                p.attackHitApplied = true;
                this.tmpDir.set(Math.sin(p.yaw), 0.38, Math.cos(p.yaw)).normalize();
                defeatedNpc = this.applyAttackHit(
                  p,
                  activeTarget,
                  LION_POUNCE_DAMAGE,
                  this.tmpDir.clone(),
                  'Mountain Lion Ambush',
                  callbacks,
                );
              }
              p.attackCooldown = p.cfg.attackCooldown + 0.2;
              this.alignMeshToTerrain(p, safeDt, true);
              if (!defeatedNpc) {
                if (!activeTarget || horizDist > p.cfg.loseRadius) {
                  this.setState(p, 'retreat');
                } else {
                  this.setState(p, 'chase');
                }
              }
            }

            p.rig.updateAnimation('attack', safeDt, 1.0);
            continue;
          }

          if (!activeTarget) {
            const replacement = this.choosePreyTarget(p, targets);
            if (replacement) {
              p.targetId = replacement.id;
              this.setState(p, 'chase');
            } else {
              this.setState(p, 'retreat');
            }
            break;
          }

          // Standard melee lunge attack
          p.attackTimer += safeDt;
          this.turnToward(p, Math.atan2(dx, dz), safeDt * 9);
          speedRatio = 1.0;

          if (!p.attackHitApplied && p.attackTimer >= 0.2) {
            p.attackHitApplied = true;
            if (horizDist <= p.cfg.attackRange + 1.15 && dist3D <= p.cfg.attackRange + 2.0) {
              if (horizDist > 0.01) {
                this.tmpDir.set(dx / horizDist, 0.32, dz / horizDist).normalize();
              } else {
                this.tmpDir.set(Math.sin(p.yaw), 0.32, Math.cos(p.yaw)).normalize();
              }
              const defeatedNpc = this.applyAttackHit(
                p,
                activeTarget,
                p.cfg.damage,
                this.tmpDir.clone(),
                p.cfg.label,
                callbacks,
              );
              if (defeatedNpc) {
                p.attackCooldown = p.cfg.attackCooldown;
                break;
              }
            }
          }

          if (p.attackTimer >= 0.56) {
            p.attackCooldown = p.cfg.attackCooldown;
            if (!activeTarget || horizDist > p.cfg.loseRadius) {
              this.setState(p, 'retreat');
            } else {
              this.setState(p, 'chase');
            }
          }
          break;
        }

        case 'retreat': {
          const hdx = p.home.x - p.position.x;
          const hdz = p.home.z - p.position.z;
          const homeDist = Math.hypot(hdx, hdz);

          if (p.satedTimer <= 0 && p.stateTimer > 2.2) {
            const candidate = this.choosePreyTarget(p, targets, null, true);
            if (
              candidate &&
              Math.hypot(
                candidate.position.x - p.position.x,
                candidate.position.z - p.position.z,
              ) <
                p.cfg.detectRadius * 0.58
            ) {
              p.targetId = candidate.id;
              this.setState(p, 'alert', targets);
              break;
            }
          }

          if (p.satedTimer <= 0 && (homeDist < 3.0 || p.stateTimer > 14)) {
            this.setState(p, 'patrol');
            this.pickNewPatrolTarget(p);
          } else {
            this.tryMoveDirection(p, hdx, hdz, p.cfg.retreatSpeed, safeDt, true);
            speedRatio = 0.78;
          }
          break;
        }
      }

      // Hard obstacle resolution & ground safety clamp (skipped during airborne pounce)
      this.obstacles?.resolveHorizontal(
        p.position,
        PREDATOR_OBSTACLE_RADIUS[p.kind],
        PREDATOR_OBSTACLE_HEIGHT[p.kind],
      );
      p.position.y = this.terrain.getHeightAt(p.position.x, p.position.z);
      this.alignMeshToTerrain(p, safeDt);
      p.rig.updateAnimation(p.state, safeDt, speedRatio);
    }
  }

  getDangerInfo(playerPos: THREE.Vector3): DangerInfo {
    let nearestKind: PredatorKind | null = null;
    let nearestDist = Infinity;
    let highestState: PredatorAlertState = 'patrol';
    let chasingCount = 0;

    const stateRank: Record<PredatorAlertState, number> = {
      patrol: 0,
      retreat: 1,
      alert: 2,
      chase: 3,
      attack: 4,
    };

    for (const p of this.predators) {
      const d = p.position.distanceTo(playerPos);
      const targetingPlayer = p.targetId === 'player';
      if (targetingPlayer && (p.state === 'chase' || p.state === 'attack')) {
        chasingCount++;
      }
      if (d < nearestDist) {
        nearestDist = d;
        nearestKind = p.kind;
      }
      if (d < 46) {
        const effectiveState: PredatorAlertState =
          !targetingPlayer && (p.state === 'chase' || p.state === 'attack')
            ? 'alert'
            : p.state;
        if (stateRank[effectiveState] > stateRank[highestState]) {
          highestState = effectiveState;
        }
      }
    }

    return {
      nearestKind,
      nearestDist: Number.isFinite(nearestDist) ? nearestDist : 999,
      state: highestState,
      chasingCount,
    };
  }

  getThreatSnapshots(): Array<{
    x: number;
    y: number;
    z: number;
    targetId: string | null;
    active: boolean;
  }> {
    return this.predators.map((p) => ({
      x: p.position.x,
      y: p.position.y,
      z: p.position.z,
      targetId: p.targetId,
      active: p.state === 'alert' || p.state === 'chase' || p.state === 'attack',
    }));
  }

  getMinimapBlips(): MinimapBlip[] {
    return this.predators.map((p) => ({
      x: p.position.x,
      z: p.position.z,
      kind: p.kind,
      alert: p.state === 'alert' || p.state === 'chase' || p.state === 'attack',
    }));
  }

  getEntitiesInfo(): Array<{
    id: string;
    kind: PredatorKind;
    state: PredatorAlertState;
    targetId: string | null;
    x: number;
    y: number;
    z: number;
    packRole?: string;
    pouncing?: boolean;
  }> {
    return this.predators.map((p) => ({
      id: p.id,
      kind: p.kind,
      state: p.state,
      targetId: p.targetId,
      x: p.position.x,
      y: p.position.y,
      z: p.position.z,
      ...(p.packRole ? { packRole: p.packRole } : {}),
      ...(p.pounceActive ? { pouncing: true } : {}),
    }));
  }

  findNearestByKind(
    pos: THREE.Vector3,
    kind: PredatorKind,
  ): { x: number; z: number; state: PredatorAlertState } | null {
    let best: PredatorEntity | null = null;
    let bestDist = Infinity;
    for (const p of this.predators) {
      if (p.kind !== kind) continue;
      const d = Math.hypot(p.position.x - pos.x, p.position.z - pos.z);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    if (!best) return null;
    return { x: best.position.x, z: best.position.z, state: best.state };
  }

  setWorld(terrain: TerrainQuery, obstacles?: ObstacleQuery): void {
    this.terrain = terrain;
    this.obstacles = obstacles;
  }

  reset(): void {
    for (const p of this.predators) {
      this.scene.remove(p.rig.group);
    }
    this.predators = [];
    this.globalAudioCooldown = 0;
    this.lastTargetPos.clear();
    this.targetVel.clear();
    this.spawnAll();
  }
}
