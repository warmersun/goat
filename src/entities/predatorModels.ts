import * as THREE from 'three';
import type { PredatorKind } from '../types';

export interface PredatorRig {
  group: THREE.Group;
  updateAnimation(
    mode: 'patrol' | 'alert' | 'chase' | 'attack' | 'retreat',
    dt: number,
    speedRatio: number,
  ): void;
  setAlertSymbol(symbol: '?' | '!' | null): void;
}

interface LegRig {
  pivot: THREE.Group;
  lower?: THREE.Group;
  side: -1 | 1;
  front: boolean;
}

interface FurTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

interface FurRecipe {
  baseColors: [string, string, string];
  strokeLight: string;
  strokeMid: string;
  strokeDark: string;
  brindleColor?: string;
  brindleStrength?: number;
  strokeCount: number;
  strokeLen: [number, number];
  strokeWidth: [number, number];
  repeatX?: number;
  repeatY?: number;
  seed: number;
}

const furCache = new Map<string, FurTextureSet>();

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

function getFurTextures(key: string, recipe: FurRecipe): FurTextureSet {
  const existing = furCache.get(key);
  if (existing) return existing;

  const size = 256;
  const rng = mulberry32(recipe.seed);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && bCtx) {
    // Base vertical mottled tone gradient
    const grad = cCtx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, recipe.baseColors[0]);
    grad.addColorStop(0.5, recipe.baseColors[1]);
    grad.addColorStop(1, recipe.baseColors[2]);
    cCtx.fillStyle = grad;
    cCtx.fillRect(0, 0, size, size);

    bCtx.fillStyle = '#787878';
    bCtx.fillRect(0, 0, size, size);

    // Subtle soft undercoat mottling / brindle clouds
    for (let i = 0; i < 42; i++) {
      const mx = rng() * size;
      const my = rng() * size;
      const rx = 18 + rng() * 38;
      const ry = 10 + rng() * 22;
      const isBrindle = recipe.brindleColor && rng() < 0.48;
      const tone = isBrindle
        ? recipe.brindleColor!
        : rng() < 0.5
          ? recipe.strokeDark
          : recipe.strokeLight;
      const alpha = isBrindle ? (recipe.brindleStrength ?? 0.24) : 0.1;

      for (const ox of [-size, 0, size]) {
        cCtx.save();
        cCtx.globalAlpha = alpha;
        cCtx.fillStyle = tone;
        cCtx.beginPath();
        cCtx.ellipse(mx + ox, my, rx, ry, (rng() - 0.5) * 0.4, 0, Math.PI * 2);
        cCtx.fill();
        cCtx.restore();
      }
    }

    // Directional layered fur strokes with wraparound for seamless tiling
    cCtx.lineCap = 'round';
    bCtx.lineCap = 'round';

    for (let i = 0; i < recipe.strokeCount; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const len = recipe.strokeLen[0] + rng() * (recipe.strokeLen[1] - recipe.strokeLen[0]);
      const w = recipe.strokeWidth[0] + rng() * (recipe.strokeWidth[1] - recipe.strokeWidth[0]);
      const slant = (rng() - 0.5) * 0.34;
      const dx = Math.sin(slant) * len;
      const dy = Math.cos(slant) * len;

      const pick = rng();
      const strokeColor =
        pick < 0.3
          ? recipe.strokeDark
          : pick < 0.72
            ? recipe.strokeMid
            : recipe.strokeLight;
      const strokeAlpha = 0.24 + rng() * 0.42;
      const bumpShade = Math.floor(85 + rng() * 145);
      const bumpColor = `rgb(${bumpShade},${bumpShade},${bumpShade})`;

      for (const ox of x - len < 0 ? [0, size] : x + len > size ? [0, -size] : [0]) {
        for (const oy of y + dy > size ? [0, -size] : y + dy < 0 ? [0, size] : [0]) {
          cCtx.strokeStyle = strokeColor;
          cCtx.globalAlpha = strokeAlpha;
          cCtx.lineWidth = w;
          cCtx.beginPath();
          cCtx.moveTo(x + ox, y + oy);
          cCtx.quadraticCurveTo(
            x + ox + dx * 0.5 + (rng() - 0.5) * 2.5,
            y + oy + dy * 0.5,
            x + ox + dx,
            y + oy + dy,
          );
          cCtx.stroke();

          bCtx.strokeStyle = bumpColor;
          bCtx.globalAlpha = 0.38;
          bCtx.lineWidth = Math.max(0.9, w * 0.85);
          bCtx.beginPath();
          bCtx.moveTo(x + ox, y + oy);
          bCtx.lineTo(x + ox + dx, y + oy + dy);
          bCtx.stroke();
        }
      }
    }

    // Crisp fine highlight guard hairs
    cCtx.globalAlpha = 0.2;
    cCtx.strokeStyle = recipe.strokeLight;
    cCtx.lineWidth = 0.9;
    for (let i = 0; i < Math.floor(recipe.strokeCount * 0.22); i++) {
      const x = rng() * size;
      const y = rng() * size;
      const len = recipe.strokeLen[0] * 0.8 + rng() * (recipe.strokeLen[1] - recipe.strokeLen[0]) * 0.65;
      const dx = (rng() - 0.5) * 4;
      cCtx.beginPath();
      cCtx.moveTo(x, y);
      cCtx.lineTo(x + dx, y + len);
      cCtx.stroke();
    }
    cCtx.globalAlpha = 1;
    bCtx.globalAlpha = 1;
  }

  const rx = recipe.repeatX ?? 2;
  const ry = recipe.repeatY ?? 2;

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(rx, ry);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(rx, ry);
  bumpMap.needsUpdate = true;

  const set: FurTextureSet = { map, bumpMap };
  furCache.set(key, set);
  return set;
}

function makeFurMat(
  key: string,
  recipe: FurRecipe,
  roughness: number,
  bumpScale = 0.045,
): THREE.MeshStandardMaterial {
  const { map, bumpMap } = getFurTextures(key, recipe);
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    bumpMap,
    bumpScale,
    roughness,
    metalness: 0.01,
    flatShading: false,
  });
}

function makeSmoothMat(
  color: number,
  roughness = 0.55,
  metalness = 0.04,
  emissive = 0x000000,
  emissiveIntensity = 0,
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    emissive,
    emissiveIntensity,
    flatShading: false,
  });
}

let alertQuestionTex: THREE.CanvasTexture | null = null;
let alertExclaimTex: THREE.CanvasTexture | null = null;

