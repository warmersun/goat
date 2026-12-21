import * as THREE from 'three';
import type { TerrainQuery, WaterHole } from '../types';

import { createSeededRng, deriveSubSeed } from './mapSeed';
import { ObstacleSystem } from './obstacles';

function isNearAnyWaterHole(holes: readonly WaterHole[], x: number, z: number, margin: number): boolean {
  for (const hole of holes) {
    if (Math.hypot(x - hole.x, z - hole.z) < hole.radius + margin) return true;
  }
  return false;
}

function isInSpawnCorridor(
  x: number,
  z: number,
  spawnX: number,
  spawnZ: number,
  fwdX: number,
  fwdZ: number,
  halfWidth: number,
  aheadDist: number,
  behindDist = 6.0,
): boolean {
  const dx = x - spawnX;
  const dz = z - spawnZ;
  const along = dx * fwdX + dz * fwdZ;
  if (along < -behindDist || along > aheadDist) return false;
  const perp = Math.abs(dx * -fwdZ + dz * fwdX);
  return perp < halfWidth;
}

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

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  const s = Math.sin(px * 127.1 + py * 311.7 + seed * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

function periodicNoise(u: number, v: number, period: number, seed: number): number {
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

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let period = basePeriod;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += periodicNoise(u, v, period, seed + i * 17.3) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

/** Procedural seamless granite color + bump maps for boulders and cliff buttresses */
function createGraniteTextures(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 256;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;
  const bImg = bCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = periodicFbm(u, v, 6, 3, 2.1);
      const ridge = 1 - Math.abs(periodicNoise(u, v, 8, 11.4));
      const crack = smoothstep(0.84, 0.98, ridge * ridge);
      const speck = hash2Periodic(x, y, size, 29.7);
      const quartz = speck > 0.91 ? (speck - 0.91) / 0.09 : 0;
      const mica = speck < 0.11 ? (0.11 - speck) / 0.11 : 0;

      // Balanced neutral albedo so material tint & vertex colors shine cleanly
      const lum = clamp(Math.round(212 + macro * 26 - crack * 82 + quartz * 38 - mica * 56), 72, 252);
      const warm = smoothstep(-0.2, 0.6, macro) * 8;
      const idx = (y * size + x) * 4;
      cImg.data[idx] = clamp(Math.round(lum + warm), 68, 252);
      cImg.data[idx + 1] = clamp(Math.round(lum + warm * 0.35), 70, 252);
      cImg.data[idx + 2] = clamp(Math.round(lum - warm * 0.4 + quartz * 6), 72, 254);
      cImg.data[idx + 3] = 255;

      const bv = clamp(Math.round(132 + macro * 42 - crack * 76 + quartz * 28 - mica * 26), 12, 248);
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const map = new THREE.CanvasTexture(cCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.repeat.set(2, 2);

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);

  return { map, bumpMap };
}

let cachedGraniteTex: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } | null = null;

/** Module-cached procedural seamless granite textures so rebuilding environments is fast */
function getGraniteTextures(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  if (!cachedGraniteTex) {
    cachedGraniteTex = createGraniteTextures();
  }
  return cachedGraniteTex;
}

/** Procedural furrowed alpine pine bark texture + bumpMap */
function createBarkTextures(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const w = 128;
  const h = 256;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = w;
  cCanvas.height = h;
  const cCtx = cCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(w, h);

  const bCanvas = document.createElement('canvas');
  bCanvas.width = w;
  bCanvas.height = h;
  const bCtx = bCanvas.getContext('2d')!;
  const bImg = bCtx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const warp = periodicNoise(u, v, 4, 8.3) * 0.08;
      const furrow = Math.sin((u + warp) * Math.PI * 2 * 9.0) * 0.5 + 0.5;
      const fine = periodicFbm(u * 2.0, v * 0.5, 8, 3, 19.1);
      const ridge = smoothstep(0.25, 0.85, furrow + fine * 0.25);

      const idx = (y * w + x) * 4;
      cImg.data[idx] = clamp(Math.round(54 + ridge * 58 + fine * 12), 28, 134);
      cImg.data[idx + 1] = clamp(Math.round(38 + ridge * 39 + fine * 9), 20, 96);
      cImg.data[idx + 2] = clamp(Math.round(25 + ridge * 24 + fine * 6), 14, 66);
      cImg.data[idx + 3] = 255;

      const bv = clamp(Math.round(64 + ridge * 145 + fine * 28), 16, 244);
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const map = new THREE.CanvasTexture(cCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.repeat.set(2, 1);

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 1);

  return { map, bumpMap };
}

/** Alpine sky dome with warm golden-tinted horizon glow and crisp sun halo */
interface SkyPalette {
  zenithColor: THREE.Color;
  midColor: THREE.Color;
  horizonColor: THREE.Color;
  horizonWarmColor: THREE.Color;
  groundColor: THREE.Color;
}

function createSkyDome(sunDir: THREE.Vector3, palette: SkyPalette): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(280, 40, 24);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uZenithColor: { value: palette.zenithColor },
      uMidColor: { value: palette.midColor },
      uHorizonColor: { value: palette.horizonColor },
      uHorizonWarmColor: { value: palette.horizonWarmColor },
      uGroundColor: { value: palette.groundColor },
      uSunColor: { value: new THREE.Color(0xfff4d2) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uHorizonWarmColor;
      uniform vec3 uGroundColor;
      uniform vec3 uSunColor;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        vec3 sun = normalize(uSunDir);
        float h = dir.y;
        float sunAmt = max(dot(dir, sun), 0.0);

        // Warm golden-tinted alpine horizon glow (strongest toward the sun arc)
        float warmArc = pow(sunAmt, 2.2) * 0.68 + 0.24;
        vec3 horizonTint = mix(uHorizonColor, uHorizonWarmColor, warmArc);

        vec3 col;
        if (h >= 0.0) {
          float t1 = smoothstep(0.0, 0.26, h);
          float t2 = smoothstep(0.20, 0.90, h);
          col = mix(horizonTint, uMidColor, t1);
          col = mix(col, uZenithColor, t2);
        } else {
          col = mix(horizonTint, uGroundColor, smoothstep(0.0, -0.35, h));
        }

        // Crisp alpine sun disc + warm atmospheric golden scattering
        float horizonBand = 1.0 - smoothstep(0.0, 0.34, abs(h));
        col += vec3(1.0, 0.86, 0.64) * pow(sunAmt, 4.0) * horizonBand * 0.16;
        col += uSunColor * pow(sunAmt, 14.0) * 0.28;
        col += uSunColor * pow(sunAmt, 120.0) * 0.56;
        float sunDisc = smoothstep(0.9986, 0.9994, sunAmt);
        col = mix(col, vec3(1.0, 0.99, 0.94), sunDisc);

        // Subtle high-altitude cirrus veil
        float cirrus = sin(dir.x * 9.0 + dir.z * 5.0) * cos(dir.z * 11.0 - dir.x * 4.0);
        float band = smoothstep(0.08, 0.34, h) * (1.0 - smoothstep(0.48, 0.85, h));
        col += mix(vec3(0.95, 0.98, 1.0), vec3(1.0, 0.95, 0.86), sunAmt * 0.5) * max(cirrus, 0.0) * band * 0.06;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(skyGeo, skyMat);
  mesh.name = 'alpine-sky-dome';
  return mesh;
}

/**
 * Sculpted drooping alpine pine bough geometry (8-9 radial segments with organic skirt sag,
 * scalloped branch lobes, and vertex color AO + optional altitude snow dusting).
 */
function createPineBoughGeometry(
  radius: number,
  height: number,
  radialSegments: number,
  baseColor: THREE.Color,
  tipColor: THREE.Color,
  snowAmt: number,
  seed: number,
): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(radius, height, radialSegments, 3, false);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const halfH = height * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const t = clamp((vy + halfH) / height, 0, 1); // 0 = bottom skirt, 1 = apex
    const ang = Math.atan2(vz, vx);
    const r = Math.hypot(vx, vz);

    if (r > 0.001) {
      // Scalloped drooping branch tips flaring gracefully outward
      const lobe = 0.86 + 0.16 * Math.cos(ang * radialSegments * 0.5 + seed) + 0.08 * Math.sin(ang * 3.0 - seed * 1.4);
      const skirtCurve = 1.0 + (1.0 - t) * (1.0 - t) * 0.14;
      const sag = (1.0 - t) * (1.0 - t) * (0.14 + 0.12 * Math.sin(ang * (radialSegments - 3) + seed * 0.7));
      const jitter = 0.96 + 0.08 * Math.sin(vx * 4.2 + vz * 3.7 + seed);
      pos.setXYZ(i, vx * lobe * skirtCurve * jitter, vy - sag * height * 0.28, vz * lobe * skirtCurve * jitter);
    } else if (vy < 0) {
      // Slight upward tuck on bottom cap center so underside reads shadowed
      pos.setY(i, vy + height * 0.08);
    }
  }

  geo.computeVertexNormals();
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const cTmp = new THREE.Color();
  const cShadow = baseColor.clone().multiplyScalar(0.62);
  const cSnow = new THREE.Color(0xeef5fc);

  for (let i = 0; i < pos.count; i++) {
    const vy = pos.getY(i);
    const ny = norm.getY(i);
    const t = clamp((vy + halfH) / height, 0, 1);

    // Rich dark interior underside transitioning to brighter sunlit outer tips
    cTmp.copy(cShadow).lerp(baseColor, smoothstep(-0.35, 0.35, ny));
    cTmp.lerp(tipColor, t * 0.65);

    if (snowAmt > 0.01) {
      const snowMask = smoothstep(0.32, 0.78, ny) * smoothstep(0.28, 0.92, t) * snowAmt;
      cTmp.lerp(cSnow, snowMask);
    }

    colors[i * 3] = cTmp.r;
    colors[i * 3 + 1] = cTmp.g;
    colors[i * 3 + 2] = cTmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** Shared pine geometry & material library for rich sculpted trees with low draw-call overhead */
function createPineAssets(): {
  trunkGeo: THREE.BufferGeometry;
  trunkMat: THREE.MeshStandardMaterial;
  boughMat: THREE.MeshStandardMaterial;
  tiers: Array<{ geo: THREE.BufferGeometry; y: number }>;
  snowyTiers: Array<{ geo: THREE.BufferGeometry; y: number }>;
  altBoughMat: THREE.MeshStandardMaterial;
  barkMap: THREE.CanvasTexture;
  barkBump: THREE.CanvasTexture;
} {
  const { map: barkMap, bumpMap: barkBump } = createBarkTextures();
  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.3, 1.75, 7, 2);
  const tPos = trunkGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    const vy = tPos.getY(i);
    if (vy < -0.5) {
      // Gentle root flare at base
      const flare = 1.18;
      tPos.setX(i, tPos.getX(i) * flare);
      tPos.setZ(i, tPos.getZ(i) * flare);
    }
  }
  trunkGeo.computeVertexNormals();

  const trunkMat = new THREE.MeshStandardMaterial({
    map: barkMap,
    bumpMap: barkBump,
    bumpScale: 0.08,
    roughness: 0.94,
    metalness: 0.02,
  });

  const boughMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.01,
    flatShading: true,
  });

  const altBoughMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    color: new THREE.Color(0xebf4e6),
    roughness: 0.86,
    metalness: 0.01,
    flatShading: true,
  });

  const specs = [
    { r: 1.7, h: 2.15, segs: 9, y: 1.95, seed: 1.2 },
    { r: 1.38, h: 1.95, segs: 9, y: 3.05, seed: 2.7 },
    { r: 1.04, h: 1.72, segs: 8, y: 4.05, seed: 4.3 },
    { r: 0.66, h: 1.45, segs: 8, y: 4.92, seed: 5.9 },
  ];

  const darkGreen = new THREE.Color(0x214a2c);
  const midGreen = new THREE.Color(0x316638);
  const sunlitGreen = new THREE.Color(0x478044);

  const tiers = specs.map((s, i) => ({
    geo: createPineBoughGeometry(
      s.r,
      s.h,
      s.segs,
      i % 2 === 0 ? darkGreen : midGreen,
      i % 2 === 0 ? midGreen : sunlitGreen,
      0,
      s.seed,
    ),
    y: s.y,
  }));

  const snowyTiers = specs.map((s, i) => ({
    geo: createPineBoughGeometry(
      s.r,
      s.h,
      s.segs,
      i % 2 === 0 ? darkGreen : midGreen,
      i % 2 === 0 ? midGreen : sunlitGreen,
      i === 0 ? 0.25 : i === 1 ? 0.52 : i === 2 ? 0.78 : 0.96,
      s.seed + 0.8,
    ),
    y: s.y,
  }));

  return { trunkGeo, trunkMat, boughMat, altBoughMat, tiers, snowyTiers, barkMap, barkBump };
}

