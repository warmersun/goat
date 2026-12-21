import * as THREE from 'three';
import type {
  MinimapBlip,
  ObstacleQuery,
  ResourceKind,
  ResourceNode,
  ResourceQuery,
  TerrainQuery,
  WaterHole,
} from '../types';

import { createSeededRng, deriveSubSeed } from './mapSeed';

function isNearAnyWaterHole(holes: readonly WaterHole[], x: number, z: number, margin: number): boolean {
  for (const hole of holes) {
    if (Math.hypot(x - hole.x, z - hole.z) < hole.radius + margin) return true;
  }
  return false;
}

const GRASS_COUNT = 40;
const SALT_COUNT = 20;

const GRASS_REGROW_RATE = 0.022; // ~45s full regrowth
const SALT_REGROW_RATE = 0.018; // ~55s full regrowth

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Tapered curved grass blade geometry with vertex colors (deep emerald base -> sunlit golden tip) */
function createGrassBladeGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  // 3 stacked quads tapering to a crisp tip curving outward in +Z
  const positions = new Float32Array([
    // segment 0
    -0.06, 0.0, 0.0,   0.06, 0.0, 0.0,   -0.048, 0.28, 0.03,
    0.06, 0.0, 0.0,    0.048, 0.28, 0.03, -0.048, 0.28, 0.03,
    // segment 1
    -0.048, 0.28, 0.03, 0.048, 0.28, 0.03, -0.03, 0.56, 0.11,
    0.048, 0.28, 0.03,  0.03, 0.56, 0.11,  -0.03, 0.56, 0.11,
    // tip triangle
    -0.03, 0.56, 0.11,  0.03, 0.56, 0.11,  0.0, 0.84, 0.24,
  ]);

  const cBase = new THREE.Color(0x1f6e2d);
  const cMid = new THREE.Color(0x47a83f);
  const cHigh = new THREE.Color(0x9ac743);
  const cTip = new THREE.Color(0xe6d45a);

  const colors = new Float32Array([
    cBase.r, cBase.g, cBase.b, cBase.r, cBase.g, cBase.b, cMid.r, cMid.g, cMid.b,
    cBase.r, cBase.g, cBase.b, cMid.r, cMid.g, cMid.b,    cMid.r, cMid.g, cMid.b,

    cMid.r, cMid.g, cMid.b,    cMid.r, cMid.g, cMid.b,    cHigh.r, cHigh.g, cHigh.b,
    cMid.r, cMid.g, cMid.b,    cHigh.r, cHigh.g, cHigh.b, cHigh.r, cHigh.g, cHigh.b,

    cHigh.r, cHigh.g, cHigh.b, cHigh.r, cHigh.g, cHigh.b, cTip.r, cTip.g, cTip.b,
  ]);

  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Soft radial-gradient glow texture for crystalline salt lick aura (no faceted edges) */
function createSaltGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(235, 253, 255, 0.85)');
  grad.addColorStop(0.26, 'rgba(138, 240, 255, 0.45)');
  grad.addColorStop(0.58, 'rgba(82, 214, 242, 0.14)');
  grad.addColorStop(1.0, 'rgba(82, 214, 242, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface VisualEntry {
  node: ResourceNode;
  group: THREE.Group;
  blades?: Array<{
    mesh: THREE.Mesh;
    baseRotX: number;
    baseRotZ: number;
    baseScaleX: number;
    baseScaleY: number;
    phase: number;
  }>;
  crystalGroup?: THREE.Group;
  crystalMat?: THREE.MeshStandardMaterial;
  beacon?: THREE.Sprite;
  beaconMat?: THREE.SpriteMaterial;
  phase: number;
}

export class ResourceSystem implements ResourceQuery {
  private readonly scene: THREE.Scene;
  private terrain: TerrainQuery;
  private obstacles?: ObstacleQuery;
  private readonly container: THREE.Group;
  private readonly entries: VisualEntry[] = [];
  private readonly nodes: ResourceNode[] = [];
  private readonly nodeById = new Map<string, VisualEntry>();

