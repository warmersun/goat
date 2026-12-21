import * as THREE from 'three';
import type { GoatPose, GoatRig, GoatVariant } from '../types';

interface FlashEntry {
  material: THREE.MeshStandardMaterial;
  baseHex: number;
  baseIntensity: number;
}

interface LegParts {
  upperPivot: THREE.Group;
  lowerPivot: THREE.Group;
}

interface TexturePair {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

let cachedWoolTextures: TexturePair | null = null;
let cachedHornTextures: TexturePair | null = null;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a seamlessly tileable 256×256 shaggy alpine wool albedo + bump texture pair.
 * Neutral warm-ivory tones allow material.color to tint male, female, and kid coats naturally.
 */
function getWoolTextures(): TexturePair {
  if (cachedWoolTextures) return cachedWoolTextures;

  const size = 256;
  const rng = mulberry32(0x60a701);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Soft warm matte fleece base
  aCtx.fillStyle = '#e7e1d6';
  aCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#6c6c6c';
  bCtx.fillRect(0, 0, size, size);

  // Subtle broad warm shadow mottling for natural depth
  for (let i = 0; i < 48; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 20 + rng() * 38;
    const warm = rng() > 0.45;
    for (let ox = -size; ox <= size; ox += size) {
      for (let oy = -size; oy <= size; oy += size) {
        if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
        const grad = aCtx.createRadialGradient(x + ox, y + oy, 2, x + ox, y + oy, r);
        grad.addColorStop(0, warm ? 'rgba(202, 192, 174, 0.22)' : 'rgba(255, 253, 248, 0.26)');
        grad.addColorStop(1, 'rgba(231, 225, 214, 0)');
        aCtx.fillStyle = grad;
        aCtx.beginPath();
        aCtx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        aCtx.fill();
      }
    }
  }

  // Draw a softly layered, directional wool lock wrapped across tile edges
  const drawWrappedLock = (
    x: number,
    y: number,
    len: number,
    wid: number,
    sway: number,
    color: string,
    bumpVal: number,
    alpha: number,
  ) => {
    const bumpGray = `rgb(${bumpVal},${bumpVal},${bumpVal})`;
    for (let ox = -size; ox <= size; ox += size) {
      for (let oy = -size; oy <= size; oy += size) {
        const px = x + ox;
        const py = y + oy;
        if (px + wid + Math.abs(sway) < -8 || px - wid - Math.abs(sway) > size + 8) continue;
        if (py + len < -8 || py - len > size + 8) continue;

        const traceLock = (ctx: CanvasRenderingContext2D) => {
          ctx.beginPath();
          ctx.moveTo(px - wid * 0.45, py);
          ctx.bezierCurveTo(
            px - wid * 0.6 + sway * 0.35,
            py + len * 0.35,
            px - wid * 0.35 + sway * 0.8,
            py + len * 0.72,
            px + sway,
            py + len,
          );
          ctx.bezierCurveTo(
            px + wid * 0.35 + sway * 0.8,
            py + len * 0.72,
            px + wid * 0.6 + sway * 0.35,
            py + len * 0.35,
            px + wid * 0.45,
            py,
          );
          ctx.closePath();
        };

        aCtx.globalAlpha = alpha;
        aCtx.fillStyle = color;
        traceLock(aCtx);
        aCtx.fill();

        bCtx.globalAlpha = Math.min(1, alpha * 0.95);
        bCtx.fillStyle = bumpGray;
        traceLock(bCtx);
        bCtx.fill();
      }
    }
  };

  // Layer 1: deep soft shadow under-locks
  for (let i = 0; i < 160; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 24 + rng() * 34;
    const wid = 8 + rng() * 12;
    const sway = (rng() - 0.5) * 10;
    const shade = rng() > 0.5 ? '#c6bdad' : '#d2cab9';
    drawWrappedLock(x, y, len, wid, sway, shade, Math.round(62 + rng() * 30), 0.48);
  }

  // Layer 2: mid-tone creamy wool tufts
  for (let i = 0; i < 240; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 18 + rng() * 30;
    const wid = 6 + rng() * 9;
    const sway = (rng() - 0.5) * 9;
    const shade = rng() > 0.5 ? '#eae4d9' : '#f2ede3';
    drawWrappedLock(x, y, len, wid, sway, shade, Math.round(135 + rng() * 38), 0.58);
  }

  // Layer 3: bright outer shaggy fleece locks
  for (let i = 0; i < 220; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 14 + rng() * 26;
    const wid = 4 + rng() * 6.5;
    const sway = (rng() - 0.5) * 8;
    const shade = rng() > 0.4 ? '#faf7f1' : '#f5f0e6';
    drawWrappedLock(x, y, len, wid, sway, shade, Math.round(190 + rng() * 48), 0.54);
  }

  // Fine directional hair strand strokes for close-up woolly grain
  aCtx.lineCap = 'round';
  bCtx.lineCap = 'round';
  for (let i = 0; i < 420; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 10 + rng() * 22;
    const sway = (rng() - 0.5) * 6;
    const isLight = rng() > 0.38;
    const aCol = isLight ? 'rgba(255,253,249,0.55)' : 'rgba(176,166,148,0.34)';
    const bVal = isLight ? 228 : 78;
    const bCol = `rgba(${bVal},${bVal},${bVal},0.48)`;
    const lw = 0.8 + rng() * 1.1;

    for (let oy = -size; oy <= size; oy += size) {
      if (y + oy + len < -4 || y + oy > size + 4) continue;
      aCtx.strokeStyle = aCol;
      aCtx.lineWidth = lw;
      aCtx.beginPath();
      aCtx.moveTo(x, y + oy);
      aCtx.quadraticCurveTo(x + sway * 0.5, y + oy + len * 0.5, x + sway, y + oy + len);
      aCtx.stroke();

      bCtx.strokeStyle = bCol;
      bCtx.lineWidth = lw;
      bCtx.beginPath();
      bCtx.moveTo(x, y + oy);
      bCtx.quadraticCurveTo(x + sway * 0.5, y + oy + len * 0.5, x + sway, y + oy + len);
      bCtx.stroke();
    }
  }

  aCtx.globalAlpha = 1;
  bCtx.globalAlpha = 1;

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.anisotropy = 4;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);
  bumpMap.anisotropy = 4;
  bumpMap.needsUpdate = true;

  cachedWoolTextures = { map, bumpMap };
  return cachedWoolTextures;
}

/**
 * Generates a 256×256 ridged weathered keratin horn albedo + bump texture pair.
 * Growth rings run along canvas Y (constant U) so TubeGeometry wraps them cleanly around the horn.
 */
