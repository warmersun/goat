import * as THREE from 'three';
import type { ParticleSystem } from '../types';

type ParticleKind = 'grass' | 'salt' | 'water' | 'heart' | 'spark' | 'dust' | 'feather';

interface ActiveSprite {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  kind: ParticleKind;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  gravity: number;
  drag: number;
  rotSpeed: number;
  swayFreq: number;
  swayAmp: number;
  swayPhase: number;
  twinkle: boolean;
}

interface ActiveRing {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
}

const MAX_ACTIVE_SPRITES = 240;
const MAX_ACTIVE_RINGS = 12;

function createCanvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    draw(ctx, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function buildHeartTexture(): THREE.CanvasTexture {
  return createCanvasTexture(64, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    ctx.save();
    ctx.translate(s * 0.5, s * 0.54);
    const k = s * 0.36;
    ctx.beginPath();
    ctx.moveTo(0, k * 0.85);
    ctx.bezierCurveTo(-k * 1.15, k * 0.15, -k * 1.25, -k * 0.88, -k * 0.48, -k * 0.88);
    ctx.bezierCurveTo(-k * 0.12, -k * 0.88, 0, -k * 0.56, 0, -k * 0.4);
    ctx.bezierCurveTo(0, -k * 0.56, k * 0.12, -k * 0.88, k * 0.48, -k * 0.88);
    ctx.bezierCurveTo(k * 1.25, -k * 0.88, k * 1.15, k * 0.15, 0, k * 0.85);
    ctx.closePath();

    const grad = ctx.createRadialGradient(-k * 0.25, -k * 0.35, 2, 0, 0, k * 1.1);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.65, '#ffe4ee');
    grad.addColorStop(1, '#f472b6');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
  });
}

function buildSparkleTexture(): THREE.CanvasTexture {
  return createCanvasTexture(64, (ctx, s) => {
    const c = s / 2;
    ctx.clearRect(0, 0, s, s);

    // Soft glow halo
    const glow = ctx.createRadialGradient(c, c, 0, c, c, c * 0.92);
    glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
    glow.addColorStop(0.28, 'rgba(224, 250, 255, 0.85)');
    glow.addColorStop(1, 'rgba(103, 232, 249, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(c, c, c * 0.92, 0, Math.PI * 2);
    ctx.fill();

    // 4-point crisp star
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    const outer = s * 0.46;
    const inner = s * 0.1;
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = (i * Math.PI) / 4;
      const x = c + Math.cos(a) * r;
      const y = c + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  });
}

function buildWaterTexture(): THREE.CanvasTexture {
  return createCanvasTexture(48, (ctx, s) => {
    const c = s / 2;
    ctx.clearRect(0, 0, s, s);
    ctx.save();
    ctx.translate(c, c);

    // Glossy teardrop silhouette
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.4);
    ctx.bezierCurveTo(s * 0.28, -s * 0.04, s * 0.3, s * 0.36, 0, s * 0.38);
    ctx.bezierCurveTo(-s * 0.3, s * 0.36, -s * 0.28, -s * 0.04, 0, -s * 0.4);
    ctx.closePath();

    const grad = ctx.createRadialGradient(-s * 0.07, -s * 0.05, 1, 0, s * 0.08, s * 0.42);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    grad.addColorStop(0.35, 'rgba(186, 230, 253, 0.95)');
    grad.addColorStop(0.78, 'rgba(56, 189, 248, 0.88)');
    grad.addColorStop(1, 'rgba(14, 165, 233, 0.65)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Specular glint
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.ellipse(-s * 0.08, s * 0.02, s * 0.055, s * 0.11, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
}

function buildGrassTexture(): THREE.CanvasTexture {
  return createCanvasTexture(48, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    ctx.save();
    ctx.translate(s / 2, s / 2);
    ctx.rotate(-0.45);
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.42);
    ctx.quadraticCurveTo(s * 0.2, -s * 0.05, 0, s * 0.42);
    ctx.quadraticCurveTo(-s * 0.2, -s * 0.05, 0, -s * 0.42);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  });
}

function buildSparkTexture(): THREE.CanvasTexture {
  return createCanvasTexture(48, (ctx, s) => {
    const c = s / 2;
    ctx.clearRect(0, 0, s, s);
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c * 0.95);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,245,200,0.95)');
    grad.addColorStop(1, 'rgba(255,200,80,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(c, c, c * 0.95, 0, Math.PI * 2);
    ctx.fill();
  });
}

function buildDustTexture(): THREE.CanvasTexture {
  return createCanvasTexture(64, (ctx, s) => {
    const c = s / 2;
    ctx.clearRect(0, 0, s, s);
    const grad = ctx.createRadialGradient(c, c, c * 0.08, c, c, c * 0.9);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
    grad.addColorStop(0.55, 'rgba(235, 232, 224, 0.42)');
    grad.addColorStop(1, 'rgba(220, 218, 210, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(c, c, c * 0.9, 0, Math.PI * 2);
    ctx.fill();
  });
}

function buildFeatherTexture(): THREE.CanvasTexture {
  return createCanvasTexture(48, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    ctx.save();
    ctx.translate(s * 0.5, s * 0.52);
    ctx.rotate(-0.42);

    // Sleek curved feather vane silhouette (neutral light gray/white for hex tinting)
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.43);
    ctx.bezierCurveTo(s * 0.2, -s * 0.24, s * 0.22, s * 0.08, s * 0.05, s * 0.28);
    ctx.lineTo(0, s * 0.34);
    ctx.bezierCurveTo(-s * 0.14, s * 0.18, -s * 0.19, -s * 0.08, -s * 0.11, -s * 0.28);
    ctx.quadraticCurveTo(-s * 0.05, -s * 0.39, 0, -s * 0.43);
    ctx.closePath();

    const grad = ctx.createLinearGradient(-s * 0.16, -s * 0.32, s * 0.18, s * 0.28);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    grad.addColorStop(0.45, 'rgba(226, 232, 240, 0.96)');
    grad.addColorStop(1, 'rgba(148, 163, 184, 0.9)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle dark notch/split along upper edge for organic vane feel
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.moveTo(s * 0.16, -s * 0.04);
    ctx.lineTo(s * 0.06, -s * 0.08);
    ctx.lineTo(s * 0.17, -s * 0.12);
    ctx.closePath();
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

    // Curved central rachis (quill shaft) extending below the vane
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.9)';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.4);
    ctx.quadraticCurveTo(s * 0.04, 0, -s * 0.04, s * 0.44);
    ctx.stroke();

    ctx.restore();
  });
}