function createGraniteBoulderGeo(seed: number, detail = 1): THREE.BufferGeometry {
  const geo = new THREE.DodecahedronGeometry(1, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const rng = createSeededRng(seed);
  const sx = 0.82 + rng() * 0.62;
  const sy = 0.56 + rng() * 0.48;
  const sz = 0.82 + rng() * 0.58;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const jitter = 0.86 + Math.sin(vx * 3.7 + seed) * 0.08 + Math.cos(vz * 4.1 - seed * 0.5) * 0.08;
    pos.setXYZ(i, vx * sx * jitter, vy * sy * jitter, vz * sz * jitter);
  }
  geo.computeVertexNormals();

  // Subtle vertex color shading: darker grounded base + top-facing moss/lichen highlight
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const cBase = new THREE.Color(0x8a919b);
  const cDark = new THREE.Color(0x525a64);
  const cMossTop = new THREE.Color(0x6e8560);
  const cTmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const ny = norm.getY(i);
    const vy = pos.getY(i);
    const ao = smoothstep(-0.65, 0.35, vy);
    cTmp.copy(cDark).lerp(cBase, 0.35 + ao * 0.65);
    cTmp.lerp(cMossTop, smoothstep(0.56, 0.92, ny) * 0.42);
    colors[i * 3] = cTmp.r;
    colors[i * 3 + 1] = cTmp.g;
    colors[i * 3 + 2] = cTmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function createButtressMesh(mat: THREE.Material, height: number, width: number, depth: number, seed: number): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(width * 0.28, width * 0.62, height, 7, 5);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const taper = 0.85 + Math.sin(vy * 0.28 + seed) * 0.14;
    const rib = 1 + Math.cos(Math.atan2(vz, vx) * 3 + seed) * 0.18;
    pos.setXYZ(i, vx * taper * rib, vy, vz * (depth / width) * taper);
  }
  geo.computeVertexNormals();

  // Grounded AO + cool granite shadow variation on cliff buttresses
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const cBase = new THREE.Color(0x9aa4b0);
  const cDark = new THREE.Color(0x525a66);
  const cFrost = new THREE.Color(0xcfdce8);
  const cTmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const ny = norm.getY(i);
    const hT = clamp((pos.getY(i) + height * 0.5) / height, 0, 1);
    cTmp.copy(cDark).lerp(cBase, 0.35 + hT * 0.65);
    cTmp.lerp(cFrost, smoothstep(0.65, 0.94, ny) * smoothstep(0.55, 0.9, hT) * 0.38);
    colors[i * 3] = cTmp.r;
    colors[i * 3 + 1] = cTmp.g;
    colors[i * 3 + 2] = cTmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Multi-puff cloud cluster with subtle cool blue underside tinting via vertex colors */
