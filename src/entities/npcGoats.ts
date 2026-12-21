import * as THREE from 'three';
import type {
  CreateGoatMeshFn,
  GoatPose,
  GoatRig,
  GoatVariant,
  InteractPrompt,
  MinimapBlip,
  ObstacleQuery,
  ParticleSystem,
  PreyTarget,
  SocialInteractionResult,
  SoundSystem,
  TerrainQuery,
} from '../types';

const MAX_NPC_SLOPE = 0.72;
const AUTO_TRIGGER_DIST = 2.3;
const PROMPT_TRIGGER_DIST = 4.6;
const HEADBUTT_COOLDOWN = 8.0;
const MATE_COOLDOWN = 15.0;
const BADGE_FADE_END = 18.0;
const BADGE_FADE_START = 10.5;
const MAX_KIDS = 20;

interface FootprintSpec {
  halfLen: number;
  halfWid: number;
  maxTiltRad: number;
}

const isKidVariant = (variant: GoatVariant): boolean =>
  variant === 'kid' || variant === 'golden_kid';

const ADULT_GOAT_FOOTPRINT: FootprintSpec = {
  halfLen: 0.42,
  halfWid: 0.18,
  maxTiltRad: 1.15,
};

const KID_GOAT_FOOTPRINT: FootprintSpec = {
  halfLen: 0.22,
  halfWid: 0.1,
  maxTiltRad: 1.05,
};

let maleBadgeTex: THREE.CanvasTexture | null = null;
let femaleBadgeTex: THREE.CanvasTexture | null = null;

function createGenderBadgeTexture(symbol: '♂' | '♀'): THREE.CanvasTexture {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const isMale = symbol === '♂';
    const fill = isMale ? 'rgba(48, 132, 206, 0.56)' : 'rgba(218, 88, 140, 0.56)';
    const border = isMale ? 'rgba(220, 244, 255, 0.88)' : 'rgba(255, 224, 238, 0.88)';
    const outerGlow = isMale ? 'rgba(130, 204, 255, 0.28)' : 'rgba(255, 165, 202, 0.28)';

    // Soft frosted translucent outer halo + inner tinted ring
    ctx.save();
    ctx.shadowColor = 'rgba(10, 16, 26, 0.32)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;

    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 33, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = border;
    ctx.stroke();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 28, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = outerGlow;
    ctx.stroke();

    ctx.font = '600 44px "Segoe UI", system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.fillText(symbol, size / 2, size / 2 + 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function getGenderBadgeTexture(variant: 'male' | 'female'): THREE.CanvasTexture {
  if (variant === 'male') {
    if (!maleBadgeTex) maleBadgeTex = createGenderBadgeTexture('♂');
    return maleBadgeTex;
  }
  if (!femaleBadgeTex) femaleBadgeTex = createGenderBadgeTexture('♀');
  return femaleBadgeTex;
}

interface NpcGoat {
  id: string;
  variant: GoatVariant;
  rig: GoatRig;
  badge: THREE.Sprite | null;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  home: THREE.Vector3;
  target: THREE.Vector3;
  yaw: number;
  cooldown: number;
  waitTimer: number;
  motherId: string | null;
  isCliffPerch: boolean;
  pose: GoatPose;
  walkSpeed: number;
  health: number;
  hitFlashTimer: number;
  fleeTimer: number;
}

interface ThreatSnapshot {
  x: number;
  y: number;
  z: number;
  targetId: string | null;
  active: boolean;
}

interface ActiveInteraction {
  type: 'headbutt' | 'mate';
  npc: NpcGoat;
  timer: number;
  midpoint: THREE.Vector3;
  axisX: number;
  axisZ: number;
  impactDone: boolean;
  humpStarted: boolean;
  heartTimer: number;
  pendingToast: string | undefined;
}

export class NpcGoatSystem {
  private readonly scene: THREE.Scene;
  private terrain: TerrainQuery;
  private readonly createGoatMesh: CreateGoatMeshFn;
  private readonly sound: SoundSystem;
  private readonly particles: ParticleSystem;
  private obstacles?: ObstacleQuery;

  private goats: NpcGoat[] = [];
  private active: ActiveInteraction | null = null;
  private nextId = 1;
  private kidCount = 0;
  private respawnTimers: Array<{ variant: 'male' | 'female'; timer: number }> = [];
  private threats: ReadonlyArray<ThreatSnapshot> = [];
  private readonly lastPlayerPos = new THREE.Vector3();
  private npcBleatCooldown = 0;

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

  constructor(
    scene: THREE.Scene,
    terrain: TerrainQuery,
    createGoatMesh: CreateGoatMeshFn,
    sound: SoundSystem,
    particles: ParticleSystem,
    obstacles?: ObstacleQuery,
  ) {
    this.scene = scene;
    this.terrain = terrain;
    this.createGoatMesh = createGoatMesh;
    this.sound = sound;
    this.particles = particles;
    this.obstacles = obstacles;
    this.spawnInitialHerd();
  }

  private resolveGoatObstacle(g: NpcGoat): void {
    if (!this.obstacles) return;
    const isKid = isKidVariant(g.variant);
    if (
      this.obstacles.resolveHorizontal(g.position, isKid ? 0.36 : 0.62, isKid ? 0.75 : 1.3)
    ) {
      const maxR = Math.max(10, this.terrain.worldRadius - 2.5);
      const r = Math.hypot(g.position.x, g.position.z);
      if (r > maxR) {
        const s = maxR / r;
        g.position.x *= s;
        g.position.z *= s;
      }
      g.position.y = this.terrain.getHeightAt(g.position.x, g.position.z);
    }
  }

