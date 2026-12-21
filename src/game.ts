import * as THREE from 'three';
import { SoundSystemImpl } from './audio/sound';
import { CameraRig } from './entities/cameraRig';
import { type CrowPose } from './entities/crowModel';
import { CrowSystem } from './entities/crows';
import { createGoatMesh } from './entities/goatModel';
import { NpcGoatSystem } from './entities/npcGoats';
import { PlayerController } from './entities/playerController';
import { PredatorSystem } from './entities/predators';
import { RivalGoatSystem } from './entities/rivalGoat';
import { ParticleSystemImpl } from './fx/particles';
import {
  computeAlphaScore,
  type CrowPhase,
  type DangerInfo,
  type GoatVariant,
  type InteractPrompt,
  type MapInfo,
  type MinimapBlip,
  type PredatorAlertState,
  type PredatorKind,
  type PreyTarget,
  type ResourceNode,
  type WaterHole,
} from './types';
import { HudController } from './ui/hud';
import type { VitalWarningSnapshot } from './ui/vitalWarnings';
import { buildEnvironment } from './world/environment';
import { generateRandomSeed, getUrlSeed, normalizeSeed, setUrlSeed } from './world/mapSeed';
import { ResourceSystem } from './world/resources';
import { TerrainSystem } from './world/terrain';

export type GameMode = 'title' | 'playing' | 'gameover';

export type TeleportTarget =
  | 'grass'
  | 'salt'
  | 'water'
  | 'male_goat'
  | 'female_goat'
  | 'wolf'
  | 'lion'
  | 'bear'
  | 'cliff'
  | 'rival'
  | 'buttress'
  | 'boulder';

export interface GoatSimDebugState {
  mode: GameMode;
  position: { x: number; y: number; z: number };
  yaw: number;
  grounded: boolean;
  slopeDeg: number;
  onCliff: boolean;
  health: number;
  hunger: number;
  salt: number;
  water: number;
  saltThirst: number;
  waterDrainRate: number;
  stamina: number;
  mineralRushTimer: number;
  actionState: string;
  grassEaten: number;
  saltLicked: number;
  waterDrunk: number;
  headbuttsWon: number;
  kidsBorn: number;
  survivalTime: number;
  activeSocial: { type: 'headbutt' | 'mate' | null; timer: number; subphase: string };
  maxCliffDeg: number;
}

export interface GoatSimDebugEntities {
  predators: Array<{
    id: string;
    kind: PredatorKind;
    state: PredatorAlertState;
    targetId: string | null;
    x: number;
    y: number;
    z: number;
  }>;
  goats: Array<{
    id: string;
    variant: GoatVariant;
    x: number;
    y: number;
    z: number;
    cooldown: number;
  }>;
  resourcesCount: {
    grass: number;
    salt: number;
    cliffSalt: number;
  };
}

export interface AnimalClearanceEntry {
  id: string;
  kind: string;
  minClearance: number;
  maxClearance: number;
  y: number;
  terrainY: number;
  quatYUp: number;
}

export interface GoatSimClearanceReport {
  worstClippingDepth: number;
  entities: AnimalClearanceEntry[];
}

export interface GoatSimDebugApi {
  startGame(): void;
  restartGame(): void;
  getState(): GoatSimDebugState;
  getEntities(): GoatSimDebugEntities;
  teleportNear(target: TeleportTarget): boolean;
  triggerInteract(): boolean;
  checkAnimalClearance(): GoatSimClearanceReport;
  checkObstaclePenetration(): {
    obstacleCount: number;
    maxDepth: number;
    entities: Array<{
      id: string;
      kind: string;
      depth: number;
      obstacleId: string | null;
    }>;
  };
  getPredatorTargets(): Array<{
    id: string;
    kind: PredatorKind;
    state: PredatorAlertState;
    targetId: string | null;
  }>;
  stageDecoyTest(kind?: PredatorKind): {
    ok: boolean;
    predatorId?: string;
    npcGoatId?: string;
    playerDist?: number;
    npcDist?: number;
  };
  renderAudioCue(
    cue: 'wolf_howl' | 'lion_snarl' | 'bear_roar' | 'crow_caw',
  ): Promise<{ sampleRate: number; samples: number[] }>;
  getLoadedAudioSamples(): Promise<string[]>;
  getCrowState(): {
    phase: CrowPhase;
    cliffIdleTimer: number;
    mesmerizeProgress: number;
    isOnCliffForCrows: boolean;
    crows: Array<{ x: number; y: number; z: number; pose: CrowPose; perchedOnGoat: boolean }>;
  };
  getRivalState(): ReturnType<RivalGoatSystem['getDebugInfo']>;
  setVitalsForTest(
    vitals: Partial<{
      health: number;
      hunger: number;
      water: number;
      salt: number;
      saltThirst: number;
      mineralRushTimer: number;
    }>,
  ): void;
  getVitalWarnings(): VitalWarningSnapshot;
  getMapInfo(): MapInfo;
  generateNewMap(seed?: string): MapInfo;
}

declare global {
  interface Window {
    __GOAT_SIM__?: GoatSimDebugApi;
  }
}

const RESOURCE_INTERACT_RADIUS = 3.6;

interface FootprintDims {
  halfLen: number;
  halfWid: number;
}

