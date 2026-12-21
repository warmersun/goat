import * as THREE from 'three';
import type { Biome, TerrainQuery, WaterHole } from '../types';

const GRID_SEGMENTS = 240;
const TERRAIN_SIZE = 220;
const HALF_SIZE = TERRAIN_SIZE * 0.5;
const CELL_SIZE = TERRAIN_SIZE / GRID_SEGMENTS;

// Pond basin location (west-southwest of spawn so north sightline stays crystal clear)
export const POND_CENTER = { x: -20, z: 42 };
export const POND_RADIUS = 9.2;
export const POND_WATER_Y = 2.6;

export const WATER_HOLES: readonly WaterHole[] = [
  { id: 'water-west-pond', name: 'Alpine Pond', x: -20, z: 42, radius: 9.2, waterY: 2.6 },
  { id: 'water-east-spring', name: 'Valley Spring', x: 44, z: 42, radius: 6.4, waterY: 2.5 },
];

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic 2D hash -> [0, 1) */
function hash2(ix: number, iz: number): number {
  const s = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Smooth 2D value noise -> [-1, 1] */
function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz) * 2 - 1;
}

/** Compact deterministic fBM -> roughly [-1, 1] */
function fbm(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return sum / norm;
}

/** Ridge noise -> [0, 1] */
function ridge(x: number, z: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise2D(x * freq, z * freq));
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.08;
  }
  return sum / norm;
}

/** Smooth rounded-box signed distance (negative inside, positive outside) */
function sdRoundedBox(px: number, pz: number, bx: number, bz: number, r: number): number {
  const qx = Math.abs(px) - bx + r;
  const qz = Math.abs(pz) - bz + r;
  const outX = Math.max(qx, 0);
  const outZ = Math.max(qz, 0);
  return Math.hypot(outX, outZ) + Math.min(Math.max(qx, qz), 0) - r;
}

/** Steep logistic/tanh wall step: 1 inside (d < 0), 0 outside (d > 0) */
function cliffStep(d: number, width: number): number {
  return 0.5 * (1 - Math.tanh(d / width));
}

/** Smooth-max helper for combining rock formations organically */
function sMax(a: number, b: number, k = 1.6): number {
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return lerp(a, b, h) + k * h * (1 - h);
}