  private spawnGoat(
    variant: GoatVariant,
    x: number,
    z: number,
    motherId: string | null = null,
    isCliffPerch = false,
    initialYaw?: number,
  ): NpcGoat {
    const id = `${variant}_${this.nextId++}`;
    const rig = this.createGoatMesh(variant);
    const y = this.terrain.getHeightAt(x, z);
    const pos = new THREE.Vector3(x, y, z);
    if (this.obstacles) {
      const isKid = isKidVariant(variant);
      if (this.obstacles.resolveHorizontal(pos, isKid ? 0.36 : 0.62, isKid ? 0.75 : 1.3)) {
        pos.y = this.terrain.getHeightAt(pos.x, pos.z);
      }
    }

    const yaw = initialYaw ?? Math.random() * Math.PI * 2;

    let badge: THREE.Sprite | null = null;
    if (variant === 'male' || variant === 'female') {
      const mat = new THREE.SpriteMaterial({
        map: getGenderBadgeTexture(variant),
        transparent: true,
        depthWrite: false,
        opacity: 0,
      });
      badge = new THREE.Sprite(mat);
      badge.position.set(0, variant === 'male' ? 1.82 : 1.66, 0);
      badge.scale.set(0.4, 0.4, 1);
      badge.visible = false;
      badge.renderOrder = 15;
      rig.group.add(badge);
    }

    this.scene.add(rig.group);

    const goat: NpcGoat = {
      id,
      variant,
      rig,
      badge,
      position: pos,
      velocity: new THREE.Vector3(),
      home: pos.clone(),
      target: pos.clone(),
      yaw,
      cooldown: 0,
      waitTimer: 0.8 + Math.random() * 2.2,
      motherId,
      isCliffPerch,
      pose: 'idle',
      walkSpeed: isKidVariant(variant) ? 3.1 : 1.85 + Math.random() * 0.5,
      health: isKidVariant(variant) ? 35 : 60,
      hitFlashTimer: 0,
      fleeTimer: 0,
    };
    this.alignGoatMesh(goat, 0, true);
    this.pickWanderTarget(goat);
    this.goats.push(goat);
    return goat;
  }

  private findSafeSpotNearSpawn(
    spawnX: number,
    spawnZ: number,
    minDist: number,
    maxDist: number,
    preferredAngle: number,
    used: Array<{ x: number; z: number }>,
  ): { x: number; z: number } {
    const worldLimit = Math.max(40, this.terrain.worldRadius - 10);
    for (let i = 0; i < 120; i++) {
      const angle = preferredAngle + (i % 12) * 0.22 * (i % 2 === 0 ? 1 : -1) + i * 0.04;
      const t = (i % 5) / 4;
      const dist = minDist + t * (maxDist - minDist);
      const x = spawnX + Math.cos(angle) * dist;
      const z = spawnZ + Math.sin(angle) * dist;
      if (Math.hypot(x, z) > worldLimit) continue;
      if (this.terrain.getSlopeAt(x, z) > 0.24) continue;
      if (this.obstacles?.isInsideAny(x, this.terrain.getHeightAt(x, z), z, 0.95)) continue;

      let clash = false;
      for (const u of used) {
        if (Math.hypot(x - u.x, z - u.z) < 7.5) {
          clash = true;
          break;
        }
      }
      if (clash) continue;
      return { x, z };
    }

    // Fallback strictly inside 18-26m ring
    const d = (minDist + maxDist) * 0.5;
    return {
      x: spawnX + Math.cos(preferredAngle) * d,
      z: spawnZ + Math.sin(preferredAngle) * d,
    };
  }

  private findCliffLedgeSpot(
    spawnX: number,
    spawnZ: number,
    preferredAngle: number,
    used: Array<{ x: number; z: number }>,
  ): { x: number; z: number } {
    const worldLimit = Math.max(45, this.terrain.worldRadius - 14);
    for (const minSpacing of [10, 6]) {
      for (let i = 0; i < 240; i++) {
        const angle = preferredAngle + i * 0.17;
        const r = 18 + (i % 12) * 5.2;
        const x = Math.cos(angle) * r;
        const z = Math.sin(angle) * r;
        if (Math.hypot(x, z) > worldLimit) continue;
        if (Math.hypot(x - spawnX, z - spawnZ) < 16) continue;

        const h = this.terrain.getHeightAt(x, z);
        if (h < 12) continue;

        const slope = this.terrain.getSlopeAt(x, z);
        if (slope < 0.15 || slope > 0.58) continue;
        if (this.obstacles?.isInsideAny(x, h, z, 0.95)) continue;

        let clash = false;
        for (const u of used) {
          if (Math.hypot(x - u.x, z - u.z) < minSpacing) {
            clash = true;
            break;
          }
        }
        if (clash) continue;
        return { x, z };
      }
    }

    return this.findSafeSpotNearSpawn(spawnX, spawnZ, 28, 42, preferredAngle, used);
  }

  private findScenicSpot(
    spawnX: number,
    spawnZ: number,
    preferredAngle: number,
    used: Array<{ x: number; z: number }>,
  ): { x: number; z: number } {
    const worldLimit = Math.max(45, this.terrain.worldRadius - 12);
    for (let i = 0; i < 140; i++) {
      const angle = preferredAngle + i * 0.21;
      const r = 24 + (i % 9) * 5.8;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      if (Math.hypot(x, z) > worldLimit) continue;
      if (Math.hypot(x - spawnX, z - spawnZ) < 22) continue;

      const slope = this.terrain.getSlopeAt(x, z);
      if (slope > 0.58) continue;
      if (this.obstacles?.isInsideAny(x, this.terrain.getHeightAt(x, z), z, 0.95)) continue;

      let clash = false;
      for (const u of used) {
        if (Math.hypot(x - u.x, z - u.z) < 12) {
          clash = true;
          break;
        }
      }
      if (clash) continue;
      return { x, z };
    }

    return this.findSafeSpotNearSpawn(spawnX, spawnZ, 26, 46, preferredAngle, used);
  }