export class ParticleSystemImpl implements ParticleSystem {
  private readonly scene: THREE.Scene;
  private readonly group = new THREE.Group();

  private readonly textures: Record<ParticleKind, THREE.CanvasTexture>;
  private readonly ringGeometry: THREE.RingGeometry;

  private readonly activeSprites: ActiveSprite[] = [];
  private readonly activeRings: ActiveRing[] = [];
  private readonly colorTmp = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.group.name = 'ParticleSystemGroup';
    this.scene.add(this.group);

    this.textures = {
      grass: buildGrassTexture(),
      salt: buildSparkleTexture(),
      water: buildWaterTexture(),
      heart: buildHeartTexture(),
      spark: buildSparkTexture(),
      dust: buildDustTexture(),
      feather: buildFeatherTexture(),
    };

    this.ringGeometry = new THREE.RingGeometry(0.62, 1.0, 28);
  }

  private spawnSprite(opts: {
    kind: ParticleKind;
    pos: THREE.Vector3;
    offset?: [number, number, number];
    vel: [number, number, number];
    color: number;
    maxAge: number;
    startScale: number;
    endScale: number;
    gravity: number;
    drag?: number;
    rotSpeed?: number;
    swayFreq?: number;
    swayAmp?: number;
    additive?: boolean;
    opacity?: number;
    twinkle?: boolean;
  }): void {
    // Cap particle count by recycling oldest sprite
    if (this.activeSprites.length >= MAX_ACTIVE_SPRITES) {
      const oldest = this.activeSprites.shift();
      if (oldest) {
        this.group.remove(oldest.sprite);
        oldest.material.dispose();
      }
    }

    const material = new THREE.SpriteMaterial({
      map: this.textures[opts.kind],
      color: this.colorTmp.setHex(opts.color).clone(),
      transparent: true,
      opacity: opts.opacity ?? 1,
      depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    const sprite = new THREE.Sprite(material);
    const ox = opts.offset ? opts.offset[0] : 0;
    const oy = opts.offset ? opts.offset[1] : 0;
    const oz = opts.offset ? opts.offset[2] : 0;
    sprite.position.set(opts.pos.x + ox, opts.pos.y + oy, opts.pos.z + oz);
    sprite.scale.setScalar(opts.startScale);
    material.rotation = Math.random() * Math.PI * 2;
    this.group.add(sprite);

    this.activeSprites.push({
      sprite,
      material,
      kind: opts.kind,
      velocity: new THREE.Vector3(opts.vel[0], opts.vel[1], opts.vel[2]),
      age: 0,
      maxAge: opts.maxAge,
      startScale: opts.startScale,
      endScale: opts.endScale,
      gravity: opts.gravity,
      drag: opts.drag ?? 1.8,
      rotSpeed: opts.rotSpeed ?? 0,
      swayFreq: opts.swayFreq ?? 0,
      swayAmp: opts.swayAmp ?? 0,
      swayPhase: Math.random() * Math.PI * 2,
      twinkle: Boolean(opts.twinkle),
    });
  }

  private spawnRing(opts: {
    pos: THREE.Vector3;
    color: number;
    maxAge: number;
    startScale: number;
    endScale: number;
    rotX: number;
    rotY?: number;
    opacity?: number;
  }): void {
    if (this.activeRings.length >= MAX_ACTIVE_RINGS) {
      const oldest = this.activeRings.shift();
      if (oldest) {
        this.group.remove(oldest.mesh);
        oldest.material.dispose();
      }
    }

    const material = new THREE.MeshBasicMaterial({
      color: opts.color,
      transparent: true,
      opacity: opts.opacity ?? 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(this.ringGeometry, material);
    mesh.position.copy(opts.pos);
    mesh.rotation.set(opts.rotX, opts.rotY ?? 0, 0);
    mesh.scale.setScalar(opts.startScale);
    this.group.add(mesh);

    this.activeRings.push({
      mesh,
      material,
      age: 0,
      maxAge: opts.maxAge,
      startScale: opts.startScale,
      endScale: opts.endScale,
    });
  }

  public emitGrass(pos: THREE.Vector3): void {
    const palette = [0x22c55e, 0x4ade80, 0x84cc16, 0xeab308, 0xfde047];
    const count = 12;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.2 + Math.random() * 2.4;
      this.spawnSprite({
        kind: 'grass',
        pos,
        offset: [(Math.random() - 0.5) * 0.4, 0.25 + Math.random() * 0.25, (Math.random() - 0.5) * 0.4],
        vel: [Math.cos(angle) * speed, 2.2 + Math.random() * 2.6, Math.sin(angle) * speed],
        color: palette[Math.floor(Math.random() * palette.length)],
        maxAge: 0.65 + Math.random() * 0.45,
        startScale: 0.24 + Math.random() * 0.14,
        endScale: 0.08,
        gravity: 7.5,
        drag: 2.2,
        rotSpeed: (Math.random() - 0.5) * 11,
        swayFreq: 8 + Math.random() * 5,
        swayAmp: 0.8 + Math.random() * 0.7,
      });
    }
  }

  public emitSalt(pos: THREE.Vector3): void {
    const palette = [0xffffff, 0xcffafe, 0x67e8f9, 0x22d3ee, 0xe0f2fe];
    const count = 14;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.6 + Math.random() * 1.9;
      this.spawnSprite({
        kind: 'salt',
        pos,
        offset: [(Math.random() - 0.5) * 0.65, 0.2 + Math.random() * 0.45, (Math.random() - 0.5) * 0.65],
        vel: [Math.cos(angle) * speed, 1.5 + Math.random() * 2.6, Math.sin(angle) * speed],
        color: palette[Math.floor(Math.random() * palette.length)],
        maxAge: 0.7 + Math.random() * 0.55,
        startScale: 0.2 + Math.random() * 0.22,
        endScale: 0.04,
        gravity: -0.9,
        drag: 1.6,
        rotSpeed: (Math.random() - 0.5) * 3,
        additive: true,
        twinkle: true,
      });
    }
  }

  public emitWater(pos: THREE.Vector3): void {
    // Expanding horizontal turquoise water ripple ring
    const ringPos = new THREE.Vector3(pos.x, pos.y + 0.04, pos.z);
    this.spawnRing({
      pos: ringPos,
      color: 0x2dd4bf,
      maxAge: 0.58,
      startScale: 0.35,
      endScale: 2.35,
      rotX: -Math.PI / 2,
      opacity: 0.85,
    });

    // 14 sparkling azure/white water splash droplets arcing gently upward/outward
    const palette = [0xffffff, 0xe0f2fe, 0xbae6fd, 0x7dd3fc, 0x38bdf8, 0x0ea5e9];
    const count = 14;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const speed = 0.7 + Math.random() * 1.8;
      this.spawnSprite({
        kind: 'water',
        pos,
        offset: [(Math.random() - 0.5) * 0.35, 0.14 + Math.random() * 0.2, (Math.random() - 0.5) * 0.35],
        vel: [Math.cos(angle) * speed, 1.8 + Math.random() * 2.1, Math.sin(angle) * speed],
        color: palette[Math.floor(Math.random() * palette.length)],
        maxAge: 0.52 + Math.random() * 0.34,
        startScale: 0.16 + Math.random() * 0.14,
        endScale: 0.05,
        gravity: 9.2,
        drag: 1.5,
        rotSpeed: (Math.random() - 0.5) * 4,
        additive: i % 3 === 0,
        twinkle: i % 3 === 0,
      });
    }
  }

  public emitHearts(pos: THREE.Vector3, count = 6): void {
    const palette = [0xf472b6, 0xfb7185, 0xec4899, 0xff9ec7, 0xff6b81];
    const safeCount = Math.max(1, Math.min(24, count));
    for (let i = 0; i < safeCount; i++) {
      const angle = (i / safeCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
      const speed = 0.45 + Math.random() * 1.1;
      this.spawnSprite({
        kind: 'heart',
        pos,
        offset: [Math.cos(angle) * 0.25, 0.8 + Math.random() * 0.5, Math.sin(angle) * 0.25],
        vel: [Math.cos(angle) * speed, 1.45 + Math.random() * 1.1, Math.sin(angle) * speed],
        color: palette[i % palette.length],
        maxAge: 1.05 + Math.random() * 0.55,
        startScale: 0.22 + Math.random() * 0.14,
        endScale: 0.52 + Math.random() * 0.16,
        gravity: -0.45,
        drag: 1.5,
        rotSpeed: (Math.random() - 0.5) * 0.6,
        swayFreq: 4 + Math.random() * 2.5,
        swayAmp: 0.65 + Math.random() * 0.45,
      });
    }
  }

  public emitImpact(pos: THREE.Vector3): void {
    // Expanding comic white-gold shockwave rings
    this.spawnRing({
      pos,
      color: 0xfef08a,
      maxAge: 0.36,
      startScale: 0.25,
      endScale: 2.8,
      rotX: -Math.PI / 2,
      opacity: 0.95,
    });
    this.spawnRing({
      pos,
      color: 0xffffff,
      maxAge: 0.28,
      startScale: 0.2,
      endScale: 2.1,
      rotX: 0.25,
      rotY: Math.random() * Math.PI,
      opacity: 0.85,
    });

    // Comic golden burst sparks
    const palette = [0xffffff, 0xfef08a, 0xfacc15, 0xf59e0b, 0xfbbf24];
    for (let i = 0; i < 16; i++) {
      const theta = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.2) * Math.PI * 0.65;
      const speed = 3.5 + Math.random() * 5.2;
      this.spawnSprite({
        kind: i % 3 === 0 ? 'salt' : 'spark',
        pos,
        offset: [0, 0.2, 0],
        vel: [
          Math.cos(theta) * Math.cos(elev) * speed,
          Math.abs(Math.sin(elev)) * speed + 1.5,
          Math.sin(theta) * Math.cos(elev) * speed,
        ],
        color: palette[Math.floor(Math.random() * palette.length)],
        maxAge: 0.28 + Math.random() * 0.28,
        startScale: 0.32 + Math.random() * 0.22,
        endScale: 0.04,
        gravity: 9.0,
        drag: 3.4,
        additive: true,
      });
    }
  }

  public emitDust(pos: THREE.Vector3): void {
    const palette = [0xd6d3d1, 0xe7e5e4, 0xcbd5e1, 0xbfb8aa];
    const count = 6;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.6 + Math.random() * 1.4;
      this.spawnSprite({
        kind: 'dust',
        pos,
        offset: [(Math.random() - 0.5) * 0.35, 0.08 + Math.random() * 0.14, (Math.random() - 0.5) * 0.35],
        vel: [Math.cos(angle) * speed, 0.55 + Math.random() * 0.9, Math.sin(angle) * speed],
        color: palette[Math.floor(Math.random() * palette.length)],
        maxAge: 0.45 + Math.random() * 0.35,
        startScale: 0.26 + Math.random() * 0.16,
        endScale: 0.72 + Math.random() * 0.32,
        gravity: -0.3,
        drag: 2.8,
        rotSpeed: (Math.random() - 0.5) * 1.4,
        opacity: 0.62,
      });
    }
  }

  public emitHit(pos: THREE.Vector3): void {
    const palette = [0xffffff, 0xfef08a, 0xf97316, 0xef4444, 0xdc2626];
    this.spawnRing({
      pos,
      color: 0xf87171,
      maxAge: 0.24,
      startScale: 0.18,
      endScale: 1.75,
      rotX: -Math.PI / 2,
      opacity: 0.8,
    });

    for (let i = 0; i < 12; i++) {
      const theta = Math.random() * Math.PI * 2;
      const speed = 2.8 + Math.random() * 4.8;
      this.spawnSprite({
        kind: 'spark',
        pos,
        offset: [0, 0.18, 0],
        vel: [Math.cos(theta) * speed, 1.4 + Math.random() * 3.2, Math.sin(theta) * speed],
        color: palette[Math.floor(Math.random() * palette.length)],
        maxAge: 0.22 + Math.random() * 0.22,
        startScale: 0.28 + Math.random() * 0.2,
        endScale: 0.03,
        gravity: 11.0,
        drag: 2.8,
        additive: true,
      });
    }
  }

  public emitFeathers(pos: THREE.Vector3): void {
    const palette = [0x1e293b, 0x312e81, 0x0f172a];
    const count = 6;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.65;
      const speed = 0.7 + Math.random() * 1.1;
      this.spawnSprite({
        kind: 'feather',
        pos,
        offset: [
          (Math.random() - 0.5) * 0.8,
          0.25 + Math.random() * 0.55,
          (Math.random() - 0.5) * 0.8,
        ],
        vel: [Math.cos(angle) * speed, 0.75 + Math.random() * 0.9, Math.sin(angle) * speed],
        color: palette[i % palette.length],
        maxAge: 1.85 + Math.random() * 0.75,
        startScale: 0.28 + Math.random() * 0.12,
        endScale: 0.24 + Math.random() * 0.08,
        gravity: 1.35,
        drag: 2.3,
        rotSpeed: (Math.random() - 0.5) * 4.2,
        swayFreq: 3.4 + Math.random() * 1.8,
        swayAmp: 1.25 + Math.random() * 0.65,
        opacity: 0.96,
      });
    }
  }

  public update(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    if (safeDt === 0) return;

    // Update sprites
    for (let i = this.activeSprites.length - 1; i >= 0; i--) {
      const p = this.activeSprites[i];
      p.age += safeDt;
      if (p.age >= p.maxAge) {
        this.group.remove(p.sprite);
        p.material.dispose();
        this.activeSprites.splice(i, 1);
        continue;
      }

      const t = p.age / p.maxAge;
      const damp = Math.exp(-p.drag * safeDt);
      p.velocity.multiplyScalar(damp);
      p.velocity.y -= p.gravity * safeDt;

      p.sprite.position.addScaledVector(p.velocity, safeDt);
      if (p.swayAmp > 0) {
        p.sprite.position.x += Math.sin(p.age * p.swayFreq + p.swayPhase) * p.swayAmp * safeDt;
        if (p.kind === 'feather') {
          p.sprite.position.z +=
            Math.cos(p.age * p.swayFreq * 0.78 + p.swayPhase) * p.swayAmp * 0.45 * safeDt;
        }
      }

      let scale = p.startScale + (p.endScale - p.startScale) * (1 - (1 - t) * (1 - t));
      if (p.twinkle) {
        scale *= 0.72 + 0.48 * Math.sin(p.age * 22 + p.swayPhase);
      }
      if (p.kind === 'heart') {
        // Gentle pop-in then steady rise
        const pop = Math.min(1, t / 0.16);
        scale *= 0.55 + 0.45 * pop;
      }
      p.sprite.scale.setScalar(Math.max(0.01, scale));

      p.material.rotation += p.rotSpeed * safeDt;

      const fadeStart = p.kind === 'dust' ? 0.15 : p.kind === 'feather' ? 0.62 : 0.42;
      if (t > fadeStart) {
        const alpha = 1 - (t - fadeStart) / (1 - fadeStart);
        p.material.opacity = Math.max(0, p.kind === 'dust' ? alpha * 0.62 : alpha);
      }
    }

    // Update expanding shockwave rings
    for (let i = this.activeRings.length - 1; i >= 0; i--) {
      const r = this.activeRings[i];
      r.age += safeDt;
      if (r.age >= r.maxAge) {
        this.group.remove(r.mesh);
        r.material.dispose();
        this.activeRings.splice(i, 1);
        continue;
      }

      const t = r.age / r.maxAge;
      const eased = 1 - Math.pow(1 - t, 3);
      r.mesh.scale.setScalar(r.startScale + (r.endScale - r.startScale) * eased);
      r.material.opacity = Math.max(0, (1 - t) * (1 - t) * 0.92);
    }
  }

  public dispose(): void {
    for (const p of this.activeSprites) {
      this.group.remove(p.sprite);
      p.material.dispose();
    }
    this.activeSprites.length = 0;

    for (const r of this.activeRings) {
      this.group.remove(r.mesh);
      r.material.dispose();
    }
    this.activeRings.length = 0;

    this.ringGeometry.dispose();
    for (const tex of Object.values(this.textures)) {
      tex.dispose();
    }

    this.scene.remove(this.group);
  }
}