function createCloudCluster(rng: () => number, mat: THREE.Material): THREE.Group {
  const cloud = new THREE.Group();
  const count = 4 + Math.floor(rng() * 3);
  const cTop = new THREE.Color(0xfffdf6);
  const cBottom = new THREE.Color(0xb8d1ec);
  const cTmp = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const r = 3.2 + rng() * 2.8;
    const geo = new THREE.IcosahedronGeometry(r, 1);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);

    for (let v = 0; v < pos.count; v++) {
      const yNorm = clamp(pos.getY(v) / r, -1, 1);
      const t = smoothstep(-0.85, 0.62, yNorm);
      cTmp.copy(cBottom).lerp(cTop, t);
      colors[v * 3] = cTmp.r;
      colors[v * 3 + 1] = cTmp.g;
      colors[v * 3 + 2] = cTmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const puff = new THREE.Mesh(geo, mat);
    puff.scale.set(1.38 + rng() * 0.38, 0.46 + rng() * 0.2, 0.96 + rng() * 0.34);
    puff.position.set(
      (i - count * 0.5) * 4.2 + (rng() - 0.5) * 2.0,
      (rng() - 0.5) * 1.4,
      (rng() - 0.5) * 3.8,
    );
    cloud.add(puff);
  }
  return cloud;
}

/**
 * Compact 3-blade ambient meadow grass tuft (~0.24m tall before instance scale 0.75-1.35 -> 0.18-0.34m).
 * Intentionally much shorter and more muted olive/emerald than the tall 0.85m golden-tipped
 * interactive edible grass patches in src/world/resources.ts.
 */