  private spawnInitialHerd(): void {
    const spawn = this.terrain.spawnPoint ?? { x: 0, z: 32 };
    const used: Array<{ x: number; z: number }> = [];

    // Guaranteed starter pair within 18-26m of spawn on gentle ground
    const starterMale = this.findSafeSpotNearSpawn(spawn.x, spawn.z, 18, 25, -2.1, used);
    used.push(starterMale);
    this.spawnGoat('male', starterMale.x, starterMale.z);

    const starterFemale = this.findSafeSpotNearSpawn(spawn.x, spawn.z, 18, 25, -1.05, used);
    used.push(starterFemale);
    this.spawnGoat('female', starterFemale.x, starterFemale.z);

    // 2 rugged goats perched dramatically on steep cliff ledges (1 male, 1 female)
    const cliffMale = this.findCliffLedgeSpot(spawn.x, spawn.z, 0.85, used);
    used.push(cliffMale);
    this.spawnGoat('male', cliffMale.x, cliffMale.z, null, true);

    const cliffFemale = this.findCliffLedgeSpot(spawn.x, spawn.z, -2.2, used);
    used.push(cliffFemale);
    this.spawnGoat('female', cliffFemale.x, cliffFemale.z, null, true);

    // Remaining 2 males + 2 females across scenic mountain meadows/slopes
    const scenicPlan: Array<{ variant: 'male' | 'female'; angle: number }> = [
      { variant: 'male', angle: 2.35 },
      { variant: 'female', angle: 0.15 },
      { variant: 'male', angle: -0.65 },
      { variant: 'female', angle: -2.85 },
    ];
    for (const item of scenicPlan) {
      const spot = this.findScenicSpot(spawn.x, spawn.z, item.angle, used);
      used.push(spot);
      this.spawnGoat(item.variant, spot.x, spot.z);
    }
  }