const ADULT_GOAT_FOOTPRINT: FootprintDims = { halfLen: 0.42, halfWid: 0.18 };
const KID_GOAT_FOOTPRINT: FootprintDims = { halfLen: 0.22, halfWid: 0.1 };
const PREDATOR_FOOTPRINTS: Record<PredatorKind, FootprintDims> = {
  wolf: { halfLen: 0.46, halfWid: 0.18 },
  lion: { halfLen: 0.5, halfWid: 0.19 },
  bear: { halfLen: 0.62, halfWid: 0.36 },
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export class GoatSimulatorGame {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private terrain: TerrainSystem;
  private environment: ReturnType<typeof buildEnvironment>;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly resources: ResourceSystem;
  private readonly particles: ParticleSystemImpl;
  private readonly sound: SoundSystemImpl;
  private readonly player: PlayerController;
  private readonly cameraRig: CameraRig;
  private readonly predators: PredatorSystem;
  private readonly crows: CrowSystem;
  private readonly npcGoats: NpcGoatSystem;
  private readonly rival: RivalGoatSystem;
  private readonly hud: HudController;

  private mode: GameMode = 'title';
  private peakElevation = 5;
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private elapsed = 0;
  private titleOrbitTime = 0;
  private disposed = false;

  private maxCliffDeg: number;
  private readonly tempNormal = new THREE.Vector3();
  private readonly titleCamPos = new THREE.Vector3();
  private readonly titleLookAt = new THREE.Vector3();
  private readonly onResize: () => void;

  constructor(container: HTMLElement, hudRoot: HTMLElement) {
    this.container = container;

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    // Bake lightweight procedural alpine sky/ground IBL environment map
    this.envRT = this.buildAlpineIbl();
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.55;

    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.25, 420);

    // Build world & systems
    const initialSeed = getUrlSeed() ?? generateRandomSeed();
    this.terrain = new TerrainSystem(initialSeed);
    this.scene.add(this.terrain.mesh);
    this.maxCliffDeg = this.terrain.getMaxCliffSlope().deg;
    this.peakElevation = Math.round(
      this.terrain.getHeightAt(this.terrain.spawnPoint.x, this.terrain.spawnPoint.z),
    );

    this.environment = buildEnvironment(this.scene, this.terrain);
    const obstacles = this.environment.obstacles;
    this.resources = new ResourceSystem(this.scene, this.terrain, obstacles);
    this.particles = new ParticleSystemImpl(this.scene);
    this.sound = new SoundSystemImpl();

    const playerRig = createGoatMesh('male');
    this.player = new PlayerController(
      this.terrain,
      this.sound,
      this.particles,
      playerRig,
      obstacles,
    );
    this.scene.add(this.player.rig.group);

    this.cameraRig = new CameraRig(
      this.camera,
      this.terrain,
      this.renderer.domElement,
      obstacles,
    );

    this.predators = new PredatorSystem(
      this.scene,
      this.terrain,
      this.sound,
      this.particles,
      obstacles,
    );
    this.crows = new CrowSystem(this.scene, this.terrain, this.sound, this.particles);
    this.npcGoats = new NpcGoatSystem(
      this.scene,
      this.terrain,
      createGoatMesh,
      this.sound,
      this.particles,
      obstacles,
    );
    this.rival = new RivalGoatSystem(
      this.scene,
      this.terrain,
      createGoatMesh,
      this.sound,
      this.particles,
      this.resources,
      this.npcGoats,
      obstacles,
    );

    this.hud = new HudController(hudRoot, {
      onStart: () => this.startGame(),
      onRestart: () => this.restartGame(),
      onToggleMute: () => {
        const next = !this.sound.isMuted();
        this.sound.setMuted(next);
        this.hud.setMuted(next);
        return next;
      },
      onNewMap: (seed?: string) => {
        this.sound.unlock();
        this.generateNewMap(seed);
      },
    });
    this.hud.setMuted(this.sound.isMuted());
    setUrlSeed(this.terrain.seed);
    this.hud.setMapInfo(this.getMapInfo());

    // Initial placement facing the hero cliff/peak
    this.player.teleportTo(
      this.terrain.spawnPoint.x,
      this.terrain.spawnPoint.z,
      this.terrain.initialYaw,
    );
    this.cameraRig.reset(this.player.state.position, this.terrain.initialYaw);
    this.updateTitleCamera(0);
    this.hud.showTitle();

    this.onResize = () => {
      const w = Math.max(1, this.container.clientWidth || window.innerWidth);
      const h = Math.max(1, this.container.clientHeight || window.innerHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    window.addEventListener('resize', this.onResize);

    // Expose verification handle on window
    window.__GOAT_SIM__ = {
      startGame: () => this.startGame(),
      restartGame: () => this.restartGame(),
      getState: () => this.getDebugState(),
      getEntities: () => this.getDebugEntities(),
      teleportNear: (target) => this.teleportNear(target),
      triggerInteract: () => this.triggerInteract(),
      checkAnimalClearance: () => this.checkAnimalClearance(),
      checkObstaclePenetration: () => this.checkObstaclePenetration(),
      getPredatorTargets: () =>
        this.predators.getEntitiesInfo().map((p) => ({
          id: p.id,
          kind: p.kind,
          state: p.state,
          targetId: p.targetId,
        })),
      stageDecoyTest: (kind?: PredatorKind) => this.stageDecoyTest(kind),
      renderAudioCue: (cue) => this.sound.renderCueOffline(cue),
      getLoadedAudioSamples: () => this.sound.ensureSamplesLoaded(),
      getCrowState: () => this.crows.getDebugInfo(),
      getRivalState: () => this.rival.getDebugInfo(),
      setVitalsForTest: (vitals) => this.setVitalsForTest(vitals),
      getVitalWarnings: () => this.hud.getVitalWarnings(),
      getMapInfo: () => this.getMapInfo(),
      generateNewMap: (seed?: string) => this.generateNewMap(seed),
    };

    // Start main animation loop
    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame((now) => this.tick(now));
  }

  startGame(): void {
    if (this.disposed) return;
    this.sound.unlock();
    if (this.mode === 'gameover') {
      this.restartGame();
      return;
    }
    this.mode = 'playing';
    this.player.teleportTo(
      this.terrain.spawnPoint.x,
      this.terrain.spawnPoint.z,
      this.terrain.initialYaw,
    );
    this.cameraRig.reset(this.player.state.position, this.terrain.initialYaw);
    this.hud.showPlaying();
    this.hud.pushToast('Climb the sheer cliffs ahead! Find grass & salt licks.', 'info');
  }

  restartGame(): void {
    if (this.disposed) return;
    this.sound.unlock();
    this.resources.reset();
    this.predators.reset();
    this.crows.reset();
    this.npcGoats.reset();
    this.rival.reset();
    this.peakElevation = Math.round(
      this.terrain.getHeightAt(this.terrain.spawnPoint.x, this.terrain.spawnPoint.z),
    );
    this.player.reset();
    this.player.teleportTo(
      this.terrain.spawnPoint.x,
      this.terrain.spawnPoint.z,
      this.terrain.initialYaw,
    );
    this.cameraRig.reset(this.player.state.position, this.terrain.initialYaw);
    this.mode = 'playing';
    this.hud.showPlaying();
    this.hud.pushToast('Fresh climb! Stay high to evade predators.', 'info');
  }

  private getMapInfo(): MapInfo {
    return {
      seed: this.terrain.seed,
      seedInt: this.terrain.seedInt,
      mapName: this.terrain.mapName,
      archetype: this.terrain.archetype,
      maxCliffDeg: this.maxCliffDeg,
      waterHoleCount: this.terrain.waterHoles.length,
      obstacleCount: this.environment.obstacles.getCount(),
      summitPoint: { ...this.terrain.summitPoint },
      spawnPoint: { ...this.terrain.spawnPoint },
    };
  }

  generateNewMap(seedInput?: string): MapInfo {
    if (this.disposed) return this.getMapInfo();

    const nextSeed =
      seedInput && seedInput.trim().length > 0
        ? normalizeSeed(seedInput)
        : generateRandomSeed();

    this.scene.remove(this.terrain.mesh);
    this.terrain.dispose();
    this.environment.dispose();

    this.terrain = new TerrainSystem(nextSeed);
    this.scene.add(this.terrain.mesh);
    this.maxCliffDeg = this.terrain.getMaxCliffSlope().deg;

    this.environment = buildEnvironment(this.scene, this.terrain);
    const obstacles = this.environment.obstacles;

    this.resources.rebuild(this.terrain, obstacles);

    this.player.setWorld(this.terrain, obstacles);
    this.cameraRig.setWorld(this.terrain, obstacles);
    this.predators.setWorld(this.terrain, obstacles);
    this.crows.setWorld(this.terrain);
    this.npcGoats.setWorld(this.terrain, obstacles);
    this.rival.setWorld(this.terrain, obstacles);

    this.predators.reset();
    this.crows.reset();
    this.npcGoats.reset();
    this.rival.reset();
    this.player.reset();
    this.peakElevation = Math.round(
      this.terrain.getHeightAt(this.terrain.spawnPoint.x, this.terrain.spawnPoint.z),
    );

    this.player.teleportTo(
      this.terrain.spawnPoint.x,
      this.terrain.spawnPoint.z,
      this.terrain.initialYaw,
    );
    this.cameraRig.reset(this.player.state.position, this.terrain.initialYaw);

    setUrlSeed(this.terrain.seed);
    const info = this.getMapInfo();
    this.hud.setMapInfo(info);

    if (this.mode === 'title') {
      this.titleOrbitTime = 0;
      this.updateTitleCamera(0);
    } else if (this.mode === 'gameover') {
      this.mode = 'playing';
      this.hud.showPlaying();
      this.hud.pushToast(`⛰ New Map: ${info.mapName} (${info.seed})`, 'info');
    } else {
      this.hud.showPlaying();
      this.hud.pushToast(`⛰ New Map: ${info.mapName} (${info.seed})`, 'info');
    }

    return info;
  }

  private triggerInteract(): boolean {
    if (this.mode !== 'playing') return false;
    if (this.player.state.actionState === 'dead') return false;
    this.sound.unlock();
    return this.handleInteract();
  }

  private findNearestWaterHole(pos: THREE.Vector3): WaterHole | null {
    let best: WaterHole | null = null;
    let bestDist = Infinity;
    for (const hole of this.terrain.waterHoles) {
      const dist = Math.hypot(pos.x - hole.x, pos.z - hole.z);
      if (dist <= hole.radius + 3.4 && pos.y <= hole.waterY + 3.5 && dist < bestDist) {
        best = hole;
        bestDist = dist;
      }
    }
    return best;
  }

  private handleInteract(): boolean {
    const pos = this.player.state.position;

    // 1. Prioritize nearby Golden Alpha Rival challenge, then NPC goat social interactions
    const activePhase = this.npcGoats.getActiveInteractionPhase();
    if (activePhase.type !== null) {
      return false;
    }
    const rivalPrompt = this.rival.getInteractPrompt(pos);
    if (rivalPrompt) {
      const playerHasAdvantage =
        this.player.state.isRunning || this.player.state.mineralRushTimer > 0;
      const clash = this.rival.challengeFromPlayer(pos, playerHasAdvantage);
      if (clash.triggered) {
        if (clash.playerWon) {
          this.player.state.headbuttsWon += 1;
        }
        this.player.state.velocity.add(clash.playerKnockback);
        this.cameraRig.addShake(clash.cameraShake);
        this.hud.pushToast(clash.toast, clash.playerWon ? 'good' : 'danger');
        return true;
      }
    }
    if (this.npcGoats.tryStartInteraction(pos, true)) {
      return true;
    }

    // 2. Otherwise interact with nearest resource node
    const node: ResourceNode | null = this.resources.findNearestInteractable(
      pos,
      RESOURCE_INTERACT_RADIUS,
    );
    if (node) {
      const consumed = this.resources.consume(node.id, 1.0);
      if (consumed <= 0) return false;

      if (node.kind === 'grass') {
        this.player.state.hunger = Math.min(
          this.player.state.maxHunger,
          this.player.state.hunger + 28,
        );
        this.player.state.health = Math.min(
          this.player.state.maxHealth,
          this.player.state.health + 6,
        );
        this.player.state.grassEaten += 1;
        this.player.startAction('eat', 0.9);
        this.sound.play('eat');
        this.particles.emitGrass(node.position);
        this.hud.pushToast('Grazed alpine grass! +28 Hunger, +6 HP', 'good');
        return true;
      }

      if (node.kind === 'salt') {
        this.player.state.salt = Math.min(
          this.player.state.maxSalt,
          this.player.state.salt + 42,
        );
        this.player.state.mineralRushTimer = 10;
        this.player.state.saltLicked += 1;
        this.player.addSaltThirst(38);
        this.player.startAction('lick', 1.15);
        this.sound.play('lick');
        this.sound.play('mineral_rush');
        this.particles.emitSalt(node.position);
        this.hud.pushToast('MINERAL RUSH! +42 Salt · Feeling very thirsty! Find water!', 'info');
        return true;
      }

      return false;
    }

    // 3. Otherwise drink from nearby water hole
    const hole = this.findNearestWaterHole(pos);
    if (hole) {
      this.player.drinkWater(55, 50);
      this.player.startAction('drink', 1.0);
      this.sound.play('drink');

      const dx = hole.x - pos.x;
      const dz = hole.z - pos.z;
      const dist = Math.hypot(dx, dz);
      const rimDist = Math.max(0, hole.radius - 0.6);
      const waterSurfacePos =
        dist > 0.001
          ? new THREE.Vector3(
              hole.x - (dx / dist) * Math.min(dist, rimDist),
              hole.waterY + 0.08,
              hole.z - (dz / dist) * Math.min(dist, rimDist),
            )
          : new THREE.Vector3(hole.x, hole.waterY + 0.08, hole.z);

      this.particles.emitWater(waterSurfacePos);
      this.hud.pushToast('Refreshed! +55 Water · Salt thirst soothed', 'good');
      return true;
    }

    return false;
  }

  private buildInteractPrompt(): InteractPrompt {
    const pos = this.player.state.position;
    const rivalPrompt = this.rival.getInteractPrompt(pos);
    if (rivalPrompt) return rivalPrompt;

    const goatPrompt = this.npcGoats.findNearestGoatPrompt(pos);
    if (goatPrompt) return goatPrompt;

    const node = this.resources.findNearestInteractable(pos, RESOURCE_INTERACT_RADIUS);
    if (node) {
      const distance = pos.distanceTo(node.position);
      if (node.kind === 'grass') {
        return {
          label: 'Eat Alpine Grass',
          key: 'E',
          type: 'grass',
          distance,
        };
      }
      return {
        label: 'Lick Salt Crystal',
        key: 'E',
        type: 'salt',
        distance,
      };
    }

    const hole = this.findNearestWaterHole(pos);
    if (hole) {
      const distance = Math.max(0, Math.hypot(pos.x - hole.x, pos.z - hole.z) - hole.radius);
      return {
        label: 'Drink Alpine Water',
        key: 'E',
        type: 'water',
        distance,
      };
    }

    return null;
  }

  private updateTitleCamera(dt: number): void {
    this.titleOrbitTime += dt;
    const p = this.player.state.position;
    // Gently sweep behind the goat along initialYaw while blending gaze toward the summit
    // so every archetype frames both the goat and the hero peak cleanly.
    const baseYaw = this.terrain.initialYaw;
    const orbitYaw = baseYaw + Math.sin(this.titleOrbitTime * 0.22) * 0.42;
    const dist = 10.6;
    const pitch = 0.26 + Math.sin(this.titleOrbitTime * 0.17) * 0.04;

    const camX = p.x - Math.sin(orbitYaw) * Math.cos(pitch) * dist;
    const camZ = p.z - Math.cos(orbitYaw) * Math.cos(pitch) * dist;
    const groundY = this.terrain.getHeightAt(camX, camZ);
    const camY = Math.max(groundY + 1.8, p.y + 1.8 + Math.sin(pitch) * dist);

    const dirX = Math.sin(baseYaw);
    const dirZ = Math.cos(baseYaw);
    const sp = this.terrain.spawnPoint;
    const summit = this.terrain.summitPoint;
    const toSummitX = summit.x - sp.x;
    const toSummitZ = summit.z - sp.z;
    const toSummitDist = Math.hypot(toSummitX, toSummitZ);
    const summitAimX =
      toSummitDist > 1
        ? sp.x + (toSummitX / toSummitDist) * Math.min(toSummitDist, 14)
        : p.x + dirX * 11.0;
    const summitAimZ =
      toSummitDist > 1
        ? sp.z + (toSummitZ / toSummitDist) * Math.min(toSummitDist, 14)
        : p.z + dirZ * 11.0;

    this.titleCamPos.set(camX, camY, camZ);
    this.titleLookAt.set(
      p.x + dirX * 11.0 * 0.65 + (summitAimX - p.x) * 0.35,
      p.y + 4.4 + clamp((summit.y - p.y) * 0.06, 0, 2.8),
      p.z + dirZ * 11.0 * 0.65 + (summitAimZ - p.z) * 0.35,
    );
    this.camera.position.copy(this.titleCamPos);
    this.camera.lookAt(this.titleLookAt);
  }

  private computeDangerRatio(danger: DangerInfo): number {
    if (!danger.nearestKind) return 0;
    if (danger.state === 'attack') return 1;
    if (danger.state === 'chase') {
      return clamp(1 - (danger.nearestDist - 4) / 36, 0.55, 1);
    }
    if (danger.state === 'alert') {
      return clamp(1 - (danger.nearestDist - 8) / 32, 0.25, 0.65);
    }
    return clamp(1 - danger.nearestDist / 38, 0, 0.25);
  }

  private tick(now: number): void {
    if (this.disposed) return;

    const rawDt = (now - this.lastTimestamp) * 0.001;
    this.lastTimestamp = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.elapsed += dt;

    this.environment.update(dt, this.elapsed, this.player.state.position);
    this.resources.update(dt, this.elapsed);
    this.particles.update(dt);

    if (this.mode === 'title') {
      // Gentle living world behind title card
      this.npcGoats.setPredatorThreats([]);
      this.npcGoats.update(dt, this.player.state.position, false);
      this.crows.update(dt, {
        playerPos: this.player.state.position,
        playerYaw: this.player.state.yaw,
        playerGrounded: this.player.state.grounded,
        playerIsOnSteepCliff: false,
        playerSlopeDeg: 0,
        playerIsIdle: false,
        playerActionState: 'idle',
        mode: 'title',
      });
      this.rival.update(dt, {
        mode: 'title',
        playerPos: this.player.state.position,
        playerOnCliff: false,
        playerSprinting: false,
        playerMineralRush: false,
        playerScore: 0,
        predators: [],
        onClashPlayer: () => {},
        onToast: () => {},
      });
      this.player.rig.updateAnimation('idle', dt, 0);
      this.updateTitleCamera(dt);
      this.sound.setAmbient(clamp(this.player.state.position.y / 55, 0, 1), 0);
    } else if (this.mode === 'playing') {
      const preCrowStatus = this.crows.getStatus();
      const onCliffBefore = this.player.isOnSteepCliff();
      const slopeDegBefore = this.player.getCurrentSlopeDeg();

      // Edge-triggered E key check (prioritize NPC goat, then resource) — blocked while mesmerized/fallen
      const crowBlocksInput =
        preCrowStatus.phase === 'mesmerized' ||
        preCrowStatus.phase === 'falling' ||
        preCrowStatus.phase === 'feasting' ||
        this.player.state.actionState === 'mesmerized' ||
        this.player.state.actionState === 'crow_fall' ||
        this.player.state.actionState === 'crow_eaten';
      const pressedE = this.player.consumeInteractPressed();
      if (pressedE && !crowBlocksInput) {
        this.sound.unlock();
        this.handleInteract();
      }

      const playerHurt = this.player.state.actionState === 'hurt';
      this.npcGoats.setPredatorThreats(this.predators.getThreatSnapshots());
      const social = this.npcGoats.update(dt, this.player.state.position, playerHurt || crowBlocksInput);

      if (social.headbuttWon) {
        this.player.state.headbuttsWon += 1;
      }
      if (social.kidBorn) {
        this.player.state.kidsBorn += 1;
      }
      if (social.toast) {
        const tone = social.kidBorn
          ? 'love'
          : social.headbuttWon
            ? 'good'
            : social.playerPose === 'kiss' || social.playerPose === 'hump'
              ? 'love'
              : 'info';
        this.hud.pushToast(social.toast, tone);
      }
      if (social.cameraShake) {
        this.cameraRig.addShake(social.cameraShake);
      }

      const crowStatus = this.crows.update(dt, {
        playerPos: this.player.state.position,
        playerYaw: this.player.state.yaw,
        playerGrounded: this.player.state.grounded,
        playerIsOnSteepCliff: onCliffBefore,
        playerSlopeDeg: slopeDegBefore,
        playerIsIdle: this.player.isIdling(),
        playerActionState: this.player.state.actionState,
        mode: 'playing',
        onToast: (msg, tone) => this.hud.pushToast(msg, tone ?? 'info'),
      });
      if (crowStatus.phase === 'mesmerized') {
        this.npcGoats.cancelInteraction();
      }

      const crowOverride = this.crows.getPlayerOverride();
      const updateResult = this.player.update(
        dt,
        this.cameraRig.getYaw(),
        social.active && !crowOverride ? social : null,
        crowOverride,
      );

      if (updateResult.justCrashedFromCrowFall) {
        this.cameraRig.addShake(0.75);
      }

      // Backup consume check in case PlayerController surfaced a queued press
      if (updateResult.consumedInteract && !pressedE && !crowOverride) {
        this.handleInteract();
      }

      const onCliff = this.player.isOnSteepCliff();
      const elevation = Math.max(0, this.player.state.position.y);
      if (elevation > this.peakElevation) {
        this.peakElevation = elevation;
      }
      const playerScore = computeAlphaScore({
        grassEaten: this.player.state.grassEaten,
        saltLicked: this.player.state.saltLicked,
        waterDrunk: this.player.state.waterDrunk,
        headbuttsWon: this.player.state.headbuttsWon,
        kidsBorn: this.player.state.kidsBorn,
        peakElevation: this.peakElevation,
      });

      const playerBusyWithCrows =
        this.player.state.actionState === 'crow_fall' ||
        this.player.state.actionState === 'crow_eaten';
      const rivalTarget = this.rival.getPreyTarget();
      const targets: PreyTarget[] = [
        {
          id: 'player',
          isPlayer: true,
          position: this.player.state.position,
          onCliff,
        },
        ...(rivalTarget ? [rivalTarget] : []),
        ...this.npcGoats.getPreyTargets(),
      ];
      this.predators.update(dt, targets, {
        onAttackPlayer: (damage, knockbackDir, sourceLabel) => {
          if (playerBusyWithCrows) return;
          const applied = this.player.applyDamage(damage, knockbackDir, sourceLabel);
          if (applied) {
            this.npcGoats.cancelInteraction();
            this.cameraRig.addShake(0.45);
            this.hud.pushToast(`${sourceLabel} hit you (-${damage} HP)! Climb a cliff!`, 'danger');
          }
        },
        onAttackNpc: (goatId, damage, knockbackDir, sourceLabel) => {
          if (goatId === 'rival_alpha') {
            return this.rival.applyPredatorAttack(damage, knockbackDir, sourceLabel);
          }
          const prevNpc = this.npcGoats.getPreyTargets().find((g) => g.id === goatId);
          const npcDist = prevNpc
            ? Math.hypot(
                prevNpc.position.x - this.player.state.position.x,
                prevNpc.position.z - this.player.state.position.z,
              )
            : Infinity;
          const res = this.npcGoats.applyPredatorAttack(goatId, damage, knockbackDir);
          if (res.defeated && npcDist <= 40) {
            this.hud.pushToast(
              `${sourceLabel} caught another goat — run while it's busy!`,
              'info',
            );
          }
          return res;
        },
        onTargetSwitched: (sourceLabel, newTarget) => {
          if (newTarget === 'npc') {
            this.hud.pushToast(
              `${sourceLabel} went after another goat! Great escape!`,
              'good',
            );
          }
        },
      });

      this.rival.update(dt, {
        mode: 'playing',
        playerPos: this.player.state.position,
        playerOnCliff: onCliff,
        playerSprinting: this.player.state.isRunning,
        playerMineralRush: this.player.state.mineralRushTimer > 0,
        playerScore,
        predators: this.predators.getEntitiesInfo().map((p) => ({
          kind: p.kind,
          x: p.x,
          y: p.y,
          z: p.z,
          state: p.state,
          targetId: p.targetId,
        })),
        onClashPlayer: (res) => {
          if (playerBusyWithCrows) return;
          if (res.playerWon) {
            this.player.state.headbuttsWon += 1;
          }
          this.player.state.velocity.add(res.playerKnockback);
          this.cameraRig.addShake(res.cameraShake);
          this.hud.pushToast(res.toast, res.playerWon ? 'good' : 'danger');
        },
        onToast: (msg, tone) => this.hud.pushToast(msg, tone ?? 'info'),
      });
      const rivalStatus = this.rival.getStatus(playerScore);
      const rivalBlip = this.rival.getMinimapBlip();

      const lookUpCrows =
        crowStatus.phase === 'gathering' || crowStatus.phase === 'mesmerized';
      this.cameraRig.update(
        dt,
        this.player.state.position,
        onCliff,
        crowStatus.dizzyIntensity,
        lookUpCrows,
      );

      const prompt = crowBlocksInput ? null : this.buildInteractPrompt();
      const danger = this.predators.getDangerInfo(this.player.state.position);
      const blips: MinimapBlip[] = [
        ...this.terrain.waterHoles.map(
          (hole): MinimapBlip => ({ x: hole.x, z: hole.z, kind: 'water' }),
        ),
        ...this.resources.getMinimapBlips(),
        ...this.npcGoats.getMinimapBlips(),
        ...this.predators.getMinimapBlips(),
        ...this.crows.getMinimapBlips(),
        ...(rivalBlip ? [rivalBlip] : []),
      ];

      this.hud.update(
        this.player.state,
        prompt,
        danger,
        blips,
        this.player.getCurrentSlopeDeg(),
        onCliff,
        elevation,
        this.terrain.worldRadius,
        this.cameraRig.getYaw(),
        crowStatus,
        rivalStatus,
      );

      this.sound.setAmbient(
        clamp(elevation / 55, 0, 1),
        this.computeDangerRatio(danger),
      );

      // Detect death either from player.update (starvation/dehydration/crows) or from predator applyDamage
      if (updateResult.justDied || this.player.state.actionState === 'dead') {
        this.mode = 'gameover';
        this.sound.play('gameover');
        this.sound.setAmbient(clamp(elevation / 55, 0, 1), 0);
        this.hud.showGameOver(
          updateResult.causeOfDeath ?? 'Predator attack',
          this.player.state,
          rivalStatus,
        );
      }
    } else {
      // gameover: keep gentle world animation, feasting crows & slow orbit over fallen goat
      this.crows.update(dt, {
        playerPos: this.player.state.position,
        playerYaw: this.player.state.yaw,
        playerGrounded: this.player.state.grounded,
        playerIsOnSteepCliff: false,
        playerSlopeDeg: this.player.getCurrentSlopeDeg(),
        playerIsIdle: false,
        playerActionState: 'dead',
        mode: 'gameover',
      });
      this.rival.update(dt, {
        mode: 'gameover',
        playerPos: this.player.state.position,
        playerOnCliff: false,
        playerSprinting: false,
        playerMineralRush: false,
        playerScore: 0,
        predators: [],
        onClashPlayer: () => {},
        onToast: () => {},
      });
      this.cameraRig.update(dt, this.player.state.position, false, 0, false);
      this.sound.setAmbient(clamp(this.player.state.position.y / 55, 0, 1), 0);
    }

    this.renderer.render(this.scene, this.camera);
    this.rafId = requestAnimationFrame((t) => this.tick(t));
  }

  private teleportNear(target: TeleportTarget): boolean {
    const pos = this.player.state.position;
    let tx = pos.x;
    let tz = pos.z;
    let destX = pos.x;
    let destZ = pos.z;
    let found = false;

    if (target === 'grass' || target === 'salt') {
      const node = this.resources.findNearestByKind(pos, target);
      if (node) {
        tx = node.position.x;
        tz = node.position.z;
        const offsetDist = 2.0;
        // Prefer placing downhill or south-side for clear framing
        const n = this.terrain.getNormalAt(tx, tz, this.tempNormal);
        const dirLen = Math.hypot(n.x, n.z);
        const ox = dirLen > 0.15 ? n.x / dirLen : 0;
        const oz = dirLen > 0.15 ? n.z / dirLen : 1;
        destX = tx + ox * offsetDist;
        destZ = tz + oz * offsetDist;
        found = true;
      }
    } else if (target === 'water') {
      const hole = this.terrain.waterHoles[0];
      if (hole) {
        tx = hole.x;
        tz = hole.z;
        // Dry shoreline on south-east rim toward spawn facing the water center
        const sdx = this.terrain.spawnPoint.x - hole.x;
        const sdz = this.terrain.spawnPoint.z - hole.z;
        const slen = Math.hypot(sdx, sdz) || 1;
        const rimDist = hole.radius + 1.0;
        destX = hole.x + (sdx / slen) * rimDist;
        destZ = hole.z + (sdz / slen) * rimDist;
        found = true;
      }
    } else if (target === 'male_goat' || target === 'female_goat') {
      const variant = target === 'male_goat' ? 'male' : 'female';
      const npc = this.npcGoats.findNearestByGender(pos, variant);
      if (npc) {
        tx = npc.x;
        tz = npc.z;
        destX = tx + Math.sin(npc.yaw) * 3.1;
        destZ = tz + Math.cos(npc.yaw) * 3.1;
        found = true;
      }
    } else if (target === 'wolf' || target === 'lion' || target === 'bear') {
      const pred = this.predators.findNearestByKind(pos, target);
      if (pred) {
        tx = pred.x;
        tz = pred.z;
        destX = tx + 0;
        destZ = tz + 7.5;
        found = true;
      }
    } else if (target === 'cliff') {
      const cp = this.terrain.findCliffPoint();
      tx = cp.x;
      tz = cp.z;
      // Place directly on the dramatic steep face looking into the rock wall / upward
      destX = cp.x;
      destZ = cp.z;
      found = true;
    } else if (target === 'rival') {
      const rPos = this.rival.getPosition();
      tx = rPos.x;
      tz = rPos.z;
      // Place ~3.6m away on the downhill/south side facing the gleaming Golden Alpha
      const n = this.terrain.getNormalAt(tx, tz, this.tempNormal);
      const dirLen = Math.hypot(n.x, n.z);
      const ox = dirLen > 0.2 ? n.x / dirLen : 0;
      const oz = dirLen > 0.2 ? n.z / dirLen : 1;
      destX = tx + ox * 3.6;
      destZ = tz + oz * 3.6;
      found = true;
    } else if (target === 'buttress' || target === 'boulder') {
      const obs = this.environment.obstacles.getNearestObstacle(pos.x, pos.z, target);
      if (obs) {
        tx = obs.x;
        tz = obs.z;
        const baseAngle = Math.atan2(pos.z - obs.z, pos.x - obs.x);
        const angleOffsets = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6];
        let bestX: number | null = null;
        let bestZ: number | null = null;
        let fallbackX: number | null = null;
        let fallbackZ: number | null = null;

        for (const offset of angleOffsets) {
          const a = baseAngle + offset * (Math.PI / 6);
          const dirX = Math.cos(a);
          const dirZ = Math.sin(a);

          let firstClearD: number | null = null;
          for (let d = 0.5; d <= obs.radius + 2.5; d += 0.25) {
            const cx = obs.x + dirX * d;
            const cz = obs.z + dirZ * d;
            const cy = this.terrain.getHeightAt(cx, cz);
            if (!this.environment.obstacles.isInsideAny(cx, cy, cz, 0.7)) {
              firstClearD = d;
              break;
            }
          }
          if (firstClearD === null) continue;

          if (fallbackX === null) {
            fallbackX = obs.x + dirX * (firstClearD + 1.1);
            fallbackZ = obs.z + dirZ * (firstClearD + 1.1);
          }

          const candDist = firstClearD + 1.0;
          const candX = obs.x + dirX * candDist;
          const candZ = obs.z + dirZ * candDist;
          const candY = this.terrain.getHeightAt(candX, candZ);
          const camDist = candDist + 4.5;
          const camX = obs.x + dirX * camDist;
          const camZ = obs.z + dirZ * camDist;
          const camY = this.terrain.getHeightAt(camX, camZ);

          if (
            candDist <= obs.radius + 2.4 &&
            !this.environment.obstacles.isInsideAny(candX, candY, candZ, 1.1) &&
            !this.environment.obstacles.isInsideAny(camX, camY, camZ, 1.0) &&
            this.terrain.getSlopeAt(candX, candZ) < 0.48
          ) {
            bestX = candX;
            bestZ = candZ;
            break;
          }
        }

        const chosenX = bestX ?? fallbackX ?? obs.x + Math.cos(baseAngle) * (obs.radius + 1.8);
        const chosenZ = bestZ ?? fallbackZ ?? obs.z + Math.sin(baseAngle) * (obs.radius + 1.8);
        const probe = new THREE.Vector3(
          chosenX,
          this.terrain.getHeightAt(chosenX, chosenZ),
          chosenZ,
        );
        this.environment.obstacles.resolveHorizontal(probe, 0.7, 1.35);
        destX = probe.x;
        destZ = probe.z;
        found = true;
      }
    }

    if (!found) return false;

    const r = this.terrain.worldRadius - 2;
    destX = clamp(destX, -r, r);
    destZ = clamp(destZ, -r, r);

    let yaw: number;
    if (target === 'cliff') {
      const n = this.terrain.getNormalAt(destX, destZ, this.tempNormal);
      // Face into the cliff wall (-normal.xz) so the player sees the goat clinging uphill
      yaw = Math.atan2(-n.x, -n.z);
    } else {
      yaw = Math.atan2(tx - destX, tz - destZ);
    }

    this.npcGoats.cancelInteraction();
    this.player.teleportTo(destX, destZ, yaw);
    this.cameraRig.reset(this.player.state.position, yaw);
    return true;
  }

  private stageDecoyTest(kind: PredatorKind = 'wolf'): {
    ok: boolean;
    predatorId?: string;
    npcGoatId?: string;
    playerDist?: number;
    npcDist?: number;
  } {
    const pos = this.player.state.position;
    const preds = this.predators.getEntitiesInfo().filter((p) => p.kind === kind);
    if (preds.length === 0) return { ok: false };

    let nearest = preds[0];
    let nearestDist = Math.hypot(nearest.x - pos.x, nearest.z - pos.z);
    for (let i = 1; i < preds.length; i++) {
      const d = Math.hypot(preds[i].x - pos.x, preds[i].z - pos.z);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = preds[i];
      }
    }

    const maxR = Math.max(20, this.terrain.worldRadius - 6);
    const clampToRadius = (x: number, z: number): { x: number; z: number } => {
      const r = Math.hypot(x, z);
      if (r <= maxR) return { x, z };
      const s = maxR / r;
      return { x: x * s, z: z * s };
    };

    let bestPlayer = clampToRadius(nearest.x + 8.0, nearest.z);
    let bestNpc = clampToRadius(nearest.x - 7.0, nearest.z);
    let bestScore = Infinity;

    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      const pCand = clampToRadius(
        nearest.x + Math.cos(angle) * 8.0,
        nearest.z + Math.sin(angle) * 8.0,
      );
      const nCand = clampToRadius(
        nearest.x - Math.cos(angle) * 7.0,
        nearest.z - Math.sin(angle) * 7.0,
      );
      const pSlope = this.terrain.getSlopeAt(pCand.x, pCand.z);
      const nSlope = this.terrain.getSlopeAt(nCand.x, nCand.z);
      const score = pSlope + nSlope + Math.max(pSlope, nSlope) * 2.0;
      if (score < bestScore) {
        bestScore = score;
        bestPlayer = pCand;
        bestNpc = nCand;
      }
    }

    this.npcGoats.cancelInteraction();
    const npcGoatId = this.npcGoats.positionGoatForTest(bestNpc.x, bestNpc.z);
    if (!npcGoatId) return { ok: false };

    const playerYaw = Math.atan2(nearest.x - bestPlayer.x, nearest.z - bestPlayer.z);
    this.player.teleportTo(bestPlayer.x, bestPlayer.z, playerYaw);
    this.cameraRig.reset(this.player.state.position, playerYaw);

    return {
      ok: true,
      predatorId: nearest.id,
      npcGoatId,
      playerDist: Math.hypot(bestPlayer.x - nearest.x, bestPlayer.z - nearest.z),
      npcDist: Math.hypot(bestNpc.x - nearest.x, bestNpc.z - nearest.z),
    };
  }

  private setVitalsForTest(
    vitals: Partial<{
      health: number;
      hunger: number;
      water: number;
      salt: number;
      saltThirst: number;
      mineralRushTimer: number;
    }>,
  ): void {
    const s = this.player.state;
    if (typeof vitals.health === 'number' && Number.isFinite(vitals.health)) {
      s.health = clamp(vitals.health, 0, s.maxHealth);
    }
    if (typeof vitals.hunger === 'number' && Number.isFinite(vitals.hunger)) {
      s.hunger = clamp(vitals.hunger, 0, s.maxHunger);
    }
    if (typeof vitals.water === 'number' && Number.isFinite(vitals.water)) {
      s.water = clamp(vitals.water, 0, s.maxWater);
    }
    if (typeof vitals.salt === 'number' && Number.isFinite(vitals.salt)) {
      s.salt = clamp(vitals.salt, 0, s.maxSalt);
    }
    if (typeof vitals.saltThirst === 'number' && Number.isFinite(vitals.saltThirst)) {
      s.saltThirst = clamp(vitals.saltThirst, 0, 100);
    }
    if (typeof vitals.mineralRushTimer === 'number' && Number.isFinite(vitals.mineralRushTimer)) {
      s.mineralRushTimer = Math.max(0, vitals.mineralRushTimer);
    }
  }

  private getDebugState(): GoatSimDebugState {
    const s = this.player.state;
    return {
      mode: this.mode,
      position: { x: s.position.x, y: s.position.y, z: s.position.z },
      yaw: s.yaw,
      grounded: s.grounded,
      slopeDeg: this.player.getCurrentSlopeDeg(),
      onCliff: this.player.isOnSteepCliff(),
      health: s.health,
      hunger: s.hunger,
      salt: s.salt,
      water: s.water,
      saltThirst: s.saltThirst,
      waterDrainRate: this.player.getWaterDrainRate(),
      stamina: s.stamina,
      mineralRushTimer: s.mineralRushTimer,
      actionState: s.actionState,
      grassEaten: s.grassEaten,
      saltLicked: s.saltLicked,
      waterDrunk: s.waterDrunk,
      headbuttsWon: s.headbuttsWon,
      kidsBorn: s.kidsBorn,
      survivalTime: s.survivalTime,
      activeSocial: this.npcGoats.getActiveInteractionPhase(),
      maxCliffDeg: this.maxCliffDeg,
    };
  }

  private getDebugEntities(): GoatSimDebugEntities {
    const nodes = this.resources.getNodes();
    let grass = 0;
    let salt = 0;
    let cliffSalt = 0;

    for (const node of nodes) {
      if (node.kind === 'grass') {
        grass += 1;
      } else {
        salt += 1;
        if (
          this.terrain.getSlopeAt(node.position.x, node.position.z) >= 0.42 ||
          node.position.y >= 16
        ) {
          cliffSalt += 1;
        }
      }
    }

    return {
      predators: this.predators.getEntitiesInfo(),
      goats: this.npcGoats.getEntitiesInfo(),
      resourcesCount: { grass, salt, cliffSalt },
    };
  }

  private buildAlpineIbl(): THREE.WebGLRenderTarget {
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const sunDir = new THREE.Vector3(62, 76, 58).normalize();

    // Lightweight procedural alpine sky & ground hemisphere dome
    const domeGeo = new THREE.SphereGeometry(20, 24, 16);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uSunDir: { value: sunDir },
        uZenith: { value: new THREE.Color(0x2870c2) },
        uMidSky: { value: new THREE.Color(0x6db0ec) },
        uHorizon: { value: new THREE.Color(0xdce8f2) },
        uHorizonWarm: { value: new THREE.Color(0xffe1b4) },
        uGroundHorizon: { value: new THREE.Color(0x4b5f4b) },
        uGroundNadir: { value: new THREE.Color(0x3a4745) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform vec3 uZenith;
        uniform vec3 uMidSky;
        uniform vec3 uHorizon;
        uniform vec3 uHorizonWarm;
        uniform vec3 uGroundHorizon;
        uniform vec3 uGroundNadir;
        varying vec3 vDir;

        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
          float warmArc = pow(sunAmt, 2.2) * 0.72 + 0.22;
          vec3 horizonTint = mix(uHorizon, uHorizonWarm, warmArc);

          vec3 col;
          if (h >= 0.0) {
            col = mix(horizonTint, uMidSky, smoothstep(0.0, 0.28, h));
            col = mix(col, uZenith, smoothstep(0.24, 0.9, h));
          } else {
            vec3 groundCol = mix(uGroundHorizon, uGroundNadir, smoothstep(0.0, -0.55, h));
            col = mix(horizonTint * 0.65, groundCol, smoothstep(0.0, -0.14, h));
          }

          col += vec3(1.0, 0.91, 0.74) * pow(sunAmt, 12.0) * 0.35;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    envScene.add(dome);

    // Crisp warm sun sphere for specular glints on hooves, horns, eyes, and granite
    const sunGeo = new THREE.SphereGeometry(1.35, 12, 8);
    const sunMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xfff4d4).multiplyScalar(3.2),
      toneMapped: false,
    });
    const sunMesh = new THREE.Mesh(sunGeo, sunMat);
    sunMesh.position.copy(sunDir).multiplyScalar(14);
    envScene.add(sunMesh);

    const envRT = pmremGenerator.fromScene(envScene, 0.04);

    // Dispose temporary bake resources immediately; envRT is disposed in dispose()
    domeGeo.dispose();
    domeMat.dispose();
    sunGeo.dispose();
    sunMat.dispose();
    pmremGenerator.dispose();

    return envRT;
  }

  private checkAnimalClearance(): GoatSimClearanceReport {
    const entities: AnimalClearanceEntry[] = [];
    const visited = new Set<THREE.Object3D>();
    const samplePt = new THREE.Vector3();
    const upVec = new THREE.Vector3();

    const measureObject = (
      id: string,
      kind: string,
      obj: THREE.Object3D,
      fp: FootprintDims,
    ): AnimalClearanceEntry => {
      const localPoints: Array<[number, number]> = [
        [0, 0],
        [-fp.halfWid, -fp.halfLen],
        [fp.halfWid, -fp.halfLen],
        [-fp.halfWid, fp.halfLen],
        [fp.halfWid, fp.halfLen],
      ];

      let minClearance = Infinity;
      let maxClearance = -Infinity;

      for (const [lx, lz] of localPoints) {
        samplePt.set(lx, 0, lz).applyQuaternion(obj.quaternion).add(obj.position);
        const clearance = samplePt.y - this.terrain.getHeightAt(samplePt.x, samplePt.z);
        if (clearance < minClearance) minClearance = clearance;
        if (clearance > maxClearance) maxClearance = clearance;
      }

      const terrainY = this.terrain.getHeightAt(obj.position.x, obj.position.z);
      const quatYUp = upVec.set(0, 1, 0).applyQuaternion(obj.quaternion).y;

      return {
        id,
        kind,
        minClearance,
        maxClearance,
        y: obj.position.y,
        terrainY,
        quatYUp,
      };
    };

    // 1. Player goat
    visited.add(this.player.rig.group);
    entities.push(
      measureObject('player', 'player_goat', this.player.rig.group, ADULT_GOAT_FOOTPRINT),
    );

    // 1b. Golden Alpha Rival goat
    const rivalGroup = this.rival.getMeshGroup();
    visited.add(rivalGroup);
    entities.push(
      measureObject('rival_alpha', 'goat_rival', rivalGroup, { halfLen: 0.44, halfWid: 0.19 }),
    );

    // 2. NPC goats (including kids & golden kids)
    const goatInfos = this.npcGoats.getEntitiesInfo();
    const usedGoatIds = new Set<string>();
    let fallbackGoatIdx = 0;

    for (const child of this.scene.children) {
      if (visited.has(child) || !child.name.startsWith('goat_')) continue;
      visited.add(child);

      let matchedInfo: (typeof goatInfos)[number] | null = null;
      let bestDist = Infinity;
      for (const g of goatInfos) {
        if (usedGoatIds.has(g.id)) continue;
        const dist = Math.hypot(child.position.x - g.x, child.position.z - g.z);
        if (dist < bestDist) {
          bestDist = dist;
          matchedInfo = g;
        }
      }

      const useMatch = matchedInfo !== null && bestDist < 0.25 ? matchedInfo : null;
      if (useMatch) usedGoatIds.add(useMatch.id);

      const isKid = useMatch
        ? useMatch.variant === 'kid' || useMatch.variant === 'golden_kid'
        : child.name === 'goat_kid' || child.name === 'goat_golden_kid';
      const id = useMatch ? useMatch.id : `${child.name}_${fallbackGoatIdx++}`;
      const kind = useMatch ? `goat_${useMatch.variant}` : child.name;
      entities.push(
        measureObject(id, kind, child, isKid ? KID_GOAT_FOOTPRINT : ADULT_GOAT_FOOTPRINT),
      );
    }

    // 3. Predators (match unnamed scene Group children within 0.05m XZ, with 0.25m fallback)
    const predatorInfos = this.predators.getEntitiesInfo();
    for (const p of predatorInfos) {
      let matchedObj: THREE.Object3D | null = null;
      let bestDist = Infinity;

      for (const child of this.scene.children) {
        if (visited.has(child)) continue;
        if (child === this.environment.group) continue;
        if (!(child instanceof THREE.Group)) continue;
        if (child.name.startsWith('goat_')) continue;

        const dx = child.position.x - p.x;
        const dz = child.position.z - p.z;
        const xzDist = Math.hypot(dx, dz);
        const dy = Math.abs(child.position.y - p.y);
        if (xzDist <= 0.25 && dy <= 0.5 && xzDist < bestDist) {
          bestDist = xzDist;
          matchedObj = child;
        }
      }

      if (matchedObj) {
        visited.add(matchedObj);
        entities.push(
          measureObject(p.id, p.kind, matchedObj, PREDATOR_FOOTPRINTS[p.kind]),
        );
      }
    }

    let worstClippingDepth = 0;
    for (const e of entities) {
      if (e.minClearance < worstClippingDepth) {
        worstClippingDepth = e.minClearance;
      }
    }

    return {
      worstClippingDepth,
      entities,
    };
  }

  private checkObstaclePenetration(): {
    obstacleCount: number;
    maxDepth: number;
    entities: Array<{
      id: string;
      kind: string;
      depth: number;
      obstacleId: string | null;
    }>;
  } {
    const obs = this.environment.obstacles;
    const entities: Array<{
      id: string;
      kind: string;
      depth: number;
      obstacleId: string | null;
    }> = [];
    const probe = new THREE.Vector3();

    const record = (
      id: string,
      kind: string,
      x: number,
      y: number,
      z: number,
      radius: number,
      height: number,
    ) => {
      probe.set(x, y, z);
      const res = obs.checkEntityPenetration(probe, radius, height);
      entities.push({
        id,
        kind,
        depth: res.maxDepth,
        obstacleId: res.obstacleId,
      });
    };

    // 1. Player goat
    const ps = this.player.state.position;
    record('player', 'player_goat', ps.x, ps.y, ps.z, 0.64, 1.35);

    // 2. Golden Alpha Rival goat
    const rp = this.rival.getPosition();
    record('rival_alpha', 'goat_rival', rp.x, rp.y, rp.z, 0.66, 1.4);

    // 3. NPC goats
    for (const g of this.npcGoats.getEntitiesInfo()) {
      const isKid = g.variant === 'kid' || g.variant === 'golden_kid';
      record(
        g.id,
        `goat_${g.variant}`,
        g.x,
        g.y,
        g.z,
        isKid ? 0.36 : 0.62,
        isKid ? 0.75 : 1.3,
      );
    }

    // 4. Predators
    const predRadius: Record<PredatorKind, number> = { wolf: 0.58, lion: 0.62, bear: 0.85 };
    const predHeight: Record<PredatorKind, number> = { wolf: 1.2, lion: 1.25, bear: 1.8 };
    for (const p of this.predators.getEntitiesInfo()) {
      record(p.id, p.kind, p.x, p.y, p.z, predRadius[p.kind], predHeight[p.kind]);
    }

    let maxDepth = 0;
    for (const e of entities) {
      if (e.depth > maxDepth) maxDepth = e.depth;
    }

    return {
      obstacleCount: obs.getCount(),
      maxDepth,
      entities,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.onResize);
    delete window.__GOAT_SIM__;
    this.scene.environment = null;
    this.envRT.dispose();
    this.player.dispose();
    this.cameraRig.dispose();
    this.resources.dispose();
    this.environment.dispose();
    this.terrain.dispose();
    this.particles.dispose();
    this.sound.dispose();
    this.hud.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
