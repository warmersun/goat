import type * as THREE from 'three';

/**
 * Shared orientation convention for ALL animal meshes:
 * - Forward / nose points toward +Z in local space
 * - Rear / tail points toward -Z in local space
 * - Up is +Y
 * - Hooves / paws rest on y = 0 in the neutral pose
 * - Heading yaw uses: rotation.y = Math.atan2(dirX, dirZ)
 */

export type Biome = 'snow' | 'rock' | 'meadow' | 'valley';

export interface TerrainQuery {
  getHeightAt(x: number, z: number): number;
  getNormalAt(x: number, z: number, out?: THREE.Vector3): THREE.Vector3;
  getSlopeAt(x: number, z: number): number;
  getBiomeAt(x: number, z: number): Biome;
  readonly worldRadius: number;
  readonly spawnPoint: { x: number; z: number };
}

export type GoatVariant = 'male' | 'female' | 'kid';

export type GoatPose =
  | 'idle'
  | 'walk'
  | 'run'
  | 'jump'
  | 'eat'
  | 'lick'
  | 'drink'
  | 'headbutt_windup'
  | 'headbutt_charge'
  | 'headbutt_recoil'
  | 'kiss'
  | 'hump'
  | 'hurt'
  | 'mesmerized'
  | 'fall'
  | 'fallen';

export interface GoatRig {
  group: THREE.Group;
  headPivot: THREE.Group;
  updateAnimation(pose: GoatPose, dt: number, speedRatio: number, phase?: number): void;
  setTongueOut(amount: number): void;
  setHitFlash(active: boolean): void;
}

export type CreateGoatMeshFn = (variant: GoatVariant) => GoatRig;

export type ResourceKind = 'grass' | 'salt';

export interface ResourceNode {
  id: string;
  kind: ResourceKind;
  position: THREE.Vector3;
  amount: number;
  maxAmount: number;
}

export interface ResourceQuery {
  findNearestInteractable(pos: THREE.Vector3, maxDist: number): ResourceNode | null;
  consume(id: string, amount: number): number;
  getNodes(): readonly ResourceNode[];
  update(dt: number, elapsed: number): void;
}

export type PredatorKind = 'wolf' | 'lion' | 'bear';

export type PredatorAlertState = 'patrol' | 'alert' | 'chase' | 'attack' | 'retreat';

export interface DangerInfo {
  nearestKind: PredatorKind | null;
  nearestDist: number;
  state: PredatorAlertState;
  chasingCount: number;
}

export interface PreyTarget {
  id: string; // 'player' or NPC goat id
  isPlayer: boolean;
  position: THREE.Vector3;
  onCliff: boolean;
}

export type PlayerActionState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'jump'
  | 'eat'
  | 'lick'
  | 'drink'
  | 'headbutt'
  | 'mate'
  | 'hurt'
  | 'mesmerized'
  | 'crow_fall'
  | 'crow_eaten'
  | 'dead';

export interface PlayerState {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  yaw: number;
  grounded: boolean;
  isRunning: boolean;
  health: number;
  maxHealth: number;
  hunger: number;
  maxHunger: number;
  salt: number;
  maxSalt: number;
  water: number;
  maxWater: number;
  saltThirst: number;
  stamina: number;
  maxStamina: number;
  mineralRushTimer: number;
  actionState: PlayerActionState;
  actionTimer: number;
  invulnTimer: number;
  grassEaten: number;
  saltLicked: number;
  waterDrunk: number;
  headbuttsWon: number;
  kidsBorn: number;
  survivalTime: number;
}

export type InteractPrompt = {
  label: string;
  key: string;
  type: 'grass' | 'salt' | 'water' | 'goat_male' | 'goat_female';
  distance: number;
} | null;

export interface MinimapBlip {
  x: number;
  z: number;
  kind:
    | 'grass'
    | 'salt'
    | 'water'
    | 'goat_male'
    | 'goat_female'
    | 'goat_kid'
    | 'wolf'
    | 'lion'
    | 'bear'
    | 'crow';
  alert?: boolean;
}

export type AudioCue =
  | 'jump'
  | 'land'
  | 'eat'
  | 'lick'
  | 'drink'
  | 'bleat'
  | 'headbutt'
  | 'kiss'
  | 'hump'
  | 'kid_born'
  | 'wolf_howl'
  | 'lion_snarl'
  | 'bear_roar'
  | 'crow_caw'
  | 'crow_dizzy'
  | 'hurt'
  | 'gameover'
  | 'mineral_rush';

export interface SoundSystem {
  play(cue: AudioCue, volume?: number): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  unlock(): void;
  setAmbient(altitudeRatio: number, dangerRatio: number): void;
}

export interface ParticleSystem {
  emitGrass(pos: THREE.Vector3): void;
  emitSalt(pos: THREE.Vector3): void;
  emitWater(pos: THREE.Vector3): void;
  emitHearts(pos: THREE.Vector3, count?: number): void;
  emitImpact(pos: THREE.Vector3): void;
  emitDust(pos: THREE.Vector3): void;
  emitHit(pos: THREE.Vector3): void;
  emitFeathers(pos: THREE.Vector3): void;
  update(dt: number): void;
}

export type CrowPhase = 'ambient' | 'gathering' | 'mesmerized' | 'falling' | 'feasting';

export interface CrowStatus {
  phase: CrowPhase;
  cliffIdleTimer: number;
  mesmerizeProgress: number;
  isOnCliffForCrows: boolean;
  dizzyIntensity: number;
}

export interface CrowPlayerOverride {
  phase: CrowPhase;
  mesmerizeProgress: number;
  leadCrowPos: THREE.Vector3;
  fallLaunchDir: THREE.Vector3 | null;
}

export interface WaterHole {
  id: string;
  name: string;
  x: number;
  z: number;
  radius: number;
  waterY: number;
}

export interface SocialInteractionResult {
  active: boolean;
  playerPose: GoatPose | null;
  playerPositionOverride?: THREE.Vector3;
  playerYawOverride?: number;
  knockback?: THREE.Vector3;
  toast?: string;
  headbuttWon?: boolean;
  kidBorn?: boolean;
  cameraShake?: number;
}
