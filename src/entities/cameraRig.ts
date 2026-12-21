import * as THREE from 'three';
import type { ObstacleQuery, TerrainQuery } from '../types';

const MIN_DISTANCE = 5.5;
const MAX_DISTANCE = 18.0;
const MIN_PITCH = 0.08; // ~4.6° above horizon
const MAX_PITCH = 1.18; // ~67.6° overhead
const TERRAIN_CLEARANCE = 1.6;
const TARGET_HEIGHT_OFFSET = 1.35;

/**
 * Smooth third-person follow camera orbiting behind the goat.
 * Yaw convention matches animal meshes: forward = (Math.sin(yaw), 0, Math.cos(yaw)).
 */
export class CameraRig {
  private readonly camera: THREE.PerspectiveCamera;
  private terrain: TerrainQuery;
  private readonly domElement: HTMLElement;
  private obstacles?: ObstacleQuery;

  private yaw = 0;
  private targetYaw = 0;
  private pitch = 0.36;
  private targetPitch = 0.36;
  private distance = 9.5;
  private targetDistance = 9.5;

  private dragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private shakeIntensity = 0;
  private shakeTime = 0;
  private dizzyClock = 0;
  private currentRoll = 0;
  private pitchBias = 0;

  private readonly keys = new Set<string>();
  private readonly smoothFocus = new THREE.Vector3();
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private initialized = false;

  private readonly onPointerDown: (e: PointerEvent) => void;
  private readonly onPointerMove: (e: PointerEvent) => void;
  private readonly onPointerUp: () => void;
  private readonly onWheel: (e: WheelEvent) => void;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onBlur: () => void;

  constructor(
    camera: THREE.PerspectiveCamera,
    terrain: TerrainQuery,
    domElement: HTMLElement,
    obstacles?: ObstacleQuery,
  ) {
    this.camera = camera;
    this.terrain = terrain;
    this.domElement = domElement;
    this.obstacles = obstacles;

    this.onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      this.dragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    };

    this.onPointerMove = (e: PointerEvent) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;