/** Integer-wrapped periodic 2D hash -> [0, 1) for truly seamless tileable textures */
function hash2Periodic(ix: number, iz: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const pz = ((iz % period) + period) % period;
  const s = Math.sin(px * 127.1 + pz * 311.7 + seed * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Seamless tileable 2D value noise over u,v in [0, 1) */
function periodicNoise2D(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2Periodic(ix, iy, period, seed);
  const b = hash2Periodic(ix + 1, iy, period, seed);
  const c = hash2Periodic(ix, iy + 1, period, seed);
  const d = hash2Periodic(ix + 1, iy + 1, period, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy) * 2 - 1;
}

/** Seamless tileable fBM over u,v in [0, 1) */
function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let period = basePeriod;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += periodicNoise2D(u, v, period, seed + i * 19.3) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

/** Seamless tileable ridge noise -> [0, 1] */
function periodicRidge(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let period = basePeriod;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(periodicNoise2D(u, v, period, seed + i * 31.7));
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

/**
 * Generates two crisp seamless 512×512 procedural detail textures for world-space triplanar mapping:
 * - rockDetailTex: stratified horizontal granite fractures, fissures, mineral flecks, quartz veins
 * - meadowDetailTex: organic alpine grass/moss micro-blades, soil grain, subtle clover variation
 */
function createTriplanarDetailTextures(): {
  rockDetailTex: THREE.CanvasTexture;
  meadowDetailTex: THREE.CanvasTexture;
} {
  const size = 512;

  // 1) Rock Detail Map (stratified granite + fractures + quartz/mica mineral grain)
  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Warp vertical coordinate seamlessly so horizontal granite strata undulate organically
      const warp = periodicFbm(u, v, 4, 3, 1.7) * 0.045;
      const vw = v + warp;

      // Multi-frequency horizontal rock bedding planes
      const tauV = vw * Math.PI * 2;
      const strataA = Math.sin(tauV * 6.0);
      const strataB = Math.sin(tauV * 14.0 + periodicNoise2D(u, v, 8, 5.2) * 1.4);
      const strataC = Math.sin(tauV * 28.0 + Math.cos(u * Math.PI * 2 * 4.0) * 0.6);

      // Crisp dark horizontal & cross-cutting fracture fissures
      const hCrack = smoothstep(0.76, 0.96, 1 - Math.abs(Math.sin(tauV * 9.0 + periodicNoise2D(u, v, 10, 9.1) * 1.2)));
      const diagCrackNoise = periodicRidge(u + v * 0.25, v * 0.65, 6, 3, 14.3);
      const diagCrack = smoothstep(0.78, 0.96, diagCrackNoise);
      const fissure = clamp(hCrack * 0.72 + diagCrack * 0.62, 0, 1);

      // Fine crystalline granite speckle (quartz flecks + dark mica specks)
      const grain = periodicFbm(u, v, 16, 3, 21.4);
      const fineNoise = hash2Periodic(x, y, size, 43.9);
      const quartzVein = smoothstep(0.68, 0.92, strataB * 0.55 + strataC * 0.35 + periodicNoise2D(u, v, 12, 33.1) * 0.3);
      const quartzFleck = fineNoise > 0.94 ? (fineNoise - 0.94) / 0.06 : 0;
      const micaFleck = fineNoise < 0.08 ? (0.08 - fineNoise) / 0.08 : 0;

      // Balanced around ~146 sRGB so gamma-corrected modulation centers cleanly at ~1.0
      let base = 148 + strataA * 18 + strataB * 12 + grain * 26;
      base -= fissure * 86;
      base += quartzVein * 44;
      base += quartzFleck * 58;
      base -= micaFleck * 52;

      // Subtle mineral color variation (cool quartz/slate vs slight warm iron/ochre seam)
      const warmTint = smoothstep(-0.1, 0.6, strataA * 0.5 + grain * 0.5) * 11;
      const r = clamp(Math.round(base + warmTint - fissure * 4), 22, 248);
      const g = clamp(Math.round(base + warmTint * 0.35), 24, 248);
      const b = clamp(Math.round(base - warmTint * 0.45 + quartzVein * 8 + (fissure * 5)), 26, 250);

      const idx = (y * size + x) * 4;
      rImg.data[idx] = r;
      rImg.data[idx + 1] = g;
      rImg.data[idx + 2] = b;
      rImg.data[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);

  // Add a few hand-stroked wrapped crisp fracture lines for unmistakable close-up rock realism
  rCtx.save();
  rCtx.lineCap = 'round';
  for (let i = 0; i < 28; i++) {
    const startY = hash2(i * 3.1, 7.2) * size;
    const len = 70 + hash2(i * 1.9, 13.7) * 160;
    const startX = hash2(i * 5.3, 2.1) * size;
    const width = 1.0 + hash2(i * 4.7, 9.4) * 1.8;
    const alpha = 0.22 + hash2(i * 2.3, 19.1) * 0.26;
    const isQuartz = i % 7 === 0;
    rCtx.strokeStyle = isQuartz ? `rgba(232,238,244,${alpha * 0.72})` : `rgba(26,30,36,${alpha})`;
    rCtx.lineWidth = width;

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        rCtx.beginPath();
        rCtx.moveTo(startX + ox, startY + oy);
        const steps = 6;
        let cx = startX;
        let cy = startY;
        for (let s = 1; s <= steps; s++) {
          cx += len / steps;
          cy += (hash2(i * 11.3 + s, s * 4.9) - 0.5) * 9.0;
          rCtx.lineTo(cx + ox, cy + oy);
        }
        rCtx.stroke();
      }
    }
  }
  rCtx.restore();

  const rockDetailTex = new THREE.CanvasTexture(rCanvas);
  rockDetailTex.wrapS = THREE.RepeatWrapping;
  rockDetailTex.wrapT = THREE.RepeatWrapping;
  rockDetailTex.colorSpace = THREE.SRGBColorSpace;
  rockDetailTex.generateMipmaps = true;
  rockDetailTex.minFilter = THREE.LinearMipmapLinearFilter;
  rockDetailTex.magFilter = THREE.LinearFilter;
  rockDetailTex.anisotropy = 4;

  // 2) Meadow Detail Map (organic grass/moss micro-blades, soil grain, subtle clover specks)
  const mCanvas = document.createElement('canvas');
  mCanvas.width = size;
  mCanvas.height = size;
  const mCtx = mCanvas.getContext('2d')!;
  const mImg = mCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      const patch = periodicFbm(u, v, 6, 3, 51.3);
      const soil = periodicFbm(u, v, 18, 3, 77.9);
      const micro = (hash2Periodic(x, y, size, 99.1) - 0.5) * 2.0;

      // Balanced around ~144 sRGB for neutral-preserving organic richness
      const base = 144 + patch * 22 + soil * 18 + micro * 10;
      const lushBias = smoothstep(-0.2, 0.55, patch);
      const soilBias = smoothstep(0.35, 0.85, -patch - soil * 0.3);

      const r = clamp(Math.round(base + soilBias * 14 - lushBias * 6), 46, 232);
      const g = clamp(Math.round(base + lushBias * 12 - soilBias * 4), 56, 238);
      const b = clamp(Math.round(base - lushBias * 8 - soilBias * 10), 40, 218);

      const idx = (y * size + x) * 4;
      mImg.data[idx] = r;
      mImg.data[idx + 1] = g;
      mImg.data[idx + 2] = b;
      mImg.data[idx + 3] = 255;
    }
  }
  mCtx.putImageData(mImg, 0, 0);

  // Wrapped overlapping micro-blades & tiny clover specks for tactile close-up meadow texture
  mCtx.save();
  mCtx.lineCap = 'round';
  for (let i = 0; i < 1600; i++) {
    const bx = hash2(i * 1.71, 3.19) * size;
    const by = hash2(i * 2.93, 8.41) * size;
    const ang = hash2(i * 4.13, 1.57) * Math.PI * 2;
    const len = 3.5 + hash2(i * 6.07, 11.2) * 7.5;
    const tone = hash2(i * 3.77, 17.9);

    let stroke: string;
    if (tone > 0.86) {
      stroke = 'rgba(202,216,158,0.42)';
    } else if (tone > 0.42) {
      stroke = 'rgba(136,162,118,0.36)';
    } else {
      stroke = 'rgba(78,96,68,0.34)';
    }
    mCtx.strokeStyle = stroke;
    mCtx.lineWidth = 1.0 + (i % 3) * 0.45;

    const ex = bx + Math.cos(ang) * len;
    const ey = by + Math.sin(ang) * len;
    for (const ox of [-size, 0, size]) {
      if (bx + ox < -14 || bx + ox > size + 14) continue;
      for (const oy of [-size, 0, size]) {
        if (by + oy < -14 || by + oy > size + 14) continue;
        mCtx.beginPath();
        mCtx.moveTo(bx + ox, by + oy);
        mCtx.lineTo(ex + ox, ey + oy);
        mCtx.stroke();
      }
    }
  }
  // Tiny subtle clover specks
  for (let i = 0; i < 120; i++) {
    const cx = hash2(i * 7.3, 21.7) * size;
    const cy = hash2(i * 5.1, 31.3) * size;
    const rad = 1.1 + hash2(i * 2.9, 41.1) * 1.3;
    mCtx.fillStyle = i % 3 === 0 ? 'rgba(220,232,190,0.35)' : 'rgba(98,128,84,0.38)';
    mCtx.beginPath();
    mCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    mCtx.fill();
  }
  mCtx.restore();

  const meadowDetailTex = new THREE.CanvasTexture(mCanvas);
  meadowDetailTex.wrapS = THREE.RepeatWrapping;
  meadowDetailTex.wrapT = THREE.RepeatWrapping;
  meadowDetailTex.colorSpace = THREE.SRGBColorSpace;
  meadowDetailTex.generateMipmaps = true;
  meadowDetailTex.minFilter = THREE.LinearMipmapLinearFilter;
  meadowDetailTex.magFilter = THREE.LinearFilter;
  meadowDetailTex.anisotropy = 4;

  return { rockDetailTex, meadowDetailTex };
}

