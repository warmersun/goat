import * as THREE from 'three';
import type {
  Biome,
  ButtressAnchor,
  CliffZone,
  MapArchetype,
  TerrainQuery,
  WaterHole,
} from '../types';
import {
  createSeededRng,
  deriveSubSeed,
  generateMapName,
  hashSeedToUint32,
  normalizeSeed,
  pickMapArchetype,
} from './mapSeed';

const GRID_SEGMENTS = 240;
const TERRAIN_SIZE = 220;
const HALF_SIZE = TERRAIN_SIZE * 0.5;
const CELL_SIZE = TERRAIN_SIZE / GRID_SEGMENTS;
const WORLD_RADIUS = 96;

// Fallback default constants kept exported for backward compatibility
export const POND_CENTER = { x: -20, z: 42 };
export const POND_RADIUS = 9.2;
export const POND_WATER_Y = 2.6;

export const WATER_HOLES: readonly WaterHole[] = [
  { id: 'water-west-pond', name: 'Alpine Pond', x: -20, z: 42, radius: 9.2, waterY: 2.6 },
  { id: 'water-east-spring', name: 'Valley Spring', x: 44, z: 42, radius: 6.4, waterY: 2.5 },
];

const WATER_HOLE_NAMES = [
  'Alpine Pond',
  'Glacier Tarn',
  'Valley Spring',
  'Mirror Basin',
  'Frost Hollow',
  'Cedar Pool',
  'Highland Tarn',
  'Echo Pool',
] as const;

let cachedDetailTextures: {
  rockDetailTex: THREE.CanvasTexture;
  meadowDetailTex: THREE.CanvasTexture;
} | null = null;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function rngRange(rng: () => number, min: number, max: number): number {
  return min + (max - min) * rng();
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function distToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1);
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