function createAlertTexture(symbol: '?' | '!'): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    const isUrgent = symbol === '!';
    const bgColor = isUrgent ? 'rgba(215, 28, 36, 0.94)' : 'rgba(235, 165, 16, 0.94)';
    const borderColor = isUrgent ? '#ffe3e3' : '#fff7db';

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;

    ctx.beginPath();
    ctx.arc(size / 2, size / 2 - 8, 42, 0, Math.PI * 2);
    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = borderColor;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(size / 2 - 12, size / 2 + 29);
    ctx.lineTo(size / 2, size / 2 + 48);
    ctx.lineTo(size / 2 + 12, size / 2 + 29);
    ctx.closePath();
    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.restore();

    ctx.font = '900 62px "Segoe UI", system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(30, 12, 8, 0.65)';
    ctx.strokeText(symbol, size / 2, size / 2 - 5);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(symbol, size / 2, size / 2 - 5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function getAlertTexture(symbol: '?' | '!'): THREE.CanvasTexture {
  if (symbol === '?') {
    if (!alertQuestionTex) alertQuestionTex = createAlertTexture('?');
    return alertQuestionTex;
  }
  if (!alertExclaimTex) alertExclaimTex = createAlertTexture('!');
  return alertExclaimTex;
}

function shadow(mesh: THREE.Mesh): THREE.Mesh {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createAlertSprite(height: number, scale = 0.85): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: getAlertTexture('?'),
    transparent: true,
    depthTest: false,
    depthWrite: false,
    opacity: 0,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.position.set(0, height, 0);
  sprite.scale.set(scale, scale, 1);
  sprite.visible = false;
  sprite.renderOrder = 20;
  return sprite;
}

function buildWolf(): PredatorRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const furMain = makeFurMat(
    'wolf_main',
    {
      baseColors: ['#646d79', '#7d8590', '#5a616c'],
      strokeLight: '#cbd2da',
      strokeMid: '#77808b',
      strokeDark: '#363d47',
      brindleColor: '#2d333c',
      brindleStrength: 0.25,
      strokeCount: 2500,
      strokeLen: [9, 21],
      strokeWidth: [1.1, 2.5],
      repeatX: 2.2,
      repeatY: 1.8,
      seed: 1011,
    },
    0.9,
    0.048,
  );
  const furDark = makeFurMat(
    'wolf_dark',
    {
      baseColors: ['#2c323b', '#3e4550', '#2f353f'],
      strokeLight: '#8a929c',
      strokeMid: '#434b56',
      strokeDark: '#1b1f26',
      brindleColor: '#191d24',
      brindleStrength: 0.3,
      strokeCount: 2300,
      strokeLen: [10, 22],
      strokeWidth: [1.2, 2.7],
      repeatX: 2.0,
      repeatY: 1.6,
      seed: 1029,
    },
    0.92,
    0.055,
  );
  const furCream = makeFurMat(
    'wolf_cream',
    {
      baseColors: ['#d7d9dc', '#e3e2dd', '#c7cbd0'],
      strokeLight: '#f3f2ee',
      strokeMid: '#d0d3d7',
      strokeDark: '#9aa0a8',
      strokeCount: 2100,
      strokeLen: [8, 18],
      strokeWidth: [1.1, 2.4],
      repeatX: 2.0,
      repeatY: 1.6,
      seed: 1047,
    },
    0.88,
    0.038,
  );

  const noseMat = makeSmoothMat(0x16181c, 0.26, 0.1);
  const eyeMat = makeSmoothMat(0xffc83b, 0.16, 0.08, 0xff9a00, 0.85);
  const pupilMat = makeSmoothMat(0x111214, 0.2, 0.1);
  const innerEarMat = makeSmoothMat(0xab908c, 0.9, 0.0);
  const clawMat = makeSmoothMat(0x2d2e33, 0.55, 0.06);

  const hipY = 0.72;
  bodyGroup.position.y = hipY;

  // Deep sculpted ribcage & lean tucked wolf waist (+Z forward) — smooth ellipsoids so fur drapes naturally
  const chest = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.245, 16, 12), furMain));
  chest.scale.set(0.95, 1.04, 1.48);
  chest.position.set(0, 0.04, 0.22);
  bodyGroup.add(chest);

  const midRibs = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.222, 16, 12), furMain));
  midRibs.scale.set(0.94, 0.96, 1.38);
  midRibs.position.set(0, 0.04, -0.02);
  bodyGroup.add(midRibs);

  const breast = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 10), furCream));
  breast.scale.set(0.92, 1.02, 0.95);
  breast.position.set(0, -0.02, 0.42);
  bodyGroup.add(breast);

  const waist = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.195, 16, 12), furMain));
  waist.scale.set(0.94, 0.95, 1.55);
  waist.position.set(0, 0.055, -0.26);
  bodyGroup.add(waist);

  const rump = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.205, 14, 10), furMain));
  rump.scale.set(0.94, 0.98, 1.12);
  rump.position.set(0, 0.06, -0.44);
  bodyGroup.add(rump);

  // Dark brindle dorsal mantle blended softly along shoulders & spine (no flat slab edge)
  const shoulderRuff = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.225, 14, 10), furDark));
  shoulderRuff.scale.set(0.98, 0.72, 1.12);
  shoulderRuff.position.set(0, 0.195, 0.3);
  bodyGroup.add(shoulderRuff);

  const mantleMid = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), furDark));
  mantleMid.scale.set(0.98, 0.62, 1.48);
  mantleMid.position.set(0, 0.195, 0.04);
  bodyGroup.add(mantleMid);

  const mantleRear = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.185, 14, 10), furDark));
  mantleRear.scale.set(0.95, 0.56, 1.32);
  mantleRear.position.set(0, 0.175, -0.24);
  bodyGroup.add(mantleRear);

  // Cream belly tuck
  const bellyFront = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.178, 14, 10), furCream));
  bellyFront.scale.set(0.94, 0.68, 1.45);
  bellyFront.position.set(0, -0.11, 0.14);
  bodyGroup.add(bellyFront);

  const bellyRear = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 10), furCream));
  bellyRear.scale.set(0.92, 0.64, 1.35);
  bellyRear.position.set(0, -0.075, -0.14);
  bodyGroup.add(bellyRear);

  // Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.21, 0.5);
  bodyGroup.add(headPivot);

  // Arched muscular neck with fluffy collar ruff
  const neck = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.19, 0.34, 12), furMain));
  neck.position.set(0, 0.06, 0.09);
  neck.rotation.x = 0.52;
  headPivot.add(neck);

  const neckRuff = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.215, 12, 10), furCream));
  neckRuff.scale.set(1.06, 0.88, 0.78);
  neckRuff.position.set(0, -0.02, 0.05);
  headPivot.add(neckRuff);

  // Tapered canine cranium
  const cranium = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.178, 14, 12), furMain));
  cranium.scale.set(1.02, 0.9, 1.18);
  cranium.position.set(0, 0.17, 0.25);
  headPivot.add(cranium);

  const crownCap = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.148, 12, 10), furDark));
  crownCap.scale.set(0.96, 0.62, 1.15);
  crownCap.position.set(0, 0.23, 0.22);
  headPivot.add(crownCap);

  // Fluffy swept-back cheek ruffs
  for (const side of [-1, 1] as const) {
    const cheek = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 8), furCream));
    cheek.scale.set(0.75, 0.92, 1.25);
    cheek.position.set(side * 0.145, 0.11, 0.21);
    cheek.rotation.y = side * 0.35;
    headPivot.add(cheek);
  }

  // Elongated tapered muzzle + lower jaw + wet dark nose
  const muzzleBridge = shadow(
    new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.115, 0.34, 10), furMain),
  );
  muzzleBridge.rotation.x = Math.PI / 2 + 0.08;
  muzzleBridge.scale.set(1.0, 1.0, 0.82);
  muzzleBridge.position.set(0, 0.135, 0.5);
  headPivot.add(muzzleBridge);

  const muzzleSide = shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.18, 5, 10), furCream));
  muzzleSide.rotation.x = Math.PI / 2;
  muzzleSide.scale.set(1.38, 1.0, 0.65);
  muzzleSide.position.set(0, 0.1, 0.48);
  headPivot.add(muzzleSide);

  const lowerJaw = shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.2, 5, 10), furCream));
  lowerJaw.rotation.x = Math.PI / 2 - 0.08;
  lowerJaw.scale.set(1.18, 1.0, 0.62);
  lowerJaw.position.set(0, 0.055, 0.47);
  headPivot.add(lowerJaw);

  const nose = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), noseMat));
  nose.scale.set(1.12, 0.82, 0.95);
  nose.position.set(0, 0.132, 0.675);
  headPivot.add(nose);

  // Glowing amber eyes with dark pupils
  const eyeGeo = new THREE.SphereGeometry(0.028, 10, 8);
  const pupilGeo = new THREE.SphereGeometry(0.015, 8, 6);
  const rimGeo = new THREE.SphereGeometry(0.034, 8, 6);
  for (const side of [-1, 1] as const) {
    const rim = new THREE.Mesh(rimGeo, noseMat);
    rim.scale.set(1.0, 0.78, 0.72);
    rim.position.set(side * 0.095, 0.215, 0.375);
    rim.rotation.y = side * 0.25;
    headPivot.add(rim);

    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(side * 0.1, 0.216, 0.39);
    headPivot.add(eye);

    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.position.set(side * 0.104, 0.216, 0.412);
    headPivot.add(pupil);

    // Pointed curved erect ears (outer dark + inner pink-taupe)
    const ear = shadow(new THREE.Mesh(new THREE.ConeGeometry(0.078, 0.235, 8), furDark));
    ear.scale.set(0.85, 1.0, 0.56);
    ear.position.set(side * 0.115, 0.365, 0.2);
    ear.rotation.set(0.2, -side * 0.22, -side * 0.16);
    headPivot.add(ear);

    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.046, 0.155, 8), innerEarMat);
    inner.scale.set(0.85, 1.0, 0.42);
    inner.position.set(side * 0.115, 0.348, 0.222);
    inner.rotation.set(0.2, -side * 0.22, -side * 0.16);
    headPivot.add(inner);
  }

  // Lush tapered 3-segment bushy curved wolf tail (-Z)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.11, -0.56);
  bodyGroup.add(tailPivot);

  const tailSeg1 = shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.22, 6, 10), furDark));
  tailSeg1.rotation.x = Math.PI / 2 - 0.52;
  tailSeg1.position.set(0, -0.07, -0.135);
  tailPivot.add(tailSeg1);

  const tailMidPivot = new THREE.Group();
  tailMidPivot.position.set(0, -0.16, -0.26);
  tailPivot.add(tailMidPivot);

  const tailSeg2 = shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.26, 6, 10), furMain));
  tailSeg2.rotation.x = Math.PI / 2 - 0.62;
  tailSeg2.position.set(0, -0.09, -0.125);
  tailMidPivot.add(tailSeg2);

  const tailTip = shadow(new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.24, 9), furCream));
  tailTip.rotation.x = -Math.PI / 2 - 0.55;
  tailTip.position.set(0, -0.23, -0.31);
  tailMidPivot.add(tailTip);

  // Articulated muscular legs — exact paw bottom at world y = 0.000
  // hipY = 0.72, pivot.y = -0.06, lower.y = -0.34 => paw bottom at lower-local y = -0.32
  const legs: LegRig[] = [];
  const legSpecs: Array<{ x: number; z: number; side: -1 | 1; front: boolean }> = [
    { x: 0.155, z: 0.36, side: 1, front: true },
    { x: -0.155, z: 0.36, side: -1, front: true },
    { x: 0.15, z: -0.37, side: 1, front: false },
    { x: -0.15, z: -0.37, side: -1, front: false },
  ];

  for (const spec of legSpecs) {
    const pivot = new THREE.Group();
    pivot.position.set(spec.x, -0.06, spec.z);
    bodyGroup.add(pivot);

    // Rounded shoulder / thigh muscle blend
    const muscle = shadow(
      new THREE.Mesh(
        new THREE.SphereGeometry(spec.front ? 0.105 : 0.125, 10, 8),
        spec.front ? furMain : furDark,
      ),
    );
    muscle.scale.set(0.76, 1.15, spec.front ? 1.0 : 1.18);
    muscle.position.set(0, -0.03, spec.front ? 0 : -0.02);
    pivot.add(muscle);

    const upper = shadow(
      new THREE.Mesh(
        new THREE.CylinderGeometry(spec.front ? 0.072 : 0.088, 0.056, 0.36, 10),
        spec.front ? furMain : furDark,
      ),
    );
    upper.position.y = -0.18;
    pivot.add(upper);

    const lower = new THREE.Group();
    lower.position.y = -0.34;
    pivot.add(lower);

    const joint = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.056, 8, 8), furMain));
    lower.add(joint);

    const shin = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.042, 0.3, 10), furCream));
    shin.position.y = -0.145;
    lower.add(shin);

    // Sculpted paw resting strictly at y = -0.320 (world y = 0.000)
    const pawHalfH = 0.082 * 0.5; // 0.041
    const paw = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.082, 10, 8), furDark));
    paw.scale.set(0.9, 0.5, 1.24);
    paw.position.set(0, -0.32 + pawHalfH, 0.042);
    lower.add(paw);

    for (let t = -1; t <= 1; t++) {
      const toeR = 0.024;
      const toe = new THREE.Mesh(new THREE.SphereGeometry(toeR, 7, 6), furDark);
      toe.scale.set(0.85, 0.72, 1.22);
      toe.position.set(t * 0.034, -0.32 + toeR * 0.72, 0.115 + (t === 0 ? 0.015 : 0));
      lower.add(toe);

      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.03, 5), clawMat);
      claw.rotation.x = Math.PI / 2 + 0.15;
      claw.position.set(t * 0.034, -0.31 + 0.005, 0.148 + (t === 0 ? 0.015 : 0));
      lower.add(claw);
    }

    legs.push({ pivot, lower, side: spec.side, front: spec.front });
  }

  const alertSprite = createAlertSprite(1.75, 0.85);
  root.add(alertSprite);

  let phase = Math.random() * Math.PI * 2;
  let currentSymbol: '?' | '!' | null = null;
  let bobTimer = 0;

  return {
    group: root,
    setAlertSymbol(symbol) {
      currentSymbol = symbol;
      if (!symbol) {
        alertSprite.visible = false;
        (alertSprite.material as THREE.SpriteMaterial).opacity = 0;
        return;
      }
      const mat = alertSprite.material as THREE.SpriteMaterial;
      mat.map = getAlertTexture(symbol);
      mat.needsUpdate = true;
      mat.opacity = 1;
      alertSprite.visible = true;
    },
    updateAnimation(mode, dt, speedRatio) {
      const clampedDt = Math.min(dt, 0.05);
      bobTimer += clampedDt;

      if (currentSymbol) {
        const pulse = currentSymbol === '!' ? 1 + Math.sin(bobTimer * 12) * 0.1 : 1;
        alertSprite.scale.set(0.85 * pulse, 0.85 * pulse, 1);
        alertSprite.position.y = 1.78 + Math.sin(bobTimer * 5) * 0.06;
      }

      if (mode === 'chase') {
        phase += clampedDt * (10 + speedRatio * 5);
        const bound = Math.sin(phase);
        bodyGroup.position.y = hipY + Math.max(0, Math.abs(bound)) * 0.14;
        bodyGroup.position.z = Math.cos(phase) * 0.05;
        bodyGroup.rotation.x = Math.cos(phase) * 0.18;
        headPivot.rotation.x = 0.2 + Math.sin(phase) * 0.08;
        headPivot.rotation.y = Math.sin(phase * 0.5) * 0.06;
        tailPivot.rotation.x = -0.35 + Math.cos(phase) * 0.15;
        tailPivot.rotation.y = Math.sin(phase) * 0.22;
        tailMidPivot.rotation.y = Math.sin(phase - 0.6) * 0.25;

        for (const leg of legs) {
          const swing = leg.front ? Math.sin(phase) * 0.85 : Math.sin(phase + Math.PI) * 0.85;
          leg.pivot.rotation.x = swing;
          if (leg.lower) leg.lower.rotation.x = Math.max(0, -swing * 0.65);
        }
      } else if (mode === 'attack') {
        phase += clampedDt * 18;
        const lunge = Math.sin(phase);
        bodyGroup.position.y = hipY + 0.16 + Math.max(0, lunge) * 0.22;
        bodyGroup.position.z = 0.28 + Math.max(0, lunge) * 0.18;
        bodyGroup.rotation.x = 0.28;
        headPivot.rotation.x = -0.18 + lunge * 0.28;
        headPivot.rotation.y = Math.sin(phase * 0.6) * 0.15;
        tailPivot.rotation.x = -0.45;
        tailPivot.rotation.y = Math.sin(phase) * 0.3;
        tailMidPivot.rotation.y = -Math.sin(phase) * 0.22;

        for (const leg of legs) {
          leg.pivot.rotation.x = leg.front ? -0.75 + lunge * 0.3 : 0.55;
          if (leg.lower) leg.lower.rotation.x = leg.front ? 0.5 : 0.2;
        }
      } else if (mode === 'alert') {
        phase += clampedDt * 4;
        bodyGroup.position.y = hipY - 0.1;
        bodyGroup.position.z = 0;
        bodyGroup.rotation.x = 0.06;
        headPivot.rotation.x = 0.14;
        headPivot.rotation.y = Math.sin(phase * 1.4) * 0.24;
        tailPivot.rotation.x = -0.1;
        tailPivot.rotation.y = Math.sin(phase * 2.5) * 0.18;
        tailMidPivot.rotation.y = Math.sin(phase * 2.5 - 0.6) * 0.16;

        for (const leg of legs) {
          leg.pivot.rotation.x = leg.front ? 0.18 : -0.16;
          if (leg.lower) leg.lower.rotation.x = 0.14;
        }
      } else {
        // patrol / retreat
        const freq = 5.5 + speedRatio * 3.5;
        phase += clampedDt * freq;
        const stride = Math.max(0.15, Math.min(1, speedRatio));
        bodyGroup.position.y = hipY + Math.abs(Math.sin(phase)) * 0.04 * stride;
        bodyGroup.position.z = 0;
        bodyGroup.rotation.x = 0;
        headPivot.rotation.x = 0.04 + Math.sin(phase * 0.5) * 0.06;
        headPivot.rotation.y = Math.sin(phase * 0.4) * 0.08;
        tailPivot.rotation.x = 0.05;
        tailPivot.rotation.y = Math.sin(phase) * 0.22;
        tailMidPivot.rotation.y = Math.sin(phase - 0.65) * 0.2;

        for (const leg of legs) {
          const offset = (leg.front ? 0 : Math.PI) + (leg.side === 1 ? 0 : Math.PI);
          const swing = Math.sin(phase + offset) * 0.52 * stride;
          leg.pivot.rotation.x = swing;
          if (leg.lower) leg.lower.rotation.x = Math.max(0, swing * 0.35);
        }
      }
    },
  };
}

