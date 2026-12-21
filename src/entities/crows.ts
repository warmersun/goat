import * as THREE from 'three';
import type {
  CrowPhase,
  CrowPlayerOverride,
  CrowStatus,
  MinimapBlip,
  ParticleSystem,
  PlayerActionState,
  SoundSystem,
  TerrainQuery,
} from '../types';
import { createCrowMesh, type CrowPose, type CrowRig } from './crowModel';

export interface CrowUpdateContext {
  playerPos: THREE.Vector3;
  playerYaw: number;
  playerGrounded: boolean;
  playerIsOnSteepCliff: boolean;
  playerSlopeDeg: number;
  playerIsIdle: boolean;
  playerActionState: PlayerActionState;
  mode: 'title' | 'playing' | 'gameover';
  onToast?: (msg: string, tone?: 'info' | 'good' | 'love' | 'danger') => void;
}

interface CrowAgent {
  rig: CrowRig;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  yaw: number;
  pitch: number;
  bankAngle: number;
  pose: CrowPose;
  cawAmount: number;
  // Ambient orbit params
  orbitCenterX: number;
  orbitCenterZ: number;
  orbitRadius: number;
  orbitHeight: number;
  orbitSpeed: number;
  orbitAngle: number;
  // Feast perch state
  perchedOnGoat: boolean;
  perchTarget: THREE.Vector3;
  perchFacingYaw: number;
  peckFxTimer: number;
}

const CROW_COUNT = 5;
const GATHER_IDLE_SEC = 5.0;
const MESMERIZE_IDLE_SEC = 9.0;
const MESMERIZE_DURATION_SEC = 3.5;

export class CrowSystem {
  private terrain: TerrainQuery;
  private readonly sound: SoundSystem;
  private readonly particles: ParticleSystem;
  private readonly group: THREE.Group;
  private readonly crows: CrowAgent[] = [];