function createAmbientGrassTuftGeometry(): THREE.BufferGeometry {
  const bladeCount = 3;
  const positions: number[] = [];
  const colors: number[] = [];

  const cBase = new THREE.Color(0x365930);
  const cMid = new THREE.Color(0x4f783b);
  const cTip = new THREE.Color(0x698f49);

  for (let b = 0; b < bladeCount; b++) {
    const yaw = (b / bladeCount) * Math.PI * 2 + (b * 0.23);
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const w0 = 0.042;
    const w1 = 0.025;
    const lean = 0.075 + (b % 2) * 0.03;
    const h1 = 0.125;
    const h2 = 0.22 + (b === 1 ? 0.035 : 0);

    const rot = (lx: number, ly: number, lz: number): [number, number, number] => [
      lx * cos - lz * sin,
      ly,
      lx * sin + lz * cos,
    ];

    const p0L = rot(-w0, 0, 0);
    const p0R = rot(w0, 0, 0);
    const p1L = rot(-w1, h1, lean * 0.35);
    const p1R = rot(w1, h1, lean * 0.35);
    const p2T = rot(0, h2, lean);

    // Lower quad
    positions.push(...p0L, ...p0R, ...p1L, ...p0R, ...p1R, ...p1L);
    colors.push(
      cBase.r, cBase.g, cBase.b,
      cBase.r, cBase.g, cBase.b,
      cMid.r, cMid.g, cMid.b,
      cBase.r, cBase.g, cBase.b,
      cMid.r, cMid.g, cMid.b,
      cMid.r, cMid.g, cMid.b,
    );

    // Upper tip triangle
    positions.push(...p1L, ...p1R, ...p2T);
    colors.push(
      cMid.r, cMid.g, cMid.b,
      cMid.r, cMid.g, cMid.b,
      cTip.r, cTip.g, cTip.b,
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Compact alpine wildflower geometries (slender stem + 5-petal blossom cup) */
function createWildflowerGeometries(): {
  stemGeo: THREE.BufferGeometry;
  petalGeo: THREE.BufferGeometry;
} {
  // Slender stem tapering slightly from y=0 to y=0.19
  const stemGeo = new THREE.CylinderGeometry(0.011, 0.016, 0.19, 4);
  stemGeo.translate(0, 0.095, 0);

  // Small upward-cupped 5-petal flower head centered around y=0.205
  const positions: number[] = [];
  const petals = 5;
  const petalLen = 0.088;
  const petalHalfW = 0.032;
  const baseY = 0.195;

  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * Math.PI * 2;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const px = -dz;
    const pz = dx;

    const cX = dx * 0.012;
    const cZ = dz * 0.012;
    const mX = dx * (petalLen * 0.58);
    const mZ = dz * (petalLen * 0.58);
    const tX = dx * petalLen;
    const tZ = dz * petalLen;

    // Cupped slightly upward (+Y)
    positions.push(
      cX, baseY, cZ,
      mX + px * petalHalfW, baseY + 0.022, mZ + pz * petalHalfW,
      tX, baseY + 0.036, tZ,

      cX, baseY, cZ,
      tX, baseY + 0.036, tZ,
      mX - px * petalHalfW, baseY + 0.022, mZ - pz * petalHalfW,
    );
  }

  const petalGeo = new THREE.BufferGeometry();
  petalGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  petalGeo.computeVertexNormals();
  return { stemGeo, petalGeo };
}

/** Shared vertex-shader gentle wind sway injector for instanced ground cover */
function injectWindSway(
  mat: THREE.MeshStandardMaterial,
  uTime: { value: number },
  cacheKey: string,
  swayAmp: number,
  heightScale: number,
): void {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vec2 windWorldXZ = vec2(0.0);
        #ifdef USE_INSTANCING
          windWorldXZ = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
        #else
          windWorldXZ = modelMatrix[3].xz;
        #endif
        float swayMask = clamp(position.y * ${heightScale.toFixed(2)}, 0.0, 1.0);
        swayMask *= swayMask;
        float gust = sin(uTime * 1.9 + windWorldXZ.x * 0.28 + windWorldXZ.y * 0.21)
                   + cos(uTime * 1.25 - windWorldXZ.x * 0.14 + windWorldXZ.y * 0.34) * 0.55;
        transformed.x += gust * ${swayAmp.toFixed(4)} * swayMask;
        transformed.z += cos(uTime * 1.55 + windWorldXZ.y * 0.26) * ${(swayAmp * 0.55).toFixed(4)} * swayMask;
        `,
      );
  };
}

export function buildEnvironment(
  scene: THREE.Scene,
  terrain: TerrainQuery,
): {
  group: THREE.Group;
  obstacles: ObstacleSystem;
  update(dt: number, elapsed: number, focusPos?: THREE.Vector3): void;
  dispose(): void;
} {
  const group = new THREE.Group();
  group.name = 'alpine-environment';
  scene.add(group);
  const obstacles = new ObstacleSystem();

  const rng = createSeededRng(deriveSubSeed(terrain.seedInt, 0x454e56));
  const holes = terrain.waterHoles;
  const sp = terrain.spawnPoint;
  const fwdX = Math.sin(terrain.initialYaw);
  const fwdZ = Math.cos(terrain.initialYaw);

  // Subtle seed-driven alpine sky/fog tint variation (keeps bright crisp alpine daylight)
  const hueShift = (rng() - 0.5) * 0.04;
  const satShift = (rng() - 0.5) * 0.08;
  const lightShift = (rng() - 0.5) * 0.03;
  const zenithColor = new THREE.Color(0x235ea3).offsetHSL(hueShift, satShift, lightShift);
  const midColor = new THREE.Color(0x5fa2df).offsetHSL(hueShift * 0.85, satShift * 0.8, lightShift * 0.7);
  const horizonColor = new THREE.Color(0xdce8f2).offsetHSL(hueShift * 0.6, satShift * 0.5, lightShift * 0.4);
  const horizonWarmColor = new THREE.Color(0xffe1b6).offsetHSL(hueShift * 0.45, satShift * 0.6, lightShift * 0.35);
  const groundColor = new THREE.Color(0xaec6da).offsetHSL(hueShift * 0.6, satShift * 0.5, lightShift * 0.3);
  const fogColor = new THREE.Color(0xcde2f3).offsetHSL(hueShift * 0.65, satShift * 0.55, lightShift * 0.4);
  const bgColor = new THREE.Color(0xbcdaf5).offsetHSL(hueShift * 0.75, satShift * 0.6, lightShift * 0.45);
  const fogDensity = 0.0046 + rng() * 0.0012;

  // Soft alpine atmospheric fog
  scene.fog = new THREE.FogExp2(fogColor, fogDensity);
  scene.background = bgColor;

  // Sun direction: subtle azimuth shift per seed keeping warm bright daylight raking across the mountain
  const baseAzimuth = Math.atan2(62, 58);
  const sunAzimuth = baseAzimuth + (rng() - 0.5) * 0.72; // ±~20 deg
  const sunHorizDist = 80 + rng() * 10;
  const sunHeight = 72 + rng() * 10;
  const sunOffset = new THREE.Vector3(
    Math.sin(sunAzimuth) * sunHorizDist,
    sunHeight,
    Math.cos(sunAzimuth) * sunHorizDist,
  );
  const sunDir = sunOffset.clone().normalize();

  // 1. Bright alpine gradient sky dome with warm golden horizon glow
  const skyDome = createSkyDome(sunDir, {
    zenithColor,
    midColor,
    horizonColor,
    horizonWarmColor,
    groundColor,
  });
  group.add(skyDome);

  // 2. Crisp alpine three-point lighting with player-tracked tight shadow frustum
  const hemiLight = new THREE.HemisphereLight(0xa3d4ff, 0x6c624e, 0.96);
  group.add(hemiLight);

  const shadowExtent = 44;
  const shadowMapSize = 2048;
  const shadowTexelSize = (shadowExtent * 2) / shadowMapSize;

  const keyLightColor = new THREE.Color(0xfff1d4).offsetHSL((rng() - 0.5) * 0.015, 0, (rng() - 0.5) * 0.02);
  const keyLight = new THREE.DirectionalLight(keyLightColor, 2.38);
  keyLight.position.copy(sunOffset);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  keyLight.shadow.camera.near = 15;
  keyLight.shadow.camera.far = 210;
  keyLight.shadow.camera.left = -shadowExtent;
  keyLight.shadow.camera.right = shadowExtent;
  keyLight.shadow.camera.top = shadowExtent;
  keyLight.shadow.camera.bottom = -shadowExtent;
  keyLight.shadow.bias = -0.00045;
  keyLight.shadow.normalBias = 0.032;
  group.add(keyLight);
  group.add(keyLight.target);

  // Light-space orthonormal basis for shimmer-free shadow texel snapping
  const lightForward = sunDir.clone().negate();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const lightRight = new THREE.Vector3().crossVectors(worldUp, lightForward).normalize();
  const lightUp = new THREE.Vector3().crossVectors(lightForward, lightRight).normalize();
  const snappedTarget = new THREE.Vector3();

  const rimLight = new THREE.DirectionalLight(0x9bc5f4, 0.54);
  rimLight.position.set(-sunDir.x * 84, 36, -sunDir.z * 84);
  group.add(rimLight);

  // 3. Richer sculpted alpine pine trees on gentle lower slopes
  const treeGroup = new THREE.Group();
  treeGroup.name = 'alpine-pines';
  group.add(treeGroup);

  const pineAssets = createPineAssets();
  const placedTrees: Array<{ x: number; z: number; r: number }> = [];
  const targetTrees = 110;
  let attempts = 0;

  while (placedTrees.length < targetTrees && attempts < 1400) {
    attempts++;
    const angle = rng() * Math.PI * 2;
    const dist = 16 + Math.sqrt(rng()) * (terrain.worldRadius - 24);
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;

    // Keep clear of spawn plateau
    if (Math.hypot(x - sp.x, z - sp.z) < 10.5) continue;

    // Keep clear sightline corridor ~24m ahead of spawn along initialYaw
    if (isInSpawnCorridor(x, z, sp.x, sp.z, fwdX, fwdZ, 13.5, 24.0, 6.0)) continue;

    // Keep clear of all water hole basins
    if (isNearAnyWaterHole(holes, x, z, 3.0)) continue;

    const slope = terrain.getSlopeAt(x, z);
    const h = terrain.getHeightAt(x, z);
    if (slope >= 0.22 || h < 3.1 || h > 17.5) continue;

    const treeScale = 0.85 + rng() * 0.82;
    const minSpacing = 2.6 * treeScale;
    let tooClose = false;
    for (const p of placedTrees) {
      if (Math.hypot(x - p.x, z - p.z) < minSpacing + p.r * 0.5) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(pineAssets.trunkGeo, pineAssets.trunkMat);
    trunk.position.y = 0.84;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    tree.add(trunk);

    const isSnowy = h > 12.6;
    const tierSet = isSnowy ? pineAssets.snowyTiers : pineAssets.tiers;
    const bMat = placedTrees.length % 3 === 0 ? pineAssets.altBoughMat : pineAssets.boughMat;
    for (const t of tierSet) {
      const cone = new THREE.Mesh(t.geo, bMat);
      cone.position.y = t.y;
      cone.rotation.y = rng() * Math.PI * 2;
      cone.castShadow = true;
      cone.receiveShadow = true;
      tree.add(cone);
    }

    tree.position.set(x, h - 0.2, z);
    tree.scale.setScalar(treeScale);
    tree.rotation.y = rng() * Math.PI * 2;
    treeGroup.add(tree);
    obstacles.addTreeTrunk(
      `tree_${placedTrees.length}`,
      x,
      z,
      0.34 * treeScale,
      h - 0.4,
      h + 5.0 * treeScale,
    );
    placedTrees.push({ x, z, r: minSpacing });
  }

  // 4. Shared module-cached procedural granite texture + bump map for boulders & cliff buttresses
  const graniteTex = getGraniteTextures();

  const buttressMat = new THREE.MeshStandardMaterial({
    color: 0x8d97a6,
    map: graniteTex.map,
    bumpMap: graniteTex.bumpMap,
    bumpScale: 0.22,
    vertexColors: true,
    roughness: 0.91,
    metalness: 0.03,
    flatShading: true,
  });
  const buttressDarkMat = new THREE.MeshStandardMaterial({
    color: 0x6f7987,
    map: graniteTex.map,
    bumpMap: graniteTex.bumpMap,
    bumpScale: 0.24,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.03,
    flatShading: true,
  });

  terrain.buttressAnchors.forEach((b, i) => {
    const mesh = createButtressMesh(
      i % 2 === 0 ? buttressMat : buttressDarkMat,
      b.h,
      b.w,
      b.d,
      i * 1.9 + 0.5 + (terrain.seedInt % 97) * 0.13,
    );
    const groundY = terrain.getHeightAt(b.x, b.z);
    mesh.position.set(b.x, groundY + b.h * 0.28 - 3.5, b.z);
    mesh.rotation.set(b.tiltX, rng() * Math.PI, b.tiltZ);
    group.add(mesh);
    obstacles.addFromMesh(`buttress_${i}`, 'buttress', mesh);
  });

  // 5. Rugged textured granite boulders with top-facing moss/frost tint
  const boulderGeoPool = [
    createGraniteBoulderGeo(11, 1),
    createGraniteBoulderGeo(27, 1),
    createGraniteBoulderGeo(43, 1),
  ];
  const boulderMats = [
    new THREE.MeshStandardMaterial({
      color: 0x9aa3ae,
      map: graniteTex.map,
      bumpMap: graniteTex.bumpMap,
      bumpScale: 0.16,
      vertexColors: true,
      roughness: 0.9,
      flatShading: true,
    }),
    new THREE.MeshStandardMaterial({
      color: 0x808896,
      map: graniteTex.map,
      bumpMap: graniteTex.bumpMap,
      bumpScale: 0.18,
      vertexColors: true,
      roughness: 0.93,
      flatShading: true,
    }),
    new THREE.MeshStandardMaterial({
      color: 0xb0b6bf,
      map: graniteTex.map,
      bumpMap: graniteTex.bumpMap,
      bumpScale: 0.14,
      vertexColors: true,
      roughness: 0.89,
      flatShading: true,
    }),
  ];

  const boulderGroup = new THREE.Group();
  boulderGroup.name = 'alpine-boulders';
  group.add(boulderGroup);
  let boulderIdx = 0;
  const maxBoulderR = terrain.worldRadius - 10;
  const cliffZones = terrain.cliffZones;

  for (let i = 0; i < 65; i++) {
    const isNearCliff = i < 28 && cliffZones.length > 0;
    let x: number;
    let z: number;
    if (isNearCliff) {
      const cz = cliffZones[Math.floor(rng() * cliffZones.length)];
      const ang = rng() * Math.PI * 2;
      const dist = cz.radius * (0.72 + rng() * 0.58);
      x = cz.x + Math.cos(ang) * dist;
      z = cz.z + Math.sin(ang) * dist;
    } else {
      const ang = rng() * Math.PI * 2;
      const dist = 16 + rng() * Math.max(12, maxBoulderR - 16);
      x = Math.cos(ang) * dist;
      z = Math.sin(ang) * dist;
    }

    if (Math.hypot(x, z) > maxBoulderR) continue;
    if (Math.hypot(x - sp.x, z - sp.z) < 6.5) continue;
    if (isInSpawnCorridor(x, z, sp.x, sp.z, fwdX, fwdZ, 4.5, 14.0, 3.0)) continue;
    if (isNearAnyWaterHole(holes, x, z, 2.2)) continue;

    const h = terrain.getHeightAt(x, z);
    const slope = terrain.getSlopeAt(x, z);
    if (h < 2.2 || slope > 0.42) continue;

    const bMesh = new THREE.Mesh(boulderGeoPool[i % 3], boulderMats[i % 3]);
    const scale = isNearCliff ? 0.95 + rng() * 1.9 : 0.65 + rng() * 1.25;
    bMesh.scale.setScalar(scale);
    bMesh.position.set(x, h + scale * 0.14 - 0.25, z);
    bMesh.rotation.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.4);
    bMesh.castShadow = true;
    bMesh.receiveShadow = true;
    boulderGroup.add(bMesh);
    obstacles.addFromMesh(`boulder_${boulderIdx++}`, 'boulder', bMesh);
  }

  // Water hole shoreline stones (grounded smoothly on gentle banks only)
  for (const hole of holes) {
    const stoneCount = Math.max(6, Math.round(hole.radius * 1.1));
    for (let i = 0; i < stoneCount; i++) {
      const ang = (i / stoneCount) * Math.PI * 2 + rng() * 0.4;
      const pr = hole.radius - 0.35 + rng() * 1.45;
      const x = hole.x + Math.cos(ang) * pr;
      const z = hole.z + Math.sin(ang) * pr;
      const scale = 0.55 + rng() * 0.72;
      const rotY = rng() * Math.PI * 2;
      const h = terrain.getHeightAt(x, z);
      const slope = terrain.getSlopeAt(x, z);
      if (slope > 0.28 || h > hole.waterY + 1.35) continue;

      // Ensure stone doesn't cantilever off a bank or rock flank
      const fp = scale * 0.65;
      const hMin = Math.min(
        h,
        terrain.getHeightAt(x + fp, z),
        terrain.getHeightAt(x - fp, z),
        terrain.getHeightAt(x, z + fp),
        terrain.getHeightAt(x, z - fp),
      );
      if (h - hMin > 0.42) continue;

      const bMesh = new THREE.Mesh(boulderGeoPool[i % 3], boulderMats[i % 3]);
      bMesh.scale.set(scale * 1.2, scale * 0.65, scale);
      bMesh.position.set(x, Math.max(hMin - scale * 0.06, hole.waterY - 0.24), z);
      bMesh.rotation.y = rotY;
      bMesh.castShadow = true;
      bMesh.receiveShadow = true;
      boulderGroup.add(bMesh);
      obstacles.addFromMesh(`boulder_${boulderIdx++}`, 'boulder', bMesh);
    }
  }

  // 6. Instanced Alpine Ground Cover: wind-swaying short grass tufts + colorful wildflowers
  const windTime = { value: 0 };
  const dummy = new THREE.Object3D();
  const upVec = new THREE.Vector3(0, 1, 0);
  const surfNorm = new THREE.Vector3();
  const alignQuat = new THREE.Quaternion();
  const yawQuat = new THREE.Quaternion();
  const tmpColor = new THREE.Color();
  const clumpOffsetX = rng() * Math.PI * 2;
  const clumpOffsetZ = rng() * Math.PI * 2;

  // 6a) ~2,200 short ambient meadow grass tufts (0.18m-0.34m tall)
  const tuftCount = 2200;
  const tuftGeo = createAmbientGrassTuftGeometry();
  const tuftMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  injectWindSway(tuftMat, windTime, 'alpine-tuft-wind-v1', 0.048, 4.1);

  const tuftMesh = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftCount);
  tuftMesh.name = 'alpine-ambient-grass';
  tuftMesh.receiveShadow = true;
  tuftMesh.castShadow = false;

  const tuftPalette = [0xdbe6cf, 0xcadbb8, 0xe4eedb, 0xc1d4b4, 0xd8e0c2];
  let placedTufts = 0;
  let tuftTries = 0;
  while (placedTufts < tuftCount && tuftTries < 22000) {
    tuftTries++;
    const angle = rng() * Math.PI * 2;
    const dist = Math.sqrt(rng()) * (terrain.worldRadius - 12);
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;

    // Outside all water hole radii + 0.8m
    if (isNearAnyWaterHole(holes, x, z, 0.8)) continue;

    // Natural clumping modulation so meadows feel organic instead of uniform noise
    const clump = Math.sin(x * 0.19 + clumpOffsetX + Math.cos(z * 0.14 + clumpOffsetZ) * 1.6)
      * Math.cos(z * 0.17 + clumpOffsetZ - x * 0.09);
    if (clump < -0.52 && rng() < 0.72) continue;

    const h = terrain.getHeightAt(x, z);
    if (h <= 3.1 || h >= 15.8) continue;
    const slope = terrain.getSlopeAt(x, z);
    if (slope >= 0.24) continue;

    terrain.getNormalAt(x, z, surfNorm);
    alignQuat.setFromUnitVectors(upVec, surfNorm);
    yawQuat.setFromAxisAngle(upVec, rng() * Math.PI * 2);

    const hScale = 0.78 + rng() * 0.62; // ~0.18m to 0.34m final height
    const wScale = 0.85 + rng() * 0.45;
    dummy.position.set(x, h - 0.03, z);
    dummy.quaternion.copy(alignQuat).multiply(yawQuat);
    dummy.scale.set(wScale, hScale, wScale);
    dummy.updateMatrix();
    tuftMesh.setMatrixAt(placedTufts, dummy.matrix);

    tmpColor.setHex(tuftPalette[placedTufts % tuftPalette.length]);
    tmpColor.offsetHSL((rng() - 0.5) * 0.02, (rng() - 0.5) * 0.05, (rng() - 0.5) * 0.06);
    tuftMesh.setColorAt(placedTufts, tmpColor);
    placedTufts++;
  }
  tuftMesh.count = placedTufts;
  tuftMesh.instanceMatrix.needsUpdate = true;
  if (tuftMesh.instanceColor) tuftMesh.instanceColor.needsUpdate = true;
  group.add(tuftMesh);

  // 6b) ~450 colorful alpine wildflowers on sunlit gentle meadows
  const flowerCount = 450;
  const { stemGeo, petalGeo } = createWildflowerGeometries();
  const flowerStemMat = new THREE.MeshStandardMaterial({
    color: 0x3b6e35,
    roughness: 0.86,
    metalness: 0.0,
  });
  const flowerPetalMat = new THREE.MeshStandardMaterial({
    roughness: 0.62,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  injectWindSway(flowerStemMat, windTime, 'alpine-flower-stem-wind-v1', 0.04, 4.5);
  injectWindSway(flowerPetalMat, windTime, 'alpine-flower-petal-wind-v1', 0.04, 4.5);

  const flowerStemMesh = new THREE.InstancedMesh(stemGeo, flowerStemMat, flowerCount);
  flowerStemMesh.name = 'alpine-wildflower-stems';
  const flowerPetalMesh = new THREE.InstancedMesh(petalGeo, flowerPetalMat, flowerCount);
  flowerPetalMesh.name = 'alpine-wildflower-petals';

  const flowerColors = [0xf7c948, 0x8b6be8, 0xfffdf5, 0xea6d5e];
  let placedFlowers = 0;
  let flowerTries = 0;
  while (placedFlowers < flowerCount && flowerTries < 12000) {
    flowerTries++;
    // Scatter lightly in clusters around sunlit meadows
    const angle = rng() * Math.PI * 2;
    const dist = 2.0 + Math.sqrt(rng()) * (terrain.worldRadius - 14);
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;

    if (isNearAnyWaterHole(holes, x, z, 0.9)) continue;
    // Keep exact spawn hoof area clear
    if (Math.hypot(x - sp.x, z - sp.z) < 2.2) continue;

    const h = terrain.getHeightAt(x, z);
    if (h <= 3.2 || h >= 15.0) continue;
    const slope = terrain.getSlopeAt(x, z);
    if (slope >= 0.22) continue;

    // Gentle sunlit clustering bias
    const patch = Math.sin(x * 0.16 - 0.8 + clumpOffsetX) * Math.sin(z * 0.18 + 1.1 + clumpOffsetZ);
    if (patch < -0.2 && rng() < 0.78) continue;

    terrain.getNormalAt(x, z, surfNorm);
    alignQuat.setFromUnitVectors(upVec, surfNorm);
    yawQuat.setFromAxisAngle(upVec, rng() * Math.PI * 2);

    const sc = 0.85 + rng() * 0.55;
    dummy.position.set(x, h - 0.02, z);
    dummy.quaternion.copy(alignQuat).multiply(yawQuat);
    dummy.scale.set(sc, sc * (0.9 + rng() * 0.35), sc);
    dummy.updateMatrix();
    flowerStemMesh.setMatrixAt(placedFlowers, dummy.matrix);
    flowerPetalMesh.setMatrixAt(placedFlowers, dummy.matrix);

    // Pick species palette with mild local grouping
    const speciesIdx = Math.floor(Math.abs(Math.sin(x * 0.08 + z * 0.07 + clumpOffsetX)) * 4 + rng() * 0.9) % flowerColors.length;
    tmpColor.setHex(flowerColors[speciesIdx]);
    flowerPetalMesh.setColorAt(placedFlowers, tmpColor);
    placedFlowers++;
  }
  flowerStemMesh.count = placedFlowers;
  flowerPetalMesh.count = placedFlowers;
  flowerStemMesh.instanceMatrix.needsUpdate = true;
  flowerPetalMesh.instanceMatrix.needsUpdate = true;
  if (flowerPetalMesh.instanceColor) flowerPetalMesh.instanceColor.needsUpdate = true;
  group.add(flowerStemMesh);
  group.add(flowerPetalMesh);

  // 7. Shimmering alpine water holes sharing animated specular ripple shader
  const pondUniforms = {
    uTime: { value: 0 },
    uDeepColor: { value: new THREE.Color(0x1f6e8c) },
    uShallowColor: { value: new THREE.Color(0x55b6c4) },
    uSkyColor: { value: fogColor.clone().lerp(new THREE.Color(0xd7edff), 0.5) },
    uSunDir: { value: sunDir.clone() },
  };
  const pondMat = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: pondUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSkyColor;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        vec2 c = vUv * 2.0 - 1.0;
        float dist = length(c);

        float r1 = sin(dist * 24.0 - uTime * 2.1) * 0.04;
        float r2 = sin(vWorldPos.x * 1.9 + uTime * 1.3) * cos(vWorldPos.z * 2.1 - uTime * 1.1) * 0.035;
        vec3 n = normalize(vec3(r1 + r2, 1.0, r1 * 0.7 - r2));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);

        vec3 base = mix(uDeepColor, uShallowColor, smoothstep(0.32, 0.92, dist));
        vec3 col = mix(base, uSkyColor, fresnel * 0.58 + 0.1);

        vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
        float spec = pow(max(dot(n, halfVec), 0.0), 85.0);
        col += vec3(1.0, 0.97, 0.88) * spec * 0.95;

        float edgeFoam = smoothstep(0.84, 0.96, dist) * (0.35 + 0.15 * sin(uTime * 2.0 + c.x * 12.0));
        col = mix(col, vec3(0.92, 0.97, 1.0), edgeFoam);

        float alpha = smoothstep(1.0, 0.86, dist) * 0.88;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  for (const hole of holes) {
    const waterGeo = new THREE.CircleGeometry(hole.radius, 40);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMesh = new THREE.Mesh(waterGeo, pondMat);
    waterMesh.position.set(hole.x, hole.waterY, hole.z);
    waterMesh.name = hole.id === 'water-west-pond' ? 'alpine-pond' : hole.id;
    group.add(waterMesh);
  }

  // 8. Softly sunlit multi-puff cloud clusters with cool blue underside tinting
  const cloudMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffffff,
    emissive: 0xd8e8fa,
    emissiveIntensity: 0.16,
    roughness: 0.96,
    flatShading: true,
    transparent: true,
    opacity: 0.88,
  });

  const clouds: Array<{ mesh: THREE.Group; radius: number; angle: number; speed: number; y: number; bobPhase: number }> = [];
  for (let i = 0; i < 12; i++) {
    const cloud = createCloudCluster(rng, cloudMat);
    const radius = 26 + rng() * 56;
    const angle = (i / 12) * Math.PI * 2 + rng() * 0.35;
    const y = 62 + rng() * 16;
    const speed = (0.012 + rng() * 0.016) * (i % 2 === 0 ? 1 : 0.72);
    cloud.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius - 6);
    cloud.rotation.y = rng() * Math.PI * 2;
    group.add(cloud);
    clouds.push({ mesh: cloud, radius, angle, speed, y, bobPhase: rng() * Math.PI * 2 });
  }

  return {
    group,
    obstacles,
    update(_dt: number, elapsed: number, focusPos?: THREE.Vector3) {
      pondUniforms.uTime.value = elapsed;
      windTime.value = elapsed;

      if (focusPos) {
        // Snap target in light-space to exact shadow-map texel increments to prevent shimmer
        const px = focusPos.dot(lightRight);
        const py = focusPos.dot(lightUp);
        const pz = focusPos.dot(lightForward);
        const sx = Math.round(px / shadowTexelSize) * shadowTexelSize;
        const sy = Math.round(py / shadowTexelSize) * shadowTexelSize;

        snappedTarget
          .copy(lightRight)
          .multiplyScalar(sx)
          .addScaledVector(lightUp, sy)
          .addScaledVector(lightForward, pz);

        keyLight.target.position.copy(snappedTarget);
        keyLight.position.copy(snappedTarget).add(sunOffset);
        keyLight.target.updateMatrixWorld();
      }

      for (const c of clouds) {
        const a = c.angle + elapsed * c.speed;
        c.mesh.position.x = Math.cos(a) * c.radius;
        c.mesh.position.z = Math.sin(a) * c.radius - 6;
        c.mesh.position.y = c.y + Math.sin(elapsed * 0.32 + c.bobPhase) * 0.9;
      }
    },
    dispose() {
      scene.remove(group);
      const disposedGeos = new Set<THREE.BufferGeometry>();
      const disposedMats = new Set<THREE.Material>();

      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
          const geo = obj.geometry;
          if (geo && !disposedGeos.has(geo)) {
            geo.dispose();
            disposedGeos.add(geo);
          }
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (mat && !disposedMats.has(mat)) {
              mat.dispose();
              disposedMats.add(mat);
            }
          }
        }
        if (obj instanceof THREE.Light) {
          obj.dispose();
        }
      });

      // Dispose per-build bark textures; NEVER dispose module-cached graniteTex
      pineAssets.barkMap.dispose();
      pineAssets.barkBump.dispose();
    },
  };
}