function buildLion(): PredatorRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const tawny = makeFurMat(
    'lion_tawny',
    {
      baseColors: ['#b6874e', '#cca064', '#bc8e54'],
      strokeLight: '#e3c38f',
      strokeMid: '#c4965b',
      strokeDark: '#876034',
      brindleColor: '#7a552e',
      brindleStrength: 0.14,
      strokeCount: 2400,
      strokeLen: [6, 13],
      strokeWidth: [1.0, 2.0],
      repeatX: 2.2,
      repeatY: 1.8,
      seed: 2017,
    },
    0.86,
    0.032,
  );
  const tawnyDark = makeFurMat(
    'lion_dark',
    {
      baseColors: ['#8c6338', '#a17543', '#7f5830'],
      strokeLight: '#c99f68',
      strokeMid: '#946b3c',
      strokeDark: '#593b1f',
      strokeCount: 2100,
      strokeLen: [6, 13],
      strokeWidth: [1.0, 2.1],
      repeatX: 2.0,
      repeatY: 1.6,
      seed: 2033,
    },
    0.88,
    0.036,
  );
  const cream = makeFurMat(
    'lion_cream',
    {
      baseColors: ['#e2cfa9', '#eedec0', '#d8c298'],
      strokeLight: '#f8efdd',
      strokeMid: '#dfcca6',
      strokeDark: '#baa178',
      strokeCount: 1900,
      strokeLen: [5, 11],
      strokeWidth: [0.9, 1.9],
      repeatX: 2.0,
      repeatY: 1.5,
      seed: 2051,
    },
    0.87,
    0.028,
  );
  const darkMark = makeSmoothMat(0x2f2116, 0.78, 0.03);
  const noseMat = makeSmoothMat(0x2b1b15, 0.3, 0.08);
  const eyeMat = makeSmoothMat(0xdbf24c, 0.15, 0.08, 0x8bb812, 0.74);
  const pupilMat = makeSmoothMat(0x10120c, 0.18, 0.08);

  const hipY = 0.68;
  bodyGroup.position.y = hipY;

  // Sleek muscular crouched feline torso (+Z forward) — smooth ellipsoids so fur drapes naturally
  const shoulders = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.23, 16, 12), tawny));
  shoulders.scale.set(0.96, 0.94, 1.48);
  shoulders.position.set(0, 0.04, 0.26);
  bodyGroup.add(shoulders);

  const midTorso = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.215, 16, 12), tawny));
  midTorso.scale.set(0.94, 0.88, 1.56);
  midTorso.position.set(0, 0.035, 0.0);
  bodyGroup.add(midTorso);

  const spineFront = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.19, 14, 10), tawnyDark));
  spineFront.scale.set(0.92, 0.62, 1.38);
  spineFront.position.set(0, 0.145, 0.2);
  bodyGroup.add(spineFront);

  const spineBack = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.185, 14, 10), tawnyDark));
  spineBack.scale.set(0.9, 0.58, 1.42);
  spineBack.position.set(0, 0.135, -0.16);
  bodyGroup.add(spineBack);

  const hips = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), tawny));
  hips.scale.set(0.96, 0.92, 1.44);
  hips.position.set(0, 0.045, -0.32);
  bodyGroup.add(hips);

  const chestFront = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.215, 14, 10), cream));
  chestFront.scale.set(0.9, 0.95, 0.88);
  chestFront.position.set(0, -0.02, 0.46);
  bodyGroup.add(chestFront);

  const belly = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.18, 14, 10), cream));
  belly.scale.set(0.92, 0.64, 2.25);
  belly.position.set(0, -0.085, 0.0);
  bodyGroup.add(belly);

  // Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.16, 0.58);
  bodyGroup.add(headPivot);

  const neck = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.185, 0.28, 12), tawny));
  neck.position.set(0, 0.01, 0.06);
  neck.rotation.x = 0.35;
  headPivot.add(neck);

  // Broad rounded cougar cranium
  const cranium = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.195, 14, 12), tawny));
  cranium.scale.set(1.06, 0.86, 1.08);
  cranium.position.set(0, 0.09, 0.24);
  headPivot.add(cranium);

  const forehead = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10), tawnyDark));
  forehead.scale.set(0.96, 0.68, 0.92);
  forehead.position.set(0, 0.17, 0.26);
  headPivot.add(forehead);

  // Cream muzzle & plump feline whisker pads
  const muzzle = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.112, 12, 10), cream));
  muzzle.scale.set(1.05, 0.74, 0.98);
  muzzle.position.set(0, 0.035, 0.42);
  headPivot.add(muzzle);

  for (const side of [-1, 1] as const) {
    const pad = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), cream));
    pad.scale.set(1.05, 0.78, 0.95);
    pad.position.set(side * 0.056, 0.025, 0.465);
    headPivot.add(pad);

    // Subtle dark whisker-line accent at outer muzzle edge
    const lip = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.055, 4, 6), darkMark);
    lip.rotation.z = side * 0.95;
    lip.rotation.x = 0.25;
    lip.position.set(side * 0.088, 0.008, 0.45);
    headPivot.add(lip);
  }

  const chin = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.064, 10, 8), cream));
  chin.scale.set(1.12, 0.65, 0.9);
  chin.position.set(0, -0.022, 0.435);
  headPivot.add(chin);

  const nose = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), noseMat));
  nose.scale.set(1.22, 0.74, 0.85);
  nose.position.set(0, 0.065, 0.515);
  headPivot.add(nose);

  // Luminous golden-green eyes, dark tear-stripes, and rounded dark-backed ears
  const eyeGeo = new THREE.SphereGeometry(0.03, 10, 8);
  const pupilGeo = new THREE.SphereGeometry(0.016, 8, 6);
  const rimGeo = new THREE.SphereGeometry(0.036, 8, 6);
  for (const side of [-1, 1] as const) {
    const rim = new THREE.Mesh(rimGeo, darkMark);
    rim.scale.set(1.05, 0.76, 0.7);
    rim.position.set(side * 0.105, 0.132, 0.39);
    rim.rotation.y = side * 0.22;
    headPivot.add(rim);

    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(side * 0.11, 0.132, 0.405);
    headPivot.add(eye);

    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.position.set(side * 0.113, 0.132, 0.428);
    headPivot.add(pupil);

    // Classic cougar cheek tear-stripe
    const stripe = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.08, 4, 8), darkMark);
    stripe.rotation.set(0.35, side * 0.2, side * 0.35);
    stripe.position.set(side * 0.115, 0.072, 0.415);
    headPivot.add(stripe);

    // Rounded dark-backed cougar ears
    const ear = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.074, 10, 8), darkMark));
    ear.scale.set(0.92, 0.98, 0.48);
    ear.position.set(side * 0.15, 0.26, 0.18);
    ear.rotation.set(0.14, -side * 0.25, -side * 0.2);
    headPivot.add(ear);

    const earInner = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), cream);
    earInner.scale.set(0.86, 0.9, 0.36);
    earInner.position.set(side * 0.148, 0.256, 0.204);
    earInner.rotation.set(0.14, -side * 0.25, -side * 0.2);
    headPivot.add(earInner);
  }

  // Long sinuous S-curved tapered cougar tail with dark tip
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.1, -0.58);
  bodyGroup.add(tailPivot);

  const tailSeg1 = shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.36, 6, 10), tawny));
  tailSeg1.rotation.x = Math.PI / 2 - 0.43;
  tailSeg1.position.set(0, -0.085, -0.185);
  tailPivot.add(tailSeg1);

  const tailSeg2Pivot = new THREE.Group();
  tailSeg2Pivot.position.set(0, -0.17, -0.37);
  tailPivot.add(tailSeg2Pivot);

  const tailSeg2 = shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.049, 0.38, 6, 10), tawny));
  tailSeg2.rotation.x = Math.PI / 2 + 0.26;
  tailSeg2.position.set(0, 0.05, -0.19);
  tailSeg2Pivot.add(tailSeg2);

  const tailTip = shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.19, 6, 10), darkMark));
  tailTip.rotation.x = Math.PI / 2 + 0.68;
  tailTip.position.set(0, 0.16, -0.44);
  tailSeg2Pivot.add(tailTip);

  // Muscular crouched feline legs — exact paw bottom at world y = 0.000
  // hipY = 0.68, pivot.y = -0.04, lower.y = -0.32 => paw bottom at lower-local y = -0.32
  const legs: LegRig[] = [];
  const legSpecs: Array<{ x: number; z: number; side: -1 | 1; front: boolean }> = [
    { x: 0.17, z: 0.4, side: 1, front: true },
    { x: -0.17, z: 0.4, side: -1, front: true },
    { x: 0.17, z: -0.4, side: 1, front: false },
    { x: -0.17, z: -0.4, side: -1, front: false },
  ];

  for (const spec of legSpecs) {
    const pivot = new THREE.Group();
    pivot.position.set(spec.x, -0.04, spec.z);
    bodyGroup.add(pivot);

    const muscle = shadow(
      new THREE.Mesh(new THREE.SphereGeometry(spec.front ? 0.115 : 0.14, 12, 10), tawny),
    );
    muscle.scale.set(0.76, 1.15, spec.front ? 1.05 : 1.24);
    muscle.position.set(0, -0.03, spec.front ? 0.0 : -0.03);
    pivot.add(muscle);

    const upper = shadow(
      new THREE.Mesh(
        new THREE.CylinderGeometry(spec.front ? 0.088 : 0.1, 0.068, 0.34, 10),
        tawny,
      ),
    );
    upper.position.y = -0.17;
    pivot.add(upper);

    const lower = new THREE.Group();
    lower.position.y = -0.32;
    pivot.add(lower);

    const joint = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.066, 8, 8), tawnyDark));
    lower.add(joint);

    const shin = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.052, 0.28, 10), cream));
    shin.position.y = -0.14;
    lower.add(shin);

    // Large padded feline paw resting strictly at y = -0.320 (world y = 0.000)
    const pawHalfH = 0.098 * 0.48; // 0.04704
    const paw = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.098, 10, 8), tawnyDark));
    paw.scale.set(0.95, 0.48, 1.18);
    paw.position.set(0, -0.32 + pawHalfH, 0.042);
    lower.add(paw);

    for (let t = -1; t <= 1; t++) {
      const toeR = 0.03;
      const toe = new THREE.Mesh(new THREE.SphereGeometry(toeR, 8, 6), tawnyDark);
      toe.scale.set(0.9, 0.72, 1.12);
      toe.position.set(t * 0.042, -0.32 + toeR * 0.72, 0.125 + (t === 0 ? 0.015 : 0));
      lower.add(toe);
    }

    legs.push({ pivot, lower, side: spec.side, front: spec.front });
  }

  const alertSprite = createAlertSprite(1.62, 0.85);
  root.add(alertSprite);

  let phase = Math.random() * Math.PI * 2;
  let currentSymbol: '?' | '!' | null = null;
  let bobTimer = 0;

  return {
    group: root,
    setAlertSymbol(symbol) {
      currentSymbol = symbol;
      if (!symbol) {
        alertSprite.visible = false;
        (alertSprite.material as THREE.SpriteMaterial).opacity = 0;
        return;
      }
      const mat = alertSprite.material as THREE.SpriteMaterial;
      mat.map = getAlertTexture(symbol);
      mat.needsUpdate = true;
      mat.opacity = 1;
      alertSprite.visible = true;
    },
    updateAnimation(mode, dt, speedRatio) {
      const clampedDt = Math.min(dt, 0.05);
      bobTimer += clampedDt;

      if (currentSymbol) {
        const pulse = currentSymbol === '!' ? 1 + Math.sin(bobTimer * 13) * 0.1 : 1;
        alertSprite.scale.set(0.85 * pulse, 0.85 * pulse, 1);
        alertSprite.position.y = 1.66 + Math.sin(bobTimer * 5) * 0.06;
      }

      if (mode === 'alert') {
        // Low stealth feline crouch
        phase += clampedDt * 5;
        bodyGroup.position.y = hipY - 0.16 + Math.sin(phase) * 0.015;
        bodyGroup.position.z = 0;
        bodyGroup.rotation.x = 0.08;
        headPivot.rotation.x = 0.06;
        headPivot.rotation.y = Math.sin(phase * 0.8) * 0.12;
        tailPivot.rotation.y = Math.sin(phase * 1.8) * 0.35;
        tailSeg2Pivot.rotation.y = Math.sin(phase * 1.8 - 0.8) * 0.4;
        for (const leg of legs) {
          leg.pivot.rotation.x = leg.front ? -0.35 : 0.35;
          if (leg.lower) leg.lower.rotation.x = leg.front ? 0.55 : -0.45;
        }
      } else if (mode === 'chase') {
        phase += clampedDt * (11 + speedRatio * 5);
        const s = Math.sin(phase);
        bodyGroup.position.y = hipY - 0.03 + Math.max(0, s) * 0.2;
        bodyGroup.position.z = Math.cos(phase) * 0.08;
        bodyGroup.rotation.x = Math.cos(phase) * 0.22;
        headPivot.rotation.x = 0.15;
        headPivot.rotation.y = 0;
        tailPivot.rotation.y = Math.sin(phase * 0.8) * 0.25;
        tailSeg2Pivot.rotation.y = Math.cos(phase * 0.8) * 0.3;

        for (const leg of legs) {
          const swing = leg.front ? s * 0.95 : -s * 0.95;
          leg.pivot.rotation.x = swing;
          if (leg.lower) leg.lower.rotation.x = Math.max(0, -swing * 0.5);
        }
      } else if (mode === 'attack') {
        // Dramatic pounce lunge
        phase += clampedDt * 15;
        const pounce = Math.max(0, Math.sin(phase));
        bodyGroup.position.y = hipY + 0.14 + pounce * 0.36;
        bodyGroup.position.z = 0.34 + pounce * 0.28;
        bodyGroup.rotation.x = 0.32 - pounce * 0.42;
        headPivot.rotation.x = -0.15 + pounce * 0.22;
        tailPivot.rotation.x = -0.35;
        tailPivot.rotation.y = Math.sin(phase) * 0.35;
        tailSeg2Pivot.rotation.y = -Math.sin(phase) * 0.3;

        for (const leg of legs) {
          leg.pivot.rotation.x = leg.front ? -0.95 : 0.72;
          if (leg.lower) leg.lower.rotation.x = leg.front ? 0.3 : 0.15;
        }
      } else {
        // patrol / retreat sleek prowl — paws touch y = 0 at rest
        const stride = Math.max(0.15, Math.min(1, speedRatio));
        phase += clampedDt * (4.8 + stride * 3.5);
        bodyGroup.position.y = hipY + Math.abs(Math.sin(phase)) * 0.03 * stride;
        bodyGroup.position.z = 0;
        bodyGroup.rotation.x = 0;
        headPivot.rotation.x = 0.06;
        headPivot.rotation.y = Math.sin(phase * 0.45) * 0.1;
        tailPivot.rotation.y = Math.sin(phase * 0.9) * 0.32;
        tailSeg2Pivot.rotation.y = Math.sin(phase * 0.9 - 0.7) * 0.32;

        for (const leg of legs) {
          const offset = (leg.front ? 0 : Math.PI) + (leg.side === 1 ? 0 : Math.PI);
          const swing = Math.sin(phase + offset) * 0.55 * stride;
          leg.pivot.rotation.x = swing;
          if (leg.lower) leg.lower.rotation.x = Math.max(0, swing * 0.35);
        }
      }
    },
  };
}