/**
 * Computes raw analytical terrain height plus metadata for ledge tinting.
 * Coordinate landmarks:
 * - Spawn sunny meadow plateau: (0, 32)
 * - Grand Sheer Cliff Face: directly ahead around x in [-34, 34], z in [-24, 17], 46m–56m tall
 * - Twin Sheer Granite Spires: West (-46, 6) ~42m, East (+46, 8) ~45m
 * - Alpine Pond Basin: (-20, 42)
 * - Outer Mountain Rim: r > 88
 */
function sampleAnalytical(x: number, z: number): { height: number; ledgeMask: number } {
  const r = Math.hypot(x, z);

  // Subtle base rolling alpine meadows & outer valleys
  const rolling = fbm(x * 0.022 + 3.1, z * 0.022 - 1.7, 4) * 2.8;
  const micro = fbm(x * 0.09 - 5.2, z * 0.09 + 2.4, 2) * 0.35;
  let base = 4.6 + rolling * 0.65 + micro;

  // Lower outer valley floor gently dips for predator-patrolled contrast
  const outerValleyDip = smoothstep(38, 66, r) * (1 - smoothstep(76, 94, r));
  base -= outerValleyDip * 2.1;

  // Gently sculpted sunny spawn plateau around (0, 32) with crisp sightline north toward cliff
  const distSpawn = Math.hypot((x - 0) * 0.9, z - 32);
  const spawnFlatten = 1 - smoothstep(6, 17, distSpawn);
  base = lerp(base, 5.1 + fbm(x * 0.06, z * 0.06, 2) * 0.25, spawnFlatten);

  // Clear corridor directly from spawn (0, 32) to cliff base (0, 17)
  const sightline = (1 - smoothstep(6, 15, Math.abs(x))) * smoothstep(14, 20, z) * (1 - smoothstep(32, 42, z));
  base = lerp(base, 5.0 + (z - 18) * 0.015, sightline * 0.65);

  // ---------------------------------------------------------------------------
  // 1) GRAND SHEER CLIFF FACE (central massif looming straight north of spawn)
  // ---------------------------------------------------------------------------
  const cx = x;
  const cz = z + 5.5; // Centered at (0, -5.5), south wall looms near z = +16.5
  const crag = fbm(x * 0.065 + 1.2, z * 0.065 - 0.8, 3) * 3.0;
  const fineCrag = valueNoise2D(x * 0.24, z * 0.24) * 0.45;

  // South-face switchback corridor mask (x in [-27, 25]) where narrow 2.5–3.2m goat shelves step up!
  // Outside these bands (including bold flanking buttresses), the cliff plunges in ONE sheer 78°–84° wall.
  const southFaceZone = smoothstep(-29, -23, x) * (1 - smoothstep(21, 27, x)) * smoothstep(-6, 0, cz);
  const buttressMask =
    (1 - smoothstep(2.2, 5.0, Math.abs(x + 28))) +
    (1 - smoothstep(2.2, 5.0, Math.abs(x - 24))) +
    (1 - smoothstep(2.0, 4.2, Math.abs(x + 3.5))); // Dramatic center-left vertical granite prow!
  const ledgeAllowed = clamp(southFaceZone * (1 - clamp(buttressMask * 0.32, 0, 0.32)), 0, 1);

  // Wave modulation so ledges feel carved organically into real mountain strata
  const faceWave = Math.sin(x * 0.11 + 0.6) * 1.15 + fbm(x * 0.08, 2.3, 2) * 1.3;

  // 4 stacked sheer vertical tiers stepping back ~3.0m per tier on the south face
  // Each wall transition width ~1.15m–1.35m => genuine 76°–84° walls after 0.92m grid sampling!
  const dMassifBase = sdRoundedBox(cx, cz - faceWave * 0.3, 30.5, 22.0, 6.8) + crag * 0.72 + fineCrag;
  const t1 = cliffStep(dMassifBase, 1.25);

  // Tier 2 pulls back ~3.6m on the south side inside the switchback zone
  const dTier2 = sdRoundedBox(cx, cz + (3.6 * ledgeAllowed) - faceWave * 0.25, 27.2, 18.8, 6.2) + crag * 0.68 + fineCrag * 0.85;
  const t2 = cliffStep(dTier2, 1.18);

  // Tier 3 pulls back another ~3.5m
  const dTier3 = sdRoundedBox(cx, cz + (7.1 * ledgeAllowed) - faceWave * 0.2, 23.8, 15.6, 5.6) + crag * 0.62 + fineCrag * 0.7;
  const t3 = cliffStep(dTier3, 1.15);

  // Tier 4 summit wall pulls back another ~3.4m
  const dTier4 = sdRoundedBox(cx, cz + (10.5 * ledgeAllowed) - faceWave * 0.18, 20.0, 12.2, 5.0) + crag * 0.56 + fineCrag * 0.6;
  const t4 = cliffStep(dTier4, 1.18);

  // Smooth gentle pitch along each switchback ledge so goats visually ascend left <-> right!
  const pitch1 = lerp(-1.5, 1.9, smoothstep(-25, 20, x)); // climbs east (+X)
  const pitch2 = lerp(1.9, -1.6, smoothstep(-22, 19, x)); // climbs west (-X)
  const pitch3 = lerp(-1.6, 1.8, smoothstep(-19, 16, x)); // climbs east (+X)

  // Construct massif elevation with sheer walls and crisp walkable switchback shelves
  let massifH =
    t1 * (9.2 + pitch1 * ledgeAllowed) +
    t2 * (10.6 + (pitch2 - pitch1) * ledgeAllowed) +
    t3 * (10.8 + (pitch3 - pitch2) * ledgeAllowed) +
    t4 * (11.0 - pitch3 * ledgeAllowed);

  // Add subtle sheer rock crest / snowy summit plateau above Tier 4
  const summitRidge = ridge(x * 0.055 - 0.7, (z + 8) * 0.065 + 1.4, 3);
  const summitCap = smoothstep(0.35, 0.92, t4) * (3.5 + summitRidge * 7.2);
  // Central peak soaring ~54–56m tall
  const peakDome = Math.exp(-((x * x) / (15 * 15) + ((z + 9.5) * (z + 9.5)) / (11 * 11))) * 5.8;
  massifH += summitCap + peakDome;

  // Detect narrow goat ledges (flat-ish steps on Tier 1..3 south face) for subtle visual readability
  const l1 = smoothstep(0.75, 0.98, t1) * (1 - smoothstep(0.05, 0.3, t2));
  const l2 = smoothstep(0.75, 0.98, t2) * (1 - smoothstep(0.05, 0.3, t3));
  const l3 = smoothstep(0.75, 0.98, t3) * (1 - smoothstep(0.05, 0.3, t4));
  let ledgeMask = clamp((l1 + l2 + l3) * ledgeAllowed, 0, 1);

  // Bonus dramatic sheer granite prow directly facing spawn at (x ≈ -11.. -5, z ≈ 16)
  // Gives an uninterrupted near-vertical 80°–84° wall face right beside the switchback start!
  const prowDist = sdRoundedBox(x + 11.5, z - 12.8, 3.2, 4.6, 1.8) + valueNoise2D(x * 0.3, z * 0.3) * 0.25;
  const prowH = cliffStep(prowDist, 0.92) * (24.5 + fbm(x * 0.14, z * 0.14, 2) * 2.2);
  if (prowH > massifH + 0.5) {
    ledgeMask *= 0.2;
  }
  massifH = sMax(massifH, prowH, 0.9);

  // Second sheer granite buttress prow on east-south flank (x ≈ +14, z ≈ 13)
  const eastProwDist = sdRoundedBox(x - 14.5, z - 11.5, 3.0, 4.2, 1.6) + valueNoise2D(x * 0.31, z * 0.31) * 0.22;
  const eastProwH = cliffStep(eastProwDist, 0.92) * (27.0 + fbm(x * 0.15, z * 0.15, 2) * 2.4);
  massifH = sMax(massifH, eastProwH, 0.9);

  // Add side goat-climb ramp ledges on west (-X) and east (+X) lower flanks of the Grand Cliff
  // so players can also discover climbing routes from the flanking meadows!
  const westRampDist = Math.abs((z - 14) - (x + 28) * 0.45);
  const westRampRange = smoothstep(-35, -31, x) * (1 - smoothstep(-25, -21, x));
  const westRampTarget = lerp(6.0, 16.5, smoothstep(-35, -23, x));
  const westRampBlend = (1 - smoothstep(1.6, 3.1, westRampDist)) * westRampRange;

  const eastRampDist = Math.abs((z - 13) + (x - 28) * 0.45);
  const eastRampRange = smoothstep(21, 25, x) * (1 - smoothstep(31, 35, x));
  const eastRampTarget = lerp(16.5, 6.0, smoothstep(23, 35, x));
  const eastRampBlend = (1 - smoothstep(1.6, 3.1, eastRampDist)) * eastRampRange;

  let h = base + massifH;
  if (westRampBlend > 0.001) {
    h = lerp(h, Math.max(base, westRampTarget), westRampBlend * 0.9);
    ledgeMask = Math.max(ledgeMask, westRampBlend * 0.7);
  }
  if (eastRampBlend > 0.001) {
    h = lerp(h, Math.max(base, eastRampTarget), eastRampBlend * 0.9);
    ledgeMask = Math.max(ledgeMask, eastRampBlend * 0.7);
  }

  // ---------------------------------------------------------------------------
  // 2) TWIN SHEER GRANITE SPIRES (West: -46, 6 / East: +46, 8)
  // ---------------------------------------------------------------------------
  const spires = [
    { cx: -46, cz: 6, rad: 13.8, height: 39.0, phase: 0.4 },
    { cx: 46, cz: 8, rad: 14.5, height: 43.0, phase: 2.3 },
  ];

  for (const sp of spires) {
    const dx = x - sp.cx;
    const dz = z - sp.cz;
    const sr = Math.hypot(dx, dz);
    if (sr < sp.rad + 8) {
      const ang = Math.atan2(dz, dx);
      // Angular cragginess so spires look faceted & monumental
      const facet =
        Math.sin(ang * 5 + sp.phase) * 1.1 +
        Math.cos(ang * 3 - sp.phase * 1.4) * 0.9 +
        fbm(x * 0.1 + sp.phase, z * 0.1, 2) * 1.4;

      // Normalize spiraling shelf angle to create 3 dramatic spiraling goat-only tiers
      const spiralTwist = ((ang + sp.phase) / (Math.PI * 2) + 4) % 1;
      const tier1 = cliffStep(sr - (sp.rad + facet * 0.65), 1.05);
      const tier2 = cliffStep(sr - (sp.rad - 3.0 + facet * 0.52), 1.02);
      const tier3 = cliffStep(sr - (sp.rad - 5.9 + facet * 0.42), 0.98);
      const tier4 = cliffStep(sr - (sp.rad - 8.8 + facet * 0.3), 1.0);

      const spireSlope = (spiralTwist - 0.5) * 3.0;
      const spireH =
        tier1 * (sp.height * 0.25 + spireSlope * 0.6) +
        tier2 * (sp.height * 0.27) +
        tier3 * (sp.height * 0.26) +
        tier4 * (sp.height * 0.22 + ridge(x * 0.14, z * 0.14, 2) * 4.5);

      // Spire ledge highlight mask
      const sl1 = smoothstep(0.75, 0.98, tier1) * (1 - smoothstep(0.05, 0.28, tier2));
      const sl2 = smoothstep(0.75, 0.98, tier2) * (1 - smoothstep(0.05, 0.28, tier3));
      const sl3 = smoothstep(0.75, 0.98, tier3) * (1 - smoothstep(0.05, 0.28, tier4));
      ledgeMask = Math.max(ledgeMask, clamp(sl1 + sl2 + sl3, 0, 1) * 0.8);

      h = sMax(h, base + spireH, 1.4);
    }
  }

  // ---------------------------------------------------------------------------
  // 3) LOWER CLIFF ESCARPMENT (framing outer valleys vs inner cliff sanctuary)
  // ---------------------------------------------------------------------------
  const angGlobal = Math.atan2(z, x);
  // Leave wide gentle passes at south-center (near spawn->meadow), west gap, and east gap
  const passSouth = 1 - smoothstep(0.24, 0.48, Math.abs(Math.atan2(Math.sin(angGlobal - Math.PI * 0.5), Math.cos(angGlobal - Math.PI * 0.5))));
  const passWest = 1 - smoothstep(0.18, 0.34, Math.abs(Math.atan2(Math.sin(angGlobal - 2.35), Math.cos(angGlobal - 2.35))));
  const passEast = 1 - smoothstep(0.18, 0.34, Math.abs(Math.atan2(Math.sin(angGlobal - 0.78), Math.cos(angGlobal - 0.78))));
  const passMask = clamp(1 - Math.max(passSouth, passWest * 0.92, passEast * 0.92), 0, 1);

  const escarpRadius = 56 + Math.sin(angGlobal * 4 + 0.8) * 3.8 + fbm(x * 0.04, z * 0.04, 2) * 3.5;
  const escarpDist = Math.abs(r - escarpRadius) - 4.0;
  const escarpH =
    cliffStep(escarpDist, 1.35) *
    passMask *
    smoothstep(-10, 8, z) * // Focus escarpment along lower east/west/south arcs
    (8.0 + ridge(x * 0.05, z * 0.05, 2) * 6.5);
  h = sMax(h, base + escarpH, 1.2);

  // North high granite ridge shoulder linking behind the Grand Cliff toward Twin Spires
  const northArc = smoothstep(0, -18, z) * (1 - smoothstep(50, 68, Math.abs(x)));
  const northRidgeDist = Math.abs(z + 24 + Math.sin(x * 0.06) * 4.5) - 6.5;
  const northRidgeH = cliffStep(northRidgeDist, 2.2) * northArc * (14 + ridge(x * 0.06, z * 0.06, 2) * 11);
  h = sMax(h, base + northRidgeH, 2.0);

  // ---------------------------------------------------------------------------
  // 4) WATER HOLE BASINS (West Alpine Pond & East Valley Spring)
  // ---------------------------------------------------------------------------
  for (const hole of WATER_HOLES) {
    const holeDist = Math.hypot(x - hole.x, z - hole.z);
    const holeCarve = 1 - smoothstep(hole.radius * 0.45, hole.radius + 4.5, holeDist);
    const holeTarget = lerp(hole.waterY - 1.5, hole.waterY + 1.0, smoothstep(0, hole.radius + 1.5, holeDist));
    h = lerp(h, holeTarget, holeCarve);

    // Gentle shoreline bench right around basin rim so trees/rocks sit gracefully
    const bankBlend =
      smoothstep(hole.radius - 1, hole.radius + 2.5, holeDist) *
      (1 - smoothstep(hole.radius + 2.5, hole.radius + 7.5, holeDist));
    h = lerp(h, Math.max(hole.waterY + 0.75, h), bankBlend * 0.65);
  }

  // ---------------------------------------------------------------------------
  // 5) OUTER MOUNTAIN RIM (r > 88 keeps players naturally inside world)
  // ---------------------------------------------------------------------------
  if (r > 80) {
    const rimT = smoothstep(82, 108, r);
    const rimPeaks =
      18 +
      ridge(x * 0.036 + 4.2, z * 0.036 - 2.9, 3) * 26 +
      Math.sin(angGlobal * 7 + 0.5) * 5.5 +
      Math.cos(angGlobal * 11 - 1.2) * 3.0;
    const rimWall = rimT * rimT * rimPeaks;
    // Steep outer wall rise past r = 88
    const rimStep = cliffStep(88.5 - r, 2.8) * (12 + ridge(x * 0.04, z * 0.04, 2) * 14);
    h = sMax(h, base + Math.max(rimWall, rimStep), 2.4);
  }

  return { height: Number.isFinite(h) ? h : 5.0, ledgeMask };
}

