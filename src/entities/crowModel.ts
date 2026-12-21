import * as THREE from 'three';

export type CrowPose = 'soar' | 'circle' | 'swoop' | 'landed' | 'peck';

export interface CrowRig {
  group: THREE.Group;
  updateAnimation(pose: CrowPose, dt: number, bankAngle?: number, cawAmount?: number): void;
}

interface TexturePair {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

let cachedPlumageTextures: TexturePair | null = null;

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
 * Generates a cached 256×256 glossy iridescent blue-black crow plumage albedo + bump texture pair.
 * Base #141821 with #26304c scalloped overlapping feather sheen.
 */
function getCrowPlumageTextures(): TexturePair {
  if (cachedPlumageTextures) return cachedPlumageTextures;

  const size = 256;
  const rng = mulberry32(0xc20711);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Glossy obsidian blue-black base
  aCtx.fillStyle = '#141821';
  aCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#484848';
  bCtx.fillRect(0, 0, size, size);

  // Overlapping scalloped feather rows wrapping cleanly across edges
  const rows = 16;
  const cols = 12;
  const rowH = size / rows;
  const colW = size / cols;

  for (let r = -1; r <= rows; r++) {
    const offsetX = (r % 2 === 0 ? 0 : colW * 0.5);
    const y = r * rowH;

    for (let c = -1; c <= cols; c++) {
      const x = c * colW + offsetX + (rng() - 0.5) * 2.0;
      const rx = colW * (0.56 + rng() * 0.08);
      const ry = rowH * (0.84 + rng() * 0.14);

      const drawFeather = (ctx: CanvasRenderingContext2D, isBump: boolean) => {
        ctx.beginPath();
        ctx.moveTo(x - rx, y);
        ctx.quadraticCurveTo(x - rx * 0.9, y + ry * 0.88, x, y + ry);
        ctx.quadraticCurveTo(x + rx * 0.9, y + ry * 0.88, x + rx, y);
        ctx.closePath();

        if (!isBump) {
          const sheen = rng();
          const grad = ctx.createLinearGradient(x, y, x, y + ry);
          if (sheen > 0.35) {
            grad.addColorStop(0.0, '#10141c');
            grad.addColorStop(0.55, '#192030');
            grad.addColorStop(0.86, '#26304c');
            grad.addColorStop(1.0, '#324066');
          } else {
            // Occasional subtle violet-blue iridescence
            grad.addColorStop(0.0, '#11151d');
            grad.addColorStop(0.6, '#1c2134');
            grad.addColorStop(0.92, '#2d2f52');
            grad.addColorStop(1.0, '#232c45');
          }
          ctx.fillStyle = grad;
          ctx.fill();

          // Dark feather edge separation
          ctx.strokeStyle = 'rgba(8, 10, 14, 0.72)';
          ctx.lineWidth = 1.0;
          ctx.stroke();

          // Subtle central rachis shaft
          ctx.strokeStyle = 'rgba(48, 60, 92, 0.28)';
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.moveTo(x, y + 1);
          ctx.lineTo(x, y + ry * 0.92);
          ctx.stroke();
        } else {
          const grad = ctx.createLinearGradient(x, y, x, y + ry);
          grad.addColorStop(0.0, '#303030');
          grad.addColorStop(0.5, '#8c8c8c');
          grad.addColorStop(0.9, '#c8c8c8');
          grad.addColorStop(1.0, '#202020');
          ctx.fillStyle = grad;
          ctx.fill();

          ctx.strokeStyle = '#181818';
          ctx.lineWidth = 1.0;
          ctx.stroke();
        }
      };

      drawFeather(aCtx, false);
      drawFeather(bCtx, true);
    }
  }

  // Fine barbule sheen micro-strokes
  aCtx.lineCap = 'round';
  for (let i = 0; i < 240; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 8 + rng() * 14;
    aCtx.strokeStyle = rng() > 0.45 ? 'rgba(48, 64, 106, 0.24)' : 'rgba(10, 12, 18, 0.32)';
    aCtx.lineWidth = 0.7;
    aCtx.beginPath();
    aCtx.moveTo(x, y);
    aCtx.lineTo(x + (rng() - 0.5) * 4, y + len);
    aCtx.stroke();
  }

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

  cachedPlumageTextures = { map, bumpMap };
  return cachedPlumageTextures;
}

/**
 * Builds a sleek tapered feather blade geometry extending along -Z with subtle airfoil curve.
 */
function createFeatherBladeGeometry(width: number, length: number, thickness = 0.012): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(width, thickness, length, 2, 1, 5);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    // Shift so root starts at z = 0 and tip ends at z = -length
    z -= length * 0.5;
    const t = Math.max(0, Math.min(1, -z / length));
    // Taper to a rounded feathered tip
    const widthScale = Math.sin(Math.pow(1 - t, 0.65) * Math.PI * 0.52) * (0.95 + 0.15 * Math.sin(t * Math.PI));
    x *= Math.max(0.18, widthScale);
    y *= Math.max(0.32, 1 - 0.62 * t);
    // Gentle downward camber near tip
    y -= Math.pow(t, 1.8) * length * 0.045;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a streamlined teardrop crow torso geometry along Z (+Z chest, -Z tail base).
 */
function createTorsoGeometry(): THREE.BufferGeometry {
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.25),
    new THREE.Vector2(0.045, -0.22),
    new THREE.Vector2(0.088, -0.14),
    new THREE.Vector2(0.118, -0.04),
    new THREE.Vector2(0.128, 0.05),
    new THREE.Vector2(0.118, 0.14),
    new THREE.Vector2(0.085, 0.21),
    new THREE.Vector2(0.032, 0.245),
    new THREE.Vector2(0.0, 0.255),
  ];
  const geo = new THREE.LatheGeometry(profile, 16);
  geo.rotateX(Math.PI * 0.5);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    let y = pos.getY(i);
    const z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, (z + 0.25) / 0.505));
    // Deep keel chest, sleek slightly flattened back
    if (y < 0) {
      y *= 1.12 + 0.1 * Math.sin(t * Math.PI);
    } else {
      y *= 0.88;
    }
    pos.setXYZ(i, x * 0.9, y, z);
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Creates a procedural glossy blue-black alpine crow rig.
 * - Facing +Z, up +Y
 * - Talons rest precisely on y = 0 when landed
 * - Wingspan ~1.25m when spread
 */