  private phase: CrowPhase = 'ambient';
  private cliffIdleTimer = 0;
  private mesmerizeTimer = 0;
  private mesmerizeProgress = 0;
  private isOnCliffNow = false;
  private circleAngle = 0;
  private ambientCawTimer = 14.0;
  private activeCawTimer = 0.8;
  private cawCycleIndex = 0;
  private pendingFallLaunchDir: THREE.Vector3 | null = null;
  private readonly leadCrowPos = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    terrain: TerrainQuery,
    sound: SoundSystem,
    particles: ParticleSystem,
  ) {
    this.terrain = terrain;
    this.sound = sound;
    this.particles = particles;

    this.group = new THREE.Group();
    this.group.name = 'CrowSystemGroup';
    scene.add(this.group);

    const summit = this.terrain.summitPoint ?? { x: 0, y: 44, z: 0 };
    const baseHeight = Math.max(38, summit.y - 6);

    for (let i = 0; i < CROW_COUNT; i++) {
      const rig = createCrowMesh();
      // Slight natural scale variation across the murder
      const scale = 0.94 + (i % 3) * 0.06;
      rig.group.scale.setScalar(scale);
      this.group.add(rig.group);

      const angle = (i / CROW_COUNT) * Math.PI * 2;
      const orbitRadius = 26 + (i % 3) * 9;
      const orbitHeight = baseHeight + i * 4.2;
      const orbitCenterX = summit.x + Math.cos(angle * 0.7) * 18;
      const orbitCenterZ = summit.z + Math.sin(angle * 0.7) * 18;
      const x = orbitCenterX + Math.cos(angle) * orbitRadius;
      const z = orbitCenterZ + Math.sin(angle) * orbitRadius;

      const agent: CrowAgent = {
        rig,
        position: new THREE.Vector3(x, orbitHeight, z),
        velocity: new THREE.Vector3(0, 0, 1),
        yaw: angle,
        pitch: 0,
        bankAngle: 0,
        pose: 'soar',
        cawAmount: 0,
        orbitCenterX,
        orbitCenterZ,
        orbitRadius,
        orbitHeight,
        orbitSpeed: 0.22 + (i % 2) * 0.07,
        orbitAngle: angle,
        perchedOnGoat: false,
        perchTarget: new THREE.Vector3(x, orbitHeight, z),
        perchFacingYaw: 0,
        peckFxTimer: 0.35 + i * 0.22,
      };
      rig.group.position.copy(agent.position);
      this.crows.push(agent);
    }

    this.leadCrowPos.copy(this.crows[0].position);
  }

  public isOnCliffForCrows(
    pos: THREE.Vector3,
    grounded: boolean,
    isOnSteepCliff: boolean,
    slopeDeg: number,
  ): boolean {
    if (!grounded) return false;
    const biome = this.terrain.getBiomeAt(pos.x, pos.z);
    return isOnSteepCliff || ((biome === 'rock' || biome === 'snow') && (slopeDeg >= 26 || pos.y >= 14.0));
  }

  private computeCliffFallDir(pos: THREE.Vector3): THREE.Vector3 {
    // 1. Prefer normalized terrain normal XZ if steep enough
    this.terrain.getNormalAt(pos.x, pos.z, this.tmpNormal);
    const nx = this.tmpNormal.x;
    const nz = this.tmpNormal.z;
    const nLen = Math.hypot(nx, nz);
    if (nLen > 0.35) {
      return new THREE.Vector3(nx / nLen, 0, nz / nLen);
    }

    // 2. Otherwise sample 12 compass directions at 4m/8m/14m radii to find steepest elevation drop
    const baseY = this.terrain.getHeightAt(pos.x, pos.z);
    let bestDrop = -Infinity;
    let bestDirX = 1;
    let bestDirZ = 0;

    const dirs = 12;
    const radii = [4, 8, 14];
    for (let i = 0; i < dirs; i++) {
      const a = (i / dirs) * Math.PI * 2;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      let weightedDrop = 0;
      for (const r of radii) {
        const sy = this.terrain.getHeightAt(pos.x + dx * r, pos.z + dz * r);
        weightedDrop += (baseY - sy) / r;
      }
      if (weightedDrop > bestDrop) {
        bestDrop = weightedDrop;
        bestDirX = dx;
        bestDirZ = dz;
      }
    }

    return new THREE.Vector3(bestDirX, 0, bestDirZ).normalize();
  }

  private setupFeastPerches(playerPos: THREE.Vector3, playerYaw: number): void {
    const rightX = Math.cos(playerYaw);
    const rightZ = -Math.sin(playerYaw);
    const fwdX = Math.sin(playerYaw);
    const fwdZ = Math.cos(playerYaw);

    // Crows 0 & 1 perch directly ON the fallen goat's body (flank & shoulder)
    const bodyOffsets = [
      { fwd: 0.16, right: -0.04, dy: 0.54 },
      { fwd: -0.22, right: 0.08, dy: 0.54 },
    ];
    for (let i = 0; i < 2; i++) {
      const off = bodyOffsets[i];
      const px = playerPos.x + fwdX * off.fwd + rightX * off.right;
      const pz = playerPos.z + fwdZ * off.fwd + rightZ * off.right;
      const groundY = this.terrain.getHeightAt(px, pz);
      const crow = this.crows[i];
      crow.perchedOnGoat = true;
      crow.perchTarget.set(px, Math.max(groundY + 0.02, playerPos.y + off.dy), pz);
      crow.perchFacingYaw = Math.atan2(playerPos.x - px, playerPos.z - pz) + (i === 0 ? 0.5 : -0.5);
      crow.peckFxTimer = 0.25 + i * 0.28;
    }

    // Crows 2, 3, 4 land on the ground encircling the goat facing inward
    const groundAngles = [0.25, 2.35, 4.45];
    for (let i = 0; i < 3; i++) {
      const crowIdx = i + 2;
      const crow = this.crows[crowIdx];
      const a = playerYaw + groundAngles[i];
      const radius = 0.88 + i * 0.12;
      const px = playerPos.x + Math.sin(a) * radius;
      const pz = playerPos.z + Math.cos(a) * radius;
      const groundY = this.terrain.getHeightAt(px, pz);
      crow.perchedOnGoat = false;
      crow.perchTarget.set(px, groundY + 0.02, pz);
      crow.perchFacingYaw = Math.atan2(playerPos.x - px, playerPos.z - pz);
      crow.peckFxTimer = 0.35 + i * 0.25;
    }
  }

  private triggerCaw(crowIdx: number, volume: number): void {
    const crow = this.crows[crowIdx % this.crows.length];
    crow.cawAmount = 1.0;
    this.sound.play('crow_caw', volume);
  }

  private steerToward(
    crow: CrowAgent,
    target: THREE.Vector3,
    maxSpeed: number,
    steerRate: number,
    dt: number,
    enforceClearance: boolean,
  ): number {
    this.tmpVec.subVectors(target, crow.position);
    const dist = this.tmpVec.length();
    if (dist > 0.001) {
      this.tmpVec.divideScalar(dist).multiplyScalar(maxSpeed);
    }

    const alpha = 1 - Math.exp(-steerRate * dt);
    const prevVelX = crow.velocity.x;
    const prevVelZ = crow.velocity.z;
    crow.velocity.lerp(this.tmpVec, alpha);

    // Compute natural banking angle from lateral turn rate
    const turnCross = prevVelX * crow.velocity.z - prevVelZ * crow.velocity.x;
    const targetBank = Math.max(-0.78, Math.min(0.78, turnCross * 0.38));
    crow.bankAngle += (targetBank - crow.bankAngle) * (1 - Math.exp(-7.0 * dt));

    crow.position.addScaledVector(crow.velocity, dt);

    if (enforceClearance) {
      const groundY = this.terrain.getHeightAt(crow.position.x, crow.position.z);
      if (crow.position.y < groundY + 2.2) {
        crow.position.y = groundY + 2.2;
        if (crow.velocity.y < 0) crow.velocity.y = 0;
      }
    }

    const horizSpeed = Math.hypot(crow.velocity.x, crow.velocity.z);
    if (horizSpeed > 0.15) {
      const targetYaw = Math.atan2(crow.velocity.x, crow.velocity.z);
      let diff = targetYaw - crow.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      crow.yaw += diff * (1 - Math.exp(-8.5 * dt));

      const targetPitch = Math.atan2(-crow.velocity.y, horizSpeed);
      crow.pitch += (Math.max(-0.55, Math.min(0.6, targetPitch)) - crow.pitch) * (1 - Math.exp(-7.5 * dt));
    }

    return dist;
  }

  public update(dt: number, ctx: CrowUpdateContext): CrowStatus {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.isOnCliffNow = this.isOnCliffForCrows(
      ctx.playerPos,
      ctx.playerGrounded,
      ctx.playerIsOnSteepCliff,
      ctx.playerSlopeDeg,
    );

    // Decay beak caw animations
    for (const crow of this.crows) {
      crow.cawAmount = Math.max(0, crow.cawAmount - safeDt * 2.4);
    }

    switch (this.phase) {
      case 'ambient': {
        this.mesmerizeTimer = 0;
        this.mesmerizeProgress = 0;
        this.pendingFallLaunchDir = null;

        if (
          ctx.mode === 'playing' &&
          this.isOnCliffNow &&
          ctx.playerIsIdle &&
          ctx.playerActionState === 'idle'
        ) {
          this.cliffIdleTimer += safeDt;
        } else {
          this.cliffIdleTimer = Math.max(0, this.cliffIdleTimer - safeDt * 3.0);
        }

        // Occasional quiet distant caws during active play
        if (ctx.mode === 'playing') {
          this.ambientCawTimer -= safeDt;
          if (this.ambientCawTimer <= 0) {
            this.ambientCawTimer = 16.0 + Math.random() * 12.0;
            this.triggerCaw(this.cawCycleIndex++, 0.16);
          }
        }

        // Wide lazy soaring loops high over peaks/cliffs
        for (const crow of this.crows) {
          crow.perchedOnGoat = false;
          crow.orbitAngle += crow.orbitSpeed * safeDt;
          const tx = crow.orbitCenterX + Math.cos(crow.orbitAngle) * crow.orbitRadius;
          const tz = crow.orbitCenterZ + Math.sin(crow.orbitAngle) * crow.orbitRadius;
          const groundY = this.terrain.getHeightAt(tx, tz);
          const ty = Math.max(crow.orbitHeight + Math.sin(crow.orbitAngle * 2.0) * 2.8, groundY + 12.0);
          this.tmpVec.set(tx, ty, tz);
          crow.pose = 'soar';
          this.steerToward(crow, this.tmpVec, 9.5, 2.2, safeDt, true);
        }

        if (this.cliffIdleTimer >= GATHER_IDLE_SEC) {
          this.phase = 'gathering';
          this.circleAngle = Math.atan2(
            this.crows[0].position.x - ctx.playerPos.x,
            this.crows[0].position.z - ctx.playerPos.z,
          );
          // Pull very distant crows onto an incoming high-sky approach ring so all 5
          // arrive in tight visible formation before mesmerize begins.
          const cliffNormal = this.terrain.getNormalAt(ctx.playerPos.x, ctx.playerPos.z, this.tmpNormal);
          const outLen = Math.hypot(cliffNormal.x, cliffNormal.z);
          const outX = outLen > 0.25 ? cliffNormal.x / outLen : 0;
          const outZ = outLen > 0.25 ? cliffNormal.z / outLen : 1;
          for (let i = 0; i < this.crows.length; i++) {
            const crow = this.crows[i];
            const distToPlayer = crow.position.distanceTo(ctx.playerPos);
            if (distToPlayer > 16) {
              const a = this.circleAngle + (i / CROW_COUNT) * Math.PI * 2;
              const entryR = 11.5 + (i % 2) * 2.0;
              crow.position.set(
                ctx.playerPos.x + outX * 2.4 + Math.sin(a) * entryR,
                ctx.playerPos.y + 8.5 + (i % 3) * 1.2,
                ctx.playerPos.z + outZ * 2.4 + Math.cos(a) * entryR,
              );
              const groundHere = this.terrain.getHeightAt(crow.position.x, crow.position.z);
              if (crow.position.y < groundHere + 2.8) {
                crow.position.y = groundHere + 2.8;
              }
            }
          }
          ctx.onToast?.('Crows circling overhead — keep moving!', 'info');
          this.triggerCaw(0, 0.55);
          this.activeCawTimer = 1.6;
        }
        break;
      }

      case 'gathering': {
        if (!this.isOnCliffNow || !ctx.playerIsIdle || ctx.playerActionState !== 'idle' || ctx.mode !== 'playing') {
          this.phase = 'ambient';
          this.cliffIdleTimer = 0;
          this.mesmerizeProgress = 0;
          break;
        }

        this.cliffIdleTimer += safeDt;
        const gatherT = Math.max(
          0,
          Math.min(1, (this.cliffIdleTimer - GATHER_IDLE_SEC) / (MESMERIZE_IDLE_SEC - GATHER_IDLE_SEC)),
        );
        const radius = 5.4 - gatherT * 1.6; // 5.4 -> 3.8m
        const heightOffset = 5.2 - gatherT * 1.4; // +5.2 -> +3.8m
        this.circleAngle += 1.6 * safeDt;

        // Offset circle center slightly outward from steep cliff faces so crows remain visible
        const cliffNormal = this.terrain.getNormalAt(ctx.playerPos.x, ctx.playerPos.z, this.tmpNormal);
        const outLen = Math.hypot(cliffNormal.x, cliffNormal.z);
        const offsetScale = outLen > 0.35 ? 2.4 : 0;
        const centerX = ctx.playerPos.x + (outLen > 0.35 ? (cliffNormal.x / outLen) * offsetScale : 0);
        const centerZ = ctx.playerPos.z + (outLen > 0.35 ? (cliffNormal.z / outLen) * offsetScale : 0);

        this.activeCawTimer -= safeDt;
        if (this.activeCawTimer <= 0) {
          this.activeCawTimer = 2.2 + Math.random() * 0.7;
          this.triggerCaw(this.cawCycleIndex++, 0.45 + gatherT * 0.16);
        }

        for (let i = 0; i < this.crows.length; i++) {
          const crow = this.crows[i];
          const a = this.circleAngle + (i / CROW_COUNT) * Math.PI * 2;
          const bob = Math.sin(this.circleAngle * 2.1 + i * 1.3) * 0.35;
          const tx = centerX + Math.sin(a) * radius;
          const tz = centerZ + Math.cos(a) * radius;
          const ty = ctx.playerPos.y + heightOffset + bob;
          crow.pose = 'circle';
          this.steerToward(crow, new THREE.Vector3(tx, ty, tz), 22.0 + gatherT * 4.0, 6.2, safeDt, true);
        }

        if (this.cliffIdleTimer >= MESMERIZE_IDLE_SEC) {
          this.phase = 'mesmerized';
          this.mesmerizeTimer = 0;
          this.mesmerizeProgress = 0;
          this.activeCawTimer = 0.85;
          ctx.onToast?.('Mesmerized by crows! You are getting dizzy...', 'danger');
          this.triggerCaw(1, 0.78);
          this.sound.play('crow_dizzy', 0.75);
        }
        break;
      }

      case 'mesmerized': {
        this.mesmerizeTimer += safeDt;
        this.mesmerizeProgress = Math.min(1, this.mesmerizeTimer / MESMERIZE_DURATION_SEC);

        const radius = 3.8 - this.mesmerizeProgress * 1.4; // 3.8 -> 2.4m
        const heightOffset = 3.8 - this.mesmerizeProgress * 1.3; // +3.8 -> +2.5m
        const angularSpeed = 1.8 + this.mesmerizeProgress * 1.1; // 1.8 -> 2.9 rad/s
        this.circleAngle += angularSpeed * safeDt;

        // Keep circle centered just outward from sheer cliff wall so all 5 crows stay framed
        const cliffNormal = this.terrain.getNormalAt(ctx.playerPos.x, ctx.playerPos.z, this.tmpNormal);
        const outLen = Math.hypot(cliffNormal.x, cliffNormal.z);
        const offsetScale = outLen > 0.35 ? 2.4 : 0;
        const centerX = ctx.playerPos.x + (outLen > 0.35 ? (cliffNormal.x / outLen) * offsetScale : 0);
        const centerZ = ctx.playerPos.z + (outLen > 0.35 ? (cliffNormal.z / outLen) * offsetScale : 0);

        this.activeCawTimer -= safeDt;
        if (this.activeCawTimer <= 0) {
          this.activeCawTimer = 1.6 + Math.random() * 0.5;
          this.triggerCaw(this.cawCycleIndex++, 0.72 + Math.random() * 0.14);
        }

        for (let i = 0; i < this.crows.length; i++) {
          const crow = this.crows[i];
          const a = this.circleAngle + (i / CROW_COUNT) * Math.PI * 2;
          const bob = Math.sin(this.circleAngle * 2.5 + i * 1.2) * 0.28;
          const tx = centerX + Math.sin(a) * radius;
          const tz = centerZ + Math.cos(a) * radius;
          const ty = ctx.playerPos.y + heightOffset + bob;
          crow.pose = 'circle';
          this.steerToward(
            crow,
            new THREE.Vector3(tx, ty, tz),
            18.0 + this.mesmerizeProgress * 5.0,
            6.8,
            safeDt,
            true,
          );
        }

        if (this.mesmerizeTimer >= MESMERIZE_DURATION_SEC) {
          this.phase = 'falling';
          this.pendingFallLaunchDir = this.computeCliffFallDir(ctx.playerPos);
          this.activeCawTimer = 0.55;
          this.triggerCaw(0, 0.85);
          ctx.onToast?.('Too dizzy! You tumbled off the cliff!', 'danger');
        }
        break;
      }

      case 'falling': {
        this.mesmerizeProgress = 1;
        this.circleAngle += 2.6 * safeDt;

        this.activeCawTimer -= safeDt;
        if (this.activeCawTimer <= 0) {
          this.activeCawTimer = 1.1 + Math.random() * 0.5;
          this.triggerCaw(this.cawCycleIndex++, 0.76 + Math.random() * 0.14);
        }

        for (let i = 0; i < this.crows.length; i++) {
          const crow = this.crows[i];
          const a = this.circleAngle + (i / CROW_COUNT) * Math.PI * 2;
          const trailRadius = 1.6 + (i % 3) * 0.8;
          const tx = ctx.playerPos.x + Math.sin(a) * trailRadius;
          const tz = ctx.playerPos.z + Math.cos(a) * trailRadius;
          const ty = ctx.playerPos.y + 1.8 + (i % 3) * 0.9;
          crow.pose = 'swoop';
          const diveSpeed = 18.0 + (i % 3) * 2.0; // 18-22 m/s
          this.steerToward(crow, new THREE.Vector3(tx, ty, tz), diveSpeed, 6.2, safeDt, true);
        }

        if (ctx.playerActionState === 'crow_eaten' || ctx.playerActionState === 'dead') {
          this.phase = 'feasting';
          this.setupFeastPerches(ctx.playerPos, ctx.playerYaw);
          this.activeCawTimer = 0.9;
          this.triggerCaw(0, 0.72);
          ctx.onToast?.('Crows landed on you and are feasting!', 'danger');
        }
        break;
      }

      case 'feasting': {
        this.mesmerizeProgress = 0;
        const goatEaten = ctx.mode === 'gameover' || ctx.playerActionState === 'dead';

        if (!goatEaten) {
          this.activeCawTimer -= safeDt;
          if (this.activeCawTimer <= 0) {
            this.activeCawTimer = 1.6 + Math.random() * 0.6;
            this.triggerCaw(this.cawCycleIndex++, 0.62);
          }
        } else {
          for (const crow of this.crows) {
            crow.cawAmount = 0;
          }
        }

        let anyPecking = false;
        for (let i = 0; i < this.crows.length; i++) {
          const crow = this.crows[i];
          const dist = crow.position.distanceTo(crow.perchTarget);
          if (dist > 0.35) {
            crow.pose = 'swoop';
            // Relax ground clearance smoothly during final landing approach
            const enforceClearance = dist > 3.2;
            this.steerToward(crow, crow.perchTarget, 15.0, 6.5, safeDt, enforceClearance);
          } else {
            if (goatEaten) {
              crow.pose = 'landed';
            } else {
              anyPecking = true;
              crow.pose = 'peck';
            }
            crow.position.lerp(crow.perchTarget, 1 - Math.exp(-12.0 * safeDt));
            crow.bankAngle += (0 - crow.bankAngle) * (1 - Math.exp(-10.0 * safeDt));
            crow.pitch += (0 - crow.pitch) * (1 - Math.exp(-10.0 * safeDt));
            let diff = crow.perchFacingYaw - crow.yaw;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            crow.yaw += diff * (1 - Math.exp(-10.0 * safeDt));

            if (!goatEaten) {
              crow.peckFxTimer -= safeDt;
              if (crow.peckFxTimer <= 0) {
                crow.peckFxTimer = 0.85 + Math.random() * 0.75;
                this.particles.emitFeathers(crow.position);
                if (crow.perchedOnGoat) {
                  this.particles.emitHit(ctx.playerPos.clone().add(new THREE.Vector3(0, 0.48, 0)));
                }
              }
            }
          }
        }

        if (!goatEaten && anyPecking && Math.random() < safeDt * 0.35) {
          this.particles.emitFeathers(ctx.playerPos.clone().add(new THREE.Vector3(0, 0.55, 0)));
        }
        break;
      }
    }

    // Apply transforms and animate every crow
    for (const crow of this.crows) {
      crow.rig.group.position.copy(crow.position);
      crow.rig.group.rotation.set(crow.pitch, crow.yaw, 0, 'YXZ');
      crow.rig.updateAnimation(crow.pose, safeDt, crow.bankAngle, crow.cawAmount);
    }

    this.leadCrowPos.copy(this.crows[0].position);
    return this.getStatus();
  }

  public getStatus(): CrowStatus {
    let dizzyIntensity = 0;
    if (this.phase === 'gathering') {
      dizzyIntensity =
        0.15 *
        Math.max(
          0,
          Math.min(1, (this.cliffIdleTimer - GATHER_IDLE_SEC) / (MESMERIZE_IDLE_SEC - GATHER_IDLE_SEC)),
        );
    } else if (this.phase === 'mesmerized') {
      dizzyIntensity = 0.15 + this.mesmerizeProgress * 0.85;
    } else if (this.phase === 'falling') {
      dizzyIntensity = 1.0;
    }
    return {
      phase: this.phase,
      cliffIdleTimer: this.cliffIdleTimer,
      mesmerizeProgress: this.mesmerizeProgress,
      isOnCliffForCrows: this.isOnCliffNow,
      dizzyIntensity,
    };
  }

  public getPlayerOverride(): CrowPlayerOverride | null {
    if (this.phase === 'ambient' || this.phase === 'gathering') {
      return null;
    }
    return {
      phase: this.phase,
      mesmerizeProgress: this.mesmerizeProgress,
      leadCrowPos: this.leadCrowPos.clone(),
      fallLaunchDir: this.pendingFallLaunchDir ? this.pendingFallLaunchDir.clone() : null,
    };
  }

  public getMinimapBlips(): MinimapBlip[] {
    const alert = this.phase !== 'ambient';
    return this.crows.map((crow) => ({
      x: crow.position.x,
      z: crow.position.z,
      kind: 'crow' as const,
      alert,
    }));
  }

  public getDebugInfo(): {
    phase: CrowPhase;
    cliffIdleTimer: number;
    mesmerizeProgress: number;
    isOnCliffForCrows: boolean;
    crows: Array<{ x: number; y: number; z: number; pose: CrowPose; perchedOnGoat: boolean }>;
  } {
    return {
      phase: this.phase,
      cliffIdleTimer: this.cliffIdleTimer,
      mesmerizeProgress: this.mesmerizeProgress,
      isOnCliffForCrows: this.isOnCliffNow,
      crows: this.crows.map((c) => ({
        x: c.position.x,
        y: c.position.y,
        z: c.position.z,
        pose: c.pose,
        perchedOnGoat: c.perchedOnGoat,
      })),
    };
  }

  public setWorld(terrain: TerrainQuery): void {
    this.terrain = terrain;
  }

  public reset(): void {
    this.phase = 'ambient';
    this.cliffIdleTimer = 0;
    this.mesmerizeTimer = 0;
    this.mesmerizeProgress = 0;
    this.isOnCliffNow = false;
    this.circleAngle = 0;
    this.ambientCawTimer = 14.0;
    this.activeCawTimer = 0.8;
    this.pendingFallLaunchDir = null;

    const summit = this.terrain.summitPoint ?? { x: 0, y: 44, z: 0 };
    const baseHeight = Math.max(38, summit.y - 6);

    for (let i = 0; i < this.crows.length; i++) {
      const crow = this.crows[i];
      const angle = (i / CROW_COUNT) * Math.PI * 2;
      crow.orbitAngle = angle;
      crow.orbitRadius = 26 + (i % 3) * 9;
      crow.orbitHeight = baseHeight + i * 4.2;
      crow.orbitCenterX = summit.x + Math.cos(angle * 0.7) * 18;
      crow.orbitCenterZ = summit.z + Math.sin(angle * 0.7) * 18;
      crow.perchedOnGoat = false;
      crow.pose = 'soar';
      crow.cawAmount = 0;
      crow.bankAngle = 0;
      crow.pitch = 0;
      crow.yaw = angle;
      crow.position.set(
        crow.orbitCenterX + Math.cos(angle) * crow.orbitRadius,
        crow.orbitHeight,
        crow.orbitCenterZ + Math.sin(angle) * crow.orbitRadius,
      );
      crow.velocity.set(-Math.sin(angle) * 6, 0, Math.cos(angle) * 6);
      crow.rig.group.position.copy(crow.position);
      crow.rig.group.rotation.set(0, crow.yaw, 0, 'YXZ');
    }
    this.leadCrowPos.copy(this.crows[0].position);
  }
}
