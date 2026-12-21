import * as THREE from 'three';
import type {
  CrowPlayerOverride,
  GoatPose,
  GoatRig,
  ObstacleQuery,
  ParticleSystem,
  PlayerState,
  SocialInteractionResult,
  SoundSystem,
  TerrainQuery,
} from '../types';

const WALK_SPEED = 7.8;
const SPRINT_SPEED = 13.2;
const MINERAL_RUSH_MULT = 1.28;
const GRAVITY = 28.0;
const JUMP_SPEED = 10.6;
const CLIFF_JUMP_SPEED = 11.2;
const CLIFF_JUMP_PUSH = 4.5;
const COYOTE_TIME = 0.12;
const JUMP_BUFFER_TIME = 0.12;

const PLAYER_OBSTACLE_RADIUS = 0.64;
const PLAYER_OBSTACLE_HEIGHT = 1.35;

const MAX_GROUND_TILT_RAD = 1.22; // ~70° max visual alignment tilt
const HOOF_HALF_LEN = 0.42;
const HOOF_HALF_WID = 0.18;
const HOOF_SAMPLE_POINTS: ReadonlyArray<readonly [number, number]> = [
  [HOOF_HALF_WID, HOOF_HALF_LEN],
  [-HOOF_HALF_WID, HOOF_HALF_LEN],
  [HOOF_HALF_WID, -HOOF_HALF_LEN],
  [-HOOF_HALF_WID, -HOOF_HALF_LEN],
  [0, 0],
];
// Slope normal thresholds
const STEEP_BADGE_NORMAL_Y = 0.615; // > ~52° -> isOnSteepCliff()
const CLIFF_GRIP_NORMAL_Y = 0.55;   // > ~56.6° -> Cliff-Grip Climbing engaged
const MAX_CLIMB_NORMAL_Y = 0.075;   // > ~85.7° -> blocked overhang edge

const PREVENT_DEFAULT_CODES = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

