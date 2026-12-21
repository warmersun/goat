import * as THREE from 'three';
import {
  queryRivalJev,
  type RivalJevAnswers,
  type RivalJevDecision,
  type RivalJevState,
} from '../ai/rivalBrain';
import {
  computeAlphaScore,
  type CreateGoatMeshFn,
  type GoatPose,
  type GoatRig,
  type InteractPrompt,
  type JevConnectionStatus,
  type MinimapBlip,
  type ObstacleQuery,
  type ParticleSystem,
  type PreyTarget,
  type RivalDirective,
  type RivalStatus,
  type SoundSystem,
  type TerrainQuery,
} from '../types';
import type { ResourceSystem } from '../world/resources';
import type { NpcGoatSystem } from './npcGoats';

const WALK_SPEED = 7.2;
const SPRINT_SPEED = 11.8;
const MINERAL_RUSH_MULT = 1.25;
const MAX_CLIMB_SPEED = 6.2;
const RIVAL_OBSTACLE_RADIUS = 0.66;
const RIVAL_OBSTACLE_HEIGHT = 1.4;
const MAX_GROUND_TILT_RAD = 1.22;
const HOOF_HALF_LEN = 0.44;
const HOOF_HALF_WID = 0.19;
const HOOF_SAMPLE_POINTS: ReadonlyArray<readonly [number, number]> = [
  [HOOF_HALF_WID, HOOF_HALF_LEN],
  [-HOOF_HALF_WID, HOOF_HALF_LEN],
  [HOOF_HALF_WID, -HOOF_HALF_LEN],
  [-HOOF_HALF_WID, -HOOF_HALF_LEN],
  [0, 0],
];

const STEEP_CLIFF_NORMAL_Y = 0.615; // > ~52° -> on_steep_cliff
const CLIFF_GRIP_NORMAL_Y = 0.55; // > ~56.6° -> cliff-grip climbing engaged
const MAX_CLIMB_NORMAL_Y = 0.075; // > ~85.7° -> overhang wall guard

const CROWN_BADGE_Y = 1.98;
const CROWN_FADE_START = 38.0;
const CROWN_FADE_END = 48.0;

const JEV_INTERVAL_NORMAL = 1.5;
const JEV_INTERVAL_EMERGENCY = 0.55;
const EMERGENCY_PREDATOR_DIST = 24.0;

const HEADBUTT_COOLDOWN = 6.5;
const HEADBUTT_TRIGGER_DIST = 2.7;
const INTERACT_PROMPT_DIST = 4.8;
const RESPAWN_DELAY = 18.0;
const COURT_DURATION = 1.4;
const ACTION_DURATION_EAT = 1.3;
const ACTION_DURATION_LICK = 1.4;
const ACTION_DURATION_DRINK = 1.3;
const RESOURCE_READY_AMOUNT = 0.5;
const RESOURCE_REACH_DIST = 2.8;
const WATER_REACH_MARGIN = 2.2;
const NANNY_REACH_DIST = 2.6;
const CLIFF_IDLE_RISK_SECONDS = 4.0;

const DIRECTIVE_LABELS: Record<RivalDirective, string> = {
  flee_cliff: 'Fleeing to Cliff',
  evade_crows: 'Dodging Crows',
  eat_grass: 'Grazing Grass',
  drink_water: 'Drinking Water',
  lick_salt: 'Seeking Salt',
  court_nanny: 'Courting Nanny',
  headbutt_player: 'Challenging You',
  claim_summit: 'Claiming Summit',
};

let cachedCrownTex: THREE.CanvasTexture | null = null;