      // Drag right rotates view right (decreases yaw in +Z forward, +X left frame)
      this.targetYaw -= dx * 0.0058;
      this.targetPitch = Math.max(
        MIN_PITCH,
        Math.min(MAX_PITCH, this.targetPitch + dy * 0.0046),
      );
    };

    this.onPointerUp = () => {
      this.dragging = false;
    };

    this.onWheel = (e: WheelEvent) => {
      e.preventDefault();
      this.targetDistance = Math.max(
        MIN_DISTANCE,
        Math.min(MAX_DISTANCE, this.targetDistance + e.deltaY * 0.009),
      );
    };

    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
      }
      this.keys.add(e.code);
    };

    this.onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };

    this.onBlur = () => {
      this.dragging = false;
      this.keys.clear();
    };

    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    this.domElement.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  getYaw(): number {
    return this.yaw;
  }

  addShake(intensity: number): void {
    this.shakeIntensity = Math.min(1.6, Math.max(this.shakeIntensity, intensity));
  }

  setWorld(terrain: TerrainQuery, obstacles?: ObstacleQuery): void {
    this.terrain = terrain;
    this.obstacles = obstacles;
  }

  reset(targetPos: THREE.Vector3, initialYaw: number): void {
    this.yaw = initialYaw;
    this.targetYaw = initialYaw;
    this.pitch = 0.36;
    this.targetPitch = 0.36;
    this.distance = 9.5;
    this.targetDistance = 9.5;
    this.shakeIntensity = 0;
    this.dizzyClock = 0;
    this.currentRoll = 0;
    this.pitchBias = 0;
    this.dragging = false;

    this.smoothFocus.set(targetPos.x, targetPos.y + TARGET_HEIGHT_OFFSET, targetPos.z);
    this.initialized = true;
    this.applyCameraPosition();
  }

  update(
    dt: number,
    targetPos: THREE.Vector3,
    isClimbing = false,
    dizzyIntensity = 0,
    lookUpCrows = false,
  ): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);

    // Keyboard camera orbit fallback
    const keyTurnSpeed = 2.0;
    if (this.keys.has('ArrowLeft')) this.targetYaw += keyTurnSpeed * safeDt;
    if (this.keys.has('ArrowRight')) this.targetYaw -= keyTurnSpeed * safeDt;

    // Subtle distance pull-back when climbing steep cliff faces for dramatic framing
    const desiredDist = isClimbing
      ? Math.min(MAX_DISTANCE, this.targetDistance + 1.8)
      : this.targetDistance;

    const orbitBlend = 1 - Math.exp(-11 * safeDt);
    this.yaw += (this.targetYaw - this.yaw) * orbitBlend;
    this.pitch += (this.targetPitch - this.pitch) * orbitBlend;
    this.distance += (desiredDist - this.distance) * (1 - Math.exp(-7 * safeDt));

    const clampedDizzy = Math.max(0, Math.min(1, dizzyIntensity));
    const activeCrowCam = lookUpCrows || clampedDizzy > 0;
    const targetPitchBias = activeCrowCam ? Math.min(0, 0.06 - this.pitch) : 0;
    this.pitchBias += (targetPitchBias - this.pitchBias) * (1 - Math.exp(-3.5 * safeDt));
    if (Math.abs(this.pitchBias) < 0.0005 && !activeCrowCam) {
      this.pitchBias = 0;
    }

    if (clampedDizzy > 0.001) {
      this.dizzyClock += safeDt;
    }
    const targetRoll =
      clampedDizzy > 0.001 ? Math.sin(this.dizzyClock * 2.5) * 0.095 * clampedDizzy : 0;
    this.currentRoll += (targetRoll - this.currentRoll) * (1 - Math.exp(-6.5 * safeDt));
    if (Math.abs(this.currentRoll) < 0.0002 && clampedDizzy <= 0.001) {
      this.currentRoll = 0;
    }

    const focusY = targetPos.y + (isClimbing ? TARGET_HEIGHT_OFFSET + 0.35 : TARGET_HEIGHT_OFFSET);
    if (!this.initialized) {
      this.smoothFocus.set(targetPos.x, focusY, targetPos.z);
      this.initialized = true;
    } else {
      const followBlend = 1 - Math.exp(-10 * safeDt);
      this.smoothFocus.x += (targetPos.x - this.smoothFocus.x) * followBlend;
      this.smoothFocus.y += (focusY - this.smoothFocus.y) * followBlend;
      this.smoothFocus.z += (targetPos.z - this.smoothFocus.z) * followBlend;
    }

    this.applyCameraPosition();

    // Decaying camera shake for head-butts / predator hits
    if (this.shakeIntensity > 0.002) {
      this.shakeTime += safeDt * 42;
      const s = this.shakeIntensity * 0.24;
      this.camera.position.x += Math.sin(this.shakeTime * 1.3) * s;
      this.camera.position.y += Math.cos(this.shakeTime * 1.7) * s * 0.85;
      this.camera.position.z += Math.sin(this.shakeTime * 1.1 + 1.2) * s * 0.6;
      this.shakeIntensity *= Math.exp(-8.5 * safeDt);
    } else {
      this.shakeIntensity = 0;
    }
  }

  private applyCameraPosition(): void {
    const effectivePitch = Math.max(0.05, Math.min(MAX_PITCH, this.pitch + this.pitchBias));
    const horizDist = Math.cos(effectivePitch) * this.distance;
    const vertOffset = Math.sin(effectivePitch) * this.distance;

    // Camera sits behind the look heading: forward = (sin(yaw), 0, cos(yaw))
    const camX = this.smoothFocus.x - Math.sin(this.yaw) * horizDist;
    const camZ = this.smoothFocus.z - Math.cos(this.yaw) * horizDist;
    let camY = this.smoothFocus.y + vertOffset;

    // Clamp above terrain at camera position and midway sample so steep cliffs don't swallow view
    const groundAtCam = this.terrain.getHeightAt(camX, camZ);
    const minCamY = groundAtCam + TERRAIN_CLEARANCE;
    if (camY < minCamY) {
      camY = minCamY;
    }

    const midX = (this.smoothFocus.x + camX) * 0.5;
    const midZ = (this.smoothFocus.z + camZ) * 0.5;
    const groundAtMid = this.terrain.getHeightAt(midX, midZ);
    const minMidY = groundAtMid + TERRAIN_CLEARANCE * 0.7;
    if (camY < minMidY) {
      camY = Math.max(camY, minMidY);
    }

    this.desiredCamPos.set(camX, camY, camZ);
    if (this.obstacles?.resolveHorizontal(this.desiredCamPos, 0.55, 0.6)) {
      const groundAfter = this.terrain.getHeightAt(this.desiredCamPos.x, this.desiredCamPos.z);
      if (this.desiredCamPos.y < groundAfter + TERRAIN_CLEARANCE) {
        this.desiredCamPos.y = groundAfter + TERRAIN_CLEARANCE;
      }
    }
    this.camera.position.copy(this.desiredCamPos);

    this.lookTarget.set(
      this.smoothFocus.x,
      this.smoothFocus.y + 0.12,
      this.smoothFocus.z,
    );
    this.camera.lookAt(this.lookTarget);

    if (this.currentRoll !== 0) {
      this.camera.rotation.z += this.currentRoll;
    }
  }

  dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.domElement.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.keys.clear();
  }
}