export function createCrowMesh(): CrowRig {
  const tex = getCrowPlumageTextures();

  const plumageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.map,
    bumpMap: tex.bumpMap,
    bumpScale: 0.016,
    roughness: 0.44,
    metalness: 0.14,
  });

  const wingTipMat = new THREE.MeshStandardMaterial({
    color: 0xc8d2eb,
    map: tex.map,
    bumpMap: tex.bumpMap,
    bumpScale: 0.014,
    roughness: 0.42,
    metalness: 0.16,
  });

  const beakMat = new THREE.MeshStandardMaterial({
    color: 0x1a1c22,
    roughness: 0.34,
    metalness: 0.18,
  });

  const legMat = new THREE.MeshStandardMaterial({
    color: 0x17181d,
    roughness: 0.52,
    metalness: 0.08,
  });

  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0x0b0c10,
    roughness: 0.08,
    metalness: 0.22,
  });

  const catchlightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const shadowify = (mesh: THREE.Mesh, cast = true, receive = true): THREE.Mesh => {
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    return mesh;
  };

  const root = new THREE.Group();
  root.name = 'crow';

  // Streamlined teardrop torso pivot (y = 0.22 so extended legs + talons land precisely on y = 0)
  const BODY_Y = 0.22;
  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, BODY_Y, 0);
  root.add(bodyPivot);

  const torso = shadowify(new THREE.Mesh(createTorsoGeometry(), plumageMat));
  bodyPivot.add(torso);

  // Subtle layered mantle / shoulder cape
  const mantle = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.112, 12, 10), plumageMat));
  mantle.scale.set(1.06, 0.72, 1.32);
  mantle.position.set(0, 0.036, 0.035);
  bodyPivot.add(mantle);

  // 3-blade fan wedge tail
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.015, -0.2);
  bodyPivot.add(tailPivot);

  const centerTailGeo = createFeatherBladeGeometry(0.085, 0.28, 0.012);
  const sideTailGeo = createFeatherBladeGeometry(0.072, 0.255, 0.011);

  const tailCenter = shadowify(new THREE.Mesh(centerTailGeo, wingTipMat));
  tailCenter.position.set(0, 0.004, 0.0);
  tailPivot.add(tailCenter);

  const tailLeft = shadowify(new THREE.Mesh(sideTailGeo, plumageMat));
  tailLeft.position.set(0.025, 0.0, 0.0);
  tailLeft.rotation.y = -0.26;
  tailPivot.add(tailLeft);

  const tailRight = shadowify(new THREE.Mesh(sideTailGeo, plumageMat));
  tailRight.position.set(-0.025, 0.0, 0.0);
  tailRight.rotation.y = 0.26;
  tailPivot.add(tailRight);

  // Sleek neck & head pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.055, 0.195);
  bodyPivot.add(headPivot);

  const neck = shadowify(new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.086, 0.13, 12), plumageMat));
  neck.rotation.x = Math.PI * 0.5 - 0.58;
  neck.position.set(0, 0.03, 0.025);
  headPivot.add(neck);

  // Subtle throat ruff fluff
  const throat = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), plumageMat));
  throat.scale.set(0.95, 0.85, 1.15);
  throat.position.set(0, 0.008, 0.048);
  headPivot.add(throat);

  // Sleek corvid skull
  const skull = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.076, 14, 12), plumageMat));
  skull.scale.set(0.9, 0.88, 1.18);
  skull.position.set(0, 0.074, 0.072);
  headPivot.add(skull);

  // Slightly flattened forecrown ridge
  const crown = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.058, 12, 8), plumageMat));
  crown.scale.set(0.88, 0.62, 1.24);
  crown.position.set(0, 0.104, 0.084);
  headPivot.add(crown);

  // Sharp tapered upper beak
  const upperBeakGeo = new THREE.ConeGeometry(0.028, 0.165, 8);
  upperBeakGeo.rotateX(Math.PI * 0.5);
  const ubPos = upperBeakGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < ubPos.count; i++) {
    const x = ubPos.getX(i);
    let y = ubPos.getY(i);
    const z = ubPos.getZ(i);
    const t = Math.max(0, Math.min(1, (z + 0.0825) / 0.165));
    // Flatten underside so upper mandible meets lower cleanly + gentle hook at tip
    if (y < 0) y *= 0.25;
    y -= Math.pow(t, 2.2) * 0.012;
    ubPos.setXYZ(i, x * 0.82, y * 1.12, z);
  }
  upperBeakGeo.computeVertexNormals();
  const upperBeak = shadowify(new THREE.Mesh(upperBeakGeo, beakMat));
  upperBeak.position.set(0, 0.068, 0.205);
  headPivot.add(upperBeak);

  // Bristled nasal tufts (classic crow silhouette!)
  const bristle = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), plumageMat));
  bristle.scale.set(1.0, 0.65, 1.35);
  bristle.position.set(0, 0.086, 0.155);
  headPivot.add(bristle);

  // Hinged lower beak (opens downward proportional to cawAmount)
  const lowerBeakPivot = new THREE.Group();
  lowerBeakPivot.position.set(0, 0.062, 0.125);
  headPivot.add(lowerBeakPivot);

  const lowerBeakGeo = new THREE.ConeGeometry(0.023, 0.145, 7);
  lowerBeakGeo.rotateX(Math.PI * 0.5);
  const lbPos = lowerBeakGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < lbPos.count; i++) {
    const x = lbPos.getX(i);
    let y = lbPos.getY(i);
    const z = lbPos.getZ(i);
    if (y > 0) y *= 0.22;
    lbPos.setXYZ(i, x * 0.78, y * 0.9, z);
  }
  lowerBeakGeo.computeVertexNormals();
  const lowerBeak = shadowify(new THREE.Mesh(lowerBeakGeo, beakMat));
  lowerBeak.position.set(0, -0.004, 0.072);
  lowerBeakPivot.add(lowerBeak);

  // Glossy dark eyes with crisp specular catchlights
  for (const side of [-1, 1] as const) {
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(side * 0.056, 0.086, 0.106);
    eyeGroup.rotation.y = side * 0.62;
    headPivot.add(eyeGroup);

    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.017, 10, 8), eyeMat);
    eye.scale.set(0.86, 1.0, 1.0);
    eyeGroup.add(eye);

    const catchlight = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 6, 6), catchlightMat);
    catchlight.position.set(side * -0.005, 0.007, 0.015);
    eyeGroup.add(catchlight);
  }

  // Two articulated 2-segment wings (~1.25m total wingspan when spread!)
  // Half-span: root (0.08) + inner (0.25) + outer+primaries (0.30) = 0.63m -> 1.26m full span
  const innerCovertGeo = createFeatherBladeGeometry(0.078, 0.175, 0.014);
  const secondaryGeo = createFeatherBladeGeometry(0.072, 0.245, 0.012);
  const primaryLongGeo = createFeatherBladeGeometry(0.06, 0.305, 0.01);
  const primaryMidGeo = createFeatherBladeGeometry(0.056, 0.265, 0.01);

  const buildWing = (side: 1 | -1): { inner: THREE.Group; outer: THREE.Group } => {
    const inner = new THREE.Group();
    inner.rotation.order = 'YXZ';
    inner.position.set(side * 0.08, 0.04, 0.04);
    bodyPivot.add(inner);

    // Muscular inner arm / leading-edge spar
    const innerArm = shadowify(
      new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.21, 6, 10), plumageMat),
    );
    innerArm.rotation.z = Math.PI * 0.5;
    innerArm.scale.set(1.0, 1.0, 1.38);
    innerArm.position.set(side * 0.125, 0.0, 0.012);
    inner.add(innerArm);

    // Layered secondary flight feathers
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      const sec = shadowify(new THREE.Mesh(secondaryGeo, plumageMat));
      sec.position.set(side * (0.05 + t * 0.19), -0.004 - i * 0.001, 0.008 - t * 0.01);
      sec.rotation.y = side * (-0.06 + t * 0.08);
      inner.add(sec);

      const cov = shadowify(new THREE.Mesh(innerCovertGeo, plumageMat));
      cov.position.set(side * (0.045 + t * 0.185), 0.012, 0.022 - t * 0.008);
      cov.rotation.y = side * (-0.04 + t * 0.06);
      inner.add(cov);
    }

    // Outer wing segment (wrist / primaries)
    const outer = new THREE.Group();
    outer.rotation.order = 'YXZ';
    outer.position.set(side * 0.25, 0.004, 0.0);
    inner.add(outer);

    const outerSpar = shadowify(
      new THREE.Mesh(new THREE.CapsuleGeometry(0.021, 0.2, 6, 8), plumageMat),
    );
    outerSpar.rotation.z = Math.PI * 0.5;
    outerSpar.scale.set(0.88, 1.0, 1.25);
    outerSpar.position.set(side * 0.1, 0.0, 0.005);
    outer.add(outerSpar);

    // Fanned primary feather blades reaching out to total half-span ~0.63m
    const primaryAngles = [0.22, 0.58, 0.92, 1.22, 1.48];
    for (let i = 0; i < primaryAngles.length; i++) {
      const isOuter = i >= 2;
      const feather = shadowify(
        new THREE.Mesh(isOuter ? primaryLongGeo : primaryMidGeo, wingTipMat),
      );
      const along = 0.04 + i * 0.048;
      feather.position.set(side * along, 0.001 + i * 0.0015, 0.004 - i * 0.006);
      feather.rotation.y = side * primaryAngles[i];
      outer.add(feather);
    }

    return { inner, outer };
  };

  const leftWing = buildWing(1);
  const rightWing = buildWing(-1);

  // Articulated legs + talons (rest exactly on y = 0 when landed!)
  // bodyPivot at y = 0.22; legPivot at y = -0.06 -> world y = 0.16
  // footPad bottom at local y = -0.16 -> world y = 0.00
  const buildLeg = (side: 1 | -1): THREE.Group => {
    const legPivot = new THREE.Group();
    legPivot.position.set(side * 0.055, -0.06, -0.01);
    bodyPivot.add(legPivot);

    // Feathered upper thigh puff
    const thigh = shadowify(new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 8), plumageMat));
    thigh.scale.set(0.85, 1.18, 1.05);
    thigh.position.set(0, -0.025, 0.0);
    legPivot.add(thigh);

    // Slender dark tarsus reaching cleanly to ankle at y = -0.15
    const tarsus = shadowify(new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.009, 0.125, 7), legMat));
    tarsus.position.set(0, -0.088, 0.0);
    legPivot.add(tarsus);

    // Foot + 3 forward toes + 1 rear hallux resting flat at y = -0.16 (world y = 0)
    const footGroup = new THREE.Group();
    footGroup.position.set(0, -0.154, 0.0);
    legPivot.add(footGroup);

    const toeGeo = new THREE.BoxGeometry(0.011, 0.012, 0.062);
    for (const yaw of [-0.42, 0.0, 0.42]) {
      const toe = new THREE.Mesh(toeGeo, legMat);
      toe.position.set(Math.sin(yaw) * 0.028, 0.0, Math.cos(yaw) * 0.028);
      toe.rotation.y = yaw;
      footGroup.add(toe);
    }
    const hallux = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.012, 0.044), legMat);
    hallux.position.set(0, 0.0, -0.022);
    footGroup.add(hallux);

    return legPivot;
  };

  const leftLeg = buildLeg(1);
  const rightLeg = buildLeg(-1);

  // Animation state
  let animTime = Math.random() * 10;
  let flapPhase = Math.random() * Math.PI * 2;
  let peckPhase = Math.random() * Math.PI * 2;

  const damp = (cur: number, target: number, rate: number, dt: number): number =>
    cur + (target - cur) * (1 - Math.exp(-rate * dt));

  const updateAnimation = (
    pose: CrowPose,
    dt: number,
    bankAngle = 0,
    cawAmount = 0,
  ) => {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    animTime += safeDt;
    const caw = Math.max(0, Math.min(1, cawAmount));
    const bank = Math.max(-0.95, Math.min(0.95, bankAngle));

    let bodyY = BODY_Y;
    let bodyRotX = 0;
    let bodyRotZ = 0;
    let headRotX = 0;
    let headRotY = 0;
    let tailRotX = 0;
    let tailSpread = 1.0;

    // Wing Euler ('YXZ') magnitudes (mirrored cleanly for left +1 / right -1)
    let innerY = 0;
    let innerX = 0;
    let innerZ = 0;
    let outerY = 0;
    let outerX = 0;
    let outerZ = 0;

    let legRotX = 0;
    let rate = 12;

    switch (pose) {
      case 'soar': {
        flapPhase += safeDt * 5.2;
        const glideCycle = Math.sin(animTime * 1.15);
        const flapWeight = glideCycle > 0.35 ? 1.0 : 0.14;
        const flap = Math.sin(flapPhase) * flapWeight;
        const outerLag = Math.sin(flapPhase - 0.65) * flapWeight;

        bodyY = BODY_Y + flap * 0.03;
        bodyRotX = 0.06;
        bodyRotZ = bank;
        headRotX = -0.05 - caw * 0.16;
        tailRotX = 0.06 + glideCycle * 0.05;
        tailSpread = 1.18;

        innerY = 0.08;
        innerX = 0.04;
        innerZ = 0.12 + flap * 0.44;
        outerY = 0.04;
        outerX = 0.02;
        outerZ = 0.08 + outerLag * 0.42;

        legRotX = 1.28; // tucked cleanly behind body
        rate = 11;
        break;
      }

      case 'circle': {
        flapPhase += safeDt * 7.8;
        const flap = Math.sin(flapPhase);
        const outerLag = Math.sin(flapPhase - 0.72);
        const burst = 0.55 + 0.45 * Math.sin(animTime * 1.8);

        bodyY = BODY_Y + flap * 0.035 * burst;
        bodyRotX = 0.1;
        bodyRotZ = bank;
        headRotX = 0.14 - caw * 0.18; // glances downward toward cliff prey!
        headRotY = Math.sin(animTime * 2.1) * 0.18;
        tailRotX = 0.1;
        tailSpread = 1.25;

        innerY = 0.12;
        innerX = 0.08;
        innerZ = 0.14 + flap * 0.54 * burst;
        outerY = 0.05;
        outerX = 0.04;
        outerZ = 0.08 + outerLag * 0.48 * burst;

        legRotX = 1.26;
        rate = 13;
        break;
      }

      case 'swoop': {
        flapPhase += safeDt * 13.5;
        const flap = Math.sin(flapPhase);
        const outerLag = Math.sin(flapPhase - 0.65);

        bodyY = BODY_Y + flap * 0.025;
        bodyRotX = 0.34;
        bodyRotZ = bank;
        headRotX = -0.22 - caw * 0.15;
        tailRotX = -0.06;
        tailSpread = 0.88;

        // Swept back predatory delta posture with crisp beats
        innerY = 0.44;
        innerX = 0.14;
        innerZ = -0.08 + flap * 0.32;
        outerY = 0.24;
        outerX = 0.06;
        outerZ = -0.1 + outerLag * 0.36;

        legRotX = 0.92;
        rate = 16;
        break;
      }

      case 'landed': {
        const bob = Math.sin(animTime * 2.4);
        bodyY = BODY_Y + bob * 0.004;
        bodyRotX = -0.16; // proud upright perched posture
        bodyRotZ = Math.sin(animTime * 1.4) * 0.02;
        headRotX = 0.12 - caw * 0.24;
        headRotY = Math.sin(animTime * 1.65) * 0.32;
        tailRotX = 0.22 + bob * 0.04;
        tailSpread = 0.8;

        // Wings folded cleanly tight against the flanks
        innerY = 1.42;
        innerX = 1.05;
        innerZ = -0.22;
        outerY = 0.18;
        outerX = 0.0;
        outerZ = -0.06;

        legRotX = 0.0; // extended flat onto y = 0
        rate = 11;
        break;
      }

      case 'peck': {
        peckPhase += safeDt * 13.5;
        const strike = Math.pow(Math.max(0, Math.sin(peckPhase)), 2.2);
        const hop = Math.max(0, Math.sin(peckPhase * 0.5)) > 0.86 ? Math.sin(peckPhase * 2.0) * 0.045 : 0;

        bodyY = BODY_Y + Math.max(0, hop);
        bodyRotX = -0.08 + strike * 0.72; // energetic downward jab
        bodyRotZ = Math.sin(peckPhase * 0.5) * 0.07;
        headRotX = 0.1 + strike * 0.62 - caw * 0.2;
        headRotY = Math.sin(peckPhase * 0.35) * 0.22;
        tailRotX = 0.28 + strike * 0.32;
        tailSpread = 0.92 + Math.max(0, hop) * 3.0;

        // Folded tight with small flutter during hops
        const flutter = Math.max(0, hop) * 6.5;
        innerY = 1.42 - flutter * 0.55;
        innerX = 1.05 - flutter * 0.45;
        innerZ = -0.22 + flutter * 0.32;
        outerY = 0.18;
        outerX = 0.0;
        outerZ = -0.06;

        legRotX = Math.max(0, hop) * 1.4;
        rate = 20;
        break;
      }
    }

    // Apply lower beak opening proportional to cawAmount
    const beakOpen = caw * 0.55;
    lowerBeakPivot.rotation.x = damp(lowerBeakPivot.rotation.x, beakOpen, 22, safeDt);

    bodyPivot.position.y = damp(bodyPivot.position.y, bodyY, rate, safeDt);
    bodyPivot.rotation.x = damp(bodyPivot.rotation.x, bodyRotX, rate, safeDt);
    bodyPivot.rotation.z = damp(bodyPivot.rotation.z, bodyRotZ, rate, safeDt);

    headPivot.rotation.x = damp(headPivot.rotation.x, headRotX, rate, safeDt);
    headPivot.rotation.y = damp(headPivot.rotation.y, headRotY, rate, safeDt);

    tailPivot.rotation.x = damp(tailPivot.rotation.x, tailRotX, rate, safeDt);
    const curTailScale = damp(tailLeft.position.x / 0.025, tailSpread, rate, safeDt);
    tailLeft.position.x = 0.025 * curTailScale;
    tailLeft.rotation.y = -0.26 * curTailScale;
    tailRight.position.x = -0.025 * curTailScale;
    tailRight.rotation.y = 0.26 * curTailScale;

    leftWing.inner.rotation.y = damp(leftWing.inner.rotation.y, innerY, rate, safeDt);
    leftWing.inner.rotation.x = damp(leftWing.inner.rotation.x, innerX, rate, safeDt);
    leftWing.inner.rotation.z = damp(leftWing.inner.rotation.z, innerZ, rate, safeDt);
    leftWing.outer.rotation.y = damp(leftWing.outer.rotation.y, outerY, rate, safeDt);
    leftWing.outer.rotation.x = damp(leftWing.outer.rotation.x, outerX, rate, safeDt);
    leftWing.outer.rotation.z = damp(leftWing.outer.rotation.z, outerZ, rate, safeDt);

    rightWing.inner.rotation.y = damp(rightWing.inner.rotation.y, -innerY, rate, safeDt);
    rightWing.inner.rotation.x = damp(rightWing.inner.rotation.x, innerX, rate, safeDt);
    rightWing.inner.rotation.z = damp(rightWing.inner.rotation.z, -innerZ, rate, safeDt);
    rightWing.outer.rotation.y = damp(rightWing.outer.rotation.y, -outerY, rate, safeDt);
    rightWing.outer.rotation.x = damp(rightWing.outer.rotation.x, outerX, rate, safeDt);
    rightWing.outer.rotation.z = damp(rightWing.outer.rotation.z, -outerZ, rate, safeDt);

    leftLeg.rotation.x = damp(leftLeg.rotation.x, legRotX, rate, safeDt);
    rightLeg.rotation.x = damp(rightLeg.rotation.x, legRotX, rate, safeDt);
  };

  return {
    group: root,
    updateAnimation,
  };
}