function getCrownBadgeTexture(): THREE.CanvasTexture {
  if (cachedCrownTex) return cachedCrownTex;

  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    ctx.save();
    ctx.shadowColor = 'rgba(18, 12, 0, 0.55)';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 2;

    // Rich dark-amber circular backing
    const bgGrad = ctx.createRadialGradient(size * 0.5, size * 0.42, 4, size * 0.5, size * 0.5, 36);
    bgGrad.addColorStop(0, 'rgba(120, 74, 8, 0.9)');
    bgGrad.addColorStop(1, 'rgba(46, 26, 4, 0.88)');
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 34, 0, Math.PI * 2);
    ctx.fillStyle = bgGrad;
    ctx.fill();

    // Gleaming gold outer rim
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#fde047';
    ctx.stroke();
    ctx.restore();

    // Subtle inner highlight ring
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 29, 0, Math.PI * 2);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(255, 241, 168, 0.55)';
    ctx.stroke();

    // Crown glyph
    ctx.font = '700 28px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fde047';
    ctx.fillText('👑', size / 2, size / 2 - 11);

    // Alpha symbol
    ctx.font = '800 28px Georgia, "Times New Roman", serif';
    ctx.fillStyle = '#fff3b0';
    ctx.fillText('α', size / 2, size / 2 + 16);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function normalizeAngleDiff(a: number, b: number): number {
  let diff = a - b;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export interface RivalPredatorInput {
  kind: 'wolf' | 'lion' | 'bear';
  x: number;
  y: number;
  z: number;
  state: string;
  targetId: string | null;
}

export interface RivalClashResult {
  playerWon: boolean;
  playerKnockback: THREE.Vector3;
  toast: string;
  cameraShake: number;
}

export interface RivalUpdateContext {
  mode: 'title' | 'playing' | 'gameover';
  playerPos: THREE.Vector3;
  playerOnCliff: boolean;
  playerSprinting: boolean;
  playerMineralRush: boolean;
  playerScore: number;
  predators: RivalPredatorInput[];
  onClashPlayer: (res: RivalClashResult) => void;
  onToast: (msg: string, tone?: 'info' | 'good' | 'love' | 'danger') => void;
}

interface RivalActionLock {
  kind: 'eat' | 'lick' | 'drink' | 'court';
  timer: number;
  duration: number;
  targetId: string;
  heartTimer: number;
}

export class RivalGoatSystem {
  private readonly scene: THREE.Scene;
  private terrain: TerrainQuery;
  private readonly sound: SoundSystem;
  private readonly particles: ParticleSystem;
  private readonly resources: ResourceSystem;
  private readonly npcGoats: NpcGoatSystem;
  private readonly rig: GoatRig;
  private readonly badge: THREE.Sprite;

  private readonly position = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private yaw = 0.87;
  private currentNormal = new THREE.Vector3(0, 1, 0);

  // Survival vitals
  private health = 100;
  private readonly maxHealth = 100;
  private hunger = 100;
  private water = 100;
  private salt = 88;
  private saltThirst = 0;
  private stamina = 100;
  private mineralRushTimer = 0;

  // Score stats
  private grassEaten = 0;
  private saltLicked = 0;
  private waterDrunk = 0;
  private headbuttsWon = 0;
  private kidsBorn = 0;
  private peakElevation = 5;

  // State & timers
  private knockedOut = false;
  private respawnTimer = 0;
  private headbuttCooldown = 1.5;
  private recoilTimer = 0;
  private hitFlashTimer = 0;
  private dustTimer = 0;
  private rushSparkleTimer = 0;
  private cliffIdleSeconds = 0;
  private actionLock: RivalActionLock | null = null;
  private currentPose: GoatPose = 'idle';

  // Cached navigation targets
  private readonly spawnSpot = { x: -12, z: 22 };
  private readonly summitTarget = new THREE.Vector3(0, 48, -6);
  private readonly cliffRefugeTarget = new THREE.Vector3(-11, 20, 15);
  private summitWaypointTimer = 0;
  private crowEvadeSign = 1;

  // Jev AI live state
  private directive: RivalDirective = 'claim_summit';
  private directiveLabel = 'Connecting to Jev...';
  private directiveSprint = false;
  private jevStatus: JevConnectionStatus = 'connecting';
  private lastLatencyMs: number | null = null;
  private totalJevCalls = 0;
  private lastError: string | null = null;
  private lastAnswers: RivalJevAnswers | null = null;
  private jevInFlight = false;
  private jevTimer = 0.25;
  private jevGeneration = 0;
  private jevAbort: AbortController | null = null;
  private emergencyPredatorActive = false;

  // Scratch vectors for zero-clipping 4-foot grounding
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpLeft = new THREE.Vector3();
  private readonly tmpVFwd = new THREE.Vector3();
  private readonly tmpVLeft = new THREE.Vector3();
  private readonly tmpFitNormal = new THREE.Vector3();
  private readonly tmpClampedUp = new THREE.Vector3();
  private readonly tmpFwdProj = new THREE.Vector3();
  private readonly tmpLeftProj = new THREE.Vector3();
  private readonly tmpHoof = new THREE.Vector3();
  private readonly tmpBasis = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpNormalProbe = new THREE.Vector3();
  private readonly tmpFx = new THREE.Vector3();
  private readonly tmpPushNormal = new THREE.Vector3();
  private obstacles?: ObstacleQuery;

  constructor(
    scene: THREE.Scene,
    terrain: TerrainQuery,
    createGoatMesh: CreateGoatMeshFn,
    sound: SoundSystem,
    particles: ParticleSystem,
    resources: ResourceSystem,
    npcGoats: NpcGoatSystem,
    obstacles?: ObstacleQuery,
  ) {
    this.scene = scene;
    this.terrain = terrain;
    this.sound = sound;
    this.particles = particles;
    this.resources = resources;
    this.npcGoats = npcGoats;
    this.obstacles = obstacles;

    this.rig = createGoatMesh('rival');
    this.rig.group.name = 'goat_rival';

    const badgeMat = new THREE.SpriteMaterial({
      map: getCrownBadgeTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.95,
    });
    this.badge = new THREE.Sprite(badgeMat);
    this.badge.position.set(0, CROWN_BADGE_Y, 0);
    this.badge.scale.set(0.58, 0.58, 1);
    this.badge.renderOrder = 16;
    this.rig.group.add(this.badge);

    this.scene.add(this.rig.group);

    this.findInitialSpawnSpot();
    this.initCliffAndSummitTargets();
    this.placeAtSpawn();
  }

  setWorld(terrain: TerrainQuery, obstacles?: ObstacleQuery): void {
    this.terrain = terrain;
    this.obstacles = obstacles;
  }

  private isNearWaterHole(x: number, z: number, margin: number): boolean {
    for (const hole of this.terrain.waterHoles) {
      if (Math.hypot(x - hole.x, z - hole.z) < hole.radius + margin) return true;
    }
    return false;
  }

  private findInitialSpawnSpot(): void {
    const worldLimit = Math.max(30, this.terrain.worldRadius - 8);
    const sp = this.terrain.spawnPoint ?? { x: 0, z: 32 };
    let targetX = sp.x - 11;
    let targetZ = sp.z - 8;
    const targetDist = Math.hypot(targetX, targetZ);
    if (targetDist > worldLimit) {
      const s = worldLimit / targetDist;
      targetX *= s;
      targetZ *= s;
    }

    let best = { x: targetX, z: targetZ };
    let bestSlope = Infinity;

    for (let r = 0; r <= 14; r += 1.4) {
      const steps = r === 0 ? 1 : 12;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x = targetX + Math.cos(a) * r;
        const z = targetZ + Math.sin(a) * r;
        if (Math.hypot(x, z) > worldLimit) continue;
        if (this.isNearWaterHole(x, z, 2.5)) continue;
        const h = this.terrain.getHeightAt(x, z);
        if (this.obstacles?.isInsideAny(x, h, z, 1.0)) continue;
        const slope = this.terrain.getSlopeAt(x, z);
        if (slope < 0.35) {
          this.spawnSpot.x = x;
          this.spawnSpot.z = z;
          return;
        }
        if (slope < bestSlope) {
          bestSlope = slope;
          best = { x, z };
        }
      }
    }

    this.spawnSpot.x = best.x;
    this.spawnSpot.z = best.z;
  }

  private initCliffAndSummitTargets(): void {
    // Use TerrainSystem.findCliffPoint() when available
    const maybeCliff = this.terrain as TerrainQuery & {
      findCliffPoint?: () => { x: number; z: number; height: number; deg: number };
    };
    if (typeof maybeCliff.findCliffPoint === 'function') {
      const cp = maybeCliff.findCliffPoint();
      this.cliffRefugeTarget.set(cp.x, cp.height, cp.z);
    } else {
      // Fallback search for steep granite wall with y > 16
      let found = false;
      for (let z = 4; z <= 18 && !found; z += 2) {
        for (let x = -22; x <= 22 && !found; x += 2) {
          const y = this.terrain.getHeightAt(x, z);
          const slope = this.terrain.getSlopeAt(x, z);
          if (slope > 0.5 && y > 16) {
            this.cliffRefugeTarget.set(x, y, z);
            found = true;
          }
        }
      }
    }

    // Pick initial high point around summitPoint
    this.pickSummitTarget();
  }

  private pickSummitTarget(): void {
    const summit = this.terrain.summitPoint ?? { x: 0, y: 48, z: -6 };
    const maxR = Math.max(20, this.terrain.worldRadius - 10);
    let bestX = summit.x;
    let bestZ = summit.z;
    const baseDist = Math.hypot(bestX, bestZ);
    if (baseDist > maxR) {
      bestX = (bestX / baseDist) * maxR;
      bestZ = (bestZ / baseDist) * maxR;
    }
    let bestY = this.terrain.getHeightAt(bestX, bestZ);

    for (let i = 0; i < 24; i++) {
      let x = summit.x + (Math.random() * 2 - 1) * 12;
      let z = summit.z + (Math.random() * 2 - 1) * 12;
      const d = Math.hypot(x, z);
      if (d > maxR) {
        x = (x / d) * maxR;
        z = (z / d) * maxR;
      }
      if (this.terrain.getNormalAt(x, z, this.tmpNormalProbe).y < MAX_CLIMB_NORMAL_Y) continue;
      const y = this.terrain.getHeightAt(x, z);
      if (y > bestY) {
        bestY = y;
        bestX = x;
        bestZ = z;
      }
    }

    // Blend slightly with random patrol offset once high so he moves visibly across the summit
    let rx = bestX + (Math.random() * 2 - 1) * 5;
    let rz = bestZ + (Math.random() * 2 - 1) * 5;
    const rd = Math.hypot(rx, rz);
    if (rd > maxR) {
      rx = (rx / rd) * maxR;
      rz = (rz / rd) * maxR;
    }
    this.summitTarget.set(rx, this.terrain.getHeightAt(rx, rz), rz);
  }

  private placeAtSpawn(): void {
    const y = this.terrain.getHeightAt(this.spawnSpot.x, this.spawnSpot.z);
    this.position.set(this.spawnSpot.x, y, this.spawnSpot.z);
    this.velocity.set(0, 0, 0);
    // Face south-southeast toward player spawn (0, 32) so players spot him gleaming immediately
    const sp = this.terrain.spawnPoint ?? { x: 0, z: 32 };
    this.yaw = Math.atan2(sp.x - this.spawnSpot.x, sp.z - this.spawnSpot.z);
    this.peakElevation = Math.max(this.peakElevation, y);
    this.terrain.getNormalAt(this.position.x, this.position.z, this.currentNormal);
    this.syncRigTransform(0.016, true);
  }

  private findNearestCliffRefuge(): THREE.Vector3 {
    const maybeCliff = this.terrain as TerrainQuery & {
      findCliffPoint?: () => { x: number; z: number; height: number; deg: number };
    };
    if (typeof maybeCliff.findCliffPoint === 'function') {
      const cp = maybeCliff.findCliffPoint();
      this.cliffRefugeTarget.set(cp.x, cp.height, cp.z);
    }

    // If very close to cached cliff point, also scan locally for a steep high ridge point
    let bestX = this.cliffRefugeTarget.x;
    let bestZ = this.cliffRefugeTarget.z;
    let bestY = this.terrain.getHeightAt(bestX, bestZ);
    let bestScore = -Infinity;
    const worldLimit = this.terrain.worldRadius - 4;

    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const dist = 10 + (i % 2) * 8;
      const cx = this.position.x + Math.cos(a) * dist;
      const cz = this.position.z + Math.sin(a) * dist;
      if (Math.hypot(cx, cz) > worldLimit) continue;
      const y = this.terrain.getHeightAt(cx, cz);
      const slope = this.terrain.getSlopeAt(cx, cz);
      if (slope > 0.5 && y > 16) {
        const s = y * 1.4 + slope * 18 - dist * 0.25;
        if (s > bestScore) {
          bestScore = s;
          bestX = cx;
          bestZ = cz;
          bestY = y;
        }
      }
    }

    if (bestScore > -Infinity && bestY > this.position.y + 1.5) {
      this.cliffRefugeTarget.set(bestX, bestY, bestZ);
    }
    return this.cliffRefugeTarget;
  }

  private findNearestAvailableResource(kind: 'grass' | 'salt'): {
    id: string;
    position: THREE.Vector3;
    distance: number;
  } | null {
    const nodes = this.resources.getNodes();
    let best: { id: string; position: THREE.Vector3; distance: number } | null = null;
    let bestDist = Infinity;
    for (const node of nodes) {
      if (node.kind !== kind || node.amount < RESOURCE_READY_AMOUNT) continue;
      const d = this.position.distanceTo(node.position);
      if (d < bestDist) {
        bestDist = d;
        best = { id: node.id, position: node.position, distance: d };
      }
    }
    return best;
  }

  private findNearestWaterHole(): {
    id: string;
    x: number;
    z: number;
    radius: number;
    waterY: number;
    rimDist: number;
    rimX: number;
    rimZ: number;
  } | null {
    const holes = this.terrain.waterHoles;
    if (holes.length === 0) return null;

    let best = holes[0];
    let bestCenterDist = Infinity;
    for (const hole of holes) {
      const d = Math.hypot(this.position.x - hole.x, this.position.z - hole.z);
      if (d < bestCenterDist) {
        bestCenterDist = d;
        best = hole;
      }
    }
    const dx = this.position.x - best.x;
    const dz = this.position.z - best.z;
    const len = Math.hypot(dx, dz) || 1;
    const rimRadius = best.radius + 1.1;
    return {
      id: best.id,
      x: best.x,
      z: best.z,
      radius: best.radius,
      waterY: best.waterY,
      rimDist: Math.max(0, len - best.radius),
      rimX: best.x + (dx / len) * rimRadius,
      rimZ: best.z + (dz / len) * rimRadius,
    };
  }

  private findNearestAvailableNanny(): {
    id: string;
    x: number;
    y: number;
    z: number;
    distance: number;
  } | null {
    const females = this.npcGoats.getFemaleTargets();
    let best: { id: string; x: number; y: number; z: number; distance: number } | null = null;
    let bestDist = Infinity;
    for (const f of females) {
      if (f.cooldown > 0) continue;
      const d = Math.hypot(f.x - this.position.x, f.z - this.position.z);
      if (d < bestDist) {
        bestDist = d;
        best = { id: f.id, x: f.x, y: f.y, z: f.z, distance: d };
      }
    }
    return best;
  }

  private isOnSteepCliff(): boolean {
    return this.currentNormal.y < STEEP_CLIFF_NORMAL_Y;
  }

  private getCurrentSlopeDeg(): number {
    return Math.acos(THREE.MathUtils.clamp(this.currentNormal.y, -1, 1)) * (180 / Math.PI);
  }

  private getScore(): number {
    return computeAlphaScore({
      grassEaten: this.grassEaten,
      saltLicked: this.saltLicked,
      waterDrunk: this.waterDrunk,
      headbuttsWon: this.headbuttsWon,
      kidsBorn: this.kidsBorn,
      peakElevation: this.peakElevation,
    });
  }

  private buildJevState(ctx: RivalUpdateContext): RivalJevState {
    // Nearest predator info
    let nearestPred: RivalPredatorInput | null = null;
    let nearestPredDist = Infinity;
    for (const p of ctx.predators) {
      const d = Math.hypot(p.x - this.position.x, p.z - this.position.z);
      if (d < nearestPredDist) {
        nearestPredDist = d;
        nearestPred = p;
      }
    }

    const mappedBehavior: RivalJevState['nearest_predator']['behavior'] = nearestPred
      ? nearestPred.state === 'patrol' ||
        nearestPred.state === 'alert' ||
        nearestPred.state === 'chase' ||
        nearestPred.state === 'attack'
        ? nearestPred.state
        : 'patrol'
      : 'none';

    const slopeDeg = this.getCurrentSlopeDeg();
    const onSteep = this.isOnSteepCliff();
    const cliffIdleRisk: 'safe' | 'crows_gathering' =
      this.cliffIdleSeconds >= CLIFF_IDLE_RISK_SECONDS ? 'crows_gathering' : 'safe';

    const grass = this.findNearestAvailableResource('grass');
    const salt = this.findNearestAvailableResource('salt');
    const waterHole = this.findNearestWaterHole();
    const nanny = this.findNearestAvailableNanny();
    const summitDist = Math.hypot(
      this.summitTarget.x - this.position.x,
      this.summitTarget.z - this.position.z,
    );

    const playerDist = Math.hypot(
      ctx.playerPos.x - this.position.x,
      ctx.playerPos.z - this.position.z,
    );
    const alphaScore = this.getScore();

    return {
      alpha_vitals: {
        health_pct: Math.round((this.health / this.maxHealth) * 100),
        hunger_pct: Math.round(this.hunger),
        water_pct: Math.round(this.water),
        salt_pct: Math.round(this.salt),
        salt_thirst_pct: Math.round(this.saltThirst),
        stamina_pct: Math.round(this.stamina),
        mineral_rush_active: this.mineralRushTimer > 0,
      },
      position: {
        elevation_m: Number(this.position.y.toFixed(1)),
        slope_deg: Math.round(slopeDeg),
        on_steep_cliff: onSteep,
        cliff_idle_seconds: Number(this.cliffIdleSeconds.toFixed(1)),
        cliff_idle_risk: cliffIdleRisk,
      },
      nearest_predator: {
        species: nearestPred ? nearestPred.kind : 'none',
        distance_m: nearestPred ? Number(nearestPredDist.toFixed(1)) : null,
        behavior: mappedBehavior,
        can_reach_this_slope: nearestPred
          ? nearestPred.kind === 'bear'
            ? slopeDeg < 28
            : nearestPred.kind === 'wolf'
              ? slopeDeg < 42
              : slopeDeg < 52
          : false,
      },
      player_rival: {
        distance_m: Number(playerDist.toFixed(1)),
        alpha_score_lead: alphaScore - ctx.playerScore,
        headbutt_ready: this.headbuttCooldown <= 0,
        player_on_cliff: ctx.playerOnCliff,
      },
      nearby_targets: {
        grass_distance_m: grass ? Number(grass.distance.toFixed(1)) : null,
        water_distance_m: waterHole ? Number(waterHole.rimDist.toFixed(1)) : null,
        salt_distance_m: salt ? Number(salt.distance.toFixed(1)) : null,
        available_nanny_distance_m: nanny ? Number(nanny.distance.toFixed(1)) : null,
        summit_distance_m: Number(summitDist.toFixed(1)),
      },
    };
  }

  private tickJevLoop(dt: number, ctx: RivalUpdateContext): void {
    const predatorEmergency = ctx.predators.some((p) => {
      if (p.state !== 'alert' && p.state !== 'chase' && p.state !== 'attack') return false;
      return Math.hypot(p.x - this.position.x, p.z - this.position.z) <= EMERGENCY_PREDATOR_DIST;
    });

    // If emergency just started, shorten wait immediately
    if (predatorEmergency && !this.emergencyPredatorActive) {
      this.jevTimer = Math.min(this.jevTimer, 0.05);
    }
    this.emergencyPredatorActive = predatorEmergency;

    this.jevTimer -= dt;
    if (this.jevInFlight || this.jevTimer > 0) return;

    this.jevTimer = predatorEmergency ? JEV_INTERVAL_EMERGENCY : JEV_INTERVAL_NORMAL;
    this.jevInFlight = true;
    const gen = this.jevGeneration;
    const abort = new AbortController();
    this.jevAbort = abort;

    const state = this.buildJevState(ctx);
    queryRivalJev(state, { signal: abort.signal })
      .then((decision: RivalJevDecision) => {
        if (gen !== this.jevGeneration) return;
        this.jevInFlight = false;
        this.jevAbort = null;
        this.jevStatus = 'live';
        this.lastLatencyMs = Math.round(decision.latencyMs);
        this.totalJevCalls += 1;
        this.lastError = null;
        this.lastAnswers = decision.answers;
        this.directive = decision.directive;
        this.directiveLabel = decision.directiveLabel || DIRECTIVE_LABELS[decision.directive];
        this.directiveSprint = decision.sprint;
      })
      .catch((err: unknown) => {
        if (gen !== this.jevGeneration) return;
        this.jevInFlight = false;
        this.jevAbort = null;
        if (abort.signal.aborted) return;
        this.jevStatus = 'error';
        this.lastError = err instanceof Error ? err.message : String(err);
      });
  }

  update(dt: number, ctx: RivalUpdateContext): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);

    // Smooth badge opacity based on distance to player (visible up to 38m, fade out by 48m)
    const distToPlayer = Math.hypot(
      this.position.x - ctx.playerPos.x,
      this.position.z - ctx.playerPos.z,
    );
    const badgeMat = this.badge.material as THREE.SpriteMaterial;
    if (this.knockedOut || distToPlayer >= CROWN_FADE_END) {
      this.badge.visible = false;
    } else {
      const alpha =
        distToPlayer <= CROWN_FADE_START
          ? 0.95
          : 0.95 * (1 - (distToPlayer - CROWN_FADE_START) / (CROWN_FADE_END - CROWN_FADE_START));
      badgeMat.opacity = alpha;
      this.badge.visible = alpha > 0.02;
    }

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - safeDt);
      this.rig.setHitFlash(this.hitFlashTimer > 0);
    }

    // Idle gleaming showcase on title/gameover screens — do NOT fire Jev API requests!
    if (ctx.mode !== 'playing') {
      this.terrain.getNormalAt(this.position.x, this.position.z, this.currentNormal);
      this.rig.updateAnimation(this.knockedOut ? 'fallen' : 'idle', safeDt, 0);
      this.syncRigTransform(safeDt);
      return;
    }

    // Knocked out recovery loop
    if (this.knockedOut) {
      this.respawnTimer -= safeDt;
      this.rig.setTongueOut(0);
      this.rig.updateAnimation('fallen', safeDt, 0.25);
      this.syncRigTransform(safeDt);
      if (this.respawnTimer <= 0) {
        this.knockedOut = false;
        this.health = this.maxHealth;
        this.hunger = 90;
        this.water = 90;
        this.salt = 85;
        this.saltThirst = 0;
        this.stamina = 100;
        this.mineralRushTimer = 0;
        this.recoilTimer = 0;
        this.actionLock = null;
        this.placeAtSpawn();
        ctx.onToast('Golden Alpha returned to the ridge!', 'info');
      }
      return;
    }

    // Cooldowns & timers
    this.headbuttCooldown = Math.max(0, this.headbuttCooldown - safeDt);
    if (this.mineralRushTimer > 0) {
      this.mineralRushTimer = Math.max(0, this.mineralRushTimer - safeDt);
      this.rushSparkleTimer -= safeDt;
      if (this.rushSparkleTimer <= 0) {
        this.rushSparkleTimer = 0.28;
        this.particles.emitSalt(
          this.tmpFx.set(this.position.x, this.position.y + 0.78, this.position.z),
        );
      }
    }

    // Live Jev AI loop (1 in-flight max, only in playing mode)
    this.tickJevLoop(safeDt, ctx);

    // Recoil / knockback physics recovery
    if (this.recoilTimer > 0) {
      this.recoilTimer = Math.max(0, this.recoilTimer - safeDt);
      this.applyVelocityStep(safeDt);
      this.velocity.multiplyScalar(Math.exp(-5.0 * safeDt));
      this.rig.setTongueOut(0);
      this.currentPose = 'headbutt_recoil';
      this.rig.updateAnimation('headbutt_recoil', safeDt, 0.8);
      this.syncRigTransform(safeDt);
      this.tickVitals(safeDt, false);
      return;
    }

    // Active stationary interaction lock (eating, licking, drinking, courting)
    if (this.actionLock) {
      const done = this.updateActionLock(safeDt, ctx);
      this.tickVitals(safeDt, false);
      this.syncRigTransform(safeDt);
      if (!done) return;
    }

    // Execute current directive movement & triggers
    let targetX = this.summitTarget.x;
    let targetZ = this.summitTarget.z;
    let wantSprint = this.directiveSprint;
    let shouldMove = true;

    const rushing = this.mineralRushTimer > 0;

    switch (this.directive) {
      case 'flee_cliff': {
        wantSprint = true;
        const cliff = this.findNearestCliffRefuge();
        targetX = cliff.x;
        targetZ = cliff.z;
        const slopeDeg = this.getCurrentSlopeDeg();
        if (slopeDeg >= 44 && this.position.y >= 17) {
          // Already perched safely on steep rock — keep slight lateral scramble if crows gathering
          const distCliff = Math.hypot(cliff.x - this.position.x, cliff.z - this.position.z);
          if (distCliff < 4.5) {
            targetX = this.position.x + Math.cos(this.yaw) * 4;
            targetZ = this.position.z + Math.sin(this.yaw) * 4;
            wantSprint = false;
          }
        }
        break;
      }

      case 'evade_crows': {
        wantSprint = true;
        // Move briskly laterally across slope tangent with slight uphill component
        const tangX = -this.currentNormal.z * this.crowEvadeSign;
        const tangZ = this.currentNormal.x * this.crowEvadeSign;
        const upX = -this.currentNormal.x;
        const upZ = -this.currentNormal.z;
        const dirX = tangX * 0.8 + upX * 0.35;
        const dirZ = tangZ * 0.8 + upZ * 0.35;
        const len = Math.hypot(dirX, dirZ) || 1;
        targetX = this.position.x + (dirX / len) * 9;
        targetZ = this.position.z + (dirZ / len) * 9;
        if (Math.hypot(targetX, targetZ) > this.terrain.worldRadius - 5) {
          this.crowEvadeSign *= -1;
        }
        break;
      }

      case 'eat_grass': {
        const grass = this.findNearestAvailableResource('grass');
        if (grass) {
          targetX = grass.position.x;
          targetZ = grass.position.z;
          if (grass.distance <= RESOURCE_REACH_DIST) {
            this.startActionLock('eat', ACTION_DURATION_EAT, grass.id, grass.position.x, grass.position.z);
            shouldMove = false;
          }
        } else {
          targetX = this.summitTarget.x;
          targetZ = this.summitTarget.z;
        }
        break;
      }

      case 'lick_salt': {
        const salt = this.findNearestAvailableResource('salt');
        if (salt) {
          targetX = salt.position.x;
          targetZ = salt.position.z;
          if (salt.distance <= RESOURCE_REACH_DIST) {
            this.startActionLock('lick', ACTION_DURATION_LICK, salt.id, salt.position.x, salt.position.z);
            shouldMove = false;
          }
        } else {
          targetX = this.summitTarget.x;
          targetZ = this.summitTarget.z;
        }
        break;
      }

      case 'drink_water': {
        const hole = this.findNearestWaterHole();
        if (hole) {
          targetX = hole.rimX;
          targetZ = hole.rimZ;
          const distCenter = Math.hypot(this.position.x - hole.x, this.position.z - hole.z);
          if (distCenter <= hole.radius + WATER_REACH_MARGIN) {
            this.startActionLock('drink', ACTION_DURATION_DRINK, hole.id, hole.x, hole.z);
            shouldMove = false;
          }
        } else {
          targetX = this.summitTarget.x;
          targetZ = this.summitTarget.z;
        }
        break;
      }

      case 'court_nanny': {
        const nanny = this.findNearestAvailableNanny();
        if (nanny) {
          targetX = nanny.x;
          targetZ = nanny.z;
          if (nanny.distance <= NANNY_REACH_DIST) {
            this.startActionLock('court', COURT_DURATION, nanny.id, nanny.x, nanny.z);
            shouldMove = false;
          }
        } else {
          targetX = this.summitTarget.x;
          targetZ = this.summitTarget.z;
        }
        break;
      }

      case 'headbutt_player': {
        targetX = ctx.playerPos.x;
        targetZ = ctx.playerPos.z;
        wantSprint = true;
        if (distToPlayer <= HEADBUTT_TRIGGER_DIST && this.headbuttCooldown <= 0) {
          const res = this.resolveHeadbuttClash(ctx.playerPos, ctx.playerSprinting, ctx.playerMineralRush, false);
          ctx.onClashPlayer(res);
          shouldMove = false;
        }
        break;
      }

      case 'claim_summit':
      default: {
        this.summitWaypointTimer -= safeDt;
        const dSum = Math.hypot(
          this.summitTarget.x - this.position.x,
          this.summitTarget.z - this.position.z,
        );
        if (dSum < 4.5 || this.summitWaypointTimer <= 0) {
          this.summitWaypointTimer = dSum < 4.5 ? 7.5 : 14.0;
          this.pickSummitTarget();
        }
        targetX = this.summitTarget.x;
        targetZ = this.summitTarget.z;
        break;
      }
    }

    let isSprintingNow = false;
    let horizSpeed = 0;

    if (shouldMove) {
      const dx = targetX - this.position.x;
      const dz = targetZ - this.position.z;
      const dist = Math.hypot(dx, dz);

      if (dist > 0.45) {
        const dirX = dx / dist;
        const dirZ = dz / dist;

        isSprintingNow = wantSprint && this.stamina > 6;
        const rushMult = rushing ? MINERAL_RUSH_MULT : 1.0;
        let speed = (isSprintingNow ? SPRINT_SPEED : WALK_SPEED) * rushMult;

        // Cliff-grip horizontal scaling on steep walls (> 56°)
        const onCliffGrip = this.currentNormal.y < CLIFF_GRIP_NORMAL_Y;
        if (onCliffGrip) {
          speed *= Math.max(0.28, this.currentNormal.y);
        }

        const targetVx = dirX * speed;
        const targetVz = dirZ * speed;
        const blend = 1 - Math.exp(-10 * safeDt);
        this.velocity.x += (targetVx - this.velocity.x) * blend;
        this.velocity.z += (targetVz - this.velocity.z) * blend;

        const targetYaw = Math.atan2(dirX, dirZ);
        const diff = normalizeAngleDiff(targetYaw, this.yaw);
        this.yaw += diff * (1 - Math.exp(-9.5 * safeDt));

        this.applyVelocityStep(safeDt);
        horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      } else {
        this.velocity.x *= Math.exp(-10 * safeDt);
        this.velocity.z *= Math.exp(-10 * safeDt);
        horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      }
    }

    // Track elevation peak & terrain normal
    this.position.y = this.terrain.getHeightAt(this.position.x, this.position.z);
    if (this.position.y > this.peakElevation) {
      this.peakElevation = this.position.y;
    }
    this.terrain.getNormalAt(this.position.x, this.position.z, this.currentNormal);

    // Track cliff idle timer for crow risk awareness
    if (this.isOnSteepCliff() && horizSpeed < 0.6) {
      this.cliffIdleSeconds += safeDt;
    } else {
      this.cliffIdleSeconds = Math.max(0, this.cliffIdleSeconds - safeDt * 3.5);
    }

    // Subtle cliff dust while moving fast or climbing steep granite
    if (horizSpeed > 1.2 && (this.isOnSteepCliff() || isSprintingNow)) {
      this.dustTimer -= safeDt;
      if (this.dustTimer <= 0) {
        this.dustTimer = 0.28;
        this.particles.emitDust(
          this.tmpFx.set(this.position.x, this.position.y + 0.08, this.position.z),
        );
      }
    }

    // Survival vitals drain/regen
    this.tickVitals(safeDt, isSprintingNow);

    // Animation pose
    let pose: GoatPose = 'idle';
    if (this.recoilTimer > 0) {
      pose = 'headbutt_recoil';
    } else if (this.directive === 'headbutt_player' && horizSpeed > 1.8 && distToPlayer < 8.5) {
      pose = 'headbutt_charge';
    } else if (horizSpeed > 0.45 && isSprintingNow) {
      pose = 'run';
    } else if (horizSpeed > 0.45) {
      pose = 'walk';
    }

    this.currentPose = pose;
    this.rig.setTongueOut(0);
    this.rig.updateAnimation(pose, safeDt, Math.min(1.5, horizSpeed / WALK_SPEED));
    this.syncRigTransform(safeDt);
  }

  private applyVelocityStep(dt: number): void {
    let nextX = this.position.x + this.velocity.x * dt;
    let nextZ = this.position.z + this.velocity.z * dt;

    // World radius boundary clamp (worldRadius - 2.5)
    const maxR = Math.max(10, this.terrain.worldRadius - 2.5);
    const r = Math.hypot(nextX, nextZ);
    if (r > maxR) {
      const s = maxR / r;
      nextX *= s;
      nextZ *= s;
    }

    // Prevent wading into deep centers of water holes (steer smoothly along rim)
    for (const hole of this.terrain.waterHoles) {
      const dx = nextX - hole.x;
      const dz = nextZ - hole.z;
      const d = Math.hypot(dx, dz);
      const minAllowed = hole.radius - 0.15;
      if (d < minAllowed && d > 0.001) {
        nextX = hole.x + (dx / d) * minAllowed;
        nextZ = hole.z + (dz / d) * minAllowed;
      }
    }

    // Guard only extreme overhangs (> ~85.7°)
    const destNormal = this.terrain.getNormalAt(nextX, nextZ, this.tmpNormalProbe);
    if (destNormal.y < MAX_CLIMB_NORMAL_Y) {
      const curY = this.terrain.getHeightAt(this.position.x, this.position.z);
      const destY = this.terrain.getHeightAt(nextX, nextZ);
      if (destY > curY) {
        nextX = this.position.x;
        nextZ = this.position.z;
        this.velocity.x *= 0.25;
        this.velocity.z *= 0.25;
      }
    }

    // Cap 3D climb speed on steep cliffs to 6.2 m/s
    const nextY = this.terrain.getHeightAt(nextX, nextZ);
    const onCliffGrip =
      this.currentNormal.y < CLIFF_GRIP_NORMAL_Y || destNormal.y < CLIFF_GRIP_NORMAL_Y;
    if (onCliffGrip) {
      const stepDx = nextX - this.position.x;
      const stepDy = nextY - this.position.y;
      const stepDz = nextZ - this.position.z;
      const dist3D = Math.hypot(stepDx, stepDy, stepDz);
      const maxStep = MAX_CLIMB_SPEED * dt;
      if (dist3D > maxStep && dist3D > 1e-5) {
        const s = maxStep / dist3D;
        nextX = this.position.x + stepDx * s;
        nextZ = this.position.z + stepDz * s;
      }
    }

    this.position.x = nextX;
    this.position.z = nextZ;
    this.position.y = this.terrain.getHeightAt(nextX, nextZ);

    if (
      this.obstacles?.resolveHorizontal(
        this.position,
        RIVAL_OBSTACLE_RADIUS,
        RIVAL_OBSTACLE_HEIGHT,
        this.tmpPushNormal,
      )
    ) {
      const nx = this.tmpPushNormal.x;
      const nz = this.tmpPushNormal.z;
      const dot = this.velocity.x * nx + this.velocity.z * nz;
      if (dot < 0) {
        this.velocity.x -= nx * dot;
        this.velocity.z -= nz * dot;
      }
      // Subtle tangential slide impulse so Golden Alpha steers smoothly around boulders
      const tx = -nz;
      const tz = nx;
      const slideSign = this.velocity.x * tx + this.velocity.z * tz >= 0 ? 1 : -1;
      const slideBoost = 1.6;
      this.velocity.x += tx * slideSign * slideBoost * dt * 8;
      this.velocity.z += tz * slideSign * slideBoost * dt * 8;

      const r2 = Math.hypot(this.position.x, this.position.z);
      if (r2 > maxR) {
        const s = maxR / r2;
        this.position.x *= s;
        this.position.z *= s;
      }
      this.position.y = this.terrain.getHeightAt(this.position.x, this.position.z);
    }
  }

  private startActionLock(
    kind: RivalActionLock['kind'],
    duration: number,
    targetId: string,
    lookX: number,
    lookZ: number,
  ): void {
    this.velocity.set(0, 0, 0);
    this.yaw = Math.atan2(lookX - this.position.x, lookZ - this.position.z);
    this.actionLock = {
      kind,
      timer: 0,
      duration,
      targetId,
      heartTimer: 0.2,
    };
  }

  private updateActionLock(dt: number, ctx: RivalUpdateContext): boolean {
    const lock = this.actionLock;
    if (!lock) return true;

    lock.timer += dt;
    const distToPlayer = Math.hypot(
      this.position.x - ctx.playerPos.x,
      this.position.z - ctx.playerPos.z,
    );
    const nearPlayer = distToPlayer < 40;

    if (lock.kind === 'eat') {
      this.currentPose = 'eat';
      this.rig.setTongueOut(0);
      this.rig.updateAnimation('eat', dt, 0.4);
      if (lock.timer >= lock.duration) {
        this.resources.consume(lock.targetId, 1);
        this.hunger = Math.min(100, this.hunger + 34);
        this.health = Math.min(this.maxHealth, this.health + 6);
        this.grassEaten += 1;
        this.particles.emitGrass(
          this.tmpFx.set(this.position.x, this.position.y + 0.35, this.position.z),
        );
        if (nearPlayer) {
          this.sound.play('eat', Math.max(0.12, (1 - distToPlayer / 40) * 0.42));
        }
        this.actionLock = null;
        return true;
      }
      return false;
    }

    if (lock.kind === 'lick') {
      this.currentPose = 'lick';
      this.rig.setTongueOut(0.9);
      this.rig.updateAnimation('lick', dt, 0.5);
      if (lock.timer >= lock.duration) {
        this.resources.consume(lock.targetId, 1);
        this.salt = Math.min(100, this.salt + 44);
        this.saltThirst = Math.min(100, this.saltThirst + 26);
        this.mineralRushTimer = 10.0;
        this.saltLicked += 1;
        this.particles.emitSalt(
          this.tmpFx.set(this.position.x, this.position.y + 0.65, this.position.z),
        );
        if (nearPlayer) {
          this.sound.play('lick', Math.max(0.12, (1 - distToPlayer / 40) * 0.42));
          ctx.onToast('Golden Alpha grabbed a salt lick!', 'info');
        }
        this.rig.setTongueOut(0);
        this.actionLock = null;
        return true;
      }
      return false;
    }

    if (lock.kind === 'drink') {
      this.currentPose = 'drink';
      this.rig.setTongueOut(0.35);
      this.rig.updateAnimation('drink', dt, 0.4);
      if (lock.timer >= lock.duration) {
        this.water = Math.min(100, this.water + 50);
        this.saltThirst = Math.max(0, this.saltThirst - 62);
        this.stamina = Math.min(100, this.stamina + 25);
        this.waterDrunk += 1;
        this.particles.emitWater(
          this.tmpFx.set(this.position.x, this.position.y + 0.35, this.position.z),
        );
        if (nearPlayer) {
          this.sound.play('drink', Math.max(0.12, (1 - distToPlayer / 40) * 0.42));
        }
        this.rig.setTongueOut(0);
        this.actionLock = null;
        return true;
      }
      return false;
    }

    // Courtship ('kiss' -> 'hump' -> triggerRivalMate)
    lock.heartTimer -= dt;
    const isHumpPhase = lock.timer >= lock.duration * 0.5;
    this.currentPose = isHumpPhase ? 'hump' : 'kiss';
    this.rig.setTongueOut(0);
    this.rig.updateAnimation(this.currentPose, dt, 0.6, lock.timer);
    if (lock.heartTimer <= 0) {
      lock.heartTimer = 0.45;
      this.particles.emitHearts(
        this.tmpFx.set(this.position.x, this.position.y + 1.15, this.position.z),
        2,
      );
    }
    if (lock.timer >= lock.duration) {
      const born = this.npcGoats.triggerRivalMate(lock.targetId);
      if (born) {
        this.kidsBorn += 1;
        ctx.onToast('Golden Alpha sired a golden kid!', 'love');
      }
      this.actionLock = null;
      return true;
    }
    return false;
  }

  private tickVitals(dt: number, activelySprinting: boolean): void {
    const rushing = this.mineralRushTimer > 0;
    this.hunger = Math.max(0, this.hunger - (activelySprinting ? 1.05 : 0.72) * dt);
    this.salt = Math.max(0, this.salt - 0.55 * dt);
    const waterDrain =
      0.85 + (activelySprinting ? 0.3 : 0) + (this.saltThirst / 100) * 3.0 + (rushing ? 0.75 : 0);
    this.water = Math.max(0, this.water - waterDrain * dt);
    this.saltThirst = Math.max(0, this.saltThirst - 1.3 * dt);

    if (activelySprinting) {
      this.stamina = Math.max(0, this.stamina - 18 * dt);
    } else {
      const regen = rushing ? 40 : 28;
      this.stamina = Math.min(100, this.stamina + regen * dt);
    }

    if (this.hunger <= 0) {
      this.health = Math.max(0, this.health - 2.2 * dt);
    }
    if (this.water <= 0) {
      this.health = Math.max(0, this.health - 2.6 * dt);
    }
    if (this.hunger > 40 && this.water > 40 && this.health < this.maxHealth) {
      this.health = Math.min(this.maxHealth, this.health + 0.9 * dt);
    }
    if (this.health <= 0 && !this.knockedOut) {
      this.knockedOut = true;
      this.respawnTimer = RESPAWN_DELAY;
      this.actionLock = null;
    }
  }

  private resolveHeadbuttClash(
    playerPos: THREE.Vector3,
    playerSprinting: boolean,
    playerMineralRush: boolean,
    initiatedByPlayer: boolean,
  ): RivalClashResult {
    this.headbuttCooldown = HEADBUTT_COOLDOWN;
    this.actionLock = null;

    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const len = Math.hypot(dx, dz) || 1;
    const toPlayerX = dx / len;
    const toPlayerZ = dz / len;

    // Slight Alpha edge when Alpha initiates; strong player edge when sprinting / Mineral Rush
    let playerWinChance = initiatedByPlayer ? 0.48 : 0.35;
    if (playerSprinting && playerMineralRush) {
      playerWinChance = 0.78;
    } else if (playerSprinting || playerMineralRush) {
      playerWinChance = 0.58;
    }

    const playerWon = Math.random() < playerWinChance;

    const midX = (playerPos.x + this.position.x) * 0.5;
    const midZ = (playerPos.z + this.position.z) * 0.5;
    const midY = this.terrain.getHeightAt(midX, midZ) + 0.95;

    this.sound.play('headbutt');
    this.particles.emitImpact(this.tmpFx.set(midX, midY, midZ));

    // Recoil Rival backwards
    this.velocity.set(-toPlayerX * (playerWon ? 10.5 : 6.2), 0, -toPlayerZ * (playerWon ? 10.5 : 6.2));
    this.recoilTimer = playerWon ? 0.75 : 0.45;
    this.hitFlashTimer = playerWon ? 0.3 : 0.14;
    this.rig.setHitFlash(true);

    if (playerWon) {
      this.health = Math.max(10, this.health - 12);
    } else {
      this.headbuttsWon += 1;
    }

    const knockStrength = playerWon ? 5.2 : 10.2;
    const playerKnockback = new THREE.Vector3(
      toPlayerX * knockStrength,
      playerWon ? 1.8 : 3.2,
      toPlayerZ * knockStrength,
    );

    const toast = playerWon
      ? 'CLACK! You bested the Golden Alpha! (+35)'
      : 'CLACK! Golden Alpha won the clash! (+35 Alpha)';

    return {
      playerWon,
      playerKnockback,
      toast,
      cameraShake: playerWon ? 0.65 : 0.9,
    };
  }

  getPreyTarget(): PreyTarget | null {
    if (this.knockedOut) return null;
    return {
      id: 'rival_alpha',
      isPlayer: false,
      position: this.position,
      onCliff: this.isOnSteepCliff(),
    };
  }

  applyPredatorAttack(
    damage: number,
    knockbackDir: THREE.Vector3,
    _sourceLabel: string,
  ): { hit: boolean; defeated: boolean; variant: string } {
    if (this.knockedOut) {
      return { hit: false, defeated: false, variant: 'rival' };
    }

    this.health = Math.max(0, this.health - damage);
    this.hitFlashTimer = 0.28;
    this.rig.setHitFlash(true);
    this.recoilTimer = 0.48;
    this.actionLock = null;
    this.velocity.set(knockbackDir.x * 8.0, 0, knockbackDir.z * 8.0);
    this.particles.emitHit(
      this.tmpFx.set(this.position.x, this.position.y + 0.9, this.position.z),
    );
    this.sound.play('bleat', 0.45);

    if (this.health <= 0) {
      this.knockedOut = true;
      this.respawnTimer = RESPAWN_DELAY;
      this.particles.emitDust(this.position);
      return { hit: true, defeated: true, variant: 'rival' };
    }

    return { hit: true, defeated: false, variant: 'rival' };
  }

  getInteractPrompt(playerPos: THREE.Vector3): InteractPrompt {
    if (this.knockedOut) return null;
    const d = Math.hypot(this.position.x - playerPos.x, this.position.z - playerPos.z);
    const dy = Math.abs(this.position.y - playerPos.y);
    if (d <= INTERACT_PROMPT_DIST && dy < 3.2) {
      return {
        label: 'Challenge Golden Alpha',
        key: 'E',
        type: 'goat_rival',
        distance: d,
      };
    }
    return null;
  }

  challengeFromPlayer(
    playerPos: THREE.Vector3,
    playerHasAdvantage: boolean,
  ): {
    triggered: boolean;
    playerWon: boolean;
    playerKnockback: THREE.Vector3;
    toast: string;
    cameraShake: number;
  } {
    if (this.knockedOut) {
      return {
        triggered: false,
        playerWon: false,
        playerKnockback: new THREE.Vector3(),
        toast: '',
        cameraShake: 0,
      };
    }
    const d = Math.hypot(this.position.x - playerPos.x, this.position.z - playerPos.z);
    if (d > INTERACT_PROMPT_DIST + 0.4) {
      return {
        triggered: false,
        playerWon: false,
        playerKnockback: new THREE.Vector3(),
        toast: '',
        cameraShake: 0,
      };
    }

    const res = this.resolveHeadbuttClash(playerPos, playerHasAdvantage, playerHasAdvantage, true);
    return {
      triggered: true,
      ...res,
    };
  }

  getMinimapBlip(): MinimapBlip | null {
    if (this.knockedOut) return null;
    return {
      x: this.position.x,
      z: this.position.z,
      kind: 'rival',
      alert: this.directive === 'headbutt_player' || this.directive === 'flee_cliff',
    };
  }

  getStatus(playerScore: number): RivalStatus {
    return {
      score: this.getScore(),
      playerScore,
      health: Math.round(this.health),
      maxHealth: this.maxHealth,
      directive: this.directive,
      directiveLabel: this.directiveLabel,
      jevStatus: this.jevStatus,
      lastLatencyMs: this.lastLatencyMs,
      totalJevCalls: this.totalJevCalls,
      lastError: this.lastError,
      knockedOut: this.knockedOut,
      grassEaten: this.grassEaten,
      saltLicked: this.saltLicked,
      waterDrunk: this.waterDrunk,
      headbuttsWon: this.headbuttsWon,
      kidsBorn: this.kidsBorn,
    };
  }

  getMeshGroup(): THREE.Group {
    return this.rig.group;
  }

  getPosition(): THREE.Vector3 {
    return this.position;
  }

  getDebugInfo() {
    return {
      position: {
        x: Number(this.position.x.toFixed(2)),
        y: Number(this.position.y.toFixed(2)),
        z: Number(this.position.z.toFixed(2)),
      },
      elevation: Number(this.position.y.toFixed(2)),
      slopeDeg: Number(this.getCurrentSlopeDeg().toFixed(1)),
      onSteepCliff: this.isOnSteepCliff(),
      cliffIdleSeconds: Number(this.cliffIdleSeconds.toFixed(1)),
      vitals: {
        health: Math.round(this.health),
        hunger: Math.round(this.hunger),
        water: Math.round(this.water),
        salt: Math.round(this.salt),
        saltThirst: Math.round(this.saltThirst),
        stamina: Math.round(this.stamina),
        mineralRushTimer: Number(this.mineralRushTimer.toFixed(1)),
      },
      pose: this.currentPose,
      directive: this.directive,
      directiveLabel: this.directiveLabel,
      jevStatus: this.jevStatus,
      lastLatencyMs: this.lastLatencyMs,
      totalJevCalls: this.totalJevCalls,
      lastError: this.lastError,
      lastAnswers: this.lastAnswers,
      knockedOut: this.knockedOut,
      score: this.getScore(),
      stats: {
        grassEaten: this.grassEaten,
        saltLicked: this.saltLicked,
        waterDrunk: this.waterDrunk,
        headbuttsWon: this.headbuttsWon,
        kidsBorn: this.kidsBorn,
        peakElevation: Number(this.peakElevation.toFixed(1)),
      },
    };
  }

  reset(): void {
    this.jevGeneration += 1;
    if (this.jevAbort) {
      this.jevAbort.abort();
      this.jevAbort = null;
    }
    this.jevInFlight = false;
    this.jevTimer = 0.25;
    this.jevStatus = 'connecting';
    this.lastLatencyMs = null;
    this.totalJevCalls = 0;
    this.lastError = null;
    this.lastAnswers = null;
    this.directive = 'claim_summit';
    this.directiveLabel = 'Connecting to Jev...';
    this.directiveSprint = false;
    this.emergencyPredatorActive = false;

    this.health = this.maxHealth;
    this.hunger = 100;
    this.water = 100;
    this.salt = 88;
    this.saltThirst = 0;
    this.stamina = 100;
    this.mineralRushTimer = 0;

    this.grassEaten = 0;
    this.saltLicked = 0;
    this.waterDrunk = 0;
    this.headbuttsWon = 0;
    this.kidsBorn = 0;
    this.peakElevation = 5;

    this.knockedOut = false;
    this.respawnTimer = 0;
    this.headbuttCooldown = 1.5;
    this.recoilTimer = 0;
    this.hitFlashTimer = 0;
    this.dustTimer = 0;
    this.rushSparkleTimer = 0;
    this.cliffIdleSeconds = 0;
    this.actionLock = null;
    this.currentPose = 'idle';
    this.summitWaypointTimer = 0;

    this.rig.setHitFlash(false);
    this.rig.setTongueOut(0);
    this.findInitialSpawnSpot();
    this.initCliffAndSummitTargets();
    this.placeAtSpawn();
  }

  private syncRigTransform(dt: number, snap = false): void {
    const pos = this.position;
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    this.tmpFwd.set(sinY, 0, cosY);
    this.tmpLeft.set(cosY, 0, -sinY);

    // 4-foot orthonormal terrain alignment matching PlayerController (zero clipping on 84° cliffs!)
    const fx = this.tmpFwd.x * HOOF_HALF_LEN;
    const fz = this.tmpFwd.z * HOOF_HALF_LEN;
    const lx = this.tmpLeft.x * HOOF_HALF_WID;
    const lz = this.tmpLeft.z * HOOF_HALF_WID;

    const hFL = this.terrain.getHeightAt(pos.x + fx + lx, pos.z + fz + lz);
    const hFR = this.terrain.getHeightAt(pos.x + fx - lx, pos.z + fz - lz);
    const hRL = this.terrain.getHeightAt(pos.x - fx + lx, pos.z - fz + lz);
    const hRR = this.terrain.getHeightAt(pos.x - fx - lx, pos.z - fz - lz);

    this.tmpVFwd.set(fx * 2, (hFL + hFR) * 0.5 - (hRL + hRR) * 0.5, fz * 2);
    this.tmpVLeft.set(lx * 2, (hFL + hRL) * 0.5 - (hFR + hRR) * 0.5, lz * 2);

    this.tmpFitNormal.crossVectors(this.tmpVFwd, this.tmpVLeft);
    if (this.tmpFitNormal.lengthSq() > 1e-8) {
      this.tmpFitNormal.normalize();
      if (this.tmpFitNormal.y < 0) this.tmpFitNormal.negate();
    } else {
      this.tmpFitNormal.set(0, 1, 0);
    }

    const tiltAngle = Math.acos(THREE.MathUtils.clamp(this.tmpFitNormal.y, -1, 1));
    if (tiltAngle > MAX_GROUND_TILT_RAD) {
      const horizLen = Math.hypot(this.tmpFitNormal.x, this.tmpFitNormal.z);
      if (horizLen > 1e-6) {
        const s = Math.sin(MAX_GROUND_TILT_RAD) / horizLen;
        this.tmpClampedUp.set(
          this.tmpFitNormal.x * s,
          Math.cos(MAX_GROUND_TILT_RAD),
          this.tmpFitNormal.z * s,
        );
      } else {
        this.tmpClampedUp.set(0, 1, 0);
      }
    } else {
      this.tmpClampedUp.copy(this.tmpFitNormal);
    }

    this.tmpClampedUp.normalize();
    const dotFU = this.tmpFwd.dot(this.tmpClampedUp);
    this.tmpFwdProj.copy(this.tmpFwd).addScaledVector(this.tmpClampedUp, -dotFU);
    if (this.tmpFwdProj.lengthSq() > 1e-8) {
      this.tmpFwdProj.normalize();
    } else {
      this.tmpFwdProj.set(0, 0, 1);
    }
    this.tmpLeftProj.crossVectors(this.tmpClampedUp, this.tmpFwdProj).normalize();

    this.tmpBasis.makeBasis(this.tmpLeftProj, this.tmpClampedUp, this.tmpFwdProj);
    this.tmpQuat.setFromRotationMatrix(this.tmpBasis);

    if (snap) {
      this.rig.group.quaternion.copy(this.tmpQuat);
    } else {
      const blend = 1 - Math.exp(-12 * dt);
      this.rig.group.quaternion.slerp(this.tmpQuat, blend);
    }

    // Zero-clipping ground lift across all 4 rotated foot corners + center
    let minSafeY = -Infinity;
    for (const [cx, cz] of HOOF_SAMPLE_POINTS) {
      this.tmpHoof.set(cx, 0, cz).applyQuaternion(this.rig.group.quaternion);
      const sampleH = this.terrain.getHeightAt(pos.x + this.tmpHoof.x, pos.z + this.tmpHoof.z);
      const safeY = sampleH - this.tmpHoof.y;
      if (safeY > minSafeY) minSafeY = safeY;
    }
    const slopeLift = 0.02 * (1 - this.tmpClampedUp.y) + 0.015;
    this.rig.group.position.set(pos.x, Math.max(pos.y, minSafeY) + slopeLift, pos.z);
  }
}