function buildBear(): PredatorRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const furMain = makeFurMat(
    'bear_main',
    {
      baseColors: ['#452c1b', '#573823', '#3b2416'],
      strokeLight: '#966842',
      strokeMid: '#5a3a24',
      strokeDark: '#26170e',
      brindleColor: '#2d1b10',
      brindleStrength: 0.28,
      strokeCount: 2800,
      strokeLen: [12, 26],
      strokeWidth: [1.4, 3.1],
      repeatX: 2.3,
      repeatY: 1.9,
      seed: 3011,
    },
    0.93,
    0.062,
  );
  const furDark = makeFurMat(
    'bear_dark',
    {
      baseColors: ['#2a1a10', '#392316', '#25160d'],
      strokeLight: '#734d30',
      strokeMid: '#3a2417',
      strokeDark: '#170e08',
      strokeCount: 2500,
      strokeLen: [12, 25],
      strokeWidth: [1.4, 3.0],
      repeatX: 2.1,
      repeatY: 1.8,
      seed: 3027,
    },
    0.94,
    0.065,
  );
  const furRuff = makeFurMat(
    'bear_ruff',
    {
      baseColors: ['#5b3b24', '#704a2e', '#4d311d'],
      strokeLight: '#b38356',
      strokeMid: '#6b462b',
      strokeDark: '#331f12',
      strokeCount: 2600,
      strokeLen: [12, 24],
      strokeWidth: [1.3, 2.8],
      repeatX: 2.0,
      repeatY: 1.6,
      seed: 3049,
    },
    0.92,
    0.06,
  );
  const muzzleMat = makeFurMat(
    'bear_muzzle',
    {
      baseColors: ['#856244', '#9a7452', '#75553a'],
      strokeLight: '#c4a27d',
      strokeMid: '#8f6b4b',
      strokeDark: '#59402b',
      strokeCount: 1600,
      strokeLen: [5, 11],
      strokeWidth: [0.9, 1.8],
      repeatX: 1.6,
      repeatY: 1.4,
      seed: 3079,
    },
    0.88,
    0.032,
  );

  const noseMat = makeSmoothMat(0x160f0a, 0.28, 0.1);
  const clawMat = makeSmoothMat(0xd5c7b0, 0.45, 0.06);
  const eyeMat = makeSmoothMat(0x1c1109, 0.16, 0.15, 0x3b1f09, 0.28);

  const hipY = 0.9;
  bodyGroup.position.y = hipY;

  // Massive sculpted barrel torso (+Z forward) — smooth overlapping ellipsoids (zero stretched stripes)
  const torsoFront = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.425, 16, 12), furMain));
  torsoFront.scale.set(1.05, 0.98, 1.18);
  torsoFront.position.set(0, 0.1, 0.22);
  bodyGroup.add(torsoFront);

  const torsoMid = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.445, 16, 12), furMain));
  torsoMid.scale.set(1.08, 0.96, 1.24);
  torsoMid.position.set(0, 0.09, -0.08);
  bodyGroup.add(torsoMid);

  const torsoRear = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 12), furMain));
  torsoRear.scale.set(1.04, 0.95, 1.14);
  torsoRear.position.set(0, 0.085, -0.34);
  bodyGroup.add(torsoRear);

  // Iconic grizzly muscular shoulder hump
  const hump = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.37, 14, 12), furRuff));
  hump.scale.set(1.06, 0.88, 1.15);
  hump.position.set(0, 0.42, 0.34);
  bodyGroup.add(hump);

  const chest = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.41, 14, 12), furRuff));
  chest.scale.set(1.05, 0.98, 0.95);
  chest.position.set(0, 0.12, 0.42);
  bodyGroup.add(chest);

  // Broad rounded rump
  const rump = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.4, 14, 12), furDark));
  rump.scale.set(1.04, 0.94, 0.98);
  rump.position.set(0, 0.08, -0.5);
  bodyGroup.add(rump);

  // Cute fluffy stubby bear tail
  const tail = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 8), furDark));
  tail.scale.set(1.0, 0.92, 0.85);
  tail.position.set(0, 0.16, -0.88);
  bodyGroup.add(tail);

  // Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.3, 0.68);
  bodyGroup.add(headPivot);

  const neck = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.38, 14), furRuff));
  neck.position.set(0, 0.01, 0.1);
  neck.rotation.x = 0.35;
  headPivot.add(neck);

  // Sculpted broad ursine skull
  const skull = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.285, 14, 12), furMain));
  skull.scale.set(1.08, 0.94, 1.06);
  skull.position.set(0, 0.08, 0.33);
  headPivot.add(skull);

  // Plump cheeks
  for (const side of [-1, 1] as const) {
    const cheek = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), furRuff));
    cheek.scale.set(0.95, 0.82, 0.95);
    cheek.position.set(side * 0.2, 0.02, 0.32);
    headPivot.add(cheek);
  }

  // Broad tan muzzle & glossy dark nose
  const muzzle = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.145, 14, 10), muzzleMat));
  muzzle.scale.set(1.06, 0.82, 1.38);
  muzzle.position.set(0, 0.015, 0.6);
  headPivot.add(muzzle);

  const jaw = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 8), muzzleMat));
  jaw.scale.set(1.1, 0.62, 1.15);
  jaw.position.set(0, -0.075, 0.58);
  headPivot.add(jaw);

  const nose = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), noseMat));
  nose.scale.set(1.25, 0.84, 0.92);
  nose.position.set(0, 0.06, 0.745);
  headPivot.add(nose);

  const eyeGeo = new THREE.SphereGeometry(0.028, 10, 8);
  const browGeo = new THREE.SphereGeometry(0.055, 8, 6);
  for (const side of [-1, 1] as const) {
    const brow = new THREE.Mesh(browGeo, furDark);
    brow.scale.set(1.15, 0.58, 0.9);
    brow.position.set(side * 0.155, 0.205, 0.525);
    headPivot.add(brow);

    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(side * 0.155, 0.165, 0.558);
    headPivot.add(eye);

    // Cute rounded grizzly ears with warm tan inner discs
    const ear = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 8), furDark));
    ear.scale.set(0.95, 0.95, 0.56);
    ear.position.set(side * 0.23, 0.31, 0.25);
    headPivot.add(ear);

    const earInner = new THREE.Mesh(new THREE.SphereGeometry(0.056, 8, 8), muzzleMat);
    earInner.scale.set(0.9, 0.9, 0.38);
    earInner.position.set(side * 0.23, 0.305, 0.282);
    headPivot.add(earInner);
  }

  // Thick tapered pillar legs with wide clawed paws — exact paw bottom at world y = 0.000
  // hipY = 0.90, pivot.y = -0.08, lower.y = -0.44 => paw bottom at lower-local y = -0.38
  const legs: LegRig[] = [];
  const legSpecs: Array<{ x: number; z: number; side: -1 | 1; front: boolean }> = [
    { x: 0.34, z: 0.45, side: 1, front: true },
    { x: -0.34, z: 0.45, side: -1, front: true },
    { x: 0.33, z: -0.47, side: 1, front: false },
    { x: -0.33, z: -0.47, side: -1, front: false },
  ];

  for (const spec of legSpecs) {
    const pivot = new THREE.Group();
    pivot.position.set(spec.x, -0.08, spec.z);
    bodyGroup.add(pivot);

    const shoulder = shadow(
      new THREE.Mesh(new THREE.SphereGeometry(spec.front ? 0.19 : 0.21, 12, 10), furDark),
    );
    shoulder.scale.set(0.92, 1.15, 1.08);
    shoulder.position.set(0, -0.04, 0);
    pivot.add(shoulder);

    const upper = shadow(
      new THREE.Mesh(
        new THREE.CylinderGeometry(spec.front ? 0.165 : 0.18, 0.135, 0.46, 12),
        furDark,
      ),
    );
    upper.position.y = -0.22;
    pivot.add(upper);

    const lower = new THREE.Group();
    lower.position.y = -0.44;
    pivot.add(lower);

    const knee = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.132, 10, 8), furDark));
    lower.add(knee);

    const shin = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.118, 0.32, 12), furDark));
    shin.position.y = -0.16;
    lower.add(shin);

    // Wide clawed paw resting strictly at y = -0.380 (world y = 0.000)
    const pawHalfH = 0.178 * 0.39; // 0.06942
    const paw = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.178, 12, 8), furDark));
    paw.scale.set(0.96, 0.39, 1.24);
    paw.position.set(0, -0.38 + pawHalfH, 0.055);
    lower.add(paw);

    // Curved pale grizzly claws arcing forward above ground
    for (let c = -1.5; c <= 1.5; c += 1) {
      const claw = shadow(new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.125, 6), clawMat));
      claw.rotation.x = Math.PI / 2 + 0.34;
      claw.position.set(c * 0.058, -0.335, 0.255 + (Math.abs(c) < 1 ? 0.02 : 0));
      lower.add(claw);
    }

    legs.push({ pivot, lower, side: spec.side, front: spec.front });
  }

  const alertSprite = createAlertSprite(2.38, 1.0);
  root.add(alertSprite);

  let phase = Math.random() * Math.PI * 2;
  let currentSymbol: '?' | '!' | null = null;
  let bobTimer = 0;

  return {
    group: root,
    setAlertSymbol(symbol) {
      currentSymbol = symbol;
      if (!symbol) {
        alertSprite.visible = false;
        (alertSprite.material as THREE.SpriteMaterial).opacity = 0;
        return;
      }
      const mat = alertSprite.material as THREE.SpriteMaterial;
      mat.map = getAlertTexture(symbol);
      mat.needsUpdate = true;
      mat.opacity = 1;
      alertSprite.visible = true;
    },
    updateAnimation(mode, dt, speedRatio) {
      const clampedDt = Math.min(dt, 0.05);
      bobTimer += clampedDt;

      if (currentSymbol) {
        const pulse = currentSymbol === '!' ? 1 + Math.sin(bobTimer * 10) * 0.1 : 1;
        alertSprite.scale.set(1.0 * pulse, 1.0 * pulse, 1);
        alertSprite.position.y = 2.4 + Math.sin(bobTimer * 4.5) * 0.07;
      }

      if (mode === 'attack') {
        // Rearing up and sweeping paw swipe
        phase += clampedDt * 11;
        const rear = Math.min(1, 0.65 + Math.sin(phase) * 0.35);
        bodyGroup.position.y = hipY + rear * 0.42;
        bodyGroup.position.z = 0.08;
        bodyGroup.rotation.x = -0.68 * rear;
        bodyGroup.rotation.z = Math.sin(phase * 1.4) * 0.12;
        headPivot.rotation.x = 0.55 * rear;
        headPivot.rotation.y = Math.sin(phase * 1.6) * 0.18;

        for (const leg of legs) {
          if (leg.front) {
            const swipe = Math.sin(phase * 1.8 + (leg.side === 1 ? 0 : Math.PI));
            leg.pivot.rotation.x = -0.4 + swipe * 0.65;
            leg.pivot.rotation.z = leg.side * (0.28 + swipe * 0.22);
          } else {
            leg.pivot.rotation.x = 0.65 * rear;
            leg.pivot.rotation.z = 0;
          }
          if (leg.lower) leg.lower.rotation.x = 0.2;
        }
      } else if (mode === 'chase') {
        // Heavy thunderous grizzly lope
        phase += clampedDt * (7.5 + speedRatio * 3.5);
        bodyGroup.position.y = hipY + Math.abs(Math.sin(phase)) * 0.12;
        bodyGroup.position.z = Math.cos(phase) * 0.05;
        bodyGroup.rotation.x = Math.cos(phase) * 0.1;
        bodyGroup.rotation.z = Math.sin(phase * 0.5) * 0.07;
        headPivot.rotation.x = 0.16;
        headPivot.rotation.y = Math.sin(phase * 0.5) * 0.1;

        for (const leg of legs) {
          const swing = leg.front ? Math.sin(phase) * 0.7 : Math.sin(phase + Math.PI * 0.85) * 0.65;
          leg.pivot.rotation.x = swing;
          leg.pivot.rotation.z = 0;
          if (leg.lower) leg.lower.rotation.x = Math.max(0, -swing * 0.35);
        }
      } else if (mode === 'alert') {
        phase += clampedDt * 3.8;
        bodyGroup.position.y = hipY - 0.05 + Math.sin(phase) * 0.03;
        bodyGroup.position.z = 0;
        bodyGroup.rotation.x = -0.06;
        bodyGroup.rotation.z = Math.sin(phase * 0.8) * 0.05;
        headPivot.rotation.x = -0.08;
        headPivot.rotation.y = Math.sin(phase * 1.1) * 0.22;

        for (const leg of legs) {
          leg.pivot.rotation.x = 0;
          leg.pivot.rotation.z = 0;
          if (leg.lower) leg.lower.rotation.x = 0;
        }
      } else {
        // Heavy lumbering patrol / retreat walk
        const stride = Math.max(0.15, Math.min(1, speedRatio));
        phase += clampedDt * (3.2 + stride * 2.2);
        bodyGroup.position.y = hipY + Math.abs(Math.sin(phase)) * 0.04 * stride;
        bodyGroup.position.z = 0;
        bodyGroup.rotation.x = 0;
        bodyGroup.rotation.z = Math.sin(phase) * 0.06 * stride;
        headPivot.rotation.x = 0.1;
        headPivot.rotation.y = Math.sin(phase * 0.5) * 0.12;

        for (const leg of legs) {
          const offset = (leg.front ? 0 : Math.PI) + (leg.side === 1 ? 0 : Math.PI);
          const swing = Math.sin(phase + offset) * 0.42 * stride;
          leg.pivot.rotation.x = swing;
          leg.pivot.rotation.z = 0;
          if (leg.lower) leg.lower.rotation.x = Math.max(0, swing * 0.25);
        }
      }
    },
  };
}

export function createPredatorMesh(kind: PredatorKind): PredatorRig {
  switch (kind) {
    case 'wolf':
      return buildWolf();
    case 'lion':
      return buildLion();
    case 'bear':
      return buildBear();
  }
}