function angleDiff(a: number, b: number): number {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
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
 * Module-cached so switching seeds rebuilds terrain instantaneously.
 */
function getTriplanarDetailTextures(): {
  rockDetailTex: THREE.CanvasTexture;
  meadowDetailTex: THREE.CanvasTexture;
} {
  if (cachedDetailTextures) {
    return cachedDetailTextures;
  }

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

      const warp = periodicFbm(u, v, 4, 3, 1.7) * 0.045;
      const vw = v + warp;

      const tauV = vw * Math.PI * 2;
      const strataA = Math.sin(tauV * 6.0);
      const strataB = Math.sin(tauV * 14.0 + periodicNoise2D(u, v, 8, 5.2) * 1.4);
      const strataC = Math.sin(tauV * 28.0 + Math.cos(u * Math.PI * 2 * 4.0) * 0.6);

      const hCrack = smoothstep(0.76, 0.96, 1 - Math.abs(Math.sin(tauV * 9.0 + periodicNoise2D(u, v, 10, 9.1) * 1.2)));
      const diagCrackNoise = periodicRidge(u + v * 0.25, v * 0.65, 6, 3, 14.3);
      const diagCrack = smoothstep(0.78, 0.96, diagCrackNoise);
      const fissure = clamp(hCrack * 0.72 + diagCrack * 0.62, 0, 1);

      const grain = periodicFbm(u, v, 16, 3, 21.4);
      const fineNoise = hash2Periodic(x, y, size, 43.9);
      const quartzVein = smoothstep(0.68, 0.92, strataB * 0.55 + strataC * 0.35 + periodicNoise2D(u, v, 12, 33.1) * 0.3);
      const quartzFleck = fineNoise > 0.94 ? (fineNoise - 0.94) / 0.06 : 0;
      const micaFleck = fineNoise < 0.08 ? (0.08 - fineNoise) / 0.08 : 0;

      let base = 148 + strataA * 18 + strataB * 12 + grain * 26;
      base -= fissure * 86;
      base += quartzVein * 44;
      base += quartzFleck * 58;
      base -= micaFleck * 52;

      const warmTint = smoothstep(-0.1, 0.6, strataA * 0.5 + grain * 0.5) * 11;
      const r = clamp(Math.round(base + warmTint - fissure * 4), 22, 248);
      const g = clamp(Math.round(base + warmTint * 0.35), 24, 248);
      const b = clamp(Math.round(base - warmTint * 0.45 + quartzVein * 8 + fissure * 5), 26, 250);

      const idx = (y * size + x) * 4;
      rImg.data[idx] = r;
      rImg.data[idx + 1] = g;
      rImg.data[idx + 2] = b;
      rImg.data[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);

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

  cachedDetailTextures = { rockDetailTex, meadowDetailTex };
  return cachedDetailTextures;
}

// ---------------------------------------------------------------------------
// Seeded Parametric Mountain Architecture
// ---------------------------------------------------------------------------

interface SpireDef {
  cx: number;
  cz: number;
  rad: number;
  height: number;
  phase: number;
  tiers: number;
  stepWidth: number;
}

interface ProwDef {
  cx: number;
  cz: number;
  bx: number;
  bz: number;
  r: number;
  height: number;
}

interface GrandWallParams {
  centerX: number;
  centerZ: number;
  rotCos: number;
  rotSin: number;
  halfW: number;
  halfD: number;
  asymBias: number;
  wavePhase: number;
  waveFreq: number;
  tierHeights: [number, number, number, number];
  pitchDir: number;
  prowCenterOffset: number;
  prows: [ProwDef, ProwDef];
  spires: SpireDef[];
  peakOffsetX: number;
  peakHeight: number;
  escarpRadius: number;
  escarpPhase: number;
  northRidgeZ: number;
}

interface TwinPeaksParams {
  centerX: number;
  centerZ: number;
  rotCos: number;
  rotSin: number;
  westPeak: { lx: number; lz: number; rad: number; height: number; phase: number };
  eastPeak: { lx: number; lz: number; rad: number; height: number; phase: number };
  bridgeZ: number;
  bridgeHeight: number;
  bridgeWidth: number;
  bridgeWavePhase: number;
  canyonHalfW: number;
  prows: [ProwDef, ProwDef];
  outerSpires: SpireDef[];
}

interface CalderaTowerDef {
  angle: number;
  radiusOffset: number;
  rad: number;
  height: number;
  phase: number;
}

interface CalderaSpiresParams {
  centerX: number;
  centerZ: number;
  ringRadius: number;
  ringPhase: number;
  ringWallWidth: number;
  ringBaseHeight: number;
  southGapAngle: number;
  southGapWidth: number;
  towers: CalderaTowerDef[];
  needle: SpireDef;
  innerProw: ProwDef;
  outerSpire: SpireDef;
}

interface RidgeCascadeParams {
  centerX: number;
  centerZ: number;
  rotCos: number;
  rotSin: number;
  halfLen: number;
  halfDepth: number;
  wavePhase: number;
  waveFreq: number;
  curveAmp: number;
  tierHeights: [number, number, number, number];
  pitchDir: number;
  peakOffsets: [number, number];
  peakHeights: [number, number];
  prows: [ProwDef, ProwDef];
  flankSpires: SpireDef[];
}

interface MapParams {
  archetype: MapArchetype;
  seedInt: number;
  noiseOffX: number;
  noiseOffZ: number;
  rimPhase: number;
  rimFreqA: number;
  rimFreqB: number;
  valleyBase: number;
  spawnPoint: { x: number; z: number };
  heroTarget: { x: number; z: number };
  sightlineEnd: { x: number; z: number };
  waterHoles: WaterHole[];
  cliffZones: CliffZone[];
  grandWall?: GrandWallParams;
  twinPeaks?: TwinPeaksParams;
  calderaSpires?: CalderaSpiresParams;
  ridgeCascade?: RidgeCascadeParams;
}

function buildSpireSample(
  x: number,
  z: number,
  sp: SpireDef,
  noiseOffX: number,
  noiseOffZ: number,
): { height: number; ledge: number } {
  const dx = x - sp.cx;
  const dz = z - sp.cz;
  const sr = Math.hypot(dx, dz);
  if (sr >= sp.rad + 9) return { height: 0, ledge: 0 };

  const ang = Math.atan2(dz, dx);
  const facet =
    Math.sin(ang * 5 + sp.phase) * 1.15 +
    Math.cos(ang * 3 - sp.phase * 1.35) * 0.9 +
    fbm(x * 0.1 + sp.phase + noiseOffX * 0.35, z * 0.1 + noiseOffZ * 0.35, 2) * 1.35;

  const spiralTwist = ((ang + sp.phase) / (Math.PI * 2) + 8) % 1;
  const spiralSlope = (spiralTwist - 0.5) * 3.0;

  if (sp.tiers >= 5) {
    const t1 = cliffStep(sr - (sp.rad + facet * 0.65), sp.stepWidth + 0.08);
    const t2 = cliffStep(sr - (sp.rad - 3.1 + facet * 0.55), sp.stepWidth);
    const t3 = cliffStep(sr - (sp.rad - 6.1 + facet * 0.45), sp.stepWidth - 0.03);
    const t4 = cliffStep(sr - (sp.rad - 9.0 + facet * 0.36), sp.stepWidth - 0.05);
    const t5 = cliffStep(sr - (sp.rad - 11.7 + facet * 0.28), sp.stepWidth - 0.04);

    const h =
      t1 * (sp.height * 0.21 + spiralSlope * 0.55) +
      t2 * (sp.height * 0.21 - spiralSlope * 0.35) +
      t3 * (sp.height * 0.21 + spiralSlope * 0.3) +
      t4 * (sp.height * 0.2) +
      t5 * (sp.height * 0.17 + ridge(x * 0.15 + noiseOffX, z * 0.15 + noiseOffZ, 2) * 4.8);

    const l1 = smoothstep(0.74, 0.98, t1) * (1 - smoothstep(0.05, 0.28, t2));
    const l2 = smoothstep(0.74, 0.98, t2) * (1 - smoothstep(0.05, 0.28, t3));
    const l3 = smoothstep(0.74, 0.98, t3) * (1 - smoothstep(0.05, 0.28, t4));
    const l4 = smoothstep(0.74, 0.98, t4) * (1 - smoothstep(0.05, 0.28, t5));
    return { height: h, ledge: clamp(l1 + l2 + l3 + l4, 0, 1) * 0.85 };
  }

  const stepDist = sp.rad * 0.22;
  const t1 = cliffStep(sr - (sp.rad + facet * 0.62), sp.stepWidth + 0.06);
  const t2 = cliffStep(sr - (sp.rad - stepDist + facet * 0.5), sp.stepWidth);
  const t3 = cliffStep(sr - (sp.rad - stepDist * 2.0 + facet * 0.4), sp.stepWidth - 0.04);
  const t4 = cliffStep(sr - (sp.rad - stepDist * 2.95 + facet * 0.3), sp.stepWidth - 0.04);

  const h =
    t1 * (sp.height * 0.25 + spiralSlope * 0.6) +
    t2 * (sp.height * 0.27) +
    t3 * (sp.height * 0.26) +
    t4 * (sp.height * 0.22 + ridge(x * 0.14 + noiseOffX, z * 0.14 + noiseOffZ, 2) * 4.5);

  const sl1 = smoothstep(0.75, 0.98, t1) * (1 - smoothstep(0.05, 0.28, t2));
  const sl2 = smoothstep(0.75, 0.98, t2) * (1 - smoothstep(0.05, 0.28, t3));
  const sl3 = smoothstep(0.75, 0.98, t3) * (1 - smoothstep(0.05, 0.28, t4));
  return { height: h, ledge: clamp(sl1 + sl2 + sl3, 0, 1) * 0.8 };
}

function sampleGrandWall(
  x: number,
  z: number,
  gw: GrandWallParams,
  nox: number,
  noz: number,
): { height: number; ledgeMask: number } {
  const dx = x - gw.centerX;
  const dz = z - gw.centerZ;
  const lx = dx * gw.rotCos + dz * gw.rotSin;
  const lz = -dx * gw.rotSin + dz * gw.rotCos;

  const crag = fbm(lx * 0.065 + nox, lz * 0.065 + noz, 3) * 3.0;
  const fineCrag = valueNoise2D(x * 0.24 + nox * 0.5, z * 0.24 + noz * 0.5) * 0.45;

  const wHalf = gw.halfW;
  const dHalf = gw.halfD;

  // South-face switchback corridor
  const southFaceZone =
    smoothstep(-wHalf + 1.5, -wHalf + 7.5, lx) *
    (1 - smoothstep(wHalf - 9.5, wHalf - 3.5, lx)) *
    smoothstep(-6, 0, lz);

  const buttressMask =
    (1 - smoothstep(2.2, 5.0, Math.abs(lx + wHalf - 2.5))) +
    (1 - smoothstep(2.2, 5.0, Math.abs(lx - (wHalf - 6.5)))) +
    (1 - smoothstep(2.0, 4.2, Math.abs(lx - gw.prowCenterOffset)));
  const ledgeAllowed = clamp(southFaceZone * (1 - clamp(buttressMask * 0.34, 0, 0.34)), 0, 1);

  const faceWave =
    Math.sin(lx * gw.waveFreq + gw.wavePhase) * 1.2 +
    fbm(lx * 0.08 + nox * 0.4, 2.3 + noz * 0.4, 2) * 1.3;

  // Subtle east/west width asymmetry
  const asymShift = gw.asymBias * smoothstep(-18, 18, lx);

  const dMassifBase =
    sdRoundedBox(lx, lz - faceWave * 0.3 + asymShift * 0.4, wHalf, dHalf, 6.8) +
    crag * 0.72 +
    fineCrag;
  const t1 = cliffStep(dMassifBase, 1.18);

  const dTier2 =
    sdRoundedBox(lx, lz + 3.5 * ledgeAllowed - faceWave * 0.25 + asymShift * 0.3, wHalf - 3.3, dHalf - 3.2, 6.2) +
    crag * 0.68 +
    fineCrag * 0.85;
  const t2 = cliffStep(dTier2, 1.12);

  const dTier3 =
    sdRoundedBox(lx, lz + 7.0 * ledgeAllowed - faceWave * 0.2 + asymShift * 0.2, wHalf - 6.7, dHalf - 6.4, 5.6) +
    crag * 0.62 +
    fineCrag * 0.7;
  const t3 = cliffStep(dTier3, 1.08);

  const dTier4 =
    sdRoundedBox(lx, lz + 10.4 * ledgeAllowed - faceWave * 0.18, wHalf - 10.5, dHalf - 9.8, 5.0) +
    crag * 0.56 +
    fineCrag * 0.6;
  const t4 = cliffStep(dTier4, 1.1);

  const pDir = gw.pitchDir;
  const pitch1 = lerp(-1.5 * pDir, 1.9 * pDir, smoothstep(-wHalf + 5, wHalf - 10, lx));
  const pitch2 = lerp(1.9 * pDir, -1.6 * pDir, smoothstep(-wHalf + 8, wHalf - 11, lx));
  const pitch3 = lerp(-1.6 * pDir, 1.8 * pDir, smoothstep(-wHalf + 11, wHalf - 14, lx));

  let massifH =
    t1 * (gw.tierHeights[0] + pitch1 * ledgeAllowed) +
    t2 * (gw.tierHeights[1] + (pitch2 - pitch1) * ledgeAllowed) +
    t3 * (gw.tierHeights[2] + (pitch3 - pitch2) * ledgeAllowed) +
    t4 * (gw.tierHeights[3] - pitch3 * ledgeAllowed);

  const summitRidge = ridge(lx * 0.055 + nox * 0.5, (lz - 2.5) * 0.065 + noz * 0.5, 3);
  const summitCap = smoothstep(0.35, 0.92, t4) * (3.5 + summitRidge * 7.2);
  const px = lx - gw.peakOffsetX;
  const pz = lz + 4.0;
  const peakDome = Math.exp(-((px * px) / (15 * 15) + (pz * pz) / (11 * 11))) * gw.peakHeight;
  massifH += summitCap + peakDome;

  const l1 = smoothstep(0.75, 0.98, t1) * (1 - smoothstep(0.05, 0.3, t2));
  const l2 = smoothstep(0.75, 0.98, t2) * (1 - smoothstep(0.05, 0.3, t3));
  const l3 = smoothstep(0.75, 0.98, t3) * (1 - smoothstep(0.05, 0.3, t4));
  let ledgeMask = clamp((l1 + l2 + l3) * ledgeAllowed, 0, 1);

  // Two sheer granite prows facing spawn in local space
  for (const prow of gw.prows) {
    const pd =
      sdRoundedBox(lx - prow.cx, lz - prow.cz, prow.bx, prow.bz, prow.r) +
      valueNoise2D(x * 0.3 + nox, z * 0.3 + noz) * 0.24;
    const ph = cliffStep(pd, 0.88) * (prow.height + fbm(x * 0.14 + nox, z * 0.14 + noz, 2) * 2.2);
    if (ph > massifH + 0.5) ledgeMask *= 0.2;
    massifH = sMax(massifH, ph, 0.85);
  }

  // Side goat-climb ramp ledges
  const rampStart = wHalf - 2.5;
  const westRampDist = Math.abs(lz - (dHalf - 2.5) - (lx + rampStart) * 0.45);
  const westRampRange = smoothstep(-rampStart - 7, -rampStart - 3, lx) * (1 - smoothstep(-rampStart + 3, -rampStart + 7, lx));
  const westRampTarget = lerp(6.0, 16.5, smoothstep(-rampStart - 7, -rampStart + 5, lx));
  const westRampBlend = (1 - smoothstep(1.6, 3.1, westRampDist)) * westRampRange;

  const eastRampDist = Math.abs(lz - (dHalf - 3.5) + (lx - rampStart) * 0.45);
  const eastRampRange = smoothstep(rampStart - 7, rampStart - 3, lx) * (1 - smoothstep(rampStart + 3, rampStart + 7, lx));
  const eastRampTarget = lerp(16.5, 6.0, smoothstep(rampStart - 5, rampStart + 7, lx));
  const eastRampBlend = (1 - smoothstep(1.6, 3.1, eastRampDist)) * eastRampRange;

  let h = massifH;
  if (westRampBlend > 0.001) {
    h = lerp(h, Math.max(0, westRampTarget - 4.6), westRampBlend * 0.85);
    ledgeMask = Math.max(ledgeMask, westRampBlend * 0.7);
  }
  if (eastRampBlend > 0.001) {
    h = lerp(h, Math.max(0, eastRampTarget - 4.6), eastRampBlend * 0.85);
    ledgeMask = Math.max(ledgeMask, eastRampBlend * 0.7);
  }

  // Flanking sheer spires
  for (const sp of gw.spires) {
    const s = buildSpireSample(x, z, sp, nox, noz);
    if (s.height > 0.01) {
      h = sMax(h, s.height, 1.4);
      ledgeMask = Math.max(ledgeMask, s.ledge);
    }
  }

  // Lower cliff escarpment arc
  const r = Math.hypot(x, z);
  const angGlobal = Math.atan2(z, x);
  const passSouth = 1 - smoothstep(0.24, 0.48, Math.abs(angleDiff(angGlobal, Math.PI * 0.5)));
  const passWest = 1 - smoothstep(0.18, 0.34, Math.abs(angleDiff(angGlobal, 2.35)));
  const passEast = 1 - smoothstep(0.18, 0.34, Math.abs(angleDiff(angGlobal, 0.78)));
  const passMask = clamp(1 - Math.max(passSouth, passWest * 0.92, passEast * 0.92), 0, 1);

  const escarpR =
    gw.escarpRadius +
    Math.sin(angGlobal * 4 + gw.escarpPhase) * 3.8 +
    fbm(x * 0.04 + nox, z * 0.04 + noz, 2) * 3.5;
  const escarpH =
    cliffStep(Math.abs(r - escarpR) - 4.0, 1.25) *
    passMask *
    smoothstep(-10, 8, z) *
    (8.0 + ridge(x * 0.05 + nox, z * 0.05 + noz, 2) * 6.5);
  h = sMax(h, escarpH, 1.2);

  // North high granite ridge shoulder behind the massif
  const northArc = smoothstep(0, -18, z) * (1 - smoothstep(50, 68, Math.abs(x)));
  const northRidgeDist = Math.abs(z - gw.northRidgeZ + Math.sin(x * 0.06 + gw.wavePhase) * 4.5) - 6.5;
  const northRidgeH =
    cliffStep(northRidgeDist, 2.0) *
    northArc *
    (14 + ridge(x * 0.06 + nox, z * 0.06 + noz, 2) * 11);
  h = sMax(h, northRidgeH, 2.0);

  return { height: h, ledgeMask };
}

function sampleTwinPeaks(
  x: number,
  z: number,
  tp: TwinPeaksParams,
  nox: number,
  noz: number,
): { height: number; ledgeMask: number } {
  const dx = x - tp.centerX;
  const dz = z - tp.centerZ;
  const lx = dx * tp.rotCos + dz * tp.rotSin;
  const lz = -dx * tp.rotSin + dz * tp.rotCos;

  let h = 0;
  let ledgeMask = 0;

  // Monumental twin soaring peaks flanking central canyon
  for (const pk of [tp.westPeak, tp.eastPeak]) {
    const s = buildSpireSample(
      lx,
      lz,
      {
        cx: pk.lx,
        cz: pk.lz,
        rad: pk.rad,
        height: pk.height,
        phase: pk.phase,
        tiers: 5,
        stepWidth: 0.96,
      },
      nox,
      noz,
    );
    if (s.height > 0.01) {
      h = sMax(h, s.height, 1.3);
      ledgeMask = Math.max(ledgeMask, s.ledge);
    }
  }

  // High climbable granite bridge ridge spanning between the two peaks behind the canyon mouth
  const bridgeWave = Math.sin(lx * 0.09 + tp.bridgeWavePhase) * 2.2;
  const bridgeSpan = 1 - smoothstep(Math.abs(tp.westPeak.lx) - 6, Math.abs(tp.eastPeak.lx) + 3, Math.abs(lx));
  const bDist = Math.abs(lz - tp.bridgeZ - bridgeWave) - tp.bridgeWidth;
  const crag = fbm(lx * 0.09 + nox, lz * 0.09 + noz, 2) * 1.4;

  const bt1 = cliffStep(bDist + crag * 0.55, 1.15) * bridgeSpan;
  const bt2 = cliffStep(bDist + 2.8 + crag * 0.45, 1.05) * bridgeSpan;
  const bt3 = cliffStep(bDist + 5.6 + crag * 0.35, 1.0) * bridgeSpan;

  // Gentle dip at very center so it reads unmistakably as a dramatic saddle/bridge!
  const saddleDip = 1 - Math.exp(-(lx * lx) / (13 * 13)) * 0.24;
  const bridgeH =
    (bt1 * tp.bridgeHeight * 0.36 +
      bt2 * tp.bridgeHeight * 0.34 +
      bt3 * tp.bridgeHeight * 0.3) *
    saddleDip;

  if (bridgeH > 0.01) {
    const bl1 = smoothstep(0.74, 0.98, bt1) * (1 - smoothstep(0.05, 0.28, bt2));
    const bl2 = smoothstep(0.74, 0.98, bt2) * (1 - smoothstep(0.05, 0.28, bt3));
    ledgeMask = Math.max(ledgeMask, clamp(bl1 + bl2, 0, 1) * 0.85);
    h = sMax(h, bridgeH, 1.4);
  }

  // Sheer granite inner canyon prows facing the central gorge
  for (const prow of tp.prows) {
    const pd =
      sdRoundedBox(lx - prow.cx, lz - prow.cz, prow.bx, prow.bz, prow.r) +
      valueNoise2D(x * 0.28 + nox, z * 0.28 + noz) * 0.25;
    const ph = cliffStep(pd, 0.86) * (prow.height + fbm(x * 0.14 + nox, z * 0.14 + noz, 2) * 2.1);
    h = sMax(h, ph, 0.8);
  }

  // Outer flanking spires
  for (const sp of tp.outerSpires) {
    const s = buildSpireSample(x, z, sp, nox, noz);
    if (s.height > 0.01) {
      h = sMax(h, s.height, 1.4);
      ledgeMask = Math.max(ledgeMask, s.ledge);
    }
  }

  // Gentle climbable canyon floor terrace rising north toward the bridge saddle
  const canyonFloor =
    (1 - smoothstep(tp.canyonHalfW - 3, tp.canyonHalfW + 3, Math.abs(lx))) *
    smoothstep(18, -2, lz) *
    smoothstep(-28, -16, lz) *
    lerp(0.4, 8.2, smoothstep(14, tp.bridgeZ + 6, lz));
  h = sMax(h, canyonFloor, 2.2);

  return { height: h, ledgeMask };
}

function sampleCalderaSpires(
  x: number,
  z: number,
  cs: CalderaSpiresParams,
  nox: number,
  noz: number,
): { height: number; ledgeMask: number } {
  const dx = x - cs.centerX;
  const dz = z - cs.centerZ;
  const r = Math.hypot(dx, dz);
  const ang = Math.atan2(dz, dx);

  let h = 0;
  let ledgeMask = 0;

  // Dramatic horseshoe amphitheater ring opening south toward spawn
  const gapDist = Math.abs(angleDiff(ang, cs.southGapAngle));
  const wallPresence = smoothstep(cs.southGapWidth * 0.55, cs.southGapWidth * 1.15, gapDist);

  if (wallPresence > 0.005) {
    const crag = fbm(x * 0.055 + nox, z * 0.055 + noz, 3) * 3.2;
    const localR =
      cs.ringRadius +
      Math.sin(ang * 5 + cs.ringPhase) * 2.8 +
      Math.cos(ang * 3 - cs.ringPhase * 1.2) * 2.2 +
      crag * 0.45;
    const dWall = Math.abs(r - localR) - cs.ringWallWidth;

    const wt1 = cliffStep(dWall, 1.05) * wallPresence;
    const wt2 = cliffStep(dWall + 2.6, 0.96) * wallPresence;
    const wt3 = cliffStep(dWall + 5.2, 0.92) * wallPresence;

    const jagged = 0.78 + 0.42 * ridge(x * 0.065 + nox, z * 0.065 + noz, 3);
    const ringH =
      (wt1 * cs.ringBaseHeight * 0.34 +
        wt2 * cs.ringBaseHeight * 0.34 +
        wt3 * cs.ringBaseHeight * 0.32) *
      jagged;

    const l1 = smoothstep(0.75, 0.98, wt1) * (1 - smoothstep(0.05, 0.28, wt2));
    const l2 = smoothstep(0.75, 0.98, wt2) * (1 - smoothstep(0.05, 0.28, wt3));
    ledgeMask = Math.max(ledgeMask, clamp(l1 + l2, 0, 1) * 0.72);
    h = sMax(h, ringH, 1.2);
  }

  // Jagged towering pinnacles embedded along the amphitheater ring
  for (const tw of cs.towers) {
    const tr = cs.ringRadius + tw.radiusOffset;
    const tcx = cs.centerX + Math.cos(tw.angle) * tr;
    const tcz = cs.centerZ + Math.sin(tw.angle) * tr;
    const s = buildSpireSample(
      x,
      z,
      {
        cx: tcx,
        cz: tcz,
        rad: tw.rad,
        height: tw.height,
        phase: tw.phase,
        tiers: 4,
        stepWidth: 0.9,
      },
      nox,
      noz,
    );
    if (s.height > 0.01) {
      h = sMax(h, s.height, 1.2);
      ledgeMask = Math.max(ledgeMask, s.ledge);
    }
  }

  // Monumental center-north needle spire soaring out of the sunlit meadow
  const needle = buildSpireSample(x, z, cs.needle, nox, noz);
  if (needle.height > 0.01) {
    h = sMax(h, needle.height, 1.0);
    ledgeMask = Math.max(ledgeMask, needle.ledge);
  }

  // Sheer buttress prow jutting off the needle base toward spawn
  const pd =
    sdRoundedBox(x - cs.innerProw.cx, z - cs.innerProw.cz, cs.innerProw.bx, cs.innerProw.bz, cs.innerProw.r) +
    valueNoise2D(x * 0.3 + nox, z * 0.3 + noz) * 0.22;
  const ph = cliffStep(pd, 0.84) * (cs.innerProw.height + fbm(x * 0.14 + nox, z * 0.14 + noz, 2) * 1.8);
  h = sMax(h, ph, 0.75);

  // One outer satellite crag behind/beside the caldera
  const outer = buildSpireSample(x, z, cs.outerSpire, nox, noz);
  if (outer.height > 0.01) {
    h = sMax(h, outer.height, 1.4);
    ledgeMask = Math.max(ledgeMask, outer.ledge);
  }

  return { height: h, ledgeMask };
}

function sampleRidgeCascade(
  x: number,
  z: number,
  rc: RidgeCascadeParams,
  nox: number,
  noz: number,
): { height: number; ledgeMask: number } {
  const dx = x - rc.centerX;
  const dz = z - rc.centerZ;
  const lx = dx * rc.rotCos + dz * rc.rotSin;
  const lz = -dx * rc.rotSin + dz * rc.rotCos;

  // Sweeping S-curve spine along the diagonal escarpment
  const spineZ =
    Math.sin(lx * rc.waveFreq + rc.wavePhase) * rc.curveAmp +
    fbm(lx * 0.045 + nox, 1.9 + noz, 2) * 2.2;
  const crag = fbm(lx * 0.068 + nox, lz * 0.068 + noz, 3) * 2.8;
  const fineCrag = valueNoise2D(x * 0.24 + nox, z * 0.24 + noz) * 0.42;

  const southMask = smoothstep(-rc.halfLen + 4, -rc.halfLen + 14, lx) * (1 - smoothstep(rc.halfLen - 14, rc.halfLen - 4, lx));
  const shelfZone = southMask * smoothstep(-4, 2, lz - spineZ);

  const d1 = sdRoundedBox(lx, lz - spineZ, rc.halfLen, rc.halfDepth, 6.2) + crag * 0.7 + fineCrag;
  const d2 = sdRoundedBox(lx, lz - spineZ + 3.4 * shelfZone, rc.halfLen - 4.0, rc.halfDepth - 3.3, 5.6) + crag * 0.65 + fineCrag * 0.8;
  const d3 = sdRoundedBox(lx, lz - spineZ + 6.9 * shelfZone, rc.halfLen - 8.2, rc.halfDepth - 6.6, 5.0) + crag * 0.6 + fineCrag * 0.65;
  const d4 = sdRoundedBox(lx, lz - spineZ + 10.3 * shelfZone, rc.halfLen - 13.0, rc.halfDepth - 9.8, 4.4) + crag * 0.55 + fineCrag * 0.55;

  const t1 = cliffStep(d1, 1.15);
  const t2 = cliffStep(d2, 1.08);
  const t3 = cliffStep(d3, 1.04);
  const t4 = cliffStep(d4, 1.02);

  const pDir = rc.pitchDir;
  const pitch1 = lerp(-1.8 * pDir, 2.0 * pDir, smoothstep(-rc.halfLen + 8, rc.halfLen - 8, lx));
  const pitch2 = lerp(2.0 * pDir, -1.8 * pDir, smoothstep(-rc.halfLen + 12, rc.halfLen - 12, lx));
  const pitch3 = lerp(-1.5 * pDir, 1.9 * pDir, smoothstep(-rc.halfLen + 16, rc.halfLen - 16, lx));

  let h =
    t1 * (rc.tierHeights[0] + pitch1 * shelfZone) +
    t2 * (rc.tierHeights[1] + (pitch2 - pitch1) * shelfZone) +
    t3 * (rc.tierHeights[2] + (pitch3 - pitch2) * shelfZone) +
    t4 * (rc.tierHeights[3] - pitch3 * shelfZone);

  // Two high crest peaks along the sweeping ridge spine
  const crestRidge = ridge(lx * 0.06 + nox, (lz - spineZ) * 0.07 + noz, 3);
  h += smoothstep(0.35, 0.92, t4) * (3.2 + crestRidge * 6.8);
  for (let i = 0; i < 2; i++) {
    const px = lx - rc.peakOffsets[i];
    const pz = lz - spineZ + 2.0;
    h += Math.exp(-((px * px) / (13 * 13) + (pz * pz) / (10 * 10))) * rc.peakHeights[i];
  }

  const l1 = smoothstep(0.74, 0.98, t1) * (1 - smoothstep(0.05, 0.3, t2));
  const l2 = smoothstep(0.74, 0.98, t2) * (1 - smoothstep(0.05, 0.3, t3));
  const l3 = smoothstep(0.74, 0.98, t3) * (1 - smoothstep(0.05, 0.3, t4));
  let ledgeMask = clamp((l1 + l2 + l3) * shelfZone, 0, 1);

  // Stepped sheer granite prows projecting toward the sunny valley floor
  for (const prow of rc.prows) {
    const pd =
      sdRoundedBox(lx - prow.cx, lz - spineZ - prow.cz, prow.bx, prow.bz, prow.r) +
      valueNoise2D(x * 0.28 + nox, z * 0.28 + noz) * 0.24;
    const ph = cliffStep(pd, 0.86) * (prow.height + fbm(x * 0.14 + nox, z * 0.14 + noz, 2) * 2.1);
    if (ph > h + 0.5) ledgeMask *= 0.2;
    h = sMax(h, ph, 0.85);
  }

  // Flanking crags / spires anchoring the ridge cascade
  for (const sp of rc.flankSpires) {
    const s = buildSpireSample(x, z, sp, nox, noz);
    if (s.height > 0.01) {
      h = sMax(h, s.height, 1.4);
      ledgeMask = Math.max(ledgeMask, s.ledge);
    }
  }

  return { height: h, ledgeMask };
}

/** Sample analytical height WITHOUT water-hole carving (used to place water basins cleanly). */
function sampleCoreAnalytical(x: number, z: number, p: MapParams): { height: number; ledgeMask: number } {
  const r = Math.hypot(x, z);
  const nox = p.noiseOffX;
  const noz = p.noiseOffZ;

  // Base rolling alpine meadows & outer valleys (noise offsets seeded per map)
  const rolling = fbm(x * 0.022 + 3.1 + nox, z * 0.022 - 1.7 + noz, 4) * 2.8;
  const micro = fbm(x * 0.09 - 5.2 + nox * 1.4, z * 0.09 + 2.4 + noz * 1.4, 2) * 0.35;
  let base = p.valleyBase + rolling * 0.65 + micro;

  // Lower outer valley floor gently dips for predator-patrolled contrast
  const outerValleyDip = smoothstep(38, 66, r) * (1 - smoothstep(76, 94, r));
  base -= outerValleyDip * 2.1;

  // Archetype rock massif / peaks / spires
  let arch: { height: number; ledgeMask: number };
  switch (p.archetype) {
    case 'twin_peaks':
      arch = sampleTwinPeaks(x, z, p.twinPeaks!, nox, noz);
      break;
    case 'caldera_spires':
      arch = sampleCalderaSpires(x, z, p.calderaSpires!, nox, noz);
      break;
    case 'ridge_cascade':
      arch = sampleRidgeCascade(x, z, p.ridgeCascade!, nox, noz);
      break;
    case 'grand_wall':
    default:
      arch = sampleGrandWall(x, z, p.grandWall!, nox, noz);
      break;
  }

  let h = base + arch.height;
  let ledgeMask = arch.ledgeMask;

  // Outer Mountain Rim (r > 80 keeps players naturally inside world)
  if (r > 80) {
    const angGlobal = Math.atan2(z, x);
    const rimT = smoothstep(82, 108, r);
    const rimPeaks =
      18 +
      ridge(x * 0.036 + 4.2 + nox * 0.8, z * 0.036 - 2.9 + noz * 0.8, 3) * 26 +
      Math.sin(angGlobal * p.rimFreqA + p.rimPhase) * 5.5 +
      Math.cos(angGlobal * p.rimFreqB - p.rimPhase * 1.4) * 3.0;
    const rimWall = rimT * rimT * rimPeaks;
    const rimStep =
      cliffStep(88.5 - r, 2.8) *
      (12 + ridge(x * 0.04 + nox * 0.7, z * 0.04 + noz * 0.7, 2) * 14);
    h = sMax(h, base + Math.max(rimWall, rimStep), 2.4);
  }

  // Gently sculpted sunny spawn plateau (guarantees flat slope < 0.16)
  const distSpawn = Math.hypot((x - p.spawnPoint.x) * 0.92, z - p.spawnPoint.z);
  const spawnFlatten = 1 - smoothstep(5.5, 14.5, distSpawn);
  const spawnTarget = 5.05 + fbm(x * 0.05 + nox, z * 0.05 + noz, 2) * 0.12;
  h = lerp(h, spawnTarget, spawnFlatten);

  // Clear low sightline corridor from spawn toward base of hero cliff
  const segDist = distToSegment(x, z, p.spawnPoint.x, p.spawnPoint.z, p.sightlineEnd.x, p.sightlineEnd.z);
  const endClear = smoothstep(0, 4.5, Math.hypot(x - p.sightlineEnd.x, z - p.sightlineEnd.z));
  const sightline = (1 - smoothstep(4.5, 12.0, segDist)) * endClear;
  if (h < 14.0) {
    h = lerp(h, 4.95, sightline * 0.55);
  }

  // Keep ledgeMask muted directly on the flat spawn plateau
  if (spawnFlatten > 0.5) {
    ledgeMask *= 1 - spawnFlatten;
  }

  return { height: Number.isFinite(h) ? h : 5.0, ledgeMask };
}

/** Full analytical terrain height including per-seed water hole basin carving. */
function sampleAnalytical(x: number, z: number, p: MapParams): { height: number; ledgeMask: number } {
  const core = sampleCoreAnalytical(x, z, p);
  let h = core.height;

  for (const hole of p.waterHoles) {
    const holeDist = Math.hypot(x - hole.x, z - hole.z);
    if (holeDist > hole.radius + 8.0) continue;

    const holeCarve = 1 - smoothstep(hole.radius * 0.45, hole.radius + 4.5, holeDist);
    const holeTarget = lerp(hole.waterY - 1.5, hole.waterY + 1.0, smoothstep(0, hole.radius + 1.5, holeDist));
    h = lerp(h, holeTarget, holeCarve);

    const bankBlend =
      smoothstep(hole.radius - 1, hole.radius + 2.5, holeDist) *
      (1 - smoothstep(hole.radius + 2.5, hole.radius + 7.5, holeDist));
    h = lerp(h, Math.max(hole.waterY + 0.75, h), bankBlend * 0.65);
  }

  return { height: Number.isFinite(h) ? h : 5.0, ledgeMask: core.ledgeMask };
}

function generateWaterHoles(params: MapParams, rng: () => number): WaterHole[] {
  const targetCount =
    params.archetype === 'ridge_cascade' ? 3 : rng() < 0.48 ? 3 : 2;
  const holes: WaterHole[] = [];
  const usedNames = new Set<string>();

  const pickName = (index: number): string => {
    for (let attempt = 0; attempt < 16; attempt++) {
      const candidate = WATER_HOLE_NAMES[Math.floor(rng() * WATER_HOLE_NAMES.length)];
      if (!usedNames.has(candidate)) {
        usedNames.add(candidate);
        return candidate;
      }
    }
    return WATER_HOLE_NAMES[index % WATER_HOLE_NAMES.length];
  };

  const tryPlace = (minR: number, maxR: number, maxCoreH: number, minNeighborH: number, maxAttempts: number): void => {
    for (let attempt = 0; attempt < maxAttempts && holes.length < targetCount; attempt++) {
      const r = rngRange(rng, minR, maxR);
      const ang = rngRange(rng, -Math.PI, Math.PI);
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;

      if (Math.hypot(x - params.spawnPoint.x, z - params.spawnPoint.z) < 18) continue;

      // Avoid the north/hero sightline corridor
      const sightDist = distToSegment(x, z, params.spawnPoint.x, params.spawnPoint.z, params.heroTarget.x, params.heroTarget.z);
      if (sightDist < 15.5) continue;

      // Keep water holes spaced >= 26m apart
      let tooClose = false;
      for (const existing of holes) {
        if (Math.hypot(x - existing.x, z - existing.z) < 26) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const radius = rngRange(rng, 6.0, 9.8);
      const centerH = sampleCoreAnalytical(x, z, params).height;
      if (centerH > maxCoreH) continue;

      // Ensure basin doesn't carve into a towering cliff wall
      let maxSample = centerH;
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2 + 0.4;
        const sh = sampleCoreAnalytical(x + Math.cos(a) * radius * 0.72, z + Math.sin(a) * radius * 0.72, params).height;
        if (sh > maxSample) maxSample = sh;
      }
      if (maxSample > minNeighborH) continue;

      const idx = holes.length;
      const waterY = Number(rngRange(rng, 2.4, 2.8).toFixed(2));
      holes.push({
        id: `water-basin-${idx + 1}`,
        name: pickName(idx),
        x: Number(x.toFixed(1)),
        z: Number(z.toFixed(1)),
        radius: Number(radius.toFixed(1)),
        waterY,
      });
    }
  };

  // Prefer natural low outer/meadow pockets
  tryPlace(34, 58, 9.5, 13.5, 220);
  if (holes.length < targetCount) {
    tryPlace(34, 58, 13.0, 18.0, 160);
  }
  // Hard fallback guaranteeing at least 2 spaced basins in safe outer meadows
  if (holes.length < 2) {
    const fallbacks = [
      { x: -24, z: 44 },
      { x: 42, z: 42 },
      { x: -42, z: 36 },
    ];
    for (const fb of fallbacks) {
      if (holes.length >= 2) break;
      if (Math.hypot(fb.x - params.spawnPoint.x, fb.z - params.spawnPoint.z) < 18) continue;
      if (holes.some((e) => Math.hypot(fb.x - e.x, fb.z - e.z) < 26)) continue;
      const idx = holes.length;
      holes.push({
        id: `water-basin-${idx + 1}`,
        name: pickName(idx),
        x: fb.x,
        z: fb.z,
        radius: Number(rngRange(rng, 6.2, 8.8).toFixed(1)),
        waterY: Number(rngRange(rng, 2.45, 2.75).toFixed(2)),
      });
    }
  }

  return holes;
}

function buildMapParams(seedInt: number, archetype: MapArchetype): MapParams {
  const rng = createSeededRng(deriveSubSeed(seedInt, 0x54455252)); // 'TERR'
  const waterRng = createSeededRng(deriveSubSeed(seedInt, 0x57415452)); // 'WATR'

  const noiseOffX = rngRange(rng, -400, 400);
  const noiseOffZ = rngRange(rng, -400, 400);
  const rimPhase = rngRange(rng, 0, Math.PI * 2);
  const rimFreqA = Math.floor(rngRange(rng, 5, 9));
  const rimFreqB = Math.floor(rngRange(rng, 9, 14));
  const valleyBase = rngRange(rng, 4.35, 4.9);

  const params: MapParams = {
    archetype,
    seedInt,
    noiseOffX,
    noiseOffZ,
    rimPhase,
    rimFreqA,
    rimFreqB,
    valleyBase,
    spawnPoint: { x: 0, z: 32 },
    heroTarget: { x: 0, z: -6 },
    sightlineEnd: { x: 0, z: 18 },
    waterHoles: [],
    cliffZones: [],
  };

  if (archetype === 'grand_wall') {
    const rotDeg = rngRange(rng, -22, 22);
    const rotRad = (rotDeg * Math.PI) / 180;
    const rotCos = Math.cos(rotRad);
    const rotSin = Math.sin(rotRad);

    const toWorld = (lx: number, lz: number) => ({
      x: centerX + lx * rotCos - lz * rotSin,
      z: centerZ + lx * rotSin + lz * rotCos,
    });

    const centerX = rngRange(rng, -4.5, 4.5);
    const centerZ = rngRange(rng, -7.5, -4.0);
    const halfW = rngRange(rng, 26.5, 33.0);
    const halfD = rngRange(rng, 19.0, 23.5);
    const asymBias = rngRange(rng, -3.2, 3.2);
    const pitchDir = rng() < 0.5 ? 1 : -1;

    const prow1X = rngRange(rng, -15.5, -7.0);
    const prow2X = rngRange(rng, 8.5, 17.5);
    const prows: [ProwDef, ProwDef] = [
      {
        cx: prow1X,
        cz: halfD - 4.2 + rngRange(rng, -1.2, 1.4),
        bx: rngRange(rng, 2.8, 3.6),
        bz: rngRange(rng, 4.1, 5.2),
        r: 1.6,
        height: rngRange(rng, 23.5, 28.5),
      },
      {
        cx: prow2X,
        cz: halfD - 4.8 + rngRange(rng, -1.4, 1.2),
        bx: rngRange(rng, 2.7, 3.5),
        bz: rngRange(rng, 3.9, 4.8),
        r: 1.5,
        height: rngRange(rng, 25.0, 30.0),
      },
    ];

    const spireCount = rng() < 0.45 ? 3 : 2;
    const spires: SpireDef[] = [];
    for (let i = 0; i < spireCount; i++) {
      const bear = i === 0 ? rngRange(rng, -3.15, -2.55) : rngRange(rng, -0.35, 0.35);
      const dist = rngRange(rng, 44, 52);
      const sx = i === 2 ? rngRange(rng, -24, 24) : Math.cos(bear) * dist;
      const sz = i === 2 ? rngRange(rng, -44, -36) : Math.sin(bear) * dist + 2;
      spires.push({
        cx: sx,
        cz: sz,
        rad: rngRange(rng, 11.8, 15.0),
        height: rngRange(rng, 36.0, 48.0),
        phase: rngRange(rng, 0, Math.PI * 2),
        tiers: 4,
        stepWidth: rngRange(rng, 0.9, 1.04),
      });
    }

    params.grandWall = {
      centerX,
      centerZ,
      rotCos,
      rotSin,
      halfW,
      halfD,
      asymBias,
      wavePhase: rngRange(rng, 0, Math.PI * 2),
      waveFreq: rngRange(rng, 0.09, 0.13),
      tierHeights: [
        rngRange(rng, 8.8, 10.2),
        rngRange(rng, 10.0, 11.4),
        rngRange(rng, 10.2, 11.6),
        rngRange(rng, 10.4, 12.0),
      ],
      pitchDir,
      prowCenterOffset: rngRange(rng, -6.0, 6.0),
      prows,
      spires,
      peakOffsetX: rngRange(rng, -7.5, 7.5),
      peakHeight: rngRange(rng, 5.2, 8.8),
      escarpRadius: rngRange(rng, 54, 59),
      escarpPhase: rngRange(rng, 0, Math.PI * 2),
      northRidgeZ: rngRange(rng, -27, -21),
    };

    const spawnX = rngRange(rng, -5.0, 5.0);
    const spawnZ = rngRange(rng, 29.5, 34.5);
    params.spawnPoint = { x: Number(spawnX.toFixed(2)), z: Number(spawnZ.toFixed(2)) };
    params.heroTarget = toWorld(0, 2);
    params.sightlineEnd = toWorld(0, halfD - 0.5);

    params.cliffZones = [
      { x: centerX, z: centerZ, radius: Math.max(halfW, halfD) * 0.92, minHeight: 13 },
      ...spires.map((s) => ({ x: s.cx, z: s.cz, radius: s.rad + 1, minHeight: 12 })),
    ];
  } else if (archetype === 'twin_peaks') {
    const rotDeg = rngRange(rng, -18, 18);
    const rotRad = (rotDeg * Math.PI) / 180;
    const rotCos = Math.cos(rotRad);
    const rotSin = Math.sin(rotRad);

    const centerX = rngRange(rng, -3.5, 3.5);
    const centerZ = rngRange(rng, -4.5, -1.0);
    const toWorld = (lx: number, lz: number) => ({
      x: centerX + lx * rotCos - lz * rotSin,
      z: centerZ + lx * rotSin + lz * rotCos,
    });

    const peakSep = rngRange(rng, 24.5, 29.5);
    const westPeak = {
      lx: -peakSep + rngRange(rng, -2, 2),
      lz: rngRange(rng, -9.0, -2.5),
      rad: rngRange(rng, 16.5, 19.5),
      height: rngRange(rng, 48.0, 58.0),
      phase: rngRange(rng, 0, Math.PI * 2),
    };
    const eastPeak = {
      lx: peakSep + rngRange(rng, -2, 2),
      lz: rngRange(rng, -9.0, -2.5),
      rad: rngRange(rng, 16.5, 19.5),
      height: rngRange(rng, 48.0, 58.0),
      phase: rngRange(rng, 0, Math.PI * 2),
    };
    const canyonHalfW = rngRange(rng, 11.0, 14.0);
    const bridgeZ = rngRange(rng, -16.5, -11.5);
    const bridgeHeight = rngRange(rng, 20.5, 26.5);

    const prows: [ProwDef, ProwDef] = [
      {
        cx: -canyonHalfW + 1.2,
        cz: rngRange(rng, 4.0, 8.5),
        bx: 3.1,
        bz: 4.5,
        r: 1.5,
        height: rngRange(rng, 22.0, 27.5),
      },
      {
        cx: canyonHalfW - 1.2,
        cz: rngRange(rng, 4.0, 8.5),
        bx: 3.1,
        bz: 4.5,
        r: 1.5,
        height: rngRange(rng, 22.0, 27.5),
      },
    ];

    const outerSpireCount = rng() < 0.55 ? 2 : 1;
    const outerSpires: SpireDef[] = [];
    for (let i = 0; i < outerSpireCount; i++) {
      const sign = i === 0 ? -1 : 1;
      outerSpires.push({
        cx: sign * rngRange(rng, 45, 53),
        cz: rngRange(rng, 10, 22),
        rad: rngRange(rng, 10.5, 13.0),
        height: rngRange(rng, 33.0, 42.0),
        phase: rngRange(rng, 0, Math.PI * 2),
        tiers: 4,
        stepWidth: 0.94,
      });
    }

    params.twinPeaks = {
      centerX,
      centerZ,
      rotCos,
      rotSin,
      westPeak,
      eastPeak,
      bridgeZ,
      bridgeHeight,
      bridgeWidth: rngRange(rng, 5.2, 6.8),
      bridgeWavePhase: rngRange(rng, 0, Math.PI * 2),
      canyonHalfW,
      prows,
      outerSpires,
    };

    const spawnLocal = toWorld(rngRange(rng, -3.5, 3.5), 35.5 + rngRange(rng, -2.5, 2.5));
    params.spawnPoint = {
      x: Number(clamp(spawnLocal.x, -12, 12).toFixed(2)),
      z: Number(clamp(spawnLocal.z, 28, 37).toFixed(2)),
    };
    params.heroTarget = toWorld(0, bridgeZ + 5);
    params.sightlineEnd = toWorld(0, 8);

    const wpW = toWorld(westPeak.lx, westPeak.lz);
    const epW = toWorld(eastPeak.lx, eastPeak.lz);
    const brW = toWorld(0, bridgeZ);
    params.cliffZones = [
      { x: wpW.x, z: wpW.z, radius: westPeak.rad + 1, minHeight: 14 },
      { x: epW.x, z: epW.z, radius: eastPeak.rad + 1, minHeight: 14 },
      { x: brW.x, z: brW.z, radius: 13, minHeight: 11 },
      ...outerSpires.map((s) => ({ x: s.cx, z: s.cz, radius: s.rad + 1, minHeight: 12 })),
    ];
  } else if (archetype === 'caldera_spires') {
    const centerX = rngRange(rng, -3.0, 3.0);
    const centerZ = rngRange(rng, -5.0, -1.0);
    const ringRadius = rngRange(rng, 34.0, 39.5);
    const southGapAngle = Math.PI * 0.5 + rngRange(rng, -0.22, 0.22);
    const southGapWidth = rngRange(rng, 0.72, 0.96);

    // 5–7 jagged wall towers placed along the curved amphitheater rim
    const towerCount = Math.floor(rngRange(rng, 5, 8));
    const towers: CalderaTowerDef[] = [];
    const arcStart = southGapAngle + southGapWidth * 0.85;
    const arcEnd = southGapAngle + Math.PI * 2 - southGapWidth * 0.85;
    for (let i = 0; i < towerCount; i++) {
      const t = towerCount > 1 ? i / (towerCount - 1) : 0.5;
      const angle = lerp(arcStart, arcEnd, t) + rngRange(rng, -0.1, 0.1);
      towers.push({
        angle,
        radiusOffset: rngRange(rng, -2.5, 2.5),
        rad: rngRange(rng, 8.2, 11.2),
        height: rngRange(rng, 34.0, 48.0),
        phase: rngRange(rng, 0, Math.PI * 2),
      });
    }

    const needleX = centerX + rngRange(rng, -5.5, 5.5);
    const needleZ = centerZ + rngRange(rng, -7.5, -1.5);
    const needle: SpireDef = {
      cx: needleX,
      cz: needleZ,
      rad: rngRange(rng, 10.2, 12.6),
      height: rngRange(rng, 44.0, 54.0),
      phase: rngRange(rng, 0, Math.PI * 2),
      tiers: 5,
      stepWidth: 0.86,
    };

    const innerProw: ProwDef = {
      cx: needleX + rngRange(rng, -3.5, 3.5),
      cz: needleZ + needle.rad - 1.5,
      bx: rngRange(rng, 2.6, 3.3),
      bz: rngRange(rng, 3.5, 4.4),
      r: 1.4,
      height: rngRange(rng, 23.0, 29.0),
    };

    const outerSide = rng() < 0.5 ? -1 : 1;
    const outerSpire: SpireDef = {
      cx: outerSide * rngRange(rng, 48, 56),
      cz: rngRange(rng, 18, 30),
      rad: rngRange(rng, 9.8, 12.4),
      height: rngRange(rng, 32.0, 40.0),
      phase: rngRange(rng, 0, Math.PI * 2),
      tiers: 4,
      stepWidth: 0.92,
    };

    params.calderaSpires = {
      centerX,
      centerZ,
      ringRadius,
      ringPhase: rngRange(rng, 0, Math.PI * 2),
      ringWallWidth: rngRange(rng, 4.6, 6.2),
      ringBaseHeight: rngRange(rng, 28.0, 36.0),
      southGapAngle,
      southGapWidth,
      towers,
      needle,
      innerProw,
      outerSpire,
    };

    const spawnX = centerX + Math.cos(southGapAngle) * 28.5 + rngRange(rng, -2.5, 2.5);
    const spawnZ = centerZ + Math.sin(southGapAngle) * 28.5 + rngRange(rng, -2.0, 2.0);
    params.spawnPoint = {
      x: Number(clamp(spawnX, -14, 14).toFixed(2)),
      z: Number(clamp(spawnZ, 20, 31).toFixed(2)),
    };
    params.heroTarget = { x: needleX, z: needleZ };
    params.sightlineEnd = { x: needleX, z: needleZ + needle.rad + 1.5 };

    params.cliffZones = [
      { x: needle.cx, z: needle.cz, radius: needle.rad + 1.5, minHeight: 13 },
      ...towers.slice(0, 4).map((tw) => {
        const tr = ringRadius + tw.radiusOffset;
        return {
          x: centerX + Math.cos(tw.angle) * tr,
          z: centerZ + Math.sin(tw.angle) * tr,
          radius: tw.rad + 1,
          minHeight: 13,
        };
      }),
      { x: outerSpire.cx, z: outerSpire.cz, radius: outerSpire.rad + 1, minHeight: 12 },
    ];
  } else {
    // 'ridge_cascade': sweeping diagonal sheer escarpment with flanking crags & 3 glacial tarns
    const sign = rng() < 0.5 ? 1 : -1;
    const rotDeg = sign * rngRange(rng, 24, 38);
    const rotRad = (rotDeg * Math.PI) / 180;
    const rotCos = Math.cos(rotRad);
    const rotSin = Math.sin(rotRad);

    const centerX = rngRange(rng, -4.0, 4.0);
    const centerZ = rngRange(rng, -7.0, -3.0);
    const toWorld = (lx: number, lz: number) => ({
      x: centerX + lx * rotCos - lz * rotSin,
      z: centerZ + lx * rotSin + lz * rotCos,
    });

    const halfLen = rngRange(rng, 38.0, 46.0);
    const halfDepth = rngRange(rng, 16.5, 20.5);
    const pitchDir = rng() < 0.5 ? 1 : -1;

    const prows: [ProwDef, ProwDef] = [
      {
        cx: rngRange(rng, -19, -9),
        cz: halfDepth - 3.6,
        bx: rngRange(rng, 2.8, 3.6),
        bz: rngRange(rng, 4.0, 5.2),
        r: 1.5,
        height: rngRange(rng, 23.0, 29.0),
      },
      {
        cx: rngRange(rng, 9, 19),
        cz: halfDepth - 3.8,
        bx: rngRange(rng, 2.8, 3.6),
        bz: rngRange(rng, 4.0, 5.0),
        r: 1.5,
        height: rngRange(rng, 24.5, 30.5),
      },
    ];

    const flankSpireCount = rng() < 0.55 ? 3 : 2;
    const flankSpires: SpireDef[] = [];
    for (let i = 0; i < flankSpireCount; i++) {
      const lx = i === 0 ? -halfLen + 3 : i === 1 ? halfLen - 3 : rngRange(rng, -12, 12);
      const lz = i < 2 ? rngRange(rng, -8, 12) : rngRange(rng, -26, -18);
      const wp = toWorld(lx, lz);
      flankSpires.push({
        cx: clamp(wp.x, -56, 56),
        cz: clamp(wp.z, -52, 26),
        rad: rngRange(rng, 10.2, 13.0),
        height: rngRange(rng, 33.0, 44.0),
        phase: rngRange(rng, 0, Math.PI * 2),
        tiers: 4,
        stepWidth: 0.92,
      });
    }

    params.ridgeCascade = {
      centerX,
      centerZ,
      rotCos,
      rotSin,
      halfLen,
      halfDepth,
      wavePhase: rngRange(rng, 0, Math.PI * 2),
      waveFreq: rngRange(rng, 0.06, 0.095),
      curveAmp: rngRange(rng, 4.5, 7.5),
      tierHeights: [
        rngRange(rng, 8.8, 10.2),
        rngRange(rng, 9.8, 11.2),
        rngRange(rng, 10.0, 11.4),
        rngRange(rng, 10.2, 11.8),
      ],
      pitchDir,
      peakOffsets: [rngRange(rng, -20, -10), rngRange(rng, 10, 22)],
      peakHeights: [rngRange(rng, 5.5, 9.5), rngRange(rng, 6.0, 10.5)],
      prows,
      flankSpires,
    };

    const spawnX = rngRange(rng, -6.0, 6.0);
    const spawnZ = rngRange(rng, 30.0, 36.0);
    params.spawnPoint = { x: Number(spawnX.toFixed(2)), z: Number(spawnZ.toFixed(2)) };
    params.heroTarget = toWorld(0, 1.5);
    params.sightlineEnd = toWorld(0, halfDepth - 1.5);

    const p1 = toWorld(-halfLen * 0.48, 0);
    const p2 = toWorld(halfLen * 0.48, 0);
    params.cliffZones = [
      { x: centerX, z: centerZ, radius: 18, minHeight: 13 },
      { x: p1.x, z: p1.z, radius: 16, minHeight: 12 },
      { x: p2.x, z: p2.z, radius: 16, minHeight: 12 },
      ...flankSpires.map((s) => ({ x: s.cx, z: s.cz, radius: s.rad + 1, minHeight: 12 })),
    ];
  }

  params.waterHoles = generateWaterHoles(params, waterRng);
  return params;
}

export class TerrainSystem implements TerrainQuery {
  readonly mesh: THREE.Mesh;
  readonly worldRadius = WORLD_RADIUS;
  readonly spawnPoint: { x: number; z: number };
  readonly seed: string;
  readonly seedInt: number;
  readonly mapName: string;
  readonly archetype: MapArchetype;
  readonly waterHoles: WaterHole[];
  readonly buttressAnchors: ButtressAnchor[];
  readonly cliffZones: CliffZone[];
  readonly summitPoint: { x: number; y: number; z: number };
  readonly initialYaw: number;

  private readonly heights: Float32Array;
  private readonly ledgeMasks: Float32Array;
  private readonly vertsPerSide = GRID_SEGMENTS + 1;
  private readonly maxCliffInfo: { x: number; z: number; slope: number; deg: number; height: number };
  private readonly dramaticCliffPoint: { x: number; z: number; height: number; deg: number };
  private readonly noiseOffX: number;
  private readonly noiseOffZ: number;

  constructor(seedInput?: string) {
    this.seed = normalizeSeed(seedInput);
    this.seedInt = hashSeedToUint32(this.seed);
    this.archetype = pickMapArchetype(this.seedInt, this.seed);
    this.mapName = generateMapName(this.seedInt, this.archetype);

    const params = buildMapParams(this.seedInt, this.archetype);
    this.noiseOffX = params.noiseOffX;
    this.noiseOffZ = params.noiseOffZ;
    this.spawnPoint = { ...params.spawnPoint };
    this.waterHoles = params.waterHoles;
    this.cliffZones = params.cliffZones;

    // Initial heading toward the hero cliff/peak center (project convention: atan2(dirX, dirZ))
    this.initialYaw = Math.atan2(
      params.heroTarget.x - this.spawnPoint.x,
      params.heroTarget.z - this.spawnPoint.z,
    );

    const side = this.vertsPerSide;
    this.heights = new Float32Array(side * side);
    this.ledgeMasks = new Float32Array(side * side);

    const geometry = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, GRID_SEGMENTS, GRID_SEGMENTS);
    geometry.rotateX(-Math.PI / 2);

    const posAttr = geometry.attributes.position as THREE.BufferAttribute;

    // 1. Sample deterministic seeded terrain heights
    for (let iz = 0; iz < side; iz++) {
      const z = iz * CELL_SIZE - HALF_SIZE;
      for (let ix = 0; ix < side; ix++) {
        const x = ix * CELL_SIZE - HALF_SIZE;
        const idx = iz * side + ix;
        const s = sampleAnalytical(x, z, params);
        this.heights[idx] = s.height;
        this.ledgeMasks[idx] = s.ledgeMask;
        posAttr.setY(idx, s.height);
      }
    }

    geometry.computeVertexNormals();
    const normAttr = geometry.attributes.normal as THREE.BufferAttribute;

    // 2. Measure max cliff angle, actual summit point, and dramatic cliff face oriented toward spawn
    let bestMax = { x: params.heroTarget.x, z: params.heroTarget.z, slope: 0, deg: 0, height: 10 };
    let bestSummit = { x: params.heroTarget.x, y: -Infinity, z: params.heroTarget.z };
    let bestDramatic = { x: params.heroTarget.x, z: params.heroTarget.z, height: 16, deg: 74, score: -1e9 };

    for (let iz = 2; iz < side - 2; iz++) {
      const z = iz * CELL_SIZE - HALF_SIZE;
      for (let ix = 2; ix < side - 2; ix++) {
        const x = ix * CELL_SIZE - HALF_SIZE;
        const r = Math.hypot(x, z);
        if (r >= this.worldRadius - 12) continue;

        const idx = iz * side + ix;
        const h = this.heights[idx];
        const ny = clamp(normAttr.getY(idx), 0, 1);
        const slope = 1 - ny;
        const deg = (Math.acos(ny) * 180) / Math.PI;

        if (r < this.worldRadius - 14 && h > bestSummit.y) {
          bestSummit = { x, y: h, z };
        }

        if (slope > bestMax.slope) {
          bestMax = { x, z, slope, deg, height: h };
        }

        if (deg >= 68 && h >= 10 && h <= 42) {
          const toSpawnX = this.spawnPoint.x - x;
          const toSpawnZ = this.spawnPoint.z - z;
          const distSpawn = Math.hypot(toSpawnX, toSpawnZ);
          if (distSpawn > 1e-3) {
            const nx = normAttr.getX(idx);
            const nz = normAttr.getZ(idx);
            const hLen = Math.hypot(nx, nz) || 1;
            const facingSpawn = (nx / hLen) * (toSpawnX / distSpawn) + (nz / hLen) * (toSpawnZ / distSpawn);
            const score = deg * 1.15 + facingSpawn * 24 - distSpawn * 0.42;
            if (score > bestDramatic.score) {
              bestDramatic = { x, z, height: h, deg, score };
            }
          }
        }
      }
    }

    this.maxCliffInfo = bestMax;
    this.summitPoint = {
      x: Number(bestSummit.x.toFixed(2)),
      y: Number((Number.isFinite(bestSummit.y) ? bestSummit.y : 40).toFixed(2)),
      z: Number(bestSummit.z.toFixed(2)),
    };
    this.dramaticCliffPoint =
      bestDramatic.score > -1e8
        ? {
            x: bestDramatic.x,
            z: bestDramatic.z,
            height: bestDramatic.height,
            deg: bestDramatic.deg,
          }
        : {
            x: bestMax.x,
            z: bestMax.z,
            height: bestMax.height,
            deg: bestMax.deg,
          };

    // 3. Compute 8–11 tilted granite buttress anchors hugging this seed's actual cliff/spire flanks
    this.buttressAnchors = this.generateButtressAnchors(params);

    // 4. Rich vertex-colored biome shading with horizontal stratified granite bands on sheer cliffs
    const colors = new Float32Array(side * side * 3);
    const tmpColor = new THREE.Color();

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

        const nMacro = fbm(x * 0.045 + 7.1 + this.noiseOffX * 0.6, z * 0.045 - 3.4 + this.noiseOffZ * 0.6, 3);
        const nMicro = valueNoise2D(x * 0.22 + this.noiseOffX * 0.5, z * 0.22 + this.noiseOffZ * 0.5);

        if (h < 4.5) {
          biomeColor.copy(cValleyDeep).lerp(cValleyMoss, clamp(0.5 + nMacro * 0.55, 0, 1));
        } else {
          const meadowT = clamp((h - 4.5) / 14.0, 0, 1);
          const goldPatch = smoothstep(0.05, 0.6, nMacro) * (1 - meadowT * 0.5);
          biomeColor.copy(cValleyMoss).lerp(cMeadowLush, smoothstep(0, 0.35, meadowT));
          biomeColor.lerp(cMeadowGold, goldPatch * 0.62);
        }

        // Per-seed water hole shoreline wet pebbles / sand
        for (const hole of this.waterHoles) {
          const holeDist = Math.hypot(x - hole.x, z - hole.z);
          const sandMaxH = hole.waterY + 1.0;
          if (holeDist < hole.radius + 2.6 && h < sandMaxH) {
            const sandT = 1 - smoothstep(hole.waterY - 0.2, sandMaxH, h);
            biomeColor.lerp(cPondSand, sandT * 0.88);
          }
        }

        const rockFromSlope = smoothstep(0.14, 0.36, slope);
        const rockFromAlt = smoothstep(14.5, 22.0, h + nMacro * 3.0);
        const rockFactor = clamp(Math.max(rockFromSlope, rockFromAlt), 0, 1);

        tmpColor.copy(cRockSlate).lerp(cRockLight, clamp(0.45 + nMicro * 0.3, 0, 1));
        biomeColor.lerp(tmpColor, rockFactor);

        if (ledge > 0.05 && slope < 0.42 && h > 8.0) {
          biomeColor.lerp(cDirtLedge, ledge * 0.48 * (1 - smoothstep(0.18, 0.42, slope)));
        }

        if (ny < 0.56) {
          const steepBlend = smoothstep(0.56, 0.36, ny);
          const warp = fbm(x * 0.055 + this.noiseOffX * 0.3, z * 0.055 + this.noiseOffZ * 0.3, 2) * 2.1 + Math.sin(x * 0.09 + z * 0.07) * 0.6;
          const yStrat = h + warp;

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

          const crevice = clamp(valueNoise2D(x * 0.35, h * 0.25) * 0.08, -0.08, 0.06);
          bandColor.offsetHSL(0, 0, crevice - (1 - ny) * 0.05);

          biomeColor.lerp(bandColor, steepBlend);
        }

        const r = Math.hypot(x, z);
        const rimBoost = smoothstep(76, 94, r) * 8.5;
        const snowAlt = smoothstep(35.0, 42.5, h + rimBoost + nMacro * 2.5);
        const snowSlope = smoothstep(0.46, 0.68, ny);
        const snowFactor = snowAlt * snowSlope;
        if (snowFactor > 0.01) {
          tmpColor.copy(cSnowShadow).lerp(cSnowBright, clamp(0.45 + ny * 0.55 + nMicro * 0.08, 0, 1));
          biomeColor.lerp(tmpColor, snowFactor);
        }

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

    const { rockDetailTex, meadowDetailTex } = getTriplanarDetailTextures();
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

          vec3 rockXY = texture2D(uRockDetail, vTriWorldPos.xy * 0.14).rgb;
          vec3 rockZY = texture2D(uRockDetail, vTriWorldPos.zy * 0.14).rgb;
          vec3 rockXZ = texture2D(uRockDetail, vTriWorldPos.xz * 0.18).rgb;
          vec3 meadowXZ = texture2D(uMeadowDetail, vTriWorldPos.xz * 0.18).rgb;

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

          float detailLuma = sqrt(clamp(dot(triDetail, vec3(0.299, 0.587, 0.114)), 0.0, 1.0));
          float snowMask = smoothstep(35.0, 41.5, vTriWorldPos.y) * smoothstep(0.62, 0.80, nw.y);

          float modStrength = mix(1.0, 0.24, snowMask);
          float lumaFactor = mix(1.0, mix(0.76, 1.18, detailLuma), modStrength);

          vec3 neutralDetail = triDetail / max(dot(triDetail, vec3(0.299, 0.587, 0.114)), 0.04);
          vec3 detailTint = mix(vec3(1.0), clamp(neutralDetail, 0.84, 1.16), 0.35 * modStrength);
          diffuseColor.rgb *= lumaFactor * detailTint;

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
          float cliffRoughMix = smoothstep(0.68, 0.34, nw.y);
          float rockRough = mix(0.97, 0.76, smoothstep(0.22, 0.86, detailLuma));
          roughnessFactor = mix(roughnessFactor, rockRough, cliffRoughMix);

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

  private generateButtressAnchors(params: MapParams): ButtressAnchor[] {
    const rng = createSeededRng(deriveSubSeed(this.seedInt, 0x42555454)); // 'BUTT'
    const targetCount = Math.floor(rngRange(rng, 8, 12)); // 8..11
    const anchors: ButtressAnchor[] = [];
    const candidates: Array<{ x: number; z: number; h: number; uphillX: number; uphillZ: number; score: number }> = [];

    const step = 4;
    const minDistSpawn = 14;
    const tmpNormal = new THREE.Vector3();

    for (let z = -66; z <= 66; z += step) {
      for (let x = -66; x <= 66; x += step) {
        if (Math.hypot(x, z) > this.worldRadius - 16) continue;
        if (Math.hypot(x - this.spawnPoint.x, z - this.spawnPoint.z) < minDistSpawn) continue;

        // Avoid blocking the spawn sightline corridor
        if (distToSegment(x, z, this.spawnPoint.x, this.spawnPoint.z, params.sightlineEnd.x, params.sightlineEnd.z) < 9.5) {
          continue;
        }

        // Clear of water holes by >= radius + 5m
        let nearWater = false;
        for (const hole of this.waterHoles) {
          if (Math.hypot(x - hole.x, z - hole.z) < hole.radius + 5.0) {
            nearWater = true;
            break;
          }
        }
        if (nearWater) continue;

        const h = this.getHeightAt(x, z);
        if (h < 4.5 || h > 16.5) continue;

        this.getNormalAt(x, z, tmpNormal);
        const slopeDeg = (Math.acos(clamp(tmpNormal.y, 0, 1)) * 180) / Math.PI;
        if (slopeDeg < 14 || slopeDeg > 72) continue;

        // Check for a towering cliff neighbor within 7m
        let maxDiff = 0;
        let uphillX = -tmpNormal.x;
        let uphillZ = -tmpNormal.z;
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4;
          const nh = this.getHeightAt(x + Math.cos(a) * 6.5, z + Math.sin(a) * 6.5);
          if (nh - h > maxDiff) {
            maxDiff = nh - h;
            uphillX = Math.cos(a);
            uphillZ = Math.sin(a);
          }
        }
        if (maxDiff < 8.5) continue;

        const score = maxDiff + rngRange(rng, 0, 14) - Math.abs(h - 9.0) * 0.4;
        candidates.push({ x, z, h, uphillX, uphillZ, score });
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    const pickFrom = (minSpacing: number) => {
      for (const c of candidates) {
        if (anchors.length >= targetCount) break;
        if (anchors.some((a) => Math.hypot(a.x - c.x, a.z - c.z) < minSpacing)) continue;
        const uLen = Math.hypot(c.uphillX, c.uphillZ) || 1;
        const ux = c.uphillX / uLen;
        const uz = c.uphillZ / uLen;

        anchors.push({
          x: Number(c.x.toFixed(2)),
          z: Number(c.z.toFixed(2)),
          h: Number(rngRange(rng, 10.5, 19.5).toFixed(2)),
          w: Number(rngRange(rng, 4.2, 7.6).toFixed(2)),
          d: Number(rngRange(rng, 3.6, 6.8).toFixed(2)),
          tiltX: Number((uz * rngRange(rng, 0.08, 0.22)).toFixed(3)),
          tiltZ: Number((-ux * rngRange(rng, 0.08, 0.22)).toFixed(3)),
        });
      }
    };

    pickFrom(11.5);
    if (anchors.length < 8) {
      pickFrom(7.5);
    }

    return anchors;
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

  /** Dispose per-map geometry and material while keeping module-cached detail textures alive. */
  dispose(): void {
    this.mesh.geometry.dispose();
    const mat = this.mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) m.dispose();
    } else {
      mat.dispose();
    }
  }
}