export class TerrainSystem implements TerrainQuery {
  readonly mesh: THREE.Mesh;
  readonly worldRadius = 96;
  readonly spawnPoint = { x: 0, z: 32 };

  private readonly heights: Float32Array;
  private readonly ledgeMasks: Float32Array;
  private readonly vertsPerSide = GRID_SEGMENTS + 1;
  private readonly maxCliffInfo: { x: number; z: number; slope: number; deg: number; height: number };
  private readonly dramaticCliffPoint: { x: number; z: number; height: number; deg: number };

  constructor() {
    const side = this.vertsPerSide;
    this.heights = new Float32Array(side * side);
    this.ledgeMasks = new Float32Array(side * side);

    const geometry = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, GRID_SEGMENTS, GRID_SEGMENTS);
    geometry.rotateX(-Math.PI / 2);

    const posAttr = geometry.attributes.position as THREE.BufferAttribute;

    // 1. Sample deterministic monumental terrain heights
    for (let iz = 0; iz < side; iz++) {
      const z = iz * CELL_SIZE - HALF_SIZE;
      for (let ix = 0; ix < side; ix++) {
        const x = ix * CELL_SIZE - HALF_SIZE;
        const idx = iz * side + ix;
        const s = sampleAnalytical(x, z);
        this.heights[idx] = s.height;
        this.ledgeMasks[idx] = s.ledgeMask;
        posAttr.setY(idx, s.height);
      }
    }

