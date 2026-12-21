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

export type MapArchetype = 'grand_wall' | 'twin_peaks' | 'caldera_spires' | 'ridge_cascade';

export interface ButtressAnchor {
  x: number;
  z: number;
  h: number;
  w: number;
  d: number;
  tiltX: number;
  tiltZ: number;
}

export interface CliffZone {
  x: number;
  z: number;
  radius: number;
  minHeight: number;
}

export interface MapInfo {
  seed: string;
  seedInt: number;
  mapName: string;
  archetype: MapArchetype;
  maxCliffDeg: number;
  waterHoleCount: number;
  obstacleCount: number;
  summitPoint: { x: number; y: number; z: number };
  spawnPoint: { x: number; z: number };
}

export interface TerrainQuery {
  getHeightAt(x: number, z: number): number;
  getNormalAt(x: number, z: number, out?: THREE.Vector3): THREE.Vector3;
  getSlopeAt(x: number, z: number): number;
  getBiomeAt(x: number, z: number): Biome;
  readonly worldRadius: number;
  readonly spawnPoint: { x: number; z: number };
  readonly seed: string;
  readonly seedInt: number;
  readonly mapName: string;
  readonly archetype: MapArchetype;
  readonly waterHoles: readonly WaterHole[];
  readonly buttressAnchors: readonly ButtressAnchor[];
  readonly cliffZones: readonly CliffZone[];
  readonly summitPoint: { x: number; y: number; z: number };
  readonly initialYaw: number;
}

export interface ObstaclePenetrationResult {
  penetrated: boolean;
  maxDepth: number;
  obstacleId: string | null;
}

export interface ObstacleQuery {
  resolveHorizontal(
    pos: THREE.Vector3,
    entityRadius: number,
    entityHeight: number,
    outPushNormal?: THREE.Vector3,
  ): boolean;
  isInsideAny(x: number, y: number, z: number, margin: number): boolean;
  checkEntityPenetration(
    pos: THREE.Vector3,
    entityRadius: number,
    entityHeight: number,
  ): ObstaclePenetrationResult;
  getNearestObstacle(
    x: number,
    z: number,
    kind?: 'buttress' | 'boulder' | 'tree',
  ): { id: string; kind: 'buttress' | 'boulder' | 'tree'; x: number; z: number; radius: number; maxY: number } | null;
  getCount(): number;
}

export type GoatVariant = 'male' | 'female' | 'kid' | 'rival' | 'golden_kid';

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
  type: 'grass' | 'salt' | 'water' | 'goat_male' | 'goat_female' | 'goat_rival';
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
    | 'rival'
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

export type RivalDirective =
  | 'flee_cliff'
  | 'evade_crows'
  | 'eat_grass'
  | 'drink_water'
  | 'lick_salt'
  | 'court_nanny'
  | 'headbutt_player'
  | 'claim_summit';

export type JevConnectionStatus = 'connecting' | 'live' | 'error';

export interface RivalScoreStats {
  grassEaten: number;
  saltLicked: number;
  waterDrunk: number;
  headbuttsWon: number;
  kidsBorn: number;
  peakElevation: number;
}

export interface RivalStatus {
  score: number;
  playerScore: number;
  health: number;
  maxHealth: number;
  directive: RivalDirective;
  directiveLabel: string;
  jevStatus: JevConnectionStatus;
  lastLatencyMs: number | null;
  totalJevCalls: number;
  lastError: string | null;
  knockedOut: boolean;
  grassEaten: number;
  saltLicked: number;
  waterDrunk: number;
  headbuttsWon: number;
  kidsBorn: number;
}

export function computeAlphaScore(stats: RivalScoreStats): number {
  return (
    stats.grassEaten * 10 +
    stats.saltLicked * 20 +
    stats.waterDrunk * 15 +
    stats.headbuttsWon * 35 +
    stats.kidsBorn * 50 +
    Math.floor(Math.max(0, stats.peakElevation - 5)) * 2
  );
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