function getHornTextures(): TexturePair {
  if (cachedHornTextures) return cachedHornTextures;

  const size = 256;
  const rng = mulberry32(0x40212a);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Base gradient: rougher dark-keratin ringed base transitioning to smoother weathered tip
  for (let x = 0; x < size; x++) {
    const u = x / (size - 1);
    const freq = 14.0 - u * 4.0;
    const wave = Math.sin(u * Math.PI * 2 * freq + 0.5 * Math.sin(u * Math.PI * 7));
    const ridge = Math.pow(Math.max(0, 0.5 + 0.5 * wave), 1.35);
    // Rings fade softly near the very tip
    const ringWeight = 1.0 - 0.58 * Math.pow(u, 1.8);
    const tipSmooth = 0.72 + 0.24 * Math.pow(u, 0.9);

    const lum = Math.round(
      255 * Math.max(0.32, Math.min(0.98, tipSmooth * (0.66 + 0.34 * ridge * ringWeight))),
    );
    const r = Math.min(255, Math.round(lum * 1.03));
    const g = lum;
    const b = Math.round(lum * 0.93);
    aCtx.fillStyle = `rgb(${r},${g},${b})`;
    aCtx.fillRect(x, 0, 1, size);

    const bLum = Math.round(40 + 205 * (ridge * ringWeight + (1 - ringWeight) * 0.5));
    bCtx.fillStyle = `rgb(${bLum},${bLum},${bLum})`;
    bCtx.fillRect(x, 0, 1, size);
  }

  // Subtle dark groove accents between growth rings
  for (let i = 0; i < 18; i++) {
    const x = (i / 18) * size + (rng() - 0.5) * 4;
    const w = 1.5 + rng() * 2.5;
    aCtx.fillStyle = `rgba(38, 32, 28, ${0.22 + (1 - i / 18) * 0.22})`;
    aCtx.fillRect(x, 0, w, size);

    bCtx.fillStyle = 'rgba(20, 20, 20, 0.55)';
    bCtx.fillRect(x, 0, w, size);
  }

  // Longitudinal keratin fibers / weathering scratches along X
  for (let i = 0; i < 140; i++) {
    const y = rng() * size;
    const x0 = rng() * size * 0.6;
    const len = 35 + rng() * 140;
    const light = rng() > 0.45;
    aCtx.strokeStyle = light ? 'rgba(235, 228, 214, 0.16)' : 'rgba(42, 36, 30, 0.18)';
    aCtx.lineWidth = 0.7 + rng() * 1.2;
    aCtx.beginPath();
    aCtx.moveTo(x0, y);
    aCtx.lineTo(x0 + len, y + (rng() - 0.5) * 3);
    aCtx.stroke();

    bCtx.strokeStyle = light ? 'rgba(210, 210, 210, 0.16)' : 'rgba(45, 45, 45, 0.18)';
    bCtx.lineWidth = 0.8 + rng() * 1.0;
    bCtx.beginPath();
    bCtx.moveTo(x0, y);
    bCtx.lineTo(x0 + len, y + (rng() - 0.5) * 3);
    bCtx.stroke();
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.ClampToEdgeWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;
  bumpMap.needsUpdate = true;

  cachedHornTextures = { map, bumpMap };
  return cachedHornTextures;
}

/**
 * Builds a softly curved, sculpted teardrop goat tail geometry (no cone-and-ball stick!).
 */
function createTeardropTailGeometry(): THREE.BufferGeometry {
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.068, 0.015),
    new THREE.Vector2(0.095, 0.055),
    new THREE.Vector2(0.092, 0.115),
    new THREE.Vector2(0.072, 0.175),
    new THREE.Vector2(0.044, 0.228),
    new THREE.Vector2(0.018, 0.262),
    new THREE.Vector2(0.0, 0.278),
  ];
  const geo = new THREE.LatheGeometry(profile, 14);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const t = Math.max(0, Math.min(1, vy / 0.278));
    // Gentle organic S-curve backward (-Z) and slight plush flattening across X
    const curveZ = -0.14 * Math.pow(t, 1.35) - 0.03 * Math.sin(t * Math.PI);
    const widthScale = 0.86 + 0.12 * Math.sin(t * Math.PI);
    const thickScale = 1.04 - 0.22 * t;
    pos.setXYZ(i, vx * widthScale, vy * 0.88, vz * thickScale + curveZ);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a softly contoured, slightly cupped leaf-shaped goat ear.
 */
function createLeafEarGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.068, 12, 10);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    // Normalize along length (Y: -0.068 base .. +0.068 tip), clamped for Float32 precision
    const t = Math.max(0, Math.min(1, (y + 0.068) / 0.136));
    const widthProfile = Math.sin(Math.pow(t, 0.72) * Math.PI) * 1.15;
    x *= widthProfile * 0.88;
    y = t * 0.195;
    // Thin front-to-back with gentle forward cup curve
    z *= 0.34;
    z += Math.sin(t * Math.PI) * 0.022 + (1 - Math.abs(x / 0.065)) * -0.014;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a single organically tapered upper-leg / pantaloon geometry
 * flowing smoothly from fluffy hip/shoulder down into the slender knee/hock (no tube step!).
 */
function createUpperLegGeometry(isFront: boolean, maleShoulder: boolean): THREE.BufferGeometry {
  const topR = isFront ? (maleShoulder ? 0.126 : 0.114) : 0.142;
  const midR = isFront ? (maleShoulder ? 0.106 : 0.098) : 0.118;
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.37),
    new THREE.Vector2(0.056, -0.362),
    new THREE.Vector2(0.064, -0.32),
    new THREE.Vector2(0.082, -0.25),
    new THREE.Vector2(midR, -0.17),
    new THREE.Vector2(topR, -0.08),
    new THREE.Vector2(topR * 0.96, -0.01),
    new THREE.Vector2(topR * 0.65, 0.04),
    new THREE.Vector2(0.0, 0.062),
  ];
  const geo = new THREE.LatheGeometry(profile, 16);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    // Subtle anatomical front-to-back fullness (stronger rear ham/thigh curve)
    const t = Math.max(0, Math.min(1, (y + 0.37) / 0.432));
    const zStretch = isFront ? 0.96 + 0.08 * t : 1.0 + 0.24 * t;
    const zShift = isFront ? 0.008 * (1 - t) : -0.022 * t;
    pos.setXYZ(i, x * 0.94, y, z * zStretch + zShift);
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Creates a rounded cloven hoof toe geometry with a flat bottom sitting at y = -0.045.
 */
function createHoofToeGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.027, 0.036, 0.09, 8);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, (y + 0.045) / 0.09)); // 0 = sole bottom, 1 = coronet top
    // Slope front face forward slightly toward toe tip
    if (z > 0) {
      z = z * (1.28 - 0.24 * t) + (1 - t) * 0.014;
    } else {
      z *= 0.92;
    }
    x *= 0.78;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Creates a procedural mountain goat mesh facing +Z, up +Y, hooves resting on y = 0.
 * Supports variants: 'male' (Billy), 'female' (Nanny), 'kid' (Baby goat),
 * 'rival' (Golden Alpha), 'golden_kid' (Golden offspring).
 */