    geometry.computeVertexNormals();
    const normAttr = geometry.attributes.normal as THREE.BufferAttribute;

    // 2. Measure max cliff angle and pick a scenic dramatic south-facing cliff face point
    let bestMax = { x: 0, z: 14, slope: 0, deg: 0, height: 10 };
    let bestDramatic = { x: -11.5, z: 16.5, height: 14, deg: 78, score: -1 };

    for (let iz = 2; iz < side - 2; iz++) {
      const z = iz * CELL_SIZE - HALF_SIZE;
      for (let ix = 2; ix < side - 2; ix++) {
        const x = ix * CELL_SIZE - HALF_SIZE;
        const r = Math.hypot(x, z);
        if (r > this.worldRadius - 8) continue;

        const idx = iz * side + ix;
        const h = this.heights[idx];
        const ny = clamp(normAttr.getY(idx), 0, 1);
        const slope = 1 - ny;
        const deg = (Math.acos(ny) * 180) / Math.PI;

        if (slope > bestMax.slope) {
          bestMax = { x, z, slope, deg, height: h };
        }

        // Dramatic south-facing vertical wall near spawn sightline (z in [5, 19], |x| < 26)
        if (z > 5 && z < 19 && Math.abs(x) < 26 && deg >= 70 && h >= 10 && h <= 36) {
          const nz = normAttr.getZ(idx); // prefer south-facing (+Z)
          if (nz > 0.35) {
            const distSpawn = Math.hypot(x - this.spawnPoint.x, z - this.spawnPoint.z);
            const score = deg * 1.4 + nz * 15 - distSpawn * 0.6;
            if (score > bestDramatic.score) {
              bestDramatic = { x, z, height: h, deg, score };
            }
          }
        }
      }
    }
    this.maxCliffInfo = bestMax;
    this.dramaticCliffPoint = {
      x: bestDramatic.x,
      z: bestDramatic.z,
      height: bestDramatic.height,
      deg: bestDramatic.deg,
    };

