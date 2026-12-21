import * as THREE from 'three';
import type {
  MinimapBlip,
  ObstacleQuery,
  ResourceKind,
  ResourceNode,
  ResourceQuery,
  TerrainQuery,
} from '../types';

import { WATER_HOLES } from './terrain';

function isNearAnyWaterHole(x: number, z: number, margin: number): boolean {
  for (const hole of WATER_HOLES) {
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

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
  private readonly terrain: TerrainQuery;
  private readonly obstacles?: ObstacleQuery;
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

  private populate(): void {
    const rng = createRng(90421);
    const sp = this.terrain.spawnPoint;

    // -------------------------------------------------------------------------
    // 1) 40 SWAYING MULTI-BLADE GRASS PATCHES
    // Guarantee at least 4 grass patches within 8–14m of spawn (0, 32)!
    // -------------------------------------------------------------------------
    const grassPositions: Array<{ x: number; z: number }> = [];

    const guaranteedGrassTargets = [
      { x: sp.x + 6.5, z: sp.z - 6.8 },  // ~9.4m NE of spawn
      { x: sp.x - 8.2, z: sp.z - 5.2 },  // ~9.7m NW of spawn
      { x: sp.x + 10.2, z: sp.z + 3.8 }, // ~10.9m E of spawn
      { x: sp.x - 4.0, z: sp.z + 10.8 }, // ~11.5m S of spawn
    ];

    for (const target of guaranteedGrassTargets) {
      const snapped = this.findNearestValidSpot(target.x, target.z, 0.28, 3.0, 20, 5.0);
      if (snapped) grassPositions.push(snapped);
    }

    let attempts = 0;
    while (grassPositions.length < GRASS_COUNT && attempts < 1800) {
      attempts++;
      const angle = rng() * Math.PI * 2;
      const rad = 10 + Math.sqrt(rng()) * (this.terrain.worldRadius - 18);
      const x = Math.cos(angle) * rad;
      const z = Math.sin(angle) * rad;

      if (isNearAnyWaterHole(x, z, 0.6)) continue;

      const h = this.terrain.getHeightAt(x, z);
      const slope = this.terrain.getSlopeAt(x, z);
      if (slope >= 0.28 || h < 3.0 || h > 22) continue;
      if (this.obstacles?.isInsideAny(x, h, z, 0.95)) continue;

      if (grassPositions.some((p) => Math.hypot(p.x - x, p.z - z) < 5.4)) continue;
      grassPositions.push({ x, z });
    }

    grassPositions.forEach((p, idx) => {
      this.createGrassPatch(`grass-${idx + 1}`, p.x, p.z, rng);
    });

    // -------------------------------------------------------------------------
    // 2) 20 SHIMMERING CRYSTALLINE SALT LICKS
    // - 2 accessible outcrops within 16–22m of spawn (0, 32)
    // - >= 12 perched RIGHT ON near-vertical cliff faces & narrow high ledges
    //   (slope >= 0.42 OR y >= 16)!
    // - Remaining 6 on rugged rock outcrops / spire flanks / escarpment
    // -------------------------------------------------------------------------
    const saltPositions: Array<{ x: number; z: number; h: number; slope: number }> = [];

    // 2a) Two guaranteed accessible discovery salt licks near spawn (16–22m away)
    const nearSaltTargets = [
      { x: sp.x + 11.5, z: sp.z - 13.8 }, // ~18.0m NE near lower cliff base
      { x: sp.x - 13.0, z: sp.z - 11.5 }, // ~17.3m NW toward rock flank
    ];
    for (const target of nearSaltTargets) {
      const snapped = this.findNearestValidSpot(target.x, target.z, 0.52, 3.2, 24, 5.5, 1.15);
      if (snapped) {
        saltPositions.push({
          x: snapped.x,
          z: snapped.z,
          h: this.terrain.getHeightAt(snapped.x, snapped.z),
          slope: this.terrain.getSlopeAt(snapped.x, snapped.z),
        });
      }
    }

    // 2b) Collect candidate near-vertical cliff wall & high ledge points
    const cliffCandidates: Array<{ x: number; z: number; h: number; slope: number }> = [];
    for (let z = -28; z <= 22; z += 2.2) {
      for (let x = -56; x <= 56; x += 2.2) {
        const h = this.terrain.getHeightAt(x, z);
        const slope = this.terrain.getSlopeAt(x, z);
        const isMainCliff = Math.abs(x) < 34 && z > -22 && z < 19;
        const isWestSpire = Math.hypot(x + 46, z - 6) < 15.5;
        const isEastSpire = Math.hypot(x - 46, z - 8) < 15.5;
        if (!isMainCliff && !isWestSpire && !isEastSpire) continue;

        if ((slope >= 0.42 && h >= 10.5 && h <= 46) || (h >= 16.5 && h <= 49 && slope <= 0.88)) {
          if (this.obstacles?.isInsideAny(x, h, z, 1.15)) continue;
          cliffCandidates.push({ x, z, h, slope });
        }
      }
    }

    // Prefer iconic south-facing cliff face & twin spire faces for high visibility
    const pickCliffSalt = (predicate: (c: { x: number; z: number; h: number; slope: number }) => boolean, count: number, minDist = 7.0) => {
      const pool = cliffCandidates.filter(predicate);
      let tries = 0;
      let added = 0;
      while (added < count && tries < 600 && pool.length > 0) {
        tries++;
        const cand = pool[Math.floor(rng() * pool.length)];
        if (saltPositions.some((p) => Math.hypot(p.x - cand.x, p.z - cand.z) < minDist)) continue;
        saltPositions.push(cand);
        added++;
      }
    };

    // 6 dramatic salt licks directly on the looming south face & switchback ledges of the Grand Cliff
    pickCliffSalt((c) => Math.abs(c.x) < 28 && c.z > 2 && c.z < 18 && (c.slope >= 0.42 || c.h >= 16), 6, 7.2);
    // 2 summit / upper ridge cliff salt licks
    pickCliffSalt((c) => Math.abs(c.x) < 22 && c.z >= -18 && c.z <= 5 && c.h >= 34, 2, 8.0);
    // 2 on West Sheer Spire
    pickCliffSalt((c) => Math.hypot(c.x + 46, c.z - 6) < 15 && (c.slope >= 0.42 || c.h >= 18), 2, 7.5);
    // 2 on East Sheer Spire
    pickCliffSalt((c) => Math.hypot(c.x - 46, c.z - 8) < 15 && (c.slope >= 0.42 || c.h >= 18), 2, 7.5);

    // Fill any remaining up to SALT_COUNT with rocky ridges/escarpment outcrops
    attempts = 0;
    while (saltPositions.length < SALT_COUNT && attempts < 1400) {
      attempts++;
      const angle = rng() * Math.PI * 2;
      const rad = 22 + rng() * 48;
      const x = Math.cos(angle) * rad;
      const z = Math.sin(angle) * rad;
      if (isNearAnyWaterHole(x, z, 2.6)) continue;

      const h = this.terrain.getHeightAt(x, z);
      const slope = this.terrain.getSlopeAt(x, z);
      if (h < 5.5 || h > 52) continue;
      if (this.obstacles?.isInsideAny(x, h, z, 1.15)) continue;
      if (saltPositions.length < 12 && slope < 0.42 && h < 16) continue;
      if (saltPositions.some((p) => Math.hypot(p.x - x, p.z - z) < 7.5)) continue;

      saltPositions.push({ x, z, h, slope });
    }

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
  ): { x: number; z: number } | null {
    for (let r = 0; r <= searchRadius; r += 0.9) {
      const steps = r === 0 ? 1 : 12;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x = tx + Math.cos(a) * r;
        const z = tz + Math.sin(a) * r;
        if (isNearAnyWaterHole(x, z, 0.6)) continue;
        const h = this.terrain.getHeightAt(x, z);
        const slope = this.terrain.getSlopeAt(x, z);
        if (slope <= maxSlope && h >= minY && h <= maxY) {
          if (this.obstacles?.isInsideAny(x, h, z, obstacleMargin)) continue;
          return { x, z };
        }
      }
    }
    return { x: tx, z: tz };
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