  private pickWanderTarget(g: NpcGoat): void {
    const worldLimit = Math.max(30, this.terrain.worldRadius - 8);
    const maxRadius = g.isCliffPerch ? 7.5 : 14;
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 3 + Math.random() * maxRadius;
      const tx = g.home.x + Math.cos(a) * r;
      const tz = g.home.z + Math.sin(a) * r;
      if (Math.hypot(tx, tz) > worldLimit) continue;
      const slope = this.terrain.getSlopeAt(tx, tz);
      if (slope <= MAX_NPC_SLOPE) {
        const ty = this.terrain.getHeightAt(tx, tz);
        if (this.obstacles?.isInsideAny(tx, ty, tz, 0.95)) continue;
        g.target.set(tx, ty, tz);
        return;
      }
    }
    g.target.copy(g.home);
  }

  private turnToward(g: NpcGoat, targetYaw: number, step: number): void {
    let diff = targetYaw - g.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    g.yaw += diff * Math.min(1, step);
  }

  private alignGoatMesh(g: NpcGoat, dt: number, snap = false, extraY = 0): void {
    const fp = isKidVariant(g.variant) ? KID_GOAT_FOOTPRINT : ADULT_GOAT_FOOTPRINT;
    const { halfLen, halfWid, maxTiltRad } = fp;

    const sinY = Math.sin(g.yaw);
    const cosY = Math.cos(g.yaw);
    // Mesh convention: local +Z is forward, local +X is left (cross(+Y, +Z) = +X)
    this.tmpFwd.set(sinY, 0, cosY);
    this.tmpLeft.set(cosY, 0, -sinY);

    const cx = g.position.x;
    const cz = g.position.z;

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

    // Clamp angle between fitNormal and +Y to maxTiltRad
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

    // Exact right-handed orthonormal basis (X=leftProj, Y=up, Z=fwdProj)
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
      g.rig.group.quaternion.copy(this.tmpQuat);
    } else {
      g.rig.group.quaternion.slerp(this.tmpQuat, Math.min(1, dt * 10));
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
      this.tmpFoot.set(corners[i][0], 0, corners[i][1]).applyQuaternion(g.rig.group.quaternion);
      const safe = this.terrain.getHeightAt(cx + this.tmpFoot.x, cz + this.tmpFoot.z) - this.tmpFoot.y;
      if (safe > minSafeY) minSafeY = safe;
    }

    g.rig.group.position.set(cx, Math.max(g.position.y, minSafeY) + 0.025 + extraY, cz);
  }

  private findClosestEligibleGoat(playerPos: THREE.Vector3, maxDist: number): NpcGoat | null {
    let best: NpcGoat | null = null;
    let bestDist = maxDist;
    for (const g of this.goats) {
      if (isKidVariant(g.variant)) continue;
      if (g.cooldown > 0) continue;
      const horiz = Math.hypot(g.position.x - playerPos.x, g.position.z - playerPos.z);
      const dy = Math.abs(g.position.y - playerPos.y);
      if (horiz < bestDist && dy < 2.6) {
        bestDist = horiz;
        best = g;
      }
    }
    return best;
  }

  findNearestGoatPrompt(playerPos: THREE.Vector3): InteractPrompt {
    if (this.active) return null;
    const g = this.findClosestEligibleGoat(playerPos, PROMPT_TRIGGER_DIST);
    if (!g) return null;

    const dist = Math.hypot(g.position.x - playerPos.x, g.position.z - playerPos.z);
    if (g.variant === 'male') {
      return {
        label: 'Head-Butt Billy',
        key: 'E',
        type: 'goat_male',
        distance: dist,
      };
    }
    return {
      label: 'Court Nanny',
      key: 'E',
      type: 'goat_female',
      distance: dist,
    };
  }

  tryStartInteraction(playerPos: THREE.Vector3, forceE: boolean): boolean {
    if (this.active) return false;
    const maxDist = forceE ? PROMPT_TRIGGER_DIST : AUTO_TRIGGER_DIST;
    const npc = this.findClosestEligibleGoat(playerPos, maxDist);
    if (!npc) return false;

    const dx = npc.position.x - playerPos.x;
    const dz = npc.position.z - playerPos.z;
    const len = Math.hypot(dx, dz);
    let axisX = 0;
    let axisZ = 1;
    if (len > 0.05) {
      axisX = dx / len;
      axisZ = dz / len;
    } else {
      axisX = Math.sin(npc.yaw);
      axisZ = Math.cos(npc.yaw);
    }

    const midX = (playerPos.x + npc.position.x) * 0.5;
    const midZ = (playerPos.z + npc.position.z) * 0.5;
    const midY = this.terrain.getHeightAt(midX, midZ);

    const type: 'headbutt' | 'mate' = npc.variant === 'male' ? 'headbutt' : 'mate';
    this.active = {
      type,
      npc,
      timer: 0,
      midpoint: new THREE.Vector3(midX, midY, midZ),
      axisX,
      axisZ,
      impactDone: false,
      humpStarted: false,
      heartTimer: 0.25,
      pendingToast: undefined,
    };

    if (type === 'mate') {
      this.sound.play('kiss');
      this.particles.emitHearts(new THREE.Vector3(midX, midY + 1.05, midZ), 3);
      this.active.pendingToast = '♥ Nuzzling & kissing...';
    } else {
      this.sound.play('bleat');
    }

    npc.velocity.set(0, 0, 0);
    return true;
  }

  cancelInteraction(): void {
    if (!this.active) return;
    this.active.npc.cooldown = Math.max(this.active.npc.cooldown, 2.5);
    this.active.npc.pose = 'idle';
    this.active = null;
  }

  getPreyTargets(): PreyTarget[] {
    return this.goats.map((g) => ({
      id: g.id,
      isPlayer: false,
      position: g.position,
      onCliff: this.terrain.getSlopeAt(g.position.x, g.position.z) > 0.38,
    }));
  }

  setPredatorThreats(
    threats: ReadonlyArray<{ x: number; y: number; z: number; targetId: string | null; active: boolean }>,
  ): void {
    this.threats = threats;
  }

  applyPredatorAttack(
    goatId: string,
    damage: number,
    knockbackDir: THREE.Vector3,
  ): { hit: boolean; defeated: boolean; variant?: GoatVariant } {
    const idx = this.goats.findIndex((g) => g.id === goatId);
    if (idx === -1) return { hit: false, defeated: false };
    const g = this.goats[idx];

    g.health -= damage;
    g.hitFlashTimer = 0.25;
    g.rig.setHitFlash(true);
    g.fleeTimer = Math.max(g.fleeTimer, 2.4);
    g.waitTimer = 0;
    g.velocity.set(knockbackDir.x * 7.5, 0, knockbackDir.z * 7.5);
    this.particles.emitHit(
      new THREE.Vector3(g.position.x, g.position.y + 0.85, g.position.z),
    );
    const distToPlayer = Math.hypot(
      g.position.x - this.lastPlayerPos.x,
      g.position.z - this.lastPlayerPos.z,
    );
    if (distToPlayer < 24 && this.npcBleatCooldown <= 0) {
      const vol = Math.max(0.12, (1 - distToPlayer / 24) * 0.48);
      this.sound.play('bleat', vol);
      this.npcBleatCooldown = 1.6;
    }

    if (g.health <= 0) {
      if (this.active && this.active.npc === g) {
        this.active = null;
      }
      this.particles.emitDust(g.position);
      this.scene.remove(g.rig.group);
      this.goats.splice(idx, 1);
      if (isKidVariant(g.variant)) {
        this.kidCount = Math.max(0, this.kidCount - 1);
      } else if (g.variant === 'male' || g.variant === 'female') {
        this.respawnTimers.push({ variant: g.variant, timer: 25 });
      }
      return { hit: true, defeated: true, variant: g.variant };
    }

    if (this.active && this.active.npc === g) {
      this.cancelInteraction();
    }
    return { hit: true, defeated: false, variant: g.variant };
  }

  positionGoatForTest(x: number, z: number): string | null {
    let best: NpcGoat | null = null;
    let bestDist = Infinity;
    for (const g of this.goats) {
      if (isKidVariant(g.variant)) continue;
      const d = Math.hypot(g.position.x - x, g.position.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = g;
      }
    }
    if (!best) return null;

    if (this.active && this.active.npc === best) {
      this.cancelInteraction();
    }

    const y = this.terrain.getHeightAt(x, z);
    best.position.set(x, y, z);
    this.resolveGoatObstacle(best);
    best.home.copy(best.position);
    best.target.copy(best.position);
    best.velocity.set(0, 0, 0);
    best.fleeTimer = 0;
    best.waitTimer = 0;
    this.alignGoatMesh(best, 0, true);
    return best.id;
  }

  update(
    dt: number,
    playerPos: THREE.Vector3,
    playerHurt: boolean,
  ): SocialInteractionResult {
    const safeDt = Math.min(dt, 0.05);
    this.lastPlayerPos.copy(playerPos);
    this.npcBleatCooldown = Math.max(0, this.npcBleatCooldown - safeDt);

    if (playerHurt && this.active) {
      this.cancelInteraction();
    }

    // Tick herd respawn queue so adult goats never go extinct
    for (let i = this.respawnTimers.length - 1; i >= 0; i--) {
      this.respawnTimers[i].timer -= safeDt;
      if (this.respawnTimers[i].timer <= 0) {
        const entry = this.respawnTimers.splice(i, 1)[0];
        const spawn = this.terrain.spawnPoint ?? { x: 0, z: 32 };
        const used: Array<{ x: number; z: number }> = this.goats.map((g) => ({
          x: g.position.x,
          z: g.position.z,
        }));
        for (const t of this.threats) {
          used.push({ x: t.x, z: t.z });
        }
        const spot = this.findScenicSpot(
          spawn.x,
          spawn.z,
          Math.random() * Math.PI * 2,
          used,
        );
        this.spawnGoat(entry.variant, spot.x, spot.z);
      }
    }

    // Tick cooldowns, hit flash, and update gender badge opacity smoothly by distance
    for (const g of this.goats) {
      g.cooldown = Math.max(0, g.cooldown - safeDt);
      if (g.hitFlashTimer > 0) {
        g.hitFlashTimer -= safeDt;
        if (g.hitFlashTimer <= 0) {
          g.hitFlashTimer = 0;
          g.rig.setHitFlash(false);
        }
      }
      if (g.badge) {
        const d = Math.hypot(g.position.x - playerPos.x, g.position.z - playerPos.z);
        if (d >= BADGE_FADE_END) {
          g.badge.visible = false;
        } else {
          const alpha =
            d <= BADGE_FADE_START
              ? 0.92
              : 0.92 * (1 - (d - BADGE_FADE_START) / (BADGE_FADE_END - BADGE_FADE_START));
          const mat = g.badge.material as THREE.SpriteMaterial;
          mat.opacity = alpha;
          g.badge.visible = alpha > 0.02;
        }
      }
    }

    // Auto-trigger proximity choreography if not hurt and not already interacting
    if (!this.active && !playerHurt) {
      this.tryStartInteraction(playerPos, false);
    }

    // Update non-interacting NPC goats (wandering / kids following mom / recoil physics)
    const interactingNpc = this.active?.npc ?? null;
    for (const g of this.goats) {
      if (g === interactingNpc) continue;
      this.updateFreeGoat(g, safeDt);
    }

    // Advance active social choreography
    if (!this.active) {
      return { active: false, playerPose: null };
    }

    if (this.active.type === 'headbutt') {
      return this.updateHeadbuttChoreography(safeDt);
    }
    return this.updateMateChoreography(safeDt);
  }

  private updateFreeGoat(g: NpcGoat, dt: number): void {
    // Decay knockback recoil velocity
    if (g.velocity.lengthSq() > 0.01) {
      const nextX = g.position.x + g.velocity.x * dt;
      const nextZ = g.position.z + g.velocity.z * dt;
      const worldLimit = this.terrain.worldRadius - 6;
      if (
        Math.hypot(nextX, nextZ) < worldLimit &&
        this.terrain.getSlopeAt(nextX, nextZ) <= MAX_NPC_SLOPE
      ) {
        g.position.x = nextX;
        g.position.z = nextZ;
      }
      g.velocity.multiplyScalar(Math.max(0, 1 - dt * 5.2));
      this.resolveGoatObstacle(g);
      g.position.y = this.terrain.getHeightAt(g.position.x, g.position.z);
      g.pose = 'headbutt_recoil';
      this.alignGoatMesh(g, dt);
      g.rig.updateAnimation('headbutt_recoil', dt, 0.5);
      return;
    }

    // Panic flee from nearby or targeting active predators (scramble uphill toward cliffs!)
    let nearestThreat: ThreatSnapshot | null = null;
    let nearestThreatDist = Infinity;
    for (const t of this.threats) {
      if (!t.active) continue;
      const d = Math.hypot(t.x - g.position.x, t.z - g.position.z);
      if (t.targetId === g.id || d < 14) {
        if (d < nearestThreatDist) {
          nearestThreatDist = d;
          nearestThreat = t;
        }
      }
    }
    if (nearestThreat) {
      g.fleeTimer = 2.4;
    }

    if (g.fleeTimer > 0) {
      g.fleeTimer = Math.max(0, g.fleeTimer - dt);
      g.waitTimer = 0;

      const worldLimit = this.terrain.worldRadius - 6;
      const fleeSpeed = isKidVariant(g.variant) ? 6.4 : 8.2;
      const step = fleeSpeed * dt;
      const awayAngle =
        nearestThreat && nearestThreatDist > 0.01
          ? Math.atan2(g.position.x - nearestThreat.x, g.position.z - nearestThreat.z)
          : g.yaw;

      const offsetRad = THREE.MathUtils.degToRad(35);
      const escapeAngles = [awayAngle, awayAngle + offsetRad, awayAngle - offsetRad];
      const curY = g.position.y;

      let bestAngle = awayAngle;
      let bestX = g.position.x;
      let bestZ = g.position.z;
      let bestScore = -Infinity;
      let foundRoute = false;

      for (let i = 0; i < escapeAngles.length; i++) {
        const angle = escapeAngles[i];
        const sinA = Math.sin(angle);
        const cosA = Math.cos(angle);
        const nx = g.position.x + sinA * step;
        const nz = g.position.z + cosA * step;
        if (Math.hypot(nx, nz) >= worldLimit) continue;
        const nextSlope = this.terrain.getSlopeAt(nx, nz);
        if (nextSlope > MAX_NPC_SLOPE) continue;

        const probeX = g.position.x + sinA * 2.5;
        const probeZ = g.position.z + cosA * 2.5;
        const probeH =
          Math.hypot(probeX, probeZ) < worldLimit
            ? this.terrain.getHeightAt(probeX, probeZ)
            : this.terrain.getHeightAt(nx, nz);
        const probeSlope =
          Math.hypot(probeX, probeZ) < worldLimit &&
          this.terrain.getSlopeAt(probeX, probeZ) <= MAX_NPC_SLOPE
            ? this.terrain.getSlopeAt(probeX, probeZ)
            : nextSlope;
        const score = (probeH - curY) + probeSlope * 2.2 + (i === 0 ? 0.12 : 0);

        if (score > bestScore) {
          bestScore = score;
          bestAngle = angle;
          bestX = nx;
          bestZ = nz;
          foundRoute = true;
        }
      }

      if (!foundRoute) {
        // Fallback wide sidestep if backed right up to a sheer cliff or edge
        const wideOffsets = [
          THREE.MathUtils.degToRad(75),
          -THREE.MathUtils.degToRad(75),
          THREE.MathUtils.degToRad(110),
          -THREE.MathUtils.degToRad(110),
        ];
        for (const off of wideOffsets) {
          const angle = awayAngle + off;
          const nx = g.position.x + Math.sin(angle) * step;
          const nz = g.position.z + Math.cos(angle) * step;
          if (Math.hypot(nx, nz) >= worldLimit) continue;
          if (this.terrain.getSlopeAt(nx, nz) > MAX_NPC_SLOPE) continue;
          bestAngle = angle;
          bestX = nx;
          bestZ = nz;
          foundRoute = true;
          break;
        }
      }

      if (foundRoute) {
        g.position.x = bestX;
        g.position.z = bestZ;
        this.resolveGoatObstacle(g);
        g.position.y = this.terrain.getHeightAt(g.position.x, g.position.z);
        this.turnToward(g, bestAngle, dt * 9.0);
        g.target.copy(g.position);
      } else {
        this.resolveGoatObstacle(g);
        g.position.y = this.terrain.getHeightAt(g.position.x, g.position.z);
        this.turnToward(g, awayAngle, dt * 6.0);
      }

      g.pose = 'run';
      this.alignGoatMesh(g, dt);
      g.rig.updateAnimation('run', dt, 1.0);
      return;
    }

    // Baby kids happily follow their mother
    if (isKidVariant(g.variant) && g.motherId) {
      const mom = this.goats.find((o) => o.id === g.motherId);
      if (mom) {
        const behindX = mom.position.x - Math.sin(mom.yaw) * 1.15 + Math.cos(mom.yaw) * 0.55;
        const behindZ = mom.position.z - Math.cos(mom.yaw) * 1.15 - Math.sin(mom.yaw) * 0.55;
        const dx = behindX - g.position.x;
        const dz = behindZ - g.position.z;
        const dist = Math.hypot(dx, dz);

        if (dist > 0.65) {
          const speed = dist > 4 ? g.walkSpeed * 1.65 : g.walkSpeed;
          const step = Math.min(dist, speed * dt);
          const nx = g.position.x + (dx / dist) * step;
          const nz = g.position.z + (dz / dist) * step;
          if (this.terrain.getSlopeAt(nx, nz) <= MAX_NPC_SLOPE) {
            g.position.x = nx;
            g.position.z = nz;
            this.resolveGoatObstacle(g);
            g.position.y = this.terrain.getHeightAt(g.position.x, g.position.z);
          }
          this.turnToward(g, Math.atan2(dx, dz), dt * 6.5);
          g.pose = dist > 3 ? 'run' : 'walk';
          this.alignGoatMesh(g, dt);
          g.rig.updateAnimation(g.pose, dt, Math.min(1, speed / 3.2));
          return;
        } else {
          this.turnToward(g, mom.yaw, dt * 3);
          g.position.y = this.terrain.getHeightAt(g.position.x, g.position.z);
          g.pose = 'idle';
          this.alignGoatMesh(g, dt);
          g.rig.updateAnimation('idle', dt, 0);
          return;
        }
      }
    }

    // Standard wandering (up to steep cliffs slope <= 0.72)
    if (g.waitTimer > 0) {
      g.waitTimer -= dt;
      g.pose = 'idle';
      g.position.y = this.terrain.getHeightAt(g.position.x, g.position.z);
      this.alignGoatMesh(g, dt);
      g.rig.updateAnimation('idle', dt, 0);
      return;
    }

    const dx = g.target.x - g.position.x;
    const dz = g.target.z - g.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.2) {
      g.waitTimer = 2.0 + Math.random() * 4.0;
      this.pickWanderTarget(g);
      g.pose = 'idle';
      this.alignGoatMesh(g, dt);
      g.rig.updateAnimation('idle', dt, 0);
      return;
    }

    const step = g.walkSpeed * dt;
    const nx = g.position.x + (dx / dist) * step;
    const nz = g.position.z + (dz / dist) * step;
    if (
      Math.hypot(nx, nz) < this.terrain.worldRadius - 6 &&
      this.terrain.getSlopeAt(nx, nz) <= MAX_NPC_SLOPE
    ) {
      g.position.x = nx;
      g.position.z = nz;
      const pushed = this.obstacles
        ? this.obstacles.resolveHorizontal(
            g.position,
            isKidVariant(g.variant) ? 0.36 : 0.62,
            isKidVariant(g.variant) ? 0.75 : 1.3,
          )
        : false;
      if (pushed) {
        this.pickWanderTarget(g);
      }
      g.position.y = this.terrain.getHeightAt(g.position.x, g.position.z);
      this.turnToward(g, Math.atan2(dx, dz), dt * 4.5);
      g.pose = 'walk';
      this.alignGoatMesh(g, dt);
      g.rig.updateAnimation('walk', dt, 0.65);
    } else {
      this.pickWanderTarget(g);
      g.waitTimer = 1.0;
    }
  }

  private updateHeadbuttChoreography(dt: number): SocialInteractionResult {
    const a = this.active!;
    const npc = a.npc;
    a.timer += dt;

    const midX = a.midpoint.x;
    const midZ = a.midpoint.z;
    const ax = a.axisX;
    const az = a.axisZ;
    const playerYaw = Math.atan2(ax, az);
    const npcYaw = Math.atan2(-ax, -az);

    let halfSep = 1.3;
    let pose: GoatPose = 'headbutt_windup';
    let phase = 0;
    let result: SocialInteractionResult = { active: true, playerPose: pose };

    if (a.timer < 0.45) {
      // Phase 1: Windup — both face each other ~2.6m apart, rear up & paw!
      halfSep = 1.3;
      pose = 'headbutt_windup';
      phase = a.timer / 0.45;
    } else if (a.timer < 0.8) {
      // Phase 2: Charge — rush head-first straight toward each other!
      const p = (a.timer - 0.45) / 0.35;
      halfSep = THREE.MathUtils.lerp(1.3, 0.46, p * p);
      pose = 'headbutt_charge';
      phase = p;
    } else if (a.timer < 1.25) {
      // IMPACT at 0.80s!
      if (!a.impactDone) {
        a.impactDone = true;
        this.sound.play('headbutt');
        const impactPos = new THREE.Vector3(
          midX,
          this.terrain.getHeightAt(midX, midZ) + 0.95,
          midZ,
        );
        this.particles.emitImpact(impactPos);
        result.cameraShake = 0.7;
        result.headbuttWon = true;
        result.toast = 'CLACK! Dominant head-butt!';
        result.knockback = new THREE.Vector3(-ax * 8.5, 2.2, -az * 8.5);
        npc.velocity.set(ax * 7.8, 0, az * 7.8);
      }

      // Phase 3: Recoil bounce
      const p = (a.timer - 0.8) / 0.45;
      halfSep = THREE.MathUtils.lerp(0.46, 1.48, 1 - Math.pow(1 - p, 2));
      pose = 'headbutt_recoil';
      phase = p;
    } else {
      // Choreography complete
      npc.cooldown = HEADBUTT_COOLDOWN;
      npc.pose = 'headbutt_recoil';
      const finalKnock = !a.impactDone ? new THREE.Vector3(-ax * 8.5, 2.2, -az * 8.5) : undefined;
      this.active = null;
      return {
        active: false,
        playerPose: null,
        knockback: finalKnock,
      };
    }

    const px = midX - ax * halfSep;
    const pz = midZ - az * halfSep;
    const py = this.terrain.getHeightAt(px, pz);

    const nx = midX + ax * halfSep;
    const nz = midZ + az * halfSep;
    const ny = this.terrain.getHeightAt(nx, nz);

    npc.position.set(nx, ny, nz);
    this.resolveGoatObstacle(npc);
    npc.yaw = npcYaw;
    npc.pose = pose;
    this.alignGoatMesh(npc, dt);
    npc.rig.updateAnimation(pose, dt, 1.0, phase);

    result.playerPose = pose;
    result.playerPositionOverride = new THREE.Vector3(px, py, pz);
    result.playerYawOverride = playerYaw;
    return result;
  }

  private updateMateChoreography(dt: number): SocialInteractionResult {
    const a = this.active!;
    const npc = a.npc;
    a.timer += dt;
    a.heartTimer -= dt;

    const midX = a.midpoint.x;
    const midZ = a.midpoint.z;
    const ax = a.axisX;
    const az = a.axisZ;

    let toast: string | undefined = a.pendingToast;
    a.pendingToast = undefined;

    if (a.timer < 1.4) {
      // Phase 1: Kiss — snout-to-snout (~1.05m apart), gentle lean in
      const halfSep = 0.525;
      const px = midX - ax * halfSep;
      const pz = midZ - az * halfSep;
      const py = this.terrain.getHeightAt(px, pz);

      const nx = midX + ax * halfSep;
      const nz = midZ + az * halfSep;
      const ny = this.terrain.getHeightAt(nx, nz);

      npc.position.set(nx, ny, nz);
      this.resolveGoatObstacle(npc);
      npc.yaw = Math.atan2(-ax, -az);
      npc.pose = 'kiss';
      this.alignGoatMesh(npc, dt);
      npc.rig.updateAnimation('kiss', dt, 0.2, a.timer / 1.4);

      if (a.heartTimer <= 0) {
        a.heartTimer = 0.42;
        this.particles.emitHearts(
          new THREE.Vector3(midX, this.terrain.getHeightAt(midX, midZ) + 1.05, midZ),
          2,
        );
      }

      return {
        active: true,
        playerPose: 'kiss',
        playerPositionOverride: new THREE.Vector3(px, py, pz),
        playerYawOverride: Math.atan2(ax, az),
        toast,
      };
    }

    if (a.timer < 3.2) {
      // Phase 2: Gentle Hump — male hops smoothly behind female, matching her yaw
      if (!a.humpStarted) {
        a.humpStarted = true;
        this.sound.play('hump');
      }

      const humpElapsed = a.timer - 1.4;
      const humpT = humpElapsed / 1.8; // 0..1 across 4 gentle rhythmic bounces
      const femaleForwardX = ax;
      const femaleForwardZ = az;
      const femaleYaw = Math.atan2(femaleForwardX, femaleForwardZ);

      const fx = midX + femaleForwardX * 0.35;
      const fz = midZ + femaleForwardZ * 0.35;
      const fy = this.terrain.getHeightAt(fx, fz);

      npc.position.set(fx, fy, fz);
      this.resolveGoatObstacle(npc);
      npc.yaw = femaleYaw;
      npc.pose = 'idle';
      this.alignGoatMesh(npc, dt);
      npc.rig.updateAnimation('idle', dt, 0.1, humpT);

      // Male target spot behind female: female.pos - femaleForward * 0.74
      const targetPx = fx - femaleForwardX * 0.74;
      const targetPz = fz - femaleForwardZ * 0.74;
      const hopBlend = Math.min(1, humpElapsed / 0.25);
      const startPx = midX - ax * 0.525;
      const startPz = midZ - az * 0.525;
      const px = THREE.MathUtils.lerp(startPx, targetPx, hopBlend);
      const pz = THREE.MathUtils.lerp(startPz, targetPz, hopBlend);
      const hopArc = hopBlend < 1 ? Math.sin(hopBlend * Math.PI) * 0.35 : 0;
      const py = this.terrain.getHeightAt(px, pz) + hopArc;

      if (a.heartTimer <= 0) {
        a.heartTimer = 0.4;
        this.particles.emitHearts(new THREE.Vector3(fx, fy + 1.25, fz), 2);
      }

      return {
        active: true,
        playerPose: 'hump',
        playerPositionOverride: new THREE.Vector3(px, py, pz),
        playerYawOverride: femaleYaw,
        toast,
      };
    }

    // Phase 3: Baby Kid Born!
    const fx = npc.position.x;
    const fz = npc.position.z;
    const fy = npc.position.y;
    const birthCenter = new THREE.Vector3(fx, fy + 1.2, fz);

    this.sound.play('kid_born');
    this.particles.emitHearts(birthCenter, 12);

    if (this.kidCount < MAX_KIDS) {
      const sideX = Math.cos(npc.yaw);
      const sideZ = -Math.sin(npc.yaw);
      const kidX = fx + sideX * 0.95;
      const kidZ = fz + sideZ * 0.95;
      this.spawnGoat('kid', kidX, kidZ, npc.id, npc.isCliffPerch, npc.yaw);
      this.kidCount++;
    }

    npc.cooldown = MATE_COOLDOWN;
    npc.pose = 'idle';
    this.active = null;

    return {
      active: false,
      playerPose: null,
      kidBorn: true,
      toast: '♥ A baby mountain goat was born!',
    };
  }

  getMinimapBlips(): MinimapBlip[] {
    return this.goats.map((g) => ({
      x: g.position.x,
      z: g.position.z,
      kind:
        g.variant === 'male'
          ? 'goat_male'
          : g.variant === 'female'
            ? 'goat_female'
            : 'goat_kid',
    }));
  }

  public getFemaleTargets(): Array<{
    id: string;
    x: number;
    y: number;
    z: number;
    cooldown: number;
  }> {
    return this.goats
      .filter((g) => g.variant === 'female')
      .map((g) => ({
        id: g.id,
        x: g.position.x,
        y: g.position.y,
        z: g.position.z,
        cooldown: g.cooldown,
      }));
  }

  public triggerRivalMate(femaleId: string): boolean {
    const female = this.goats.find((g) => g.id === femaleId && g.variant === 'female');
    if (!female || female.cooldown > 0) return false;
    if (this.active && this.active.npc === female) return false;

    female.cooldown = MATE_COOLDOWN;
    const birthCenter = new THREE.Vector3(female.position.x, female.position.y + 1.2, female.position.z);
    this.particles.emitHearts(birthCenter, 12);

    const distToPlayer = Math.hypot(
      female.position.x - this.lastPlayerPos.x,
      female.position.z - this.lastPlayerPos.z,
    );
    if (distToPlayer < 40) {
      this.sound.play('kid_born', Math.max(0.18, (1 - distToPlayer / 40) * 0.65));
    }

    if (this.kidCount < MAX_KIDS) {
      const sideX = Math.cos(female.yaw);
      const sideZ = -Math.sin(female.yaw);
      const kidX = female.position.x + sideX * 0.95;
      const kidZ = female.position.z + sideZ * 0.95;
      this.spawnGoat('golden_kid', kidX, kidZ, female.id, female.isCliffPerch, female.yaw);
      this.kidCount++;
    }

    return true;
  }

  getEntitiesInfo(): Array<{
    id: string;
    variant: GoatVariant;
    x: number;
    y: number;
    z: number;
    cooldown: number;
  }> {
    return this.goats.map((g) => ({
      id: g.id,
      variant: g.variant,
      x: g.position.x,
      y: g.position.y,
      z: g.position.z,
      cooldown: g.cooldown,
    }));
  }

  findNearestByGender(
    pos: THREE.Vector3,
    variant: 'male' | 'female',
  ): { x: number; z: number; yaw: number } | null {
    let best: NpcGoat | null = null;
    let bestDist = Infinity;
    for (const g of this.goats) {
      if (g.variant !== variant) continue;
      const d = Math.hypot(g.position.x - pos.x, g.position.z - pos.z);
      if (d < bestDist) {
        bestDist = d;
        best = g;
      }
    }
    if (!best) return null;
    return { x: best.position.x, z: best.position.z, yaw: best.yaw };
  }

  getActiveInteractionPhase(): {
    type: 'headbutt' | 'mate' | null;
    timer: number;
    subphase: string;
  } {
    if (!this.active) {
      return { type: null, timer: 0, subphase: 'none' };
    }
    if (this.active.type === 'headbutt') {
      const t = this.active.timer;
      const subphase = t < 0.45 ? 'windup' : t < 0.8 ? 'charge' : 'recoil';
      return { type: 'headbutt', timer: t, subphase };
    }
    const t = this.active.timer;
    const subphase = t < 1.4 ? 'kiss' : 'hump';
    return { type: 'mate', timer: t, subphase };
  }

  setWorld(terrain: TerrainQuery, obstacles?: ObstacleQuery): void {
    this.terrain = terrain;
    this.obstacles = obstacles;
  }

  reset(): void {
    this.active = null;
    this.respawnTimers = [];
    this.threats = [];
    this.npcBleatCooldown = 0;
    for (const g of this.goats) {
      this.scene.remove(g.rig.group);
    }
    this.goats = [];
    this.kidCount = 0;
    this.spawnInitialHerd();
  }
}