    // 3. Rich vertex-colored biome shading with horizontal stratified granite bands on sheer cliffs
    const colors = new Float32Array(side * side * 3);
    const tmpColor = new THREE.Color();

    // Palette
    const cValleyDeep = new THREE.Color(0x2f5a30);
    const cValleyMoss = new THREE.Color(0x46733b);
    const cMeadowLush = new THREE.Color(0x5d9444);
    const cMeadowGold = new THREE.Color(0x8ea34c);
    const cPondSand = new THREE.Color(0x7c7461);
    const cDirtLedge = new THREE.Color(0x9a9386);

    const cRockSlate = new THREE.Color(0x636e7d);
    const cRockCharcoal = new THREE.Color(0x3b4048);
    const cRockOchre = new THREE.Color(0x7d6b5c);
    const cRockQuartz = new THREE.Color(0xc1cbd6);
    const cRockLight = new THREE.Color(0x86909c);

    const cSnowBright = new THREE.Color(0xf2f7fc);
    const cSnowShadow = new THREE.Color(0xcde0f2);

    const bandColor = new THREE.Color();
    const biomeColor = new THREE.Color();

    for (let iz = 0; iz < side; iz++) {
      const z = iz * CELL_SIZE - HALF_SIZE;
      for (let ix = 0; ix < side; ix++) {
        const x = ix * CELL_SIZE - HALF_SIZE;
        const idx = iz * side + ix;
        const h = this.heights[idx];
        const ny = clamp(normAttr.getY(idx), 0, 1);
        const slope = 1 - ny;
        const ledge = this.ledgeMasks[idx];

        const nMacro = fbm(x * 0.045 + 7.1, z * 0.045 - 3.4, 3);
        const nMicro = valueNoise2D(x * 0.22, z * 0.22);

        // Base gentle-slope biome color
        if (h < 4.5) {
          biomeColor.copy(cValleyDeep).lerp(cValleyMoss, clamp(0.5 + nMacro * 0.55, 0, 1));
        } else {
          const meadowT = clamp((h - 4.5) / 14.0, 0, 1);
          const goldPatch = smoothstep(0.05, 0.6, nMacro) * (1 - meadowT * 0.5);
          biomeColor.copy(cValleyMoss).lerp(cMeadowLush, smoothstep(0, 0.35, meadowT));
          biomeColor.lerp(cMeadowGold, goldPatch * 0.62);
        }

        // Water hole shoreline wet pebbles / sand
        for (const hole of WATER_HOLES) {
          const holeDist = Math.hypot(x - hole.x, z - hole.z);
          const sandMaxH = hole.waterY + 1.0;
          if (holeDist < hole.radius + 2.6 && h < sandMaxH) {
            const sandT = 1 - smoothstep(hole.waterY - 0.2, sandMaxH, h);
            biomeColor.lerp(cPondSand, sandT * 0.88);
          }
        }

        // Transition gentle meadow -> granite rock on elevation & moderate slope
        const rockFromSlope = smoothstep(0.14, 0.36, slope);
        const rockFromAlt = smoothstep(14.5, 22.0, h + nMacro * 3.0);
        const rockFactor = clamp(Math.max(rockFromSlope, rockFromAlt), 0, 1);

        tmpColor.copy(cRockSlate).lerp(cRockLight, clamp(0.45 + nMicro * 0.3, 0, 1));
        biomeColor.lerp(tmpColor, rockFactor);

        // Subtle climbable ledge dust tint so players can read narrow goat-only switchbacks!
        if (ledge > 0.05 && slope < 0.42 && h > 8.0) {
          biomeColor.lerp(cDirtLedge, ledge * 0.48 * (1 - smoothstep(0.18, 0.42, slope)));
        }

        // DRAMATIC HORIZONTAL STRATIFIED GRANITE BANDS on steep cliff faces (normal.y < 0.45)
        if (ny < 0.56) {
          const steepBlend = smoothstep(0.56, 0.36, ny);
          const warp = fbm(x * 0.055, z * 0.055, 2) * 2.1 + Math.sin(x * 0.09 + z * 0.07) * 0.6;
          const yStrat = h + warp;

          // Multi-frequency horizontal rock strata bands
          const b1 = Math.sin(yStrat * 0.92);
          const b2 = Math.sin(yStrat * 2.45 + 1.3);
          const b3 = Math.sin(yStrat * 5.2 - 0.7);
          const quartzStreak = smoothstep(0.76, 0.96, b2 * 0.65 + b3 * 0.45);
          const charcoalBand = smoothstep(0.15, 0.85, -b1 * 0.7 - b2 * 0.35);
          const ochreBand = smoothstep(0.3, 0.88, Math.sin(yStrat * 0.55 + 2.2)) * 0.55;

          bandColor.copy(cRockSlate);
          bandColor.lerp(cRockCharcoal, charcoalBand * 0.78);
          bandColor.lerp(cRockOchre, ochreBand);
          bandColor.lerp(cRockQuartz, quartzStreak * 0.72);

          // Darken extreme sheer vertical crevices slightly for dramatic scale
          const crevice = clamp(valueNoise2D(x * 0.35, h * 0.25) * 0.08, -0.08, 0.06);
          bandColor.offsetHSL(0, 0, crevice - (1 - ny) * 0.05);

          biomeColor.lerp(bandColor, steepBlend);
        }

        // Crisp bright alpine snow caps (summit plateau, high outer rim, gentle high ledges)
        const r = Math.hypot(x, z);
        const rimBoost = smoothstep(76, 94, r) * 8.5;
        const snowAlt = smoothstep(35.0, 42.5, h + rimBoost + nMacro * 2.5);
        const snowSlope = smoothstep(0.46, 0.68, ny);
        const snowFactor = snowAlt * snowSlope;
        if (snowFactor > 0.01) {
          tmpColor.copy(cSnowShadow).lerp(cSnowBright, clamp(0.45 + ny * 0.55 + nMicro * 0.08, 0, 1));
          biomeColor.lerp(tmpColor, snowFactor);
        }

        // Light frost dusting on upper shelves (y > 26)
        const frost = smoothstep(26, 36, h) * smoothstep(0.7, 0.92, ny) * 0.22;
        if (frost > 0.01) {
          biomeColor.lerp(cSnowBright, frost);
        }

        colors[idx * 3] = biomeColor.r;
        colors[idx * 3 + 1] = biomeColor.g;
        colors[idx * 3 + 2] = biomeColor.b;
      }
    }

    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const { rockDetailTex, meadowDetailTex } = createTriplanarDetailTextures();
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.02,
      flatShading: false,
    });

    material.customProgramCacheKey = () => 'alpine-triplanar-v1';
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uRockDetail = { value: rockDetailTex };
      shader.uniforms.uMeadowDetail = { value: meadowDetailTex };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying vec3 vTriWorldPos;
          varying vec3 vTriWorldNormal;
          `,
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
          #include <worldpos_vertex>
          vTriWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vTriWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
          `,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform sampler2D uRockDetail;
          uniform sampler2D uMeadowDetail;
          varying vec3 vTriWorldPos;
          varying vec3 vTriWorldNormal;
          `,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>
          vec3 triNorm = normalize(vTriWorldNormal);
          vec3 nw = abs(triNorm);
          vec3 w = pow(nw, vec3(4.0));
          w /= max(w.x + w.y + w.z, 1e-5);

          // Macro world-space triplanar detail (eliminates vertical UV stretching on 75-85 deg cliffs)
          vec3 rockXY = texture2D(uRockDetail, vTriWorldPos.xy * 0.14).rgb;
          vec3 rockZY = texture2D(uRockDetail, vTriWorldPos.zy * 0.14).rgb;
          vec3 rockXZ = texture2D(uRockDetail, vTriWorldPos.xz * 0.18).rgb;
          vec3 meadowXZ = texture2D(uMeadowDetail, vTriWorldPos.xz * 0.18).rgb;

          // Fine micro-detail layer (0.38x world frequency) for sharp close-up rock & grass grain
          vec3 rockXYf = texture2D(uRockDetail, vTriWorldPos.xy * 0.38 + vec2(0.37, 0.19)).rgb;
          vec3 rockZYf = texture2D(uRockDetail, vTriWorldPos.zy * 0.38 + vec2(0.13, 0.53)).rgb;
          vec3 rockXZf = texture2D(uRockDetail, vTriWorldPos.xz * 0.38 + vec2(0.29, 0.41)).rgb;
          vec3 meadowXZf = texture2D(uMeadowDetail, vTriWorldPos.xz * 0.38 + vec2(0.17, 0.61)).rgb;

          vec3 rockXYMix = mix(rockXY, rockXYf, 0.42);
          vec3 rockZYMix = mix(rockZY, rockZYf, 0.42);
          vec3 rockXZMix = mix(rockXZ, rockXZf, 0.40);
          vec3 meadowXZMix = mix(meadowXZ, meadowXZf, 0.40);

          float rockTopSlope = smoothstep(0.68, 0.42, nw.y);
          float rockTopAlt = smoothstep(14.5, 22.0, vTriWorldPos.y);
          float rockTopBlend = max(rockTopSlope, rockTopAlt);
          vec3 topDetail = mix(meadowXZMix, rockXZMix, rockTopBlend);

          vec3 triDetail = rockZYMix * w.x + topDetail * w.y + rockXYMix * w.z;

          // Convert linear-space luminance back to perceptual scale for crisp, non-muddy contrast
          float detailLuma = sqrt(clamp(dot(triDetail, vec3(0.299, 0.587, 0.114)), 0.0, 1.0));
          float snowMask = smoothstep(35.0, 41.5, vTriWorldPos.y) * smoothstep(0.62, 0.80, nw.y);

          float modStrength = mix(1.0, 0.24, snowMask);
          float lumaFactor = mix(1.0, mix(0.76, 1.18, detailLuma), modStrength);

          // Gentle chromatic tint from procedural rock/meadow maps blended around neutral
          vec3 neutralDetail = triDetail / max(dot(triDetail, vec3(0.299, 0.587, 0.114)), 0.04);
          vec3 detailTint = mix(vec3(1.0), clamp(neutralDetail, 0.84, 1.16), 0.35 * modStrength);
          diffuseColor.rgb *= lumaFactor * detailTint;

          // Subtle stratified rock crack darkening on steep vertical walls
          float steepWall = smoothstep(0.58, 0.24, nw.y);
          if (steepWall > 0.001) {
            float strataWave = sin(vTriWorldPos.y * 2.15 + sin(vTriWorldPos.x * 0.18 + vTriWorldPos.z * 0.15) * 1.4);
            float strataCrevice = smoothstep(0.55, 0.96, -strataWave) * 0.16;
            float fissureDark = smoothstep(0.52, 0.16, detailLuma) * 0.24;
            diffuseColor.rgb *= 1.0 - steepWall * clamp(strataCrevice + fissureDark, 0.0, 0.32);
          }
          `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          #include <roughnessmap_fragment>
          // Matte rough rock fractures on steep walls vs slightly smoother quartz veins
          float cliffRoughMix = smoothstep(0.68, 0.34, nw.y);
          float rockRough = mix(0.97, 0.76, smoothstep(0.22, 0.86, detailLuma));
          roughnessFactor = mix(roughnessFactor, rockRough, cliffRoughMix);

          // Crisp sunlit snow glints on high flat alpine peaks
          float highSnowPeak = smoothstep(35.0, 39.5, vTriWorldPos.y) * smoothstep(0.65, 0.82, nw.y);
          if (highSnowPeak > 0.001) {
            float sparkleCell = fract(sin(dot(floor(vTriWorldPos.xz * 7.5), vec2(127.1, 311.7))) * 43758.5453);
            float glint = smoothstep(0.90, 0.99, sparkleCell);
            float snowRough = mix(0.62, 0.22, glint);
            roughnessFactor = mix(roughnessFactor, snowRough, highSnowPeak);
          }
          `,
        );
    };

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = true;
    this.mesh.name = 'alpine-terrain';
  }

  /**
   * Exact triangle-barycentric height query matching Three.js PlaneGeometry diagonal split
   * so feet/hooves rest precisely on steep near-vertical cliff faces.
   */
  getHeightAt(x: number, z: number): number {
    const side = this.vertsPerSide;
    const gx = clamp((x + HALF_SIZE) / CELL_SIZE, 0, GRID_SEGMENTS - 0.0001);
    const gz = clamp((z + HALF_SIZE) / CELL_SIZE, 0, GRID_SEGMENTS - 0.0001);

    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;

    const i00 = iz * side + ix;
    const h00 = this.heights[i00];
    const h10 = this.heights[i00 + 1];
    const h01 = this.heights[i00 + side];
    const h11 = this.heights[i00 + side + 1];

    // Three.js PlaneGeometry splits each quad along the diagonal (ix+1, iz) -> (ix, iz+1)
    if (fx + fz <= 1) {
      return h00 + fx * (h10 - h00) + fz * (h01 - h00);
    }
    return h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11);
  }

  /** Central-difference surface normal */
  getNormalAt(x: number, z: number, out?: THREE.Vector3): THREE.Vector3 {
    const target = out ?? new THREE.Vector3();
    const eps = CELL_SIZE * 0.55;
    const hL = this.getHeightAt(x - eps, z);
    const hR = this.getHeightAt(x + eps, z);
    const hD = this.getHeightAt(x, z - eps);
    const hU = this.getHeightAt(x, z + eps);

    target.set(hL - hR, 2 * eps, hD - hU);
    if (target.lengthSq() < 1e-8) {
      return target.set(0, 1, 0);
    }
    return target.normalize();
  }

  /** Returns 1 - normal.y (0 = flat, ~0.74..0.90 = sheer 75°–84° cliff wall) */
  getSlopeAt(x: number, z: number): number {
    const nx = this.getNormalAt(x, z);
    return clamp(1 - nx.y, 0, 1);
  }

  getBiomeAt(x: number, z: number): Biome {
    const h = this.getHeightAt(x, z);
    const n = this.getNormalAt(x, z);
    const slope = 1 - n.y;
    const r = Math.hypot(x, z);

    if ((h >= 37 && n.y > 0.48) || (r > 82 && h >= 29 && n.y > 0.45)) {
      return 'snow';
    }
    if (slope > 0.27 || h >= 17.5) {
      return 'rock';
    }
    if (h < 4.5 && r > 32) {
      return 'valley';
    }
    return 'meadow';
  }

  getMaxCliffSlope(): { x: number; z: number; slope: number; deg: number; height: number } {
    return { ...this.maxCliffInfo };
  }

  findCliffPoint(): { x: number; z: number; height: number; deg: number } {
    return { ...this.dramaticCliffPoint };
  }
}