export function createGoatMesh(variant: GoatVariant): GoatRig {
  const isRival = variant === 'rival';
  const isGoldenKid = variant === 'golden_kid';
  const isMale = variant === 'male' || isRival;
  const isFemale = variant === 'female';
  const isKid = variant === 'kid' || isGoldenKid;

  const root = new THREE.Group();
  root.name = `goat_${variant}`;

  // Variant overall scale and proportion tweaks
  const overallScale = isGoldenKid ? 0.54 : isKid ? 0.52 : isFemale ? 0.94 : isRival ? 1.07 : 1.04;
  const shoulderWidth = isMale ? 1.12 : isFemale ? 0.93 : 0.96;
  const bodyLengthScale = isKid ? 0.88 : isFemale ? 0.98 : 1.02;
  const headScale = isKid ? 1.28 : isFemale ? 0.93 : 1.04;
  const earScale = isKid ? 1.32 : isFemale ? 1.0 : 0.98;

  // Color palette (multiplied gently against creamy procedural wool map)
  const coatPrimary = isRival
    ? 0xf4c542
    : isGoldenKid
      ? 0xfbe27a
      : isFemale
        ? 0xf3e8d4
        : isKid
          ? 0xffffff
          : 0xf5f1e8;
  const coatCream = isRival
    ? 0xe3a82b
    : isGoldenKid
      ? 0xf0c94d
      : isFemale
        ? 0xe7d9c1
        : isKid
          ? 0xf4ece0
          : 0xe5dfd0;
  const coatMane = isRival
    ? 0xffdf6e
    : isGoldenKid
      ? 0xfff0a8
      : isMale
        ? 0xfdfbf6
        : isFemale
          ? 0xf4ebda
          : 0xffffff;
  const coatUnder = isRival
    ? 0xc98b1e
    : isGoldenKid
      ? 0xe2b63b
      : isFemale
        ? 0xd6c7ae
        : isKid
          ? 0xe8dfd1
          : 0xd2cbc0;
  const hornColor = isRival ? 0xb8860b : isKid ? 0x5c5149 : isMale ? 0x3b342e : 0x574b40;
  const hornRidgeColor = isRival ? 0x4f3505 : 0x231d19;
  const hoofColor = 0x1e1a18;
  const snoutColor = isKid ? 0xe6b5b0 : 0x3a3230;
  const noseColor = 0x1b1616;
  const innerEarColor = 0xe6a7a3;
  const eyeIrisColor = isRival ? 0xffb703 : 0xc99a3b;
  const pupilColor = 0x0e0b0a;
  const tongueColor = 0xef6c86;

  const woolTex = getWoolTextures();
  const hornTex = getHornTextures();

  // Materials — matte soft alpine wool (subtle warm metallic sheen for Golden Alpha!)
  const flashEntries: FlashEntry[] = [];
  const makeMat = (
    color: number,
    roughness: number,
    metalness = 0.0,
    flashable = true,
    extra?: Partial<THREE.MeshStandardMaterialParameters>,
  ): THREE.MeshStandardMaterial => {
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      ...extra,
    });
    if (flashable) {
      flashEntries.push({
        material: mat,
        baseHex: mat.emissive.getHex(),
        baseIntensity: mat.emissiveIntensity,
      });
    }
    return mat;
  };

  const woolRough = isRival ? 0.74 : 0.94;
  const woolMetal = isRival ? 0.14 : 0.0;

  const woolMat = makeMat(coatPrimary, woolRough, woolMetal, true, {
    map: woolTex.map,
    bumpMap: woolTex.bumpMap,
    bumpScale: 0.032,
  });
  const woolCreamMat = makeMat(coatCream, isRival ? 0.74 : 0.95, woolMetal, true, {
    map: woolTex.map,
    bumpMap: woolTex.bumpMap,
    bumpScale: 0.036,
  });
  const maneMat = makeMat(coatMane, isRival ? 0.74 : 0.96, woolMetal, true, {
    map: woolTex.map,
    bumpMap: woolTex.bumpMap,
    bumpScale: 0.044,
  });
  const underMat = makeMat(coatUnder, isRival ? 0.74 : 0.96, woolMetal, true, {
    map: woolTex.map,
    bumpMap: woolTex.bumpMap,
    bumpScale: 0.028,
  });
  const legCoatMat = makeMat(coatPrimary, isRival ? 0.74 : 0.93, woolMetal, true, {
    map: woolTex.map,
    bumpMap: woolTex.bumpMap,
    bumpScale: 0.024,
  });
  const headWoolMat = makeMat(coatPrimary, isRival ? 0.74 : 0.93, woolMetal, true, {
    map: woolTex.map,
    bumpMap: woolTex.bumpMap,
    bumpScale: 0.02,
  });
  const earOuterMat = makeMat(coatCream, isRival ? 0.74 : 0.94, woolMetal, true, {
    map: woolTex.map,
    bumpMap: woolTex.bumpMap,
    bumpScale: 0.018,
  });
  const hornMat = makeMat(hornColor, isRival ? 0.42 : 0.65, isRival ? 0.55 : 0.04, false, {
    map: hornTex.map,
    bumpMap: hornTex.bumpMap,
    bumpScale: 0.026,
  });
  const hornRidgeMat = makeMat(hornRidgeColor, 0.68, isRival ? 0.25 : 0.04, false);
  const hoofMat = makeMat(hoofColor, 0.48, 0.06, false);
  const snoutMat = makeMat(snoutColor, 0.84, 0.0);
  const noseMat = makeMat(noseColor, 0.46, 0.04, false);
  const innerEarMat = makeMat(innerEarColor, 0.84, 0.0);
  const browMat = makeMat(coatUnder, isRival ? 0.74 : 0.95, woolMetal, true, {
    map: woolTex.map,
    bumpMap: woolTex.bumpMap,
    bumpScale: 0.022,
  });
  const eyeWhiteMat = makeMat(0xf5f2eb, 0.24, 0.0, false);
  const eyeIrisMat = makeMat(eyeIrisColor, 0.18, 0.04, false);
  const pupilMat = makeMat(pupilColor, 0.1, 0.08, false);
  const shineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const tongueMat = makeMat(tongueColor, 0.36, 0.02, false);

  const shadowify = (mesh: THREE.Mesh, cast = true, receive = true): THREE.Mesh => {
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    return mesh;
  };

  // Scale container so hooves always sit on y = 0 in root space
  const rigRoot = new THREE.Group();
  rigRoot.scale.setScalar(overallScale);
  root.add(rigRoot);

  // Neutral hip height for adult goat: upper (0.37) + lower (0.31) + hoof (0.09) = 0.77
  const HIP_Y = 0.77;
  const REAR_Z = -0.37 * bodyLengthScale;
  const FRONT_Z = 0.42 * bodyLengthScale;
  const torsoLen = FRONT_Z - REAR_Z;
  const torsoCenterZ = torsoLen * 0.5;
  const torsoOffsetY = 0.23;

  // Rear body pivot sits at the hips so rearing / hump lifts the front naturally
  // while rear hooves remain planted on y = 0!
  const rearAnchor = new THREE.Group();
  rearAnchor.position.set(0, HIP_Y, REAR_Z);
  rigRoot.add(rearAnchor);

  // Main torso pivot lifts around rear hips during rearing / hump / windup
  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, 0, 0);
  rearAnchor.add(bodyPivot);

  // Main sculpted barrel torso
  const barrel = shadowify(
    new THREE.Mesh(new THREE.CapsuleGeometry(0.285, 0.6 * bodyLengthScale, 12, 20), woolMat),
  );
  barrel.rotation.x = Math.PI * 0.5;
  barrel.scale.set(shoulderWidth * 0.93, 1.0, 1.05);
  barrel.position.set(0, torsoOffsetY, torsoCenterZ);
  bodyPivot.add(barrel);

  // Rounded muscular rump cushion blending into rear thighs
  const rump = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.295, 18, 14), woolMat));
  rump.scale.set(shoulderWidth * 0.95, 0.98, 1.08);
  rump.position.set(0, torsoOffsetY + 0.015, 0.02);
  bodyPivot.add(rump);

  // Smooth loin / mid-back bridge so spine silhouette flows naturally up to shoulder hump
  const loin = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.275, 16, 12), woolMat));
  loin.scale.set(shoulderWidth * 0.92, 0.94, 1.25);
  loin.position.set(0, torsoOffsetY + 0.06, torsoCenterZ + 0.04);
  bodyPivot.add(loin);

  // Broad muscular shoulder hump (characteristic mountain goat silhouette)
  const hump = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.305, 18, 14), maneMat));
  hump.scale.set(shoulderWidth * 0.97, isMale ? 1.14 : 1.01, 1.08);
  hump.position.set(0, torsoOffsetY + (isMale ? 0.13 : 0.085), torsoLen - 0.04);
  bodyPivot.add(hump);

  // Smooth overlapping dorsal fleece puffs along back ridge (no boxy slab edge!)
  const dorsalCount = 4;
  for (let i = 0; i < dorsalCount; i++) {
    const t = i / (dorsalCount - 1);
    const r = (isMale ? 0.205 : 0.188) + Math.sin(t * Math.PI * 0.85) * 0.028;
    const puff = shadowify(new THREE.Mesh(new THREE.SphereGeometry(r, 14, 12), maneMat));
    puff.scale.set(
      shoulderWidth * (0.86 + t * 0.12),
      0.66 + (isMale ? t * 0.18 : t * 0.08),
      1.18,
    );
    puff.position.set(
      0,
      torsoOffsetY + (isMale ? 0.13 + t * 0.12 : 0.11 + t * 0.09),
      0.08 + t * (torsoLen - 0.16),
    );
    bodyPivot.add(puff);
  }

  // Deep chest / shaggy winter brisket cushion
  const chest = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.275, 16, 12), maneMat));
  chest.scale.set(shoulderWidth * 0.94, 1.06, 1.04);
  chest.position.set(0, torsoOffsetY - 0.03, torsoLen + 0.075);
  bodyPivot.add(chest);

  // Softly contoured rounded wool drapes along flanks (smooth overlapping ellipsoids, NO cone spikes!)
  for (const side of [-1, 1] as const) {
    // Mid-flank soft fleece cushions hugging the barrel curvature
    const flankA = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.185, 14, 12), woolCreamMat));
    flankA.scale.set(0.68 * shoulderWidth, 1.04, 1.24);
    flankA.position.set(side * 0.21 * shoulderWidth, torsoOffsetY - 0.088, torsoCenterZ - 0.11);
    bodyPivot.add(flankA);

    const flankB = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.188, 14, 12), woolCreamMat));
    flankB.scale.set(0.7 * shoulderWidth, 1.08, 1.24);
    flankB.position.set(side * 0.215 * shoulderWidth, torsoOffsetY - 0.085, torsoCenterZ + 0.12);
    bodyPivot.add(flankB);

    // Rear haunch wool drape blending seamlessly into upper thigh
    const flankRear = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.195, 14, 12), woolCreamMat));
    flankRear.scale.set(0.76 * shoulderWidth, 1.14, 1.08);
    flankRear.position.set(side * 0.185 * shoulderWidth, torsoOffsetY - 0.085, 0.04);
    bodyPivot.add(flankRear);

    // Front shoulder fleece cushion blending seamlessly into upper foreleg & hump
    const shoulderDrape = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 12), maneMat));
    shoulderDrape.scale.set(0.82 * shoulderWidth, isMale ? 1.24 : 1.08, 1.05);
    shoulderDrape.position.set(side * 0.195 * shoulderWidth, torsoOffsetY - 0.045, torsoLen + 0.01);
    bodyPivot.add(shoulderDrape);
  }

  // Soft layered rounded winter brisket ruff hanging gracefully across the chest
  const brisketUpper = shadowify(
    new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.18 * shoulderWidth, 8, 12), maneMat),
  );
  brisketUpper.rotation.z = Math.PI * 0.5;
  brisketUpper.scale.set(isMale ? 1.28 : 1.05, 1.0, 0.96);
  brisketUpper.position.set(0, torsoOffsetY - 0.145, torsoLen + 0.145);
  bodyPivot.add(brisketUpper);

  const brisketLower = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 10), maneMat));
  brisketLower.scale.set(shoulderWidth * (isMale ? 1.05 : 0.9), isMale ? 1.28 : 1.0, 0.85);
  brisketLower.position.set(0, torsoOffsetY - (isMale ? 0.235 : 0.195), torsoLen + 0.125);
  bodyPivot.add(brisketLower);

  // Soft belly wool undercoat bridging the flank drapes seamlessly
  const belly = shadowify(
    new THREE.Mesh(new THREE.CapsuleGeometry(0.215, 0.5 * bodyLengthScale, 8, 14), underMat),
    false,
    true,
  );
  belly.rotation.x = Math.PI * 0.5;
  belly.scale.set(shoulderWidth * 0.96, 1.0, 0.78);
  belly.position.set(0, torsoOffsetY - 0.135, torsoCenterZ);
  bodyPivot.add(belly);

  // Natural sculpted fluffy teardrop goat tail tucked gently at the rump (-Z)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, torsoOffsetY + 0.15, -0.225);
  bodyPivot.add(tailPivot);

  const tailDock = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.088, 12, 10), woolMat));
  tailDock.scale.set(1.05, 0.88, 1.08);
  tailDock.position.set(0, -0.01, -0.015);
  tailPivot.add(tailDock);

  const tailGeo = createTeardropTailGeometry();
  const tailMesh = shadowify(new THREE.Mesh(tailGeo, maneMat));
  tailMesh.position.set(0, -0.015, -0.025);
  tailMesh.rotation.x = -0.34;
  tailMesh.scale.setScalar(isKid ? 0.85 : isMale ? 1.08 : 0.98);
  tailPivot.add(tailMesh);

  // Soft flanking base tufts so the tail blends seamlessly into the rump
  for (const side of [-1, 1] as const) {
    const dockPuff = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), woolCreamMat));
    dockPuff.scale.set(0.85, 0.92, 1.12);
    dockPuff.position.set(side * 0.052, -0.008, -0.032);
    tailPivot.add(dockPuff);
  }

  const hoofToeGeo = createHoofToeGeometry();
  const frontUpperGeo = createUpperLegGeometry(true, isMale);
  const rearUpperGeo = createUpperLegGeometry(false, isMale);

  // Helper to build articulated leg (upper + lower + cloven dark hooves resting precisely at y = 0)
  const buildLeg = (parent: THREE.Group, x: number, y: number, z: number, isFront: boolean): LegParts => {
    const upperPivot = new THREE.Group();
    upperPivot.position.set(x, y, z);
    parent.add(upperPivot);

    // Organically tapered upper thigh / shoulder pantaloon (zero horizontal cuff step!)
    const upper = shadowify(
      new THREE.Mesh(isFront ? frontUpperGeo : rearUpperGeo, legCoatMat),
    );
    upperPivot.add(upper);

    // Soft rounded knee / hock joint
    const knee = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), woolCreamMat));
    knee.position.set(0, -0.355, isFront ? 0.01 : -0.012);
    knee.scale.set(0.92, 0.94, 1.04);
    upperPivot.add(knee);

    const lowerPivot = new THREE.Group();
    lowerPivot.position.set(0, -0.37, 0);
    upperPivot.add(lowerPivot);

    // Slender muscular lower cannon bone
    const lower = shadowify(
      new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.044, 0.31, 10), legCoatMat),
    );
    lower.position.set(0, -0.155, 0);
    lowerPivot.add(lower);

    // Soft fetlock tuft right above pastern
    const fetlock = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), woolCreamMat));
    fetlock.position.set(0, -0.285, -0.006);
    fetlock.scale.set(0.98, 0.88, 1.08);
    lowerPivot.add(fetlock);

    // Dark cloven hooves: bottom lands exactly at y = -0.37 - 0.355 - 0.045 = -0.77 -> world y = 0!
    const hoofGroup = new THREE.Group();
    hoofGroup.position.set(0, -0.355, 0.01);
    lowerPivot.add(hoofGroup);

    const hoofL = shadowify(new THREE.Mesh(hoofToeGeo, hoofMat));
    hoofL.position.set(0.022, 0, 0.008);
    hoofL.rotation.y = 0.08;
    hoofGroup.add(hoofL);

    const hoofR = shadowify(new THREE.Mesh(hoofToeGeo, hoofMat));
    hoofR.position.set(-0.022, 0, 0.008);
    hoofR.rotation.y = -0.08;
    hoofGroup.add(hoofR);

    return { upperPivot, lowerPivot };
  };

  const frontLegX = 0.175 * shoulderWidth;
  const rearLegX = 0.17 * shoulderWidth;
  const frontLegZ = torsoLen + 0.02;

  // Front legs attach to bodyPivot (lift with torso during hump/windup!)
  const frontLeftLeg = buildLeg(bodyPivot, frontLegX, 0.0, frontLegZ, true);
  const frontRightLeg = buildLeg(bodyPivot, -frontLegX, 0.0, frontLegZ, true);

  // Rear legs attach directly to rearAnchor (stay planted on y = 0 during rearing!)
  const rearLeftLeg = buildLeg(rearAnchor, rearLegX, 0.0, 0.0, false);
  const rearRightLeg = buildLeg(rearAnchor, -rearLegX, 0.0, 0.0, false);

  // Softly sculpted arched neck blending cleanly from hump/chest into head
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, torsoOffsetY + 0.135, torsoLen + 0.125);
  bodyPivot.add(neckPivot);

  const neckBase = shadowify(
    new THREE.Mesh(new THREE.SphereGeometry(0.215 * shoulderWidth * 0.9, 14, 12), maneMat),
  );
  neckBase.scale.set(0.95, 1.05, 1.08);
  neckBase.position.set(0, 0.03, 0.015);
  neckPivot.add(neckBase);

  const neck = shadowify(
    new THREE.Mesh(
      new THREE.CylinderGeometry(0.138 * (isKid ? 1.15 : 1.0), 0.21 * shoulderWidth * 0.88, 0.44, 14),
      maneMat,
    ),
  );
  neck.position.set(0, 0.175, 0.125);
  neck.rotation.x = 0.54;
  neck.scale.set(0.94, 1.0, 1.06);
  neckPivot.add(neck);

  // Rounded shaggy dorsal neck mane cushions (replacing boxy crest)
  for (let i = 0; i < 3; i++) {
    const t = i / 2;
    const tuft = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.088 - t * 0.015, 10, 8), maneMat));
    tuft.scale.set(0.76, 1.25, 1.15);
    tuft.position.set(0, 0.16 + t * 0.145, -0.02 + t * 0.135);
    neckPivot.add(tuft);
  }

  // Soft lower throat fleece ruff
  const throatRuff = shadowify(
    new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.2, 8, 12), maneMat),
  );
  throatRuff.rotation.x = 0.65;
  throatRuff.scale.set(0.92 * shoulderWidth, 1.0, isMale ? 1.16 : 0.92);
  throatRuff.position.set(0, 0.09, 0.185);
  neckPivot.add(throatRuff);

  // Head Pivot (exposed on GoatRig)
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.34, 0.235);
  headPivot.scale.setScalar(headScale);
  neckPivot.add(headPivot);

  // Sculpted cranium
  const cranium = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.162, 18, 14), headWoolMat));
  cranium.scale.set(0.88, 0.96, 1.14);
  cranium.position.set(0, 0.048, 0.032);
  headPivot.add(cranium);

  // Cheekbone contours giving natural angular goat face definition
  for (const side of [-1, 1] as const) {
    const cheek = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.088, 12, 10), woolCreamMat));
    cheek.scale.set(0.78, 0.85, 1.22);
    cheek.position.set(side * 0.086, -0.015, 0.105);
    cheek.rotation.y = side * 0.22;
    headPivot.add(cheek);

    // Subtle brow ridge above each eye
    const brow = shadowify(new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.045, 5, 8), browMat));
    brow.rotation.z = Math.PI * 0.5;
    brow.rotation.y = side * 0.72;
    brow.position.set(side * 0.118, 0.096, 0.118);
    headPivot.add(brow);
  }

  // Fluffy forehead poll tuft
  const poll = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.112, 14, 10), maneMat));
  poll.scale.set(1.08, 0.68, 0.96);
  poll.position.set(0, 0.15, 0.042);
  headPivot.add(poll);

  // Sculpted tapered snout bridge
  const snoutBridge = shadowify(
    new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.12, 0.29, 14), woolCreamMat),
  );
  snoutBridge.rotation.x = Math.PI * 0.5 + 0.19;
  snoutBridge.scale.set(0.92, 1.0, 0.86);
  snoutBridge.position.set(0, -0.022, 0.188);
  headPivot.add(snoutBridge);

  // Subtle darker muzzle shading collar & soft muzzle pad
  const muzzleShade = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.094, 14, 10), browMat));
  muzzleShade.scale.set(0.96, 0.82, 0.92);
  muzzleShade.position.set(0, -0.048, 0.285);
  headPivot.add(muzzleShade);

  const muzzle = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.088, 14, 12), snoutMat));
  muzzle.scale.set(0.96, 0.78, 0.84);
  muzzle.position.set(0, -0.056, 0.314);
  headPivot.add(muzzle);

  // Subtle nose bridge crest & dark nostrils
  const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 8), noseMat);
  noseTip.scale.set(1.25, 0.58, 0.78);
  noseTip.position.set(0, -0.028, 0.372);
  headPivot.add(noseTip);

  const nostrilGeo = new THREE.SphereGeometry(0.017, 8, 8);
  const nostrilL = new THREE.Mesh(nostrilGeo, noseMat);
  nostrilL.position.set(0.04, -0.04, 0.382);
  nostrilL.scale.set(0.85, 1.15, 0.58);
  nostrilL.rotation.z = -0.35;
  headPivot.add(nostrilL);

  const nostrilR = nostrilL.clone();
  nostrilR.position.x = -0.04;
  nostrilR.rotation.z = 0.35;
  headPivot.add(nostrilR);

  // Lower jaw / chin
  const chin = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 9), woolCreamMat));
  chin.scale.set(0.9, 0.62, 1.24);
  chin.position.set(0, -0.104, 0.25);
  headPivot.add(chin);

  // Soft sculpted rounded goatee beard (NO sharp cone spikes!)
  if (isMale || isFemale) {
    const beardPivot = new THREE.Group();
    beardPivot.position.set(0, -0.12, 0.252);
    headPivot.add(beardPivot);

    const beardCore = shadowify(
      new THREE.Mesh(
        new THREE.CapsuleGeometry(isMale ? 0.044 : 0.028, isMale ? 0.14 : 0.06, 8, 12),
        maneMat,
      ),
    );
    beardCore.position.set(0, isMale ? -0.088 : -0.044, 0.012);
    beardCore.rotation.x = 0.18;
    beardCore.scale.set(isMale ? 1.12 : 0.92, 1.0, 0.78);
    beardPivot.add(beardCore);

    if (isMale) {
      for (const side of [-1, 1] as const) {
        const lock = shadowify(
          new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.095, 6, 10), woolCreamMat),
        );
        lock.position.set(side * 0.032, -0.062, -0.008);
        lock.rotation.set(0.14, 0, side * 0.18);
        lock.scale.set(0.85, 1.0, 0.72);
        beardPivot.add(lock);
      }
      const beardTip = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 8), maneMat));
      beardTip.scale.set(0.88, 1.38, 0.72);
      beardTip.position.set(0, -0.168, 0.024);
      beardPivot.add(beardTip);
    }
  }

  // Animated pink tongue tucked inside the snout
  const tonguePivot = new THREE.Group();
  tonguePivot.position.set(0, -0.086, 0.296);
  tonguePivot.visible = false;
  headPivot.add(tonguePivot);

  const tongueBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.026, 0.115, 6, 10), tongueMat);
  tongueBody.rotation.x = Math.PI * 0.5 + 0.35;
  tongueBody.scale.set(1.1, 1.0, 0.45);
  tongueBody.position.set(0, -0.024, 0.084);
  tonguePivot.add(tongueBody);

  const tongueTip = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), tongueMat);
  tongueTip.scale.set(1.05, 0.45, 1.15);
  tongueTip.position.set(0, -0.052, 0.148);
  tonguePivot.add(tongueTip);

  // Expressive eyes with classic horizontal rectangular goat pupils + catchlights
  const buildEye = (side: 1 | -1) => {
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(side * 0.128, 0.058, 0.112);
    eyeGroup.rotation.y = side * 0.78;
    headPivot.add(eyeGroup);

    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 10), eyeWhiteMat);
    sclera.scale.set(0.84, 0.9, 1.0);
    eyeGroup.add(sclera);

    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.031, 12, 10), eyeIrisMat);
    iris.position.set(0, 0, 0.016);
    iris.scale.set(0.85, 0.86, 0.65);
    eyeGroup.add(iris);

    // Classic horizontal rectangular goat pupil!
    const pupil = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.013, 0.014), pupilMat);
    pupil.position.set(0, 0, 0.034);
    eyeGroup.add(pupil);

    // Bright catchlight dot
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 8), shineMat);
    shine.position.set(side * -0.01, 0.013, 0.039);
    eyeGroup.add(shine);
  };
  buildEye(1);
  buildEye(-1);

  // Natural drooping-forward sculpted leaf-shaped ears
  const leafEarGeo = createLeafEarGeometry();
  const buildEar = (side: 1 | -1): THREE.Group => {
    const earPivot = new THREE.Group();
    earPivot.position.set(side * 0.116, 0.108, -0.004);
    earPivot.scale.setScalar(earScale);
    headPivot.add(earPivot);

    const outer = shadowify(new THREE.Mesh(leafEarGeo, earOuterMat));
    outer.position.set(side * 0.012, 0.006, 0.002);
    outer.rotation.z = side * -1.36;
    outer.rotation.x = 0.24;
    outer.rotation.y = side * 0.22;
    earPivot.add(outer);

    const inner = new THREE.Mesh(leafEarGeo, innerEarMat);
    inner.scale.set(0.68, 0.78, 0.62);
    inner.position.set(side * 0.024, 0.002, 0.018);
    inner.rotation.z = side * -1.36;
    inner.rotation.x = 0.24;
    inner.rotation.y = side * 0.22;
    earPivot.add(inner);

    return earPivot;
  };
  const earLeft = buildEar(1);
  const earRight = buildEar(-1);

  // Swept-back curved ridged weathered horns
  const buildHorn = (side: 1 | -1) => {
    if (isKid) {
      // Cute tiny rounded horn stubs with weathered keratin texture
      const stubCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.056, 0.156, 0.012),
        new THREE.Vector3(side * 0.068, 0.198, -0.008),
        new THREE.Vector3(side * 0.075, 0.226, -0.032),
      ]);
      const stubGeo = new THREE.TubeGeometry(stubCurve, 8, 0.023, 8, false);
      const posAttr = stubGeo.attributes.position as THREE.BufferAttribute;
      const center = new THREE.Vector3();
      const vert = new THREE.Vector3();
      for (let i = 0; i <= 8; i++) {
        const t = Math.max(0, Math.min(1, i / 8));
        stubCurve.getPointAt(t, center);
        const s = Math.max(0.32, 1.0 - 0.66 * Math.pow(t, 1.1));
        for (let j = 0; j < 9; j++) {
          const idx = i * 9 + j;
          vert.fromBufferAttribute(posAttr, idx).sub(center).multiplyScalar(s).add(center);
          posAttr.setXYZ(idx, vert.x, vert.y, vert.z);
        }
      }
      stubGeo.computeVertexNormals();
      stubGeo.computeBoundingSphere();
      headPivot.add(shadowify(new THREE.Mesh(stubGeo, hornMat)));
      return;
    }

    const curve = isMale
      ? new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * 0.064, 0.16, 0.006),
          new THREE.Vector3(side * 0.104, 0.295, -0.075),
          new THREE.Vector3(side * 0.146, 0.378, -0.235),
          new THREE.Vector3(side * 0.186, 0.355, -0.398),
          new THREE.Vector3(side * 0.214, 0.275, -0.502),
        ])
      : new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * 0.056, 0.156, 0.004),
          new THREE.Vector3(side * 0.08, 0.258, -0.068),
          new THREE.Vector3(side * 0.104, 0.298, -0.188),
          new THREE.Vector3(side * 0.122, 0.268, -0.29),
        ]);

    const baseRadius = isMale ? 0.043 : 0.025;
    const tubularSegs = isMale ? 26 : 18;
    const radialSegs = 10;
    const tubeGeo = new THREE.TubeGeometry(curve, tubularSegs, baseRadius, radialSegs, false);

    // Taper horn smoothly toward the tip + sculpted keratin growth rings
    const posAttr = tubeGeo.attributes.position as THREE.BufferAttribute;
    const ringVerts = radialSegs + 1;
    const center = new THREE.Vector3();
    const vert = new THREE.Vector3();

    for (let i = 0; i <= tubularSegs; i++) {
      const t = Math.max(0, Math.min(1, i / tubularSegs));
      curve.getPointAt(t, center);
      const taper = 1.0 - 0.8 * Math.pow(t, 1.12);
      const ridgeFade = 1.0 - 0.6 * t;
      const ridge =
        1.0 + (isMale ? 0.14 : 0.07) * ridgeFade * Math.sin(t * Math.PI * (isMale ? 16 : 10));
      const scale = Math.max(0.14, taper * ridge);

      for (let j = 0; j < ringVerts; j++) {
        const idx = i * ringVerts + j;
        vert.fromBufferAttribute(posAttr, idx).sub(center);
        // Slightly oval cross-section (authentic laterally compressed mountain goat horn)
        vert.x *= 0.86 * scale;
        vert.y *= 1.08 * scale;
        vert.z *= scale;
        vert.add(center);
        posAttr.setXYZ(idx, vert.x, vert.y, vert.z);
      }
    }
    tubeGeo.computeVertexNormals();
    tubeGeo.computeBoundingSphere();

    const hornMesh = shadowify(new THREE.Mesh(tubeGeo, hornMat));
    headPivot.add(hornMesh);

    // Bold weathered keratin collar rings on male Billy horns
    if (isMale) {
      const ridgeCount = 7;
      for (let r = 0; r < ridgeCount; r++) {
        const t = 0.07 + r * 0.1;
        const pt = curve.getPointAt(t);
        const tangent = curve.getTangentAt(t);
        if (tangent.lengthSq() > 1e-8) {
          tangent.normalize();
        } else {
          tangent.set(0, 0, 1);
        }
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(baseRadius * (1.0 - 0.66 * t) * 1.0, 0.0075, 6, 12),
          hornRidgeMat,
        );
        ring.scale.set(0.88, 1.06, 1.0);
        ring.position.copy(pt);
        ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
        headPivot.add(ring);
      }
    }
  };
  buildHorn(1);
  buildHorn(-1);

  // Orbiting 3D gold dizzy stars ring above the head/horns (visible during 'mesmerized' pose)
  const dizzyRingGroup = new THREE.Group();
  dizzyRingGroup.position.set(0, torsoOffsetY + 0.82, torsoLen + 0.34);
  dizzyRingGroup.rotation.x = 0.22;
  dizzyRingGroup.visible = false;
  bodyPivot.add(dizzyRingGroup);

  const starShape = new THREE.Shape();
  const starPoints = 5;
  const outerR = 0.095;
  const innerR = 0.042;
  for (let i = 0; i < starPoints * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i / (starPoints * 2)) * Math.PI * 2 - Math.PI * 0.5;
    if (i === 0) starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  starShape.closePath();
  const starGeo = new THREE.ExtrudeGeometry(starShape, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 2,
  });
  starGeo.center();

  const dizzyStarMat = new THREE.MeshStandardMaterial({
    color: 0xffd84a,
    emissive: 0xffb300,
    emissiveIntensity: 0.85,
    roughness: 0.25,
    metalness: 0.35,
  });

  const dizzyStars: THREE.Mesh[] = [];
  const starOrbitRadius = 0.34;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const star = new THREE.Mesh(starGeo, dizzyStarMat);
    star.position.set(Math.cos(a) * starOrbitRadius, 0, Math.sin(a) * starOrbitRadius);
    dizzyRingGroup.add(star);
    dizzyStars.push(star);
  }

  // Animation state
  let animTime = Math.random() * 10;
  let gaitPhase = Math.random() * Math.PI * 2;
  let manualTongue = 0;
  let currentTongue = 0;
  let flashActive = false;

  const damp = (cur: number, target: number, rate: number, dt: number): number =>
    cur + (target - cur) * (1 - Math.exp(-rate * dt));

  const applyTongue = (amount: number, wag: number) => {
    const clamped = Math.max(0, Math.min(1, amount));
    if (clamped <= 0.02) {
      tonguePivot.visible = false;
      return;
    }
    tonguePivot.visible = true;
    tonguePivot.scale.set(0.75 + 0.25 * clamped, 1.0, 0.25 + 1.05 * clamped);
    tonguePivot.rotation.set(0.18 * clamped + Math.sin(wag * 1.7) * 0.08, Math.sin(wag) * 0.34, 0);
  };

  const setTongueOut = (amount: number) => {
    manualTongue = Math.max(0, Math.min(1, amount));
    currentTongue = manualTongue;
    applyTongue(manualTongue, animTime * 12);
  };

  const setHitFlash = (active: boolean) => {
    if (flashActive === active) return;
    flashActive = active;
    for (const entry of flashEntries) {
      if (active) {
        entry.material.emissive.setHex(0xff2b2b);
        entry.material.emissiveIntensity = 0.65;
      } else {
        entry.material.emissive.setHex(entry.baseHex);
        entry.material.emissiveIntensity = entry.baseIntensity;
      }
    }
  };

  const updateAnimation = (
    pose: GoatPose,
    dt: number,
    speedRatio: number,
    phase?: number,
  ) => {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    animTime += safeDt;

    const p = phase ?? animTime;
    const spd = Math.max(0, Math.min(1.8, speedRatio));

    // Default neutral targets
    let rearY = HIP_Y;
    let bodyRotX = 0;
    let bodyRotZ = 0;
    let bodyRotY = 0;
    let neckRotX = 0;
    let neckRotY = 0;
    let headRotX = 0;
    let headRotY = 0;
    let headRotZ = 0;
    let tailRotX = 0;
    let tailRotZ = Math.sin(animTime * 2.8) * 0.14;
    let earTwitchL = Math.sin(animTime * 1.9) > 0.96 ? 0.25 : 0;
    let earTwitchR = Math.sin(animTime * 2.3 + 1.4) > 0.97 ? -0.25 : 0;

    let flU = 0, flL = 0;
    let frU = 0, frL = 0;
    let rlU = 0, rlL = 0, rlZ = 0;
    let rrU = 0, rrL = 0, rrZ = 0;

    let showDizzy = false;
    let targetTongue = manualTongue;
    let tongueWag = animTime * 12;

    switch (pose) {
      case 'idle': {
        const breath = Math.sin(animTime * 2.1);
        rearY = HIP_Y + breath * 0.012;
        neckRotX = Math.sin(animTime * 1.4) * 0.04;
        headRotY = Math.sin(animTime * 0.7) * 0.14;
        headRotX = Math.sin(animTime * 1.1) * 0.035;
        tailRotZ = Math.sin(animTime * 3.4) * 0.22;
        break;
      }

      case 'walk': {
        gaitPhase += safeDt * (6.2 + spd * 4.5);
        const s = Math.sin(gaitPhase);
        const c = Math.cos(gaitPhase);
        const amp = 0.42 + spd * 0.14;

        rearY = HIP_Y + Math.abs(s) * 0.035;
        bodyRotX = Math.sin(gaitPhase * 2) * 0.025;
        bodyRotZ = c * 0.025;
        neckRotX = 0.06 + Math.sin(gaitPhase * 2) * 0.04;
        headRotX = -0.04;
        tailRotZ = s * 0.28;

        // Diagonal trot gait
        flU = -s * amp;
        flL = Math.max(0, c) * 0.48;
        rrU = -s * amp * 0.92;
        rrL = Math.max(0, c) * 0.42;

        frU = s * amp;
        frL = Math.max(0, -c) * 0.48;
        rlU = s * amp * 0.92;
        rlL = Math.max(0, -c) * 0.42;
        break;
      }

      case 'run': {
        gaitPhase += safeDt * (10.5 + spd * 4.5);
        const s = Math.sin(gaitPhase);
        const c = Math.cos(gaitPhase);
        const bound = Math.sin(gaitPhase + 0.65);

        // Energetic bounding mountain-goat gallop
        rearY = HIP_Y + Math.max(0, s) * 0.095 + (isKid ? Math.max(0, s) * 0.05 : 0);
        bodyRotX = -c * 0.16;
        bodyRotZ = Math.sin(gaitPhase * 0.5) * 0.035;
        neckRotX = 0.2 + c * 0.1;
        headRotX = -0.14;
        tailRotX = 0.25 + s * 0.22;
        tailRotZ = c * 0.35;
        earTwitchL = 0.12 + c * 0.08;
        earTwitchR = -0.12 - c * 0.08;

        flU = -s * 0.72 - 0.1;
        flL = Math.max(0, c) * 0.95;
        frU = -bound * 0.72 - 0.1;
        frL = Math.max(0, Math.cos(gaitPhase + 0.65)) * 0.95;

        rlU = s * 0.78 + 0.12;
        rlL = Math.max(0, -c) * 0.88;
        rrU = bound * 0.78 + 0.12;
        rrL = Math.max(0, -Math.cos(gaitPhase + 0.65)) * 0.88;
        break;
      }

      case 'jump': {
        rearY = HIP_Y + 0.04;
        bodyRotX = -0.18;
        neckRotX = -0.06;
        headRotX = 0.1;
        tailRotX = 0.35;
        // Front legs tucked up gracefully, rear legs extended back
        flU = -0.68;
        flL = 1.12;
        frU = -0.68;
        frL = 1.12;
        rlU = 0.72;
        rlL = 0.42;
        rrU = 0.72;
        rrL = 0.42;
        break;
      }

      case 'eat': {
        const munch = Math.sin(animTime * 11.5);
        bodyRotX = 0.11;
        rearY = HIP_Y - 0.025;
        neckRotX = 0.92 + Math.sin(animTime * 3.8) * 0.05;
        headRotX = 0.26 + munch * 0.09;
        headRotY = Math.sin(animTime * 2.5) * 0.12;
        tailRotZ = Math.sin(animTime * 6.5) * 0.28;
        // Slight grazing front stance
        flU = -0.18;
        flL = 0.14;
        frU = 0.08;
        frL = 0.08;
        rlU = 0.08;
        rrU = -0.06;
        break;
      }

      case 'lick': {
        const lickWave = Math.sin(animTime * 10.5);
        const lickSlow = Math.sin(animTime * 4.2);
        bodyRotX = 0.06;
        rearY = HIP_Y - 0.01;
        neckRotX = 0.56 + lickSlow * 0.06;
        neckRotY = Math.sin(animTime * 2.2) * 0.1;
        headRotX = 0.18 + lickWave * 0.11;
        headRotZ = 0.34 + lickSlow * 0.1; // tilted cheekily to side
        headRotY = lickSlow * 0.15;
        tailRotZ = Math.sin(animTime * 9.0) * 0.36;
        earTwitchL = 0.15 + lickWave * 0.08;
        earTwitchR = -0.1 + lickWave * 0.05;
        flU = -0.12;
        flL = 0.18;
        frU = 0.05;
        frL = 0.1;
        targetTongue = Math.max(manualTongue, 0.72 + 0.28 * Math.max(0, lickWave));
        tongueWag = animTime * 16;
        break;
      }

      case 'drink': {
        const sipWave = Math.sin(animTime * 9.5);
        bodyRotX = 0.14;
        rearY = HIP_Y - 0.04;
        neckRotX = 0.96 + Math.sin(animTime * 4.0) * 0.04;
        headRotX = 0.24 + sipWave * 0.08;
        tailRotZ = Math.sin(animTime * 6.5) * 0.26;
        // Gentle splayed front stance
        flU = -0.22;
        flL = 0.14;
        frU = -0.18;
        frL = 0.12;
        targetTongue = Math.max(manualTongue, 0.35 + 0.3 * Math.max(0, sipWave));
        tongueWag = animTime * 9.5;
        break;
      }

      case 'headbutt_windup': {
        // Rear front hooves slightly and cock head back dramatically
        bodyRotX = -0.26;
        rearY = HIP_Y - 0.03;
        neckRotX = -0.22;
        headRotX = -0.34; // nose lifted cocking horns back
        tailRotX = 0.4;
        flU = -0.52;
        flL = 0.92;
        frU = -0.45;
        frL = 0.86;
        rlU = 0.18;
        rlL = 0.22;
        rrU = 0.18;
        rrL = 0.22;
        break;
      }

      case 'headbutt_charge': {
        gaitPhase += safeDt * 18.0;
        const s = Math.sin(gaitPhase);
        const c = Math.cos(gaitPhase);
        bodyRotX = 0.14;
        rearY = HIP_Y + Math.abs(s) * 0.05;
        neckRotX = 0.58;
        headRotX = 0.55; // forehead & horns aimed straight forward!
        tailRotX = 0.45;
        earTwitchL = -0.28;
        earTwitchR = 0.28;

        flU = -s * 0.85;
        flL = Math.max(0, c) * 1.05;
        frU = s * 0.85;
        frL = Math.max(0, -c) * 1.05;
        rlU = s * 0.82;
        rlL = Math.max(0, -c) * 0.85;
        rrU = -s * 0.82;
        rrL = Math.max(0, c) * 0.85;
        break;
      }

      case 'headbutt_recoil': {
        const shake = Math.sin(animTime * 28.0);
        bodyRotX = -0.22;
        bodyRotZ = shake * 0.06;
        rearY = HIP_Y - 0.02;
        neckRotX = -0.18;
        headRotX = -0.16;
        headRotY = shake * 0.26;
        headRotZ = shake * 0.14;
        flU = -0.25;
        flL = 0.42;
        frU = -0.18;
        frL = 0.35;
        rlU = 0.22;
        rlL = 0.28;
        rrU = 0.22;
        rrL = 0.28;
        break;
      }

      case 'kiss': {
        const nuzzle = Math.sin(p * 5.2);
        const earWiggle = Math.sin(p * 11.0) * 0.18;
        bodyRotX = 0.06;
        rearY = HIP_Y + Math.sin(p * 2.6) * 0.015;
        neckRotX = 0.34 + nuzzle * 0.05;
        headRotX = -0.12 + nuzzle * 0.08; // gentle forward snout-to-snout lean
        headRotY = Math.sin(p * 3.1) * 0.16;
        headRotZ = Math.sin(p * 2.3) * 0.14;
        tailRotZ = Math.sin(p * 10.5) * 0.38;
        earTwitchL = 0.18 + earWiggle;
        earTwitchR = -0.18 - earWiggle;
        flU = -0.14;
        frU = -0.1;
        break;
      }

      case 'hump': {
        // Front torso lifted ~38° (-0.66 rad) with cute rhythmic gentle bounce!
        const bounce = Math.sin(p * 8.5);
        bodyRotX = -0.66 + bounce * 0.075;
        rearY = HIP_Y - 0.04 + Math.max(0, bounce) * 0.045;
        neckRotX = 0.42 - bounce * 0.05;
        headRotX = 0.22;
        headRotY = Math.sin(p * 3.2) * 0.1;
        tailRotX = 0.38;
        tailRotZ = Math.sin(p * 13.0) * 0.35;
        earTwitchL = 0.16 + bounce * 0.1;
        earTwitchR = -0.16 - bounce * 0.1;

        // Front legs tucked gracefully up off the ground
        flU = 0.32 + bounce * 0.12;
        flL = 1.25;
        frU = 0.32 - bounce * 0.1;
        frL = 1.25;

        // Rear legs braced firmly on the ground with subtle knee flex
        rlU = -0.12;
        rlL = 0.22;
        rrU = -0.12;
        rrL = 0.22;
        break;
      }

      case 'hurt': {
        const flinch = Math.sin(animTime * 34.0);
        bodyRotX = -0.2;
        bodyRotZ = flinch * 0.12;
        bodyRotY = flinch * 0.06;
        rearY = HIP_Y - 0.06;
        neckRotX = -0.28;
        headRotX = -0.18;
        headRotZ = flinch * 0.22;
        tailRotX = -0.35;
        earTwitchL = -0.35;
        earTwitchR = 0.35;
        flU = -0.35;
        flL = 0.65;
        frU = -0.35;
        frL = 0.65;
        rlU = 0.25;
        rlL = 0.38;
        rrU = 0.25;
        rrL = 0.38;
        break;
      }

      case 'mesmerized': {
        showDizzy = true;
        const wobble = Math.sin(animTime * 4.4);
        const wobbleSlow = Math.sin(animTime * 2.2);
        rearY = HIP_Y - 0.02 + Math.sin(animTime * 3.1) * 0.014;
        bodyRotZ = wobble * 0.28 * spd;
        bodyRotX = -0.05 + wobbleSlow * 0.04 * spd;
        neckRotX = -0.58;
        neckRotY = Math.sin(p) * 0.45;
        headRotX = -0.52;
        headRotY = Math.sin(p) * 0.55;
        headRotZ = Math.cos(p) * 0.24 * (0.4 + 0.6 * spd);
        tailRotZ = Math.sin(animTime * 3.2) * 0.12;
        earTwitchL = 0.12 + wobble * 0.1;
        earTwitchR = -0.12 - wobble * 0.1;
        // Slight unsteady leg wobble
        const legShake = Math.sin(animTime * 6.8) * 0.07 * (0.3 + 0.7 * spd);
        flU = legShake;
        flL = 0.08 + Math.max(0, -legShake);
        frU = -legShake;
        frL = 0.08 + Math.max(0, legShake);
        rlU = -legShake * 0.8;
        rlL = 0.1;
        rrU = legShake * 0.8;
        rrL = 0.1;
        break;
      }

      case 'fall': {
        const flail = animTime * 18.0;
        rearY = HIP_Y;
        bodyRotX = 0.28;
        bodyRotZ = Math.sin(animTime * 9.0) * 0.16;
        neckRotX = -0.26;
        headRotX = -0.18;
        headRotY = Math.sin(animTime * 12.0) * 0.18;
        tailRotX = 0.5;
        tailRotZ = Math.sin(animTime * 16.0) * 0.4;
        earTwitchL = -0.45;
        earTwitchR = 0.45;
        // Rapid panicked leg pedaling
        flU = Math.sin(flail) * 0.92;
        flL = 0.45 + Math.max(0, Math.cos(flail)) * 0.85;
        frU = Math.sin(flail + Math.PI * 0.85) * 0.92;
        frL = 0.45 + Math.max(0, Math.cos(flail + Math.PI * 0.85)) * 0.85;
        rlU = Math.sin(flail + Math.PI * 0.5) * 0.88;
        rlL = 0.4 + Math.max(0, Math.cos(flail + Math.PI * 0.5)) * 0.8;
        rrU = Math.sin(flail + Math.PI * 1.4) * 0.88;
        rrL = 0.4 + Math.max(0, Math.cos(flail + Math.PI * 1.4)) * 0.8;
        break;
      }

      case 'fallen': {
        const shudder = spd > 0 ? Math.sin(animTime * 22.0) * 0.035 * Math.min(1, spd) : 0;
        rearY = 0.36;
        bodyRotZ = 1.42 + shudder;
        bodyRotX = 0.08 + shudder * 0.5;
        neckRotX = 0.24;
        neckRotY = -0.22;
        headRotX = 0.14;
        headRotY = -0.18;
        headRotZ = -0.18 + shudder * 1.5;
        tailRotX = -0.2;
        tailRotZ = 0.15;
        earTwitchL = -0.35;
        earTwitchR = 0.2;
        // Front legs (attached to bodyPivot, already rolled 1.42) splayed limp
        flU = 0.42;
        flL = 0.52;
        frU = -0.26;
        frL = 0.38;
        // Rear legs (attached to rearAnchor) rolled onto same side so nothing clips below y = 0
        rlU = 0.32;
        rlL = 0.46;
        rlZ = 1.42;
        rrU = -0.22;
        rrL = 0.32;
        rrZ = 1.54;
        break;
      }
    }

    const rate =
      pose === 'hurt' || pose === 'headbutt_recoil' || pose === 'fall'
        ? 22
        : pose === 'run' || pose === 'headbutt_charge'
          ? 18
          : pose === 'fallen'
            ? 9
            : 13;

    dizzyRingGroup.visible = showDizzy;
    if (showDizzy) {
      const starScale = 0.35 + Math.min(1, spd) * 0.85;
      dizzyRingGroup.scale.setScalar(starScale);
      dizzyRingGroup.rotation.y += safeDt * (3.2 + Math.min(1, spd) * 4.8);
      for (let i = 0; i < dizzyStars.length; i++) {
        dizzyStars[i].rotation.y = animTime * 4.5 + i * 2.1;
        dizzyStars[i].position.y = Math.sin(animTime * 6.0 + i * 2.094) * 0.045;
      }
    }

    rearAnchor.position.y = damp(rearAnchor.position.y, rearY, rate, safeDt);
    bodyPivot.rotation.x = damp(bodyPivot.rotation.x, bodyRotX, rate, safeDt);
    bodyPivot.rotation.y = damp(bodyPivot.rotation.y, bodyRotY, rate, safeDt);
    bodyPivot.rotation.z = damp(bodyPivot.rotation.z, bodyRotZ, rate, safeDt);

    neckPivot.rotation.x = damp(neckPivot.rotation.x, neckRotX, rate, safeDt);
    neckPivot.rotation.y = damp(neckPivot.rotation.y, neckRotY, rate, safeDt);

    headPivot.rotation.x = damp(headPivot.rotation.x, headRotX, rate, safeDt);
    headPivot.rotation.y = damp(headPivot.rotation.y, headRotY, rate, safeDt);
    headPivot.rotation.z = damp(headPivot.rotation.z, headRotZ, rate, safeDt);

    tailPivot.rotation.x = damp(tailPivot.rotation.x, tailRotX, rate, safeDt);
    tailPivot.rotation.z = damp(tailPivot.rotation.z, tailRotZ, rate, safeDt);

    earLeft.rotation.z = damp(earLeft.rotation.z, earTwitchL, 18, safeDt);
    earRight.rotation.z = damp(earRight.rotation.z, earTwitchR, 18, safeDt);

    frontLeftLeg.upperPivot.rotation.x = damp(frontLeftLeg.upperPivot.rotation.x, flU, rate, safeDt);
    frontLeftLeg.lowerPivot.rotation.x = damp(frontLeftLeg.lowerPivot.rotation.x, flL, rate, safeDt);
    frontRightLeg.upperPivot.rotation.x = damp(frontRightLeg.upperPivot.rotation.x, frU, rate, safeDt);
    frontRightLeg.lowerPivot.rotation.x = damp(frontRightLeg.lowerPivot.rotation.x, frL, rate, safeDt);
    rearLeftLeg.upperPivot.rotation.x = damp(rearLeftLeg.upperPivot.rotation.x, rlU, rate, safeDt);
    rearLeftLeg.upperPivot.rotation.z = damp(rearLeftLeg.upperPivot.rotation.z, rlZ, rate, safeDt);
    rearLeftLeg.lowerPivot.rotation.x = damp(rearLeftLeg.lowerPivot.rotation.x, rlL, rate, safeDt);
    rearRightLeg.upperPivot.rotation.x = damp(rearRightLeg.upperPivot.rotation.x, rrU, rate, safeDt);
    rearRightLeg.upperPivot.rotation.z = damp(rearRightLeg.upperPivot.rotation.z, rrZ, rate, safeDt);
    rearRightLeg.lowerPivot.rotation.x = damp(rearRightLeg.lowerPivot.rotation.x, rrL, rate, safeDt);

    currentTongue = damp(currentTongue, targetTongue, 16, safeDt);
    applyTongue(currentTongue, tongueWag);
  };

  return {
    group: root,
    headPivot,
    updateAnimation,
    setTongueOut,
    setHitFlash,
  };
}