  private readonly grassBladeGeo: THREE.BufferGeometry;
  private readonly grassBladeMat: THREE.MeshStandardMaterial;
  private readonly grassMoundGeo: THREE.BufferGeometry;
  private readonly grassMoundMat: THREE.MeshStandardMaterial;

  private readonly saltBaseGeo: THREE.BufferGeometry;
  private readonly saltBaseMat: THREE.MeshStandardMaterial;
  private readonly saltCrystalGeo: THREE.BufferGeometry;
  private readonly saltGlowTex: THREE.CanvasTexture;

  constructor(scene: THREE.Scene, terrain: TerrainQuery, obstacles?: ObstacleQuery) {
    this.scene = scene;
    this.terrain = terrain;
    this.obstacles = obstacles;
    this.container = new THREE.Group();
    this.container.name = 'alpine-resources';
    this.scene.add(this.container);

    this.grassBladeGeo = createGrassBladeGeometry();
    this.grassBladeMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    this.grassMoundGeo = new THREE.CylinderGeometry(0.68, 0.92, 0.14, 7);
    this.grassMoundMat = new THREE.MeshStandardMaterial({
      color: 0x3b692e,
      roughness: 0.95,
      flatShading: true,
    });

    this.saltBaseGeo = new THREE.DodecahedronGeometry(0.62, 0);
    this.saltBaseMat = new THREE.MeshStandardMaterial({
      color: 0x3c434f,
      roughness: 0.94,
      flatShading: true,
    });
    this.saltCrystalGeo = new THREE.OctahedronGeometry(0.32, 0);
    this.saltGlowTex = createSaltGlowTexture();

    this.populate();
  }

  private clearEntries(): void {
    for (const entry of this.entries) {
      this.container.remove(entry.group);
      // Dispose per-node materials created for each salt lick; shared assets stay alive until dispose()
      entry.crystalMat?.dispose();
      entry.beaconMat?.dispose();
    }
    this.entries.length = 0;
    this.nodes.length = 0;
    this.nodeById.clear();
  }

  rebuild(terrain: TerrainQuery, obstacles?: ObstacleQuery): void {
    this.clearEntries();
    this.terrain = terrain;
    this.obstacles = obstacles;
    this.populate();
  }

  dispose(): void {
    this.clearEntries();
    this.scene.remove(this.container);
    this.grassBladeGeo.dispose();
    this.grassBladeMat.dispose();
    this.grassMoundGeo.dispose();
    this.grassMoundMat.dispose();
    this.saltBaseGeo.dispose();
    this.saltBaseMat.dispose();
    this.saltCrystalGeo.dispose();
    this.saltGlowTex.dispose();
  }