function normalizeAngleDiff(a: number, b: number): number {
  let diff = a - b;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class PlayerController {
  readonly state: PlayerState;
  readonly rig: GoatRig;

  private terrain: TerrainQuery;
  private readonly sound: SoundSystem;
  private readonly particles: ParticleSystem;
  private obstacles?: ObstacleQuery;
  private readonly tempPushNormal = new THREE.Vector3();

  private readonly keys = new Set<string>();
  private interactQueued = false;
  private jumpBufferTimer = 0;
  private coyoteTimer = 0;
  private hitFlashTimer = 0;
  private dustTimer = 0;
  private rushSparkleTimer = 0;
  private socialPhase = 0;

  private currentNormal = new THREE.Vector3(0, 1, 0);
  private smoothSlopeDeg = 0;
  private lastDamageSource = 'Predator';

  // Crow mesmerization / cliff fall state
  private crowFallTimer = 0;
  private crowFallStartY = 0;
  private crowTumbleRoll = 0;
  private crowTumblePitch = 0;
  private diedFromCrows = false;
  private readonly tumbleEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  // Visual orthonormal 4-foot terrain alignment scratch objects
  private readonly tempNormal = new THREE.Vector3();
  private readonly tempVec = new THREE.Vector3();
  private readonly fwdHoriz = new THREE.Vector3();
  private readonly leftHoriz = new THREE.Vector3();
  private readonly vFwd = new THREE.Vector3();
  private readonly vLeft = new THREE.Vector3();
  private readonly fitNormal = new THREE.Vector3();
  private readonly clampedUp = new THREE.Vector3();
  private readonly fwdProj = new THREE.Vector3();
  private readonly leftProj = new THREE.Vector3();
  private readonly hoofOffset = new THREE.Vector3();
  private readonly basisMatrix = new THREE.Matrix4();
  private readonly targetQuat = new THREE.Quaternion();

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onBlur: () => void;

  constructor(
    terrain: TerrainQuery,
    sound: SoundSystem,
    particles: ParticleSystem,
    rig: GoatRig,
    obstacles?: ObstacleQuery,
  ) {
    this.terrain = terrain;
    this.sound = sound;
    this.particles = particles;
    this.rig = rig;
    this.obstacles = obstacles;

    const sx = terrain.spawnPoint.x;
    const sz = terrain.spawnPoint.z;
    const sy = terrain.getHeightAt(sx, sz);

    this.state = {
      position: new THREE.Vector3(sx, sy, sz),
      velocity: new THREE.Vector3(),
      yaw: 0,
      grounded: true,
      isRunning: false,
      health: 100,
      maxHealth: 100,
      hunger: 100,
      maxHunger: 100,
      salt: 88,
      maxSalt: 100,
      water: 100,
      maxWater: 100,
      saltThirst: 0,
      stamina: 100,
      maxStamina: 100,
      mineralRushTimer: 0,
      actionState: 'idle',
      actionTimer: 0,
      invulnTimer: 0,
      grassEaten: 0,
      saltLicked: 0,
      waterDrunk: 0,
      headbuttsWon: 0,
      kidsBorn: 0,
      survivalTime: 0,
    };

    this.onKeyDown = (e: KeyboardEvent) => {
      if (PREVENT_DEFAULT_CODES.has(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat) {
        if (e.code === 'KeyE') {
          this.interactQueued = true;
        }
        if (e.code === 'Space') {
          this.jumpBufferTimer = JUMP_BUFFER_TIME;
        }
      }
      this.keys.add(e.code);
    };

    this.onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };

    this.onBlur = () => {
      this.keys.clear();
      this.interactQueued = false;
      this.jumpBufferTimer = 0;
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    this.syncRigTransform(0.016, true);
  }

  setWorld(terrain: TerrainQuery, obstacles?: ObstacleQuery): void {
    this.terrain = terrain;
    this.obstacles = obstacles;
  }

  reset(): void {
    const sx = this.terrain.spawnPoint.x;
    const sz = this.terrain.spawnPoint.z;
    const sy = this.terrain.getHeightAt(sx, sz);

    this.state.position.set(sx, sy, sz);
    this.state.velocity.set(0, 0, 0);
    this.state.yaw = 0;
    this.state.grounded = true;
    this.state.isRunning = false;
    this.state.health = this.state.maxHealth;
    this.state.hunger = this.state.maxHunger;
    this.state.salt = 88;
    this.state.water = this.state.maxWater;
    this.state.saltThirst = 0;
    this.state.stamina = this.state.maxStamina;
    this.state.mineralRushTimer = 0;
    this.state.actionState = 'idle';
    this.state.actionTimer = 0;
    this.state.invulnTimer = 0;
    this.state.grassEaten = 0;
    this.state.saltLicked = 0;
    this.state.waterDrunk = 0;
    this.state.headbuttsWon = 0;
    this.state.kidsBorn = 0;
    this.state.survivalTime = 0;

    this.interactQueued = false;
    this.jumpBufferTimer = 0;
    this.coyoteTimer = COYOTE_TIME;
    this.hitFlashTimer = 0;
    this.dustTimer = 0;
    this.rushSparkleTimer = 0;
    this.socialPhase = 0;
    this.lastDamageSource = 'Predator';
    this.crowFallTimer = 0;
    this.crowFallStartY = 0;
    this.crowTumbleRoll = 0;
    this.crowTumblePitch = 0;
    this.diedFromCrows = false;

    this.terrain.getNormalAt(sx, sz, this.currentNormal);
    this.smoothSlopeDeg =
      Math.acos(Math.min(1, Math.max(-1, this.currentNormal.y))) * (180 / Math.PI);

    this.rig.setHitFlash(false);
    this.rig.setTongueOut(0);
    this.syncRigTransform(0.016, true);
  }

  consumeInteractPressed(): boolean {
    if (this.interactQueued) {
      this.interactQueued = false;
      return true;
    }
    return false;
  }

  isInteractHeld(): boolean {
    return this.keys.has('KeyE');
  }

  startAction(kind: 'eat' | 'lick' | 'drink', duration: number): void {
    if (
      this.state.actionState === 'dead' ||
      this.state.actionState === 'mesmerized' ||
      this.state.actionState === 'crow_fall' ||
      this.state.actionState === 'crow_eaten'
    ) {
      return;
    }
    this.state.actionState = kind;
    this.state.actionTimer = Math.max(0.1, duration);
    this.state.velocity.x *= 0.25;
    this.state.velocity.z *= 0.25;
    this.state.isRunning = false;

    if (kind === 'lick') {
      this.rig.setTongueOut(0.85);
    } else {
      this.rig.setTongueOut(0);
    }
  }

  addSaltThirst(amount: number): void {
    this.state.saltThirst = Math.min(100, this.state.saltThirst + amount);
  }

  drinkWater(waterGain: number, saltFlush: number): void {
    this.state.water = Math.min(this.state.maxWater, this.state.water + waterGain);
    this.state.saltThirst = Math.max(0, this.state.saltThirst - saltFlush);
    this.state.stamina = Math.min(this.state.maxStamina, this.state.stamina + 15);
    this.state.waterDrunk += 1;
  }

  getWaterDrainRate(): number {
    const rushing = this.state.mineralRushTimer > 0;
    const sprinting =
      this.state.isRunning &&
      (this.keys.has('KeyW') ||
        this.keys.has('KeyA') ||
        this.keys.has('KeyS') ||
        this.keys.has('KeyD'));
    return this.computeWaterDrainRate(sprinting, rushing);
  }

  private computeWaterDrainRate(activelySprinting: boolean, rushing: boolean): number {
    const base = 1.05 + (activelySprinting ? 0.35 : 0);
    const saltExtra = (this.state.saltThirst / 100) * 3.6 + (rushing ? 0.95 : 0);
    return base + saltExtra;
  }

  applyDamage(amount: number, knockbackDir: THREE.Vector3, sourceLabel: string): boolean {
    if (
      this.state.actionState === 'dead' ||
      this.state.actionState === 'crow_fall' ||
      this.state.actionState === 'crow_eaten'
    ) {
      return false;
    }
    if (amount <= 0) return false;
    if (this.state.invulnTimer > 0) return false;

    this.state.health = Math.max(0, this.state.health - amount);
    this.state.invulnTimer = 1.1;
    this.hitFlashTimer = 0.28;
    this.lastDamageSource = sourceLabel;
    this.rig.setHitFlash(true);
    this.rig.setTongueOut(0);

    // Knockback impulse
    this.tempVec.copy(knockbackDir);
    if (this.tempVec.lengthSq() > 1e-6) {
      this.tempVec.y = 0;
      if (this.tempVec.lengthSq() > 1e-6) {
        this.tempVec.normalize();
      }
    }
    this.state.velocity.x = this.tempVec.x * 8.5;
    this.state.velocity.z = this.tempVec.z * 8.5;
    this.state.velocity.y = Math.max(this.state.velocity.y, 4.8);
    this.state.grounded = false;

    // Cancel any active eat/lick/social action cleanly
    this.state.actionState = 'hurt';
    this.state.actionTimer = 0.42;

    this.sound.play('hurt');
    this.particles.emitHit(
      this.tempVec.set(this.state.position.x, this.state.position.y + 0.9, this.state.position.z),
    );

    if (this.state.health <= 0) {
      this.state.actionState = 'dead';
      this.state.actionTimer = 0;
      this.state.isRunning = false;
      this.sound.play('gameover');
    }

    return true;
  }

  teleportTo(x: number, z: number, yaw?: number): void {
    const maxR = this.terrain.worldRadius - 1.5;
    const dist = Math.hypot(x, z);
    const clampedX = dist > maxR ? (x / dist) * maxR : x;
    const clampedZ = dist > maxR ? (z / dist) * maxR : z;
    const y = this.terrain.getHeightAt(clampedX, clampedZ);

    this.state.position.set(clampedX, y, clampedZ);
    if (this.obstacles?.resolveHorizontal(this.state.position, PLAYER_OBSTACLE_RADIUS, PLAYER_OBSTACLE_HEIGHT)) {
      const r2 = Math.hypot(this.state.position.x, this.state.position.z);
      if (r2 > maxR) {
        const s = maxR / r2;
        this.state.position.x *= s;
        this.state.position.z *= s;
      }
      this.state.position.y = this.terrain.getHeightAt(this.state.position.x, this.state.position.z);
    }
    this.state.velocity.set(0, 0, 0);
    this.state.grounded = true;
    this.crowFallTimer = 0;
    this.crowFallStartY = 0;
    this.crowTumbleRoll = 0;
    this.crowTumblePitch = 0;
    this.diedFromCrows = false;
    if (yaw !== undefined) {
      this.state.yaw = yaw;
    }
    this.terrain.getNormalAt(this.state.position.x, this.state.position.z, this.currentNormal);
    this.smoothSlopeDeg =
      Math.acos(Math.min(1, Math.max(-1, this.currentNormal.y))) * (180 / Math.PI);
    this.syncRigTransform(0.016, true);
  }

  isIdling(): boolean {
    if (!this.state.grounded) return false;
    if (this.state.actionState !== 'idle') return false;
    if (this.jumpBufferTimer > 0) return false;
    if (
      this.keys.has('KeyW') ||
      this.keys.has('KeyA') ||
      this.keys.has('KeyS') ||
      this.keys.has('KeyD') ||
      this.keys.has('ArrowUp') ||
      this.keys.has('ArrowDown') ||
      this.keys.has('Space')
    ) {
      return false;
    }
    return Math.hypot(this.state.velocity.x, this.state.velocity.z) < 0.35;
  }

  isOnSteepCliff(): boolean {
    return this.state.grounded && this.currentNormal.y < STEEP_BADGE_NORMAL_Y;
  }

  getCurrentSlopeDeg(): number {
    return this.smoothSlopeDeg;
  }

  update(
    dt: number,
    cameraYaw: number,
    socialOverride: SocialInteractionResult | null,
    crowOverride?: CrowPlayerOverride | null,
  ): {
    consumedInteract: boolean;
    justDied: boolean;
    causeOfDeath: string | null;
    justCrashedFromCrowFall?: boolean;
  } {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const wasDead = this.state.actionState === 'dead';
    let causeOfDeath: string | null = null;
    let consumedInteract = false;

    if (wasDead) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - safeDt);
      this.rig.setHitFlash(this.hitFlashTimer > 0);
      this.rig.updateAnimation(this.diedFromCrows ? 'fallen' : 'hurt', safeDt, 0);
      this.syncRigTransform(safeDt);
      return { consumedInteract: false, justDied: false, causeOfDeath: null };
    }

    // Timers
    this.state.survivalTime += safeDt;
    this.state.invulnTimer = Math.max(0, this.state.invulnTimer - safeDt);
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - safeDt);

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - safeDt);
      this.rig.setHitFlash(this.hitFlashTimer > 0);
    }

    if (this.state.mineralRushTimer > 0) {
      this.state.mineralRushTimer = Math.max(0, this.state.mineralRushTimer - safeDt);
      this.rushSparkleTimer -= safeDt;
      if (this.rushSparkleTimer <= 0) {
        this.rushSparkleTimer = 0.24;
        this.particles.emitSalt(
          this.tempVec.set(
            this.state.position.x,
            this.state.position.y + 0.75,
            this.state.position.z,
          ),
        );
      }
    }

    const rushing = this.state.mineralRushTimer > 0;

    // Sample terrain normal under current position
    this.terrain.getNormalAt(this.state.position.x, this.state.position.z, this.currentNormal);
    const rawSlopeDeg =
      Math.acos(Math.min(1, Math.max(-1, this.currentNormal.y))) * (180 / Math.PI);
    this.smoothSlopeDeg += (rawSlopeDeg - this.smoothSlopeDeg) * (1 - Math.exp(-10 * safeDt));

    // Handle active crow hazard overrides (feasting / falling / mesmerized)
    if (crowOverride?.phase === 'feasting' || this.state.actionState === 'crow_eaten') {
      this.interactQueued = false;
      this.jumpBufferTimer = 0;
      this.state.isRunning = false;
      this.state.velocity.set(0, 0, 0);
      const groundY = this.terrain.getHeightAt(this.state.position.x, this.state.position.z);
      this.state.position.y = groundY;
      this.state.grounded = true;
      this.state.actionState = 'crow_eaten';
      this.rig.setTongueOut(0);
      this.rig.updateAnimation('fallen', safeDt, 1);
      this.syncRigTransform(safeDt);

      this.state.health = Math.max(0, this.state.health - 32 * safeDt);
      this.lastDamageSource = 'Mesmerized by crows — fell from a cliff and eaten!';
      this.diedFromCrows = true;

      const justDied = this.checkStarvationDeath();
      if (justDied) causeOfDeath = this.lastDamageSource;
      return { consumedInteract: false, justDied, causeOfDeath };
    } else if (crowOverride?.phase === 'falling') {
      this.interactQueued = false;
      this.jumpBufferTimer = 0;
      this.state.isRunning = false;
      this.rig.setTongueOut(0);

      if (this.state.actionState !== 'crow_fall') {
        let dirX = 0;
        let dirZ = 0;
        if (crowOverride.fallLaunchDir) {
          dirX = crowOverride.fallLaunchDir.x;
          dirZ = crowOverride.fallLaunchDir.z;
        } else {
          dirX = this.currentNormal.x;
          dirZ = this.currentNormal.z;
        }
        const dirLen = Math.hypot(dirX, dirZ);
        if (dirLen > 1e-4) {
          dirX /= dirLen;
          dirZ /= dirLen;
        } else {
          dirX = 0;
          dirZ = 1;
        }

        this.state.velocity.x = dirX * 6.2;
        this.state.velocity.z = dirZ * 6.2;
        this.state.velocity.y = 3.0;
        this.state.grounded = false;
        this.state.actionState = 'crow_fall';
        this.crowFallTimer = 0;
        this.crowFallStartY = this.state.position.y;
        this.crowTumbleRoll = 0;
        this.crowTumblePitch = 0;
        this.sound.play('bleat');
      }

      // Ballistic gravity with NO cliff-grip
      this.crowFallTimer += safeDt;
      this.state.velocity.y -= GRAVITY * safeDt;
      let nextX = this.state.position.x + this.state.velocity.x * safeDt;
      let nextZ = this.state.position.z + this.state.velocity.z * safeDt;
      const maxR = this.terrain.worldRadius - 1.5;
      const nextDist = Math.hypot(nextX, nextZ);
      if (nextDist > maxR) {
        const scale = maxR / nextDist;
        nextX *= scale;
        nextZ *= scale;
      }
      this.state.position.x = nextX;
      this.state.position.z = nextZ;
      this.state.position.y += this.state.velocity.y * safeDt;
      this.resolveObstacles(true);

      const groundY = this.terrain.getHeightAt(this.state.position.x, this.state.position.z);
      if (this.state.position.y <= groundY) {
        this.terrain.getNormalAt(this.state.position.x, this.state.position.z, this.currentNormal);
        const crashLanding =
          (this.currentNormal.y > 0.78 &&
            (this.crowFallStartY - this.state.position.y > 2.0 || this.crowFallTimer > 0.45)) ||
          this.crowFallTimer >= 3.8;

        if (crashLanding) {
          this.state.position.y = groundY;
          this.state.velocity.set(0, 0, 0);
          this.state.grounded = true;
          this.state.actionState = 'crow_eaten';
          this.state.health = Math.max(25, Math.min(this.state.health, 90) - 35);
          this.lastDamageSource = 'Mesmerized by crows — fell from a cliff and eaten!';
          this.diedFromCrows = true;
          this.sound.play('land');
          this.sound.play('hurt');
          this.particles.emitDust(
            this.tempVec.set(this.state.position.x, this.state.position.y + 0.1, this.state.position.z),
          );
          this.particles.emitHit(
            this.tempVec.set(this.state.position.x, this.state.position.y + 0.85, this.state.position.z),
          );
          this.rig.updateAnimation('fallen', safeDt, 0);
          this.syncRigTransform(safeDt, true);
          return {
            consumedInteract: false,
            justDied: false,
            causeOfDeath: null,
            justCrashedFromCrowFall: true,
          };
        }

        // Bounce and tumble downhill along slope normal
        this.state.velocity.x = this.currentNormal.x * 6.5;
        this.state.velocity.z = this.currentNormal.z * 6.5;
        this.state.velocity.y = 2.6;
        this.state.position.y = groundY + 0.08;
        this.particles.emitDust(
          this.tempVec.set(this.state.position.x, groundY + 0.1, this.state.position.z),
        );
      }

      this.crowTumbleRoll += 4.6 * safeDt;
      this.crowTumblePitch += 5.4 * safeDt;
      this.rig.updateAnimation('fall', safeDt, 1);
      this.tumbleEuler.set(this.crowTumblePitch, this.state.yaw, this.crowTumbleRoll, 'YXZ');
      this.rig.group.quaternion.setFromEuler(this.tumbleEuler);
      this.rig.group.position.copy(this.state.position);
      return { consumedInteract: false, justDied: false, causeOfDeath: null };
    } else if (crowOverride?.phase === 'mesmerized') {
      this.interactQueued = false;
      this.jumpBufferTimer = 0;
      this.state.isRunning = false;
      const damp = Math.exp(-14 * safeDt);
      this.state.velocity.x *= damp;
      this.state.velocity.z *= damp;
      const groundY = this.terrain.getHeightAt(this.state.position.x, this.state.position.z);
      this.state.position.y = groundY;
      this.state.velocity.y = 0;
      this.state.grounded = true;
      this.state.actionState = 'mesmerized';
      this.rig.setTongueOut(0);

      const lead = crowOverride.leadCrowPos;
      const crowAzimuth =
        Math.atan2(lead.x - this.state.position.x, lead.z - this.state.position.z) - this.state.yaw;
      this.rig.updateAnimation('mesmerized', safeDt, crowOverride.mesmerizeProgress, crowAzimuth);
      this.syncRigTransform(safeDt);
      return { consumedInteract: false, justDied: false, causeOfDeath: null };
    } else if (this.state.actionState === 'mesmerized') {
      this.state.actionState = 'idle';
    }

    // Handle active social override choreography (headbutt / kiss / hump)
    if (socialOverride && socialOverride.active && this.state.actionState !== 'hurt') {
      this.socialPhase += safeDt;
      this.state.isRunning = false;
      this.state.actionState =
        socialOverride.playerPose === 'kiss' || socialOverride.playerPose === 'hump'
          ? 'mate'
          : 'headbutt';

      if (socialOverride.playerPositionOverride) {
        this.state.position.copy(socialOverride.playerPositionOverride);
        this.resolveObstacles(false);
        const groundY = this.terrain.getHeightAt(this.state.position.x, this.state.position.z);
        if (this.state.position.y < groundY) {
          this.state.position.y = groundY;
        }
        this.state.grounded = true;
      }
      if (socialOverride.playerYawOverride !== undefined) {
        this.state.yaw = socialOverride.playerYawOverride;
      }
      if (socialOverride.knockback) {
        this.state.velocity.add(socialOverride.knockback);
      }

      // Tick gentle survival drain during social animations
      this.tickSurvival(safeDt, false, rushing);
      if (this.state.health <= 0) {
        this.state.actionState = 'dead';
        this.sound.play('gameover');
        causeOfDeath = this.lastDamageSource;
      }

      const pose: GoatPose = socialOverride.playerPose ?? 'idle';
      this.rig.setTongueOut(0);
      this.rig.updateAnimation(pose, safeDt, 1.0, this.socialPhase);
      this.syncRigTransform(safeDt);

      return {
        consumedInteract: false,
        justDied: this.state.actionState === 'dead',
        causeOfDeath,
      };
    } else if (this.state.actionState === 'headbutt' || this.state.actionState === 'mate') {
      this.state.actionState = 'idle';
      this.socialPhase = 0;
    }

    // Hurt flinch recovery
    if (this.state.actionState === 'hurt') {
      this.state.actionTimer -= safeDt;
      this.applyAirOrGroundGravity(safeDt);
      if (this.state.actionTimer <= 0) {
        this.state.actionState = this.state.grounded ? 'idle' : 'jump';
      }
      this.tickSurvival(safeDt, false, rushing);
      this.rig.updateAnimation('hurt', safeDt, 0.5);
      this.syncRigTransform(safeDt);
      const justDied = this.checkStarvationDeath();
      if (justDied) causeOfDeath = this.lastDamageSource;
      return { consumedInteract: false, justDied, causeOfDeath };
    }

    // Compute camera-relative input direction (matching CameraRig forward = (sin(yaw), 0, cos(yaw)))
    let inputForward = 0;
    let inputRight = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inputForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inputForward -= 1;
    if (this.keys.has('KeyD')) inputRight += 1;
    if (this.keys.has('KeyA')) inputRight -= 1;

    const hasInput = inputForward !== 0 || inputRight !== 0;

    // Allow players to cancel eat/lick/drink early by moving or jumping
    if (
      this.state.actionState === 'eat' ||
      this.state.actionState === 'lick' ||
      this.state.actionState === 'drink'
    ) {
      this.state.actionTimer -= safeDt;
      if (hasInput || this.jumpBufferTimer > 0 || this.state.actionTimer <= 0) {
        this.rig.setTongueOut(0);
        this.state.actionState = 'idle';
        this.state.actionTimer = 0;
      } else {
        this.state.isRunning = false;
        this.state.velocity.x *= Math.exp(-12 * safeDt);
        this.state.velocity.z *= Math.exp(-12 * safeDt);
        const groundY = this.terrain.getHeightAt(this.state.position.x, this.state.position.z);
        this.state.position.y = groundY;
        this.state.velocity.y = 0;
        this.state.grounded = true;

        this.tickSurvival(safeDt, false, rushing);
        const pose: GoatPose = this.state.actionState;
        if (pose === 'lick') {
          this.rig.setTongueOut(0.9);
        }
        this.rig.updateAnimation(pose, safeDt, 0);
        this.syncRigTransform(safeDt);

        const justDied = this.checkStarvationDeath();
        if (justDied) causeOfDeath = this.lastDamageSource;
        return { consumedInteract: false, justDied, causeOfDeath };
      }
    }

    // Consume interact edge press if we are free to interact
    if (this.interactQueued) {
      consumedInteract = true;
      this.interactQueued = false;
    }

    // Forward/Right vectors in world XZ matching +Z forward convention
    const fwdX = Math.sin(cameraYaw);
    const fwdZ = Math.cos(cameraYaw);
    // right = forward × up = (-cos, 0, sin)
    const rightX = -Math.cos(cameraYaw);
    const rightZ = Math.sin(cameraYaw);

    let moveX = fwdX * inputForward + rightX * inputRight;
    let moveZ = fwdZ * inputForward + rightZ * inputRight;
    const moveLen = Math.hypot(moveX, moveZ);
    if (moveLen > 1e-4) {
      moveX /= moveLen;
      moveZ /= moveLen;
    }

    // Sprint & stamina handling
    const shiftHeld = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const wantSprint = shiftHeld && hasInput && this.state.stamina > (this.state.isRunning ? 1.5 : 8);
    this.state.isRunning = wantSprint;

    const onCliffGrip = this.state.grounded && this.currentNormal.y < CLIFF_GRIP_NORMAL_Y;
    const rushMult = rushing ? MINERAL_RUSH_MULT : 1.0;
    const baseSpeed = (this.state.isRunning ? SPRINT_SPEED : WALK_SPEED) * rushMult;

    // Horizontal velocity target
    let targetVx = moveX * baseSpeed;
    let targetVz = moveZ * baseSpeed;

    // Cliff-Grip horizontal scaling on steep rock walls (> 56°)
    if (onCliffGrip && moveLen > 0) {
      const horizScale = Math.max(0.22, this.currentNormal.y);
      targetVx *= horizScale;
      targetVz *= horizScale;
    }

    const accel = this.state.grounded ? (hasInput ? 16 : 14) : 5.5;
    const blend = 1 - Math.exp(-accel * safeDt);
    this.state.velocity.x += (targetVx - this.state.velocity.x) * blend;
    this.state.velocity.z += (targetVz - this.state.velocity.z) * blend;

    // Smooth yaw turn toward movement direction
    if (hasInput) {
      const targetYaw = Math.atan2(moveX, moveZ);
      const diff = normalizeAngleDiff(targetYaw, this.state.yaw);
      this.state.yaw += diff * (1 - Math.exp(-12 * safeDt));
    }

    // Coyote timer
    if (this.state.grounded) {
      this.coyoteTimer = COYOTE_TIME;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - safeDt);
    }

    // Jump / Cliff Leap (coyote time + input buffer)
    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this.jumpBufferTimer = 0;
      this.coyoteTimer = 0;
      const leapingFromCliff = this.currentNormal.y < CLIFF_GRIP_NORMAL_Y;
      this.state.grounded = false;

      if (leapingFromCliff) {
        this.state.velocity.y = CLIFF_JUMP_SPEED;
        this.state.velocity.x += this.currentNormal.x * CLIFF_JUMP_PUSH;
        this.state.velocity.z += this.currentNormal.z * CLIFF_JUMP_PUSH;
        this.particles.emitDust(
          this.tempVec.set(this.state.position.x, this.state.position.y + 0.1, this.state.position.z),
        );
      } else {
        this.state.velocity.y = JUMP_SPEED;
      }
      this.sound.play('jump');
    }

    // Horizontal candidate step
    let dx = this.state.velocity.x * safeDt;
    let dz = this.state.velocity.z * safeDt;
    let nextX = this.state.position.x + dx;
    let nextZ = this.state.position.z + dz;

    // World radius boundary clamp
    const maxR = this.terrain.worldRadius - 1.5;
    const nextDist = Math.hypot(nextX, nextZ);
    if (nextDist > maxR) {
      const scale = maxR / nextDist;
      nextX *= scale;
      nextZ *= scale;
    }

    // Inspect destination slope normal to guard only extreme overhangs (> ~85.7°)
    const destNormal = this.terrain.getNormalAt(nextX, nextZ, this.tempNormal);
    if (destNormal.y < MAX_CLIMB_NORMAL_Y) {
      const curY = this.terrain.getHeightAt(this.state.position.x, this.state.position.z);
      const destY = this.terrain.getHeightAt(nextX, nextZ);
      if (destY > curY) {
        // Block climbing straight into a > 85.7° overhang wall; allow sliding tangentially or descending
        nextX = this.state.position.x;
        nextZ = this.state.position.z;
        this.state.velocity.x *= 0.25;
        this.state.velocity.z *= 0.25;
      }
    }

    // If grounded on a steep near-vertical cliff, cap actual 3D climbing speed to 4.8–6.8 m/s
    // so the goat never skyrockets vertically up 84° rock walls and feels ultra controllable.
    const nextGroundY = this.terrain.getHeightAt(nextX, nextZ);
    if (this.state.grounded && (onCliffGrip || destNormal.y < CLIFF_GRIP_NORMAL_Y)) {
      const stepDx = nextX - this.state.position.x;
      const stepDz = nextZ - this.state.position.z;
      const stepDy = nextGroundY - this.state.position.y;
      const dist3D = Math.hypot(stepDx, stepDy, stepDz);
      const maxClimbSpeed = (this.state.isRunning || rushing ? 6.8 : 5.4);
      const maxStep = maxClimbSpeed * safeDt;
      if (dist3D > maxStep && dist3D > 1e-5) {
        const s = maxStep / dist3D;
        nextX = this.state.position.x + stepDx * s;
        nextZ = this.state.position.z + stepDz * s;
      }
    }

    this.state.position.x = nextX;
    this.state.position.z = nextZ;
    this.resolveObstacles(true);

    // Vertical physics + Zero-Slip Hoof Adhesion
    const groundY = this.terrain.getHeightAt(this.state.position.x, this.state.position.z);
    const wasGrounded = this.state.grounded;

    if (this.state.grounded) {
      const drop = this.state.position.y - groundY;
      // Stick tightly to steep cliffs & rolling slopes (ZERO downward slip!)
      if (drop <= 1.25 || this.currentNormal.y < CLIFF_GRIP_NORMAL_Y) {
        this.state.position.y = groundY;
        this.state.velocity.y = 0;
        this.state.grounded = true;
      } else {
        // Walked off a sharp ridge/ledge into air
        this.state.grounded = false;
      }
    }

    if (!this.state.grounded) {
      this.state.velocity.y -= GRAVITY * safeDt;
      this.state.position.y += this.state.velocity.y * safeDt;

      if (this.state.position.y <= groundY) {
        const impactVy = Math.abs(this.state.velocity.y);
        this.state.position.y = groundY;
        this.state.velocity.y = 0;
        this.state.grounded = true;

        if (!wasGrounded && impactVy > 3.5) {
          this.sound.play('land');
          this.particles.emitDust(
            this.tempVec.set(this.state.position.x, this.state.position.y + 0.08, this.state.position.z),
          );
        }
      }
    }

    // Re-sample terrain normal after moving
    this.terrain.getNormalAt(this.state.position.x, this.state.position.z, this.currentNormal);

    // Subtle cliff dust/pebbles while moving on steep cliffs
    const horizSpeed = Math.hypot(this.state.velocity.x, this.state.velocity.z);
    const isMoving = hasInput && horizSpeed > 0.4;
    if (this.state.grounded && isMoving && this.currentNormal.y < STEEP_BADGE_NORMAL_Y) {
      this.dustTimer -= safeDt;
      if (this.dustTimer <= 0) {
        this.dustTimer = 0.22;
        this.particles.emitDust(
          this.tempVec.set(this.state.position.x, this.state.position.y + 0.08, this.state.position.z),
        );
      }
    } else if (this.state.grounded && this.state.isRunning && isMoving) {
      this.dustTimer -= safeDt;
      if (this.dustTimer <= 0) {
        this.dustTimer = 0.28;
        this.particles.emitDust(
          this.tempVec.set(this.state.position.x, this.state.position.y + 0.06, this.state.position.z),
        );
      }
    }

    // Survival meter updates
    this.tickSurvival(safeDt, this.state.isRunning && hasInput, rushing);

    // Determine action state & animation pose
    let pose: GoatPose = 'idle';
    if (!this.state.grounded) {
      this.state.actionState = 'jump';
      pose = 'jump';
    } else if (isMoving && this.state.isRunning) {
      this.state.actionState = 'run';
      pose = 'run';
    } else if (isMoving) {
      this.state.actionState = 'walk';
      pose = 'walk';
    } else {
      this.state.actionState = 'idle';
      pose = 'idle';
    }

    const speedRatio = Math.min(1.5, horizSpeed / WALK_SPEED);
    this.rig.updateAnimation(pose, safeDt, speedRatio);
    this.syncRigTransform(safeDt);

    const justDied = this.checkStarvationDeath();
    if (justDied) causeOfDeath = this.lastDamageSource;

    return { consumedInteract, justDied, causeOfDeath };
  }

  private resolveObstacles(cancelInwardVel: boolean): boolean {
    if (!this.obstacles) return false;
    const hit = this.obstacles.resolveHorizontal(
      this.state.position,
      PLAYER_OBSTACLE_RADIUS,
      PLAYER_OBSTACLE_HEIGHT,
      this.tempPushNormal,
    );
    if (!hit) return false;

    const maxR = this.terrain.worldRadius - 1.5;
    const dist = Math.hypot(this.state.position.x, this.state.position.z);
    if (dist > maxR) {
      const s = maxR / dist;
      this.state.position.x *= s;
      this.state.position.z *= s;
    }

    if (cancelInwardVel) {
      const dot =
        this.state.velocity.x * this.tempPushNormal.x +
        this.state.velocity.z * this.tempPushNormal.z;
      if (dot < 0) {
        this.state.velocity.x -= this.tempPushNormal.x * dot;
        this.state.velocity.z -= this.tempPushNormal.z * dot;
      }
    }
    return true;
  }

  private applyAirOrGroundGravity(dt: number): void {
    const nextX = this.state.position.x + this.state.velocity.x * dt;
    const nextZ = this.state.position.z + this.state.velocity.z * dt;
    const maxR = this.terrain.worldRadius - 1.5;
    const d = Math.hypot(nextX, nextZ);
    this.state.position.x = d > maxR ? (nextX / d) * maxR : nextX;
    this.state.position.z = d > maxR ? (nextZ / d) * maxR : nextZ;
    this.resolveObstacles(true);

    this.state.velocity.x *= Math.exp(-3.5 * dt);
    this.state.velocity.z *= Math.exp(-3.5 * dt);
    this.state.velocity.y -= GRAVITY * dt;
    this.state.position.y += this.state.velocity.y * dt;

    const groundY = this.terrain.getHeightAt(this.state.position.x, this.state.position.z);
    if (this.state.position.y <= groundY) {
      this.state.position.y = groundY;
      this.state.velocity.y = 0;
      this.state.grounded = true;
    }
  }

  private tickSurvival(dt: number, activelySprinting: boolean, rushing: boolean): void {
    // Hunger drains slowly, slightly faster while sprinting
    const hungerDrain = activelySprinting ? 1.25 : 0.85;
    this.state.hunger = Math.max(0, this.state.hunger - hungerDrain * dt);

    // Salt craving drains slowly
    this.state.salt = Math.max(0, this.state.salt - 0.65 * dt);

    // Water drains based on base + sprint + salt-driven thirst + mineral rush
    const waterDrain = this.computeWaterDrainRate(activelySprinting, rushing);
    this.state.water = Math.max(0, this.state.water - waterDrain * dt);

    // Salt thirst decays slowly on its own so drinking water is the real cure
    this.state.saltThirst = Math.max(0, this.state.saltThirst - 1.4 * dt);

    // Stamina drain / regen
    if (activelySprinting) {
      this.state.stamina = Math.max(0, this.state.stamina - 22 * dt);
    } else {
      let regenRate = rushing ? 42 : 26;
      if (this.state.water <= 20) {
        regenRate *= 0.72;
      }
      this.state.stamina = Math.min(this.state.maxStamina, this.state.stamina + regenRate * dt);
    }

    // Starvation damages health slowly when hunger hits 0
    if (this.state.hunger <= 0 && this.state.health > 0) {
      this.state.health = Math.max(0, this.state.health - 3.5 * dt);
      this.lastDamageSource = 'Starvation';
    }

    // Dehydration damages health when water hits 0
    if (this.state.water <= 0 && this.state.health > 0) {
      this.state.health = Math.max(0, this.state.health - 4.2 * dt);
      this.lastDamageSource =
        this.state.saltThirst > 15 ? 'Dehydration (Too much salt!)' : 'Dehydration';
    }
  }

  private checkStarvationDeath(): boolean {
    if (this.state.health <= 0 && this.state.actionState !== 'dead') {
      this.state.actionState = 'dead';
      this.state.actionTimer = 0;
      this.state.isRunning = false;
      this.sound.play('gameover');
      return true;
    }
    return false;
  }

  private syncRigTransform(dt: number, snap = false): void {
    const pos = this.state.position;
    const yaw = this.state.yaw;

    // Right-handed local axes on XZ plane: fwd = +Z, left = +X = cross(up, fwd)
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    this.fwdHoriz.set(sinY, 0, cosY);
    this.leftHoriz.set(cosY, 0, -sinY);

    if (this.state.grounded) {
      // Sample terrain heights at the 4 hoof corners
      const fx = this.fwdHoriz.x * HOOF_HALF_LEN;
      const fz = this.fwdHoriz.z * HOOF_HALF_LEN;
      const lx = this.leftHoriz.x * HOOF_HALF_WID;
      const lz = this.leftHoriz.z * HOOF_HALF_WID;

      const hFL = this.terrain.getHeightAt(pos.x + fx + lx, pos.z + fz + lz);
      const hFR = this.terrain.getHeightAt(pos.x + fx - lx, pos.z + fz - lz);
      const hRL = this.terrain.getHeightAt(pos.x - fx + lx, pos.z - fz + lz);
      const hRR = this.terrain.getHeightAt(pos.x - fx - lx, pos.z - fz - lz);

      // Surface tangent vectors from averaged front/rear and left/right hoof heights
      this.vFwd.set(
        fx * 2,
        (hFL + hFR) * 0.5 - (hRL + hRR) * 0.5,
        fz * 2,
      );
      this.vLeft.set(
        lx * 2,
        (hFL + hRL) * 0.5 - (hFR + hRR) * 0.5,
        lz * 2,
      );

      // cross(vFwd, vLeft) = +Y on flat ground for our right-handed frame
      this.fitNormal.crossVectors(this.vFwd, this.vLeft);
      if (this.fitNormal.lengthSq() > 1e-8) {
        this.fitNormal.normalize();
        if (this.fitNormal.y < 0) {
          this.fitNormal.negate();
        }
      } else {
        this.fitNormal.set(0, 1, 0);
      }

      // Clamp tilt angle from world +Y smoothly to maxTiltRad (~70°)
      const cosAngle = Math.min(1, Math.max(-1, this.fitNormal.y));
      const tiltAngle = Math.acos(cosAngle);
      if (tiltAngle > MAX_GROUND_TILT_RAD) {
        const horizLen = Math.hypot(this.fitNormal.x, this.fitNormal.z);
        if (horizLen > 1e-6) {
          const sinM = Math.sin(MAX_GROUND_TILT_RAD);
          const cosM = Math.cos(MAX_GROUND_TILT_RAD);
          this.clampedUp.set(
            (this.fitNormal.x / horizLen) * sinM,
            cosM,
            (this.fitNormal.z / horizLen) * sinM,
          );
        } else {
          this.clampedUp.set(0, 1, 0);
        }
      } else {
        this.clampedUp.copy(this.fitNormal);
      }
    } else {
      // Airborne: gently level upright toward world +Y while keeping yaw
      this.clampedUp.set(0, 1, 0);
    }

    // Build exact orthonormal basis: X = leftProj, Y = up, Z = fwdProj
    this.clampedUp.normalize();
    const dotFU = this.fwdHoriz.dot(this.clampedUp);
    this.fwdProj
      .copy(this.fwdHoriz)
      .addScaledVector(this.clampedUp, -dotFU);
    if (this.fwdProj.lengthSq() > 1e-8) {
      this.fwdProj.normalize();
    } else {
      this.fwdProj.set(0, 0, 1);
    }
    this.leftProj.crossVectors(this.clampedUp, this.fwdProj).normalize();

    this.basisMatrix.makeBasis(this.leftProj, this.clampedUp, this.fwdProj);
    this.targetQuat.setFromRotationMatrix(this.basisMatrix);

    if (snap) {
      this.rig.group.quaternion.copy(this.targetQuat);
    } else {
      const alignRate = this.state.grounded ? 12 : 6;
      const alignBlend = 1 - Math.exp(-alignRate * dt);
      this.rig.group.quaternion.slerp(this.targetQuat, alignBlend);
    }

    // Zero-clipping visual ground lift across all 4 hoof corners + center while grounded
    if (this.state.grounded) {
      let minSafeY = -Infinity;
      for (const [lx, lz] of HOOF_SAMPLE_POINTS) {
        this.hoofOffset.set(lx, 0, lz).applyQuaternion(this.rig.group.quaternion);
        const sampleH = this.terrain.getHeightAt(
          pos.x + this.hoofOffset.x,
          pos.z + this.hoofOffset.z,
        );
        const safeY = sampleH - this.hoofOffset.y;
        if (safeY > minSafeY) {
          minSafeY = safeY;
        }
      }
      const slopeLift = 0.02 * (1 - this.clampedUp.y) + 0.015;
      this.rig.group.position.set(pos.x, Math.max(pos.y, minSafeY) + slopeLift, pos.z);
    } else {
      this.rig.group.position.copy(pos);
    }
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.keys.clear();
  }
}