  private populate(): void {
    const rng = createSeededRng(deriveSubSeed(this.terrain.seedInt, 0x524553));
    const sp = this.terrain.spawnPoint;
    const maxPlaceR = Math.max(24, this.terrain.worldRadius - 12);
    const scanMaxR = Math.max(22, this.terrain.worldRadius - 14);
    const holes = this.terrain.waterHoles;

    // Orient guaranteed near-spawn discovery spots relative to initialYaw
    // (forward vector convention: (sin(yaw), cos(yaw)))
    const fwdX = Math.sin(this.terrain.initialYaw);
    const fwdZ = Math.cos(this.terrain.initialYaw);
    const offsetFromSpawn = (angleRel: number, dist: number): { x: number; z: number } => {
      const sinA = Math.sin(angleRel);
      const cosA = Math.cos(angleRel);
      const dirX = fwdX * cosA + fwdZ * sinA;
      const dirZ = -fwdX * sinA + fwdZ * cosA;
      return { x: sp.x + dirX * dist, z: sp.z + dirZ * dist };
    };

    // -------------------------------------------------------------------------
    // 1) 40 SWAYING MULTI-BLADE GRASS PATCHES
    // Guarantee 4 grass patches within 8–14m of spawnPoint!
    // -------------------------------------------------------------------------
    const grassPositions: Array<{ x: number; z: number }> = [];

    const guaranteedGrassTargets = [
      offsetFromSpawn(0.55, 9.2 + rng() * 2.2),   // ~9–11m front-right
      offsetFromSpawn(-0.62, 9.0 + rng() * 2.2),  // ~9–11m front-left
      offsetFromSpawn(1.62, 10.2 + rng() * 2.4),  // ~10–13m right flank
      offsetFromSpawn(-2.12, 10.2 + rng() * 2.4), // ~10–13m back-left flank
    ];

    for (const target of guaranteedGrassTargets) {
      const snapped = this.findNearestValidSpot(target.x, target.z, 0.28, 2.8, 22, 6.5, 0.95, 0.8);
      if (snapped && !grassPositions.some((p) => Math.hypot(p.x - snapped.x, p.z - snapped.z) < 3.6)) {
        grassPositions.push(snapped);
      }
    }

    // Extra ring search near spawn if any of the 4 guaranteed patches got blocked
    let nearGrassTries = 0;
    while (grassPositions.length < 4 && nearGrassTries < 160) {
      nearGrassTries++;
      const angle = rng() * Math.PI * 2;
      const dist = 8.0 + rng() * 6.0;
      const x = sp.x + Math.cos(angle) * dist;
      const z = sp.z + Math.sin(angle) * dist;
      if (Math.hypot(x, z) >= maxPlaceR) continue;
      if (isNearAnyWaterHole(holes, x, z, 0.8)) continue;
      const h = this.terrain.getHeightAt(x, z);
      const slope = this.terrain.getSlopeAt(x, z);
      if (slope > 0.34 || h < 2.6 || h > 24) continue;
      if (this.obstacles?.isInsideAny(x, h, z, 0.95)) continue;
      if (grassPositions.some((p) => Math.hypot(p.x - x, p.z - z) < 3.6)) continue;
      grassPositions.push({ x, z });
    }

    const fillGrass = (maxAttempts: number, minDist: number, maxSlope: number, maxH: number) => {
      let tries = 0;
      while (grassPositions.length < GRASS_COUNT && tries < maxAttempts) {
        tries++;
        const angle = rng() * Math.PI * 2;
        const rad = 8 + Math.sqrt(rng()) * (maxPlaceR - 8);
        const x = Math.cos(angle) * rad;
        const z = Math.sin(angle) * rad;

        if (isNearAnyWaterHole(holes, x, z, 0.65)) continue;

        const h = this.terrain.getHeightAt(x, z);
        const slope = this.terrain.getSlopeAt(x, z);
        if (slope >= maxSlope || h < 2.9 || h > maxH) continue;
        if (this.obstacles?.isInsideAny(x, h, z, 0.95)) continue;

        if (grassPositions.some((p) => Math.hypot(p.x - x, p.z - z) < minDist)) continue;
        grassPositions.push({ x, z });
      }
    };

    fillGrass(1800, 5.4, 0.28, 22);
    if (grassPositions.length < GRASS_COUNT) fillGrass(1200, 3.8, 0.36, 26);

    grassPositions.forEach((p, idx) => {
      this.createGrassPatch(`grass-${idx + 1}`, p.x, p.z, rng);
    });

    // -------------------------------------------------------------------------
    // 2) 20 SHIMMERING CRYSTALLINE SALT LICKS
    // - 2 accessible outcrops within 16–22m of spawnPoint
    // - >= 12 dramatic cliff/spire salt licks across cliffZones & steep walls
    // - Remaining up to 20 on rugged rock outcrops / escarpments
    // -------------------------------------------------------------------------
    const saltPositions: Array<{ x: number; z: number; h: number; slope: number }> = [];

    // 2a) Two guaranteed accessible discovery salt licks near spawn (16–22m away)
    const nearSaltTargets = [
      offsetFromSpawn(0.46, 17.5 + rng() * 2.2),  // ~17.5–19.7m front-right
      offsetFromSpawn(-0.56, 17.0 + rng() * 2.4), // ~17.0–19.4m front-left
    ];
    for (const target of nearSaltTargets) {
      const snapped = this.findNearestValidSpot(target.x, target.z, 0.52, 3.0, 26, 7.5, 1.15, 1.6);
      if (snapped && !saltPositions.some((p) => Math.hypot(p.x - snapped.x, p.z - snapped.z) < 5.0)) {
        saltPositions.push({
          x: snapped.x,
          z: snapped.z,
          h: this.terrain.getHeightAt(snapped.x, snapped.z),
          slope: this.terrain.getSlopeAt(snapped.x, snapped.z),
        });
      }
    }

    let nearSaltTries = 0;
    while (saltPositions.length < 2 && nearSaltTries < 160) {
      nearSaltTries++;
      const angle = rng() * Math.PI * 2;
      const dist = 16.0 + rng() * 6.0;
      const x = sp.x + Math.cos(angle) * dist;
      const z = sp.z + Math.sin(angle) * dist;
      if (Math.hypot(x, z) >= maxPlaceR) continue;
      if (isNearAnyWaterHole(holes, x, z, 1.6)) continue;
      const h = this.terrain.getHeightAt(x, z);
      const slope = this.terrain.getSlopeAt(x, z);
      if (slope > 0.62 || h < 2.8 || h > 30) continue;
      if (this.obstacles?.isInsideAny(x, h, z, 1.15)) continue;
      if (saltPositions.some((p) => Math.hypot(p.x - x, p.z - z) < 5.0)) continue;
      saltPositions.push({ x, z, h, slope });
    }

    const nearSaltCount = saltPositions.length;

    // 2b) Collect cliff/spire candidates across cliffZones AND general steep walls
    type SaltCandidate = { x: number; z: number; h: number; slope: number; zoneIdx: number };
    const zoneCandidates: SaltCandidate[] = [];
    const generalSteepCandidates: SaltCandidate[] = [];
    const cliffZones = this.terrain.cliffZones;
    const scanStep = 2.6;

    for (let z = -scanMaxR; z <= scanMaxR; z += scanStep) {
      for (let x = -scanMaxR; x <= scanMaxR; x += scanStep) {
        if (Math.hypot(x, z) >= scanMaxR) continue;
        if (isNearAnyWaterHole(holes, x, z, 1.6)) continue;

        const h = this.terrain.getHeightAt(x, z);
        if (h < 10.5 || h > 50) continue;
        const slope = this.terrain.getSlopeAt(x, z);
        const isSteepWall = slope >= 0.42 && h >= 10.5 && h <= 50;
        const isHighLedge = h >= 16.5 && h <= 50 && slope <= 0.88;
        if (!isSteepWall && !isHighLedge) continue;

        // Check membership in any terrain cliff zone
        let matchedZone = -1;
        for (let zi = 0; zi < cliffZones.length; zi++) {
          const cz = cliffZones[zi];
          if (Math.hypot(x - cz.x, z - cz.z) <= cz.radius + 4.0 && h >= Math.max(10.5, cz.minHeight * 0.72)) {
            matchedZone = zi;
            break;
          }
        }

        if (matchedZone === -1 && !isSteepWall) continue;
        if (this.obstacles?.isInsideAny(x, h, z, 1.15)) continue;

        if (matchedZone >= 0) {
          zoneCandidates.push({ x, z, h, slope, zoneIdx: matchedZone });
        }
        if (isSteepWall) {
          generalSteepCandidates.push({ x, z, h, slope, zoneIdx: matchedZone });
        }
      }
    }

    const targetCliffSalts = 12;
    let cliffSaltAdded = 0;

    const pickFromPool = (pool: SaltCandidate[], maxToAdd: number, minDist: number): number => {
      let tries = 0;
      let added = 0;
      while (added < maxToAdd && cliffSaltAdded < targetCliffSalts && tries < 400 && pool.length > 0) {
        tries++;
        const cand = pool[Math.floor(rng() * pool.length)];
        if (saltPositions.some((p) => Math.hypot(p.x - cand.x, p.z - cand.z) < minDist)) continue;
        saltPositions.push({ x: cand.x, z: cand.z, h: cand.h, slope: cand.slope });
        added++;
        cliffSaltAdded++;
      }
      return added;
    };

    // Distribute cliff salt licks across every cliff zone so all archetypes look dramatic
    if (cliffZones.length > 0) {
      const perZoneQuota = Math.max(1, Math.floor(targetCliffSalts / cliffZones.length));
      for (let zi = 0; zi < cliffZones.length && cliffSaltAdded < targetCliffSalts; zi++) {
        const pool = zoneCandidates.filter((c) => c.zoneIdx === zi);
        const steepPool = pool.filter((c) => c.slope >= 0.42);
        const addedSteep = pickFromPool(steepPool, perZoneQuota, 7.2);
        if (addedSteep < perZoneQuota) {
          pickFromPool(pool, perZoneQuota - addedSteep, 7.2);
        }
      }
    }

    // Top up to >= 12 dramatic cliff/spire salt licks from zone candidates, then general steep walls
    if (cliffSaltAdded < targetCliffSalts) {
      pickFromPool(zoneCandidates, targetCliffSalts - cliffSaltAdded, 7.2);
    }
    if (cliffSaltAdded < targetCliffSalts) {
      pickFromPool(generalSteepCandidates, targetCliffSalts - cliffSaltAdded, 7.2);
    }
    if (cliffSaltAdded < targetCliffSalts) {
      pickFromPool(generalSteepCandidates, targetCliffSalts - cliffSaltAdded, 5.8);
    }
    if (cliffSaltAdded < targetCliffSalts) {
      pickFromPool(zoneCandidates, targetCliffSalts - cliffSaltAdded, 5.2);
    }
    if (cliffSaltAdded < targetCliffSalts) {
      pickFromPool(generalSteepCandidates, targetCliffSalts - cliffSaltAdded, 4.4);
    }

    // 2c) Fill remaining up to SALT_COUNT with rocky ridges/escarpment outcrops
    const fillOutcropSalt = (maxAttempts: number, minDist: number, minH: number, preferRocky: boolean) => {
      let tries = 0;
      while (saltPositions.length < SALT_COUNT && tries < maxAttempts) {
        tries++;
        const angle = rng() * Math.PI * 2;
        const rad = 14 + Math.sqrt(rng()) * Math.max(12, maxPlaceR - 14);
        const x = Math.cos(angle) * rad;
        const z = Math.sin(angle) * rad;
        if (isNearAnyWaterHole(holes, x, z, 2.2)) continue;

        const h = this.terrain.getHeightAt(x, z);
        const slope = this.terrain.getSlopeAt(x, z);
        if (h < minH || h > 52) continue;
        if (preferRocky && slope < 0.25 && h < 11.5) continue;
        if (this.obstacles?.isInsideAny(x, h, z, 1.15)) continue;
        if (saltPositions.length < nearSaltCount + targetCliffSalts && slope < 0.42 && h < 16) continue;
        if (saltPositions.some((p) => Math.hypot(p.x - x, p.z - z) < minDist)) continue;

        saltPositions.push({ x, z, h, slope });
      }
    };

    fillOutcropSalt(1400, 7.5, 5.5, true);
    if (saltPositions.length < SALT_COUNT) fillOutcropSalt(1000, 5.5, 4.0, false);

    saltPositions.slice(0, SALT_COUNT).forEach((p, idx) => {
      this.createSaltLick(`salt-${idx + 1}`, p.x, p.z, rng);
    });
  }

  private findNearestValidSpot(
    tx: number,
    tz: number,
    maxSlope: number,
    minY: number,
    maxY: number,
    searchRadius: number,
    obstacleMargin = 0.95,
    waterMargin = 0.8,
  ): { x: number; z: number } | null {
    const maxPlaceR = Math.max(24, this.terrain.worldRadius - 12);
    const holes = this.terrain.waterHoles;

    // Strict pass
    for (let r = 0; r <= searchRadius; r += 0.9) {
      const steps = r === 0 ? 1 : 12;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x = tx + Math.cos(a) * r;
        const z = tz + Math.sin(a) * r;
        if (Math.hypot(x, z) >= maxPlaceR) continue;
        if (isNearAnyWaterHole(holes, x, z, waterMargin)) continue;
        const h = this.terrain.getHeightAt(x, z);
        const slope = this.terrain.getSlopeAt(x, z);
        if (slope <= maxSlope && h >= minY && h <= maxY) {
          if (this.obstacles?.isInsideAny(x, h, z, obstacleMargin)) continue;
          return { x, z };
        }
      }
    }

    // Relaxed pass (still strictly outside waterHoles, obstacles, and world margin)
    const relaxedRadius = searchRadius + 4.0;
    for (let r = 0; r <= relaxedRadius; r += 1.2) {
      const steps = r === 0 ? 1 : 14;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x = tx + Math.cos(a) * r;
        const z = tz + Math.sin(a) * r;
        if (Math.hypot(x, z) >= maxPlaceR) continue;
        if (isNearAnyWaterHole(holes, x, z, waterMargin)) continue;
        const h = this.terrain.getHeightAt(x, z);
        const slope = this.terrain.getSlopeAt(x, z);
        if (slope <= Math.max(maxSlope, 0.72) && h >= 2.2) {
          if (this.obstacles?.isInsideAny(x, h, z, obstacleMargin)) continue;
          return { x, z };
        }
      }
    }

    return null;
  }

  private createGrassPatch(id: string, x: number, z: number, rng: () => number): void {
    const y = this.terrain.getHeightAt(x, z);
    const normal = this.terrain.getNormalAt(x, z);

    const group = new THREE.Group();
    group.position.set(x, y, z);
    // Align softly with local gentle slope
    const up = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(up, normal.clone().lerp(up, 0.55).normalize());
    group.quaternion.copy(q);

    const mound = new THREE.Mesh(this.grassMoundGeo, this.grassMoundMat);
    mound.position.y = 0.02;
    mound.receiveShadow = true;
    group.add(mound);

    const blades: NonNullable<VisualEntry['blades']> = [];
    const bladeCount = 11 + Math.floor(rng() * 3);
    for (let i = 0; i < bladeCount; i++) {
      const blade = new THREE.Mesh(this.grassBladeGeo, this.grassBladeMat);
      const a = (i / bladeCount) * Math.PI * 2 + (rng() - 0.5) * 0.4;
      const dist = 0.08 + rng() * 0.58;
      blade.position.set(Math.cos(a) * dist, 0.02, Math.sin(a) * dist);
      blade.rotation.y = a + (rng() - 0.5) * 0.8;
      const baseRotX = 0.08 + rng() * 0.24;
      const baseRotZ = (rng() - 0.5) * 0.16;
      blade.rotation.x = baseRotX;
      blade.rotation.z = baseRotZ;
      const baseScaleX = 0.95 + rng() * 0.4;
      const baseScaleY = 0.85 + rng() * 0.65;
      blade.scale.set(baseScaleX, baseScaleY, 1.0);
      blade.castShadow = true;
      group.add(blade);

      blades.push({ mesh: blade, baseRotX, baseRotZ, baseScaleX, baseScaleY, phase: rng() * Math.PI * 2 });
    }

    this.container.add(group);

    const node: ResourceNode = {
      id,
      kind: 'grass',
      position: new THREE.Vector3(x, y, z),
      amount: 1,
      maxAmount: 1,
    };

    const entry: VisualEntry = { node, group, blades, phase: rng() * Math.PI * 2 };
    this.nodes.push(node);
    this.entries.push(entry);
    this.nodeById.set(id, entry);
  }

  private createSaltLick(id: string, x: number, z: number, rng: () => number): void {
    const y = this.terrain.getHeightAt(x, z);
    const normal = this.terrain.getNormalAt(x, z);
    const slope = clamp(1 - normal.y, 0, 1);

    // Align strictly to terrain normal on steep cliffs so clusters anchor flush into granite walls;
    // slightly soften tilt only on gentle meadows.
    const up = new THREE.Vector3(0, 1, 0);
    const upBlend = slope >= 0.35 ? 0.0 : 0.12;
    const orientNormal = normal.clone().lerp(up, upBlend).normalize();

    // Sink base into the slope/wall so curved or steep rock facets never reveal a gap behind the cluster.
    const sink = 0.22 + slope * 0.44;
    const surfacePos = new THREE.Vector3(x, y, z);

    const group = new THREE.Group();
    group.position.copy(surfacePos).addScaledVector(orientNormal, -sink);
    group.quaternion.setFromUnitVectors(up, orientNormal);

    // Thick rooted dark mineral rock encrustation base penetrating deeply into the cliff face
    const rockBase = new THREE.Mesh(this.saltBaseGeo, this.saltBaseMat);
    rockBase.scale.set(1.38, 1.05, 1.28);
    rockBase.position.y = 0.02;
    rockBase.rotation.y = rng() * Math.PI;
    rockBase.castShadow = true;
    rockBase.receiveShadow = true;
    group.add(rockBase);

    const crystalMat = new THREE.MeshStandardMaterial({
      color: 0xe6fcff,
      emissive: 0x67e8f9,
      emissiveIntensity: 0.72,
      roughness: 0.16,
      metalness: 0.12,
      transparent: true,
      opacity: 0.94,
    });

    const crystalGroup = new THREE.Group();
    // Place crystal bases near the rock surface so spires jut boldly outward from the anchored collar
    crystalGroup.position.y = 0.12 + sink * 0.72;
    group.add(crystalGroup);

    // Main angled glowing crystal spires
    const crystalSpecs = [
      { pos: [0.0, 0.42, 0.0], scale: [0.78, 2.0, 0.78], rx: 0.08, rz: -0.1 },
      { pos: [0.3, 0.28, 0.16], scale: [0.58, 1.42, 0.55], rx: 0.34, rz: -0.42 },
      { pos: [-0.28, 0.3, -0.14], scale: [0.56, 1.5, 0.54], rx: -0.28, rz: 0.38 },
      { pos: [0.08, 0.22, -0.32], scale: [0.46, 1.18, 0.45], rx: -0.48, rz: 0.12 },
      { pos: [-0.22, 0.18, 0.28], scale: [0.42, 1.02, 0.44], rx: 0.44, rz: 0.34 },
    ];
    for (const cs of crystalSpecs) {
      const m = new THREE.Mesh(this.saltCrystalGeo, crystalMat);
      m.position.set(cs.pos[0], cs.pos[1], cs.pos[2]);
      m.scale.set(cs.scale[0], cs.scale[1], cs.scale[2]);
      m.rotation.set(cs.rx, rng() * Math.PI, cs.rz);
      m.castShadow = true;
      crystalGroup.add(m);
    }

    // Soft additive radial-gradient shimmer sprite (no hard faceted polygon edges)
    const beaconMat = new THREE.SpriteMaterial({
      map: this.saltGlowTex,
      color: 0xa5f3fc,
      transparent: true,
      opacity: 0.46,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beacon = new THREE.Sprite(beaconMat);
    beacon.position.y = 0.55;
    beacon.scale.set(2.4, 2.4, 1);
    crystalGroup.add(beacon);

    this.container.add(group);

    const node: ResourceNode = {
      id,
      kind: 'salt',
      position: surfacePos,
      amount: 1,
      maxAmount: 1,
    };

    const entry: VisualEntry = {
      node,
      group,
      crystalGroup,
      crystalMat,
      beacon,
      beaconMat,
      phase: rng() * Math.PI * 2,
    };
    this.nodes.push(node);
    this.entries.push(entry);
    this.nodeById.set(id, entry);
  }

  findNearestInteractable(pos: THREE.Vector3, maxDist: number): ResourceNode | null {
    let best: ResourceNode | null = null;
    let bestDistSq = maxDist * maxDist;
    for (const node of this.nodes) {
      if (node.amount <= 0.15) continue;
      const dSq = pos.distanceToSquared(node.position);
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        best = node;
      }
    }
    return best;
  }

  findNearestByKind(pos: THREE.Vector3, kind: ResourceKind): ResourceNode | null {
    let best: ResourceNode | null = null;
    let bestDistSq = Infinity;
    for (const node of this.nodes) {
      if (node.kind !== kind || node.amount <= 0.15) continue;
      const dSq = pos.distanceToSquared(node.position);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = node;
      }
    }
    return best;
  }

  consume(id: string, amount: number): number {
    const entry = this.nodeById.get(id);
    if (!entry || amount <= 0) return 0;
    const prev = entry.node.amount;
    const next = Math.max(0, prev - amount);
    entry.node.amount = next;
    this.applyVisualAmount(entry);
    return prev - next;
  }

  getNodes(): readonly ResourceNode[] {
    return this.nodes;
  }

  getMinimapBlips(): MinimapBlip[] {
    const blips: MinimapBlip[] = [];
    for (const node of this.nodes) {
      if (node.amount <= 0.15) continue;
      blips.push({
        x: node.position.x,
        z: node.position.z,
        kind: node.kind,
      });
    }
    return blips;
  }

  reset(): void {
    for (const entry of this.entries) {
      entry.node.amount = entry.node.maxAmount;
      this.applyVisualAmount(entry);
    }
  }

  private applyVisualAmount(entry: VisualEntry): void {
    const ratio = clamp(entry.node.amount / entry.node.maxAmount, 0, 1);
    if (entry.node.kind === 'grass' && entry.blades) {
      const bladeScaleY = 0.14 + ratio * 0.86;
      const bladeScaleXZ = 0.65 + ratio * 0.35;
      for (const b of entry.blades) {
        b.mesh.scale.y = b.baseScaleY * bladeScaleY;
        b.mesh.scale.x = b.baseScaleX * bladeScaleXZ;
      }
    } else if (entry.node.kind === 'salt' && entry.crystalGroup && entry.crystalMat && entry.beaconMat) {
      const cScale = 0.22 + ratio * 0.78;
      entry.crystalGroup.scale.setScalar(cScale);
      entry.crystalMat.opacity = 0.25 + ratio * 0.7;
      entry.crystalMat.emissiveIntensity = 0.08 + ratio * 0.68;
      entry.beaconMat.opacity = ratio * 0.48;
    }
  }

  update(dt: number, elapsed: number): void {
    for (const entry of this.entries) {
      const node = entry.node;

      // Slow natural regeneration
      if (node.amount < node.maxAmount) {
        const rate = node.kind === 'grass' ? GRASS_REGROW_RATE : SALT_REGROW_RATE;
        node.amount = Math.min(node.maxAmount, node.amount + rate * dt);
        this.applyVisualAmount(entry);
      }

      if (node.kind === 'grass' && entry.blades) {
        const windBase = Math.sin(elapsed * 2.2 + entry.phase) * 0.12 + Math.sin(elapsed * 4.1 + node.position.x * 0.3) * 0.05;
        const ratio = node.amount / node.maxAmount;
        const swayAmp = 0.35 + ratio * 0.65;
        for (const b of entry.blades) {
          b.mesh.rotation.x = b.baseRotX + (windBase + Math.sin(elapsed * 2.9 + b.phase) * 0.06) * swayAmp;
          b.mesh.rotation.z = b.baseRotZ + Math.cos(elapsed * 2.1 + b.phase) * 0.045 * swayAmp;
        }
      } else if (node.kind === 'salt' && entry.crystalMat && entry.beacon && entry.beaconMat) {
        const ratio = node.amount / node.maxAmount;
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.1 + entry.phase);
        entry.crystalMat.emissiveIntensity = (0.1 + ratio * 0.55) + pulse * ratio * 0.38;
        const beaconSize = 2.25 + pulse * 0.55;
        entry.beacon.scale.set(beaconSize, beaconSize, 1);
        entry.beaconMat.opacity = ratio * (0.28 + pulse * 0.24);
      }
    }
  }
}
