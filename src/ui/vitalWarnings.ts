import type { PlayerState } from '../types';

export type VitalWarningKind = 'hunger' | 'water' | 'salt' | 'health';

export interface VitalWarningSnapshot {
  hunger: number; // 0..1 active layer opacity
  water: number; // 0..1 active layer opacity
  salt: number; // 0..1 active layer opacity
  health: number; // 0..1 active layer opacity
  active: VitalWarningKind[];
}

const STYLE_TAG_ID = 'alpine-goat-vital-warnings-style';
const HEALTH_LOSS_HOLD_SEC = 1.65;
const ACTIVE_THRESHOLD = 0.01;
const MULTI_WARNING_SCALE = 0.78;

const WARNING_KINDS: readonly VitalWarningKind[] = ['hunger', 'water', 'salt', 'health'];

const VITAL_WARNINGS_CSS = `
.vital-warning-overlay {
  position: fixed;
  top: 0;
  left: 0;
  width: 100vw;
  height: 25vh;
  pointer-events: none;
  overflow: hidden;
  z-index: 1;
  mask-image: linear-gradient(180deg, rgba(0, 0, 0, 1) 0%, rgba(0, 0, 0, 0.92) 64%, rgba(0, 0, 0, 0) 100%);
  -webkit-mask-image: linear-gradient(180deg, rgba(0, 0, 0, 1) 0%, rgba(0, 0, 0, 0.92) 64%, rgba(0, 0, 0, 0) 100%);
}

.vital-warn-layer {
  position: absolute;
  inset: 0;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.28s ease;
  will-change: opacity;
}

.vital-warn-layer svg {
  width: 100%;
  height: 100%;
  display: block;
}

.vital-warn-layer.warn-hunger {
  z-index: 1;
  background: linear-gradient(
    180deg,
    rgba(22, 163, 74, 0.24) 0%,
    rgba(22, 163, 74, 0.11) 52%,
    rgba(22, 163, 74, 0) 100%
  );
}

.vital-warn-layer.warn-water {
  z-index: 2;
  background: linear-gradient(
    180deg,
    rgba(14, 165, 233, 0.24) 0%,
    rgba(14, 165, 233, 0.11) 54%,
    rgba(14, 165, 233, 0) 100%
  );
}

.vital-warn-layer.warn-salt {
  z-index: 3;
  background: linear-gradient(
    180deg,
    rgba(103, 232, 249, 0.22) 0%,
    rgba(103, 232, 249, 0.10) 54%,
    rgba(103, 232, 249, 0) 100%
  );
}

.vital-warn-layer.warn-health {
  z-index: 4;
  background: linear-gradient(
    180deg,
    rgba(185, 28, 28, 0.30) 0%,
    rgba(153, 27, 27, 0.14) 52%,
    rgba(127, 29, 29, 0) 100%
  );
}

/* Pause decorative motion while layer is inactive */
.vital-warn-layer .vital-anim {
  animation-play-state: paused;
}

.vital-warn-layer.active .vital-anim {
  animation-play-state: running;
}

/* Hunger: gentle botanical sway */
.warn-hunger .leaf-sway-a {
  transform-box: fill-box;
  transform-origin: top center;
  animation: vital-leaf-sway 4.8s ease-in-out infinite;
}

.warn-hunger .leaf-sway-b {
  transform-box: fill-box;
  transform-origin: top center;
  animation: vital-leaf-sway 6.1s ease-in-out -1.8s infinite reverse;
}

.warn-hunger .leaf-sway-c {
  transform-box: fill-box;
  transform-origin: top center;
  animation: vital-leaf-sway 5.4s ease-in-out -3.1s infinite;
}

@keyframes vital-leaf-sway {
  0%, 100% {
    transform: rotate(-1.6deg) translateX(-3px);
  }
  50% {
    transform: rotate(1.9deg) translateX(4px);
  }
}

/* Water: glistening downward drift / bob */
.warn-water .drop-drift-a {
  animation: vital-drop-drift 3.8s ease-in-out infinite;
}

.warn-water .drop-drift-b {
  animation: vital-drop-drift 4.7s ease-in-out -1.4s infinite;
}

.warn-water .drop-drift-c {
  animation: vital-drop-drift 4.2s ease-in-out -2.6s infinite;
}

@keyframes vital-drop-drift {
  0%, 100% {
    transform: translateY(-4px);
    opacity: 0.88;
  }
  50% {
    transform: translateY(10px);
    opacity: 1;
  }
}

.warn-water .ripple-pulse {
  transform-box: fill-box;
  transform-origin: center;
  animation: vital-ripple-pulse 4.4s ease-out infinite;
}

@keyframes vital-ripple-pulse {
  0% {
    transform: scale(0.84);
    opacity: 0.55;
  }
  70% {
    transform: scale(1.18);
    opacity: 0.14;
  }
  100% {
    transform: scale(1.24);
    opacity: 0;
  }
}

/* Salt: crystalline shimmer */
.warn-salt .crystal-shimmer-a {
  transform-box: fill-box;
  transform-origin: top center;
  animation: vital-crystal-shimmer 3.2s ease-in-out infinite;
}

.warn-salt .crystal-shimmer-b {
  transform-box: fill-box;
  transform-origin: top center;
  animation: vital-crystal-shimmer 4.1s ease-in-out -1.5s infinite;
}

.warn-salt .crystal-shimmer-c {
  transform-box: fill-box;
  transform-origin: center;
  animation: vital-crystal-shimmer 2.9s ease-in-out -0.9s infinite;
}

@keyframes vital-crystal-shimmer {
  0%, 100% {
    filter: brightness(0.95);
    opacity: 0.86;
  }
  50% {
    filter: brightness(1.28) drop-shadow(0 0 6px rgba(165, 243, 252, 0.72));
    opacity: 1;
  }
}

/* Health: tense crimson pulse */
.warn-health .blood-pulse-a {
  transform-box: fill-box;
  transform-origin: top center;
  animation: vital-blood-pulse 1.55s ease-in-out infinite;
}

.warn-health .blood-pulse-b {
  transform-box: fill-box;
  transform-origin: top center;
  animation: vital-blood-pulse 1.95s ease-in-out -0.7s infinite;
}

@keyframes vital-blood-pulse {
  0%, 100% {
    transform: scaleY(0.985);
    opacity: 0.90;
  }
  38% {
    transform: scaleY(1.045);
    opacity: 1;
  }
  60% {
    transform: scaleY(1.00);
    opacity: 0.93;
  }
}

@media (prefers-reduced-motion: reduce) {
  .vital-warn-layer .vital-anim {
    animation: none !important;
  }
}
`;

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function f(num: number): string {
  return num.toFixed(1);
}

interface BladeSpec {
  x: number;
  w: number;
  len: number;
  curve: number;
  fill: string;
  opacity: number;
  vein?: boolean;
  dew?: number;
}

function renderGrassBlade(b: BladeSpec): string {
  const tipX = b.x + b.curve;
  const tipY = b.len;
  const c1x = b.x + b.curve * 0.25 - b.w * 0.42;
  const c1y = b.len * 0.36;
  const c2x = b.x + b.curve * 0.85 - b.w * 0.12;
  const c2y = b.len * 0.74;
  const r1x = b.x + b.curve * 0.82 + b.w * 0.56;
  const r1y = b.len * 0.68;
  const r2x = b.x + b.curve * 0.28 + b.w * 0.96;
  const r2y = b.len * 0.30;

  const path = [
    `M ${f(b.x)} -8`,
    `C ${f(c1x)} ${f(c1y)}, ${f(c2x)} ${f(c2y)}, ${f(tipX)} ${f(tipY)}`,
    `C ${f(r1x)} ${f(r1y)}, ${f(r2x)} ${f(r2y)}, ${f(b.x + b.w)} -8`,
    'Z',
  ].join(' ');

  let extra = '';
  if (b.vein !== false) {
    const mx0 = b.x + b.w * 0.48;
    const mcx = b.x + b.curve * 0.42 + b.w * 0.24;
    const mcy = b.len * 0.46;
    const mtx = b.x + b.curve * 0.92;
    const mty = b.len * 0.90;
    extra += `<path d="M ${f(mx0)} -4 Q ${f(mcx)} ${f(mcy)}, ${f(mtx)} ${f(mty)}" fill="none" stroke="#dcfce7" stroke-width="1.2" stroke-opacity="0.46" stroke-linecap="round"/>`;
  }
  if (b.dew !== undefined) {
    const dx = b.x + b.curve * b.dew + b.w * (0.28 * (1 - b.dew));
    const dy = b.len * b.dew;
    extra += `<ellipse cx="${f(dx)}" cy="${f(dy)}" rx="3.4" ry="4.4" fill="#ecfdf5" fill-opacity="0.72"/>`;
    extra += `<circle cx="${f(dx - 0.9)}" cy="${f(dy - 1.3)}" r="1.2" fill="#ffffff" fill-opacity="0.95"/>`;
  }

  return `<g opacity="${b.opacity.toFixed(2)}"><path d="${path}" fill="${b.fill}" stroke="#14532d" stroke-opacity="0.22" stroke-width="0.9"/>${extra}</g>`;
}

function renderBroadLeaf(cx: number, cy: number, len: number, width: number, angleDeg: number, fill: string, opacity: number): string {
  const hw = width * 0.5;
  const leafPath = `M 0 0 C ${f(-hw)} ${f(len * 0.26)}, ${f(-hw * 0.88)} ${f(len * 0.72)}, 0 ${f(len)} C ${f(hw * 0.88)} ${f(len * 0.72)}, ${f(hw)} ${f(len * 0.26)}, 0 0 Z`;
  const veins = [
    `M 0 2 L 0 ${f(len * 0.88)}`,
    `M 0 ${f(len * 0.26)} L ${f(-hw * 0.45)} ${f(len * 0.39)}`,
    `M 0 ${f(len * 0.26)} L ${f(hw * 0.45)} ${f(len * 0.39)}`,
    `M 0 ${f(len * 0.48)} L ${f(-hw * 0.42)} ${f(len * 0.62)}`,
    `M 0 ${f(len * 0.48)} L ${f(hw * 0.42)} ${f(len * 0.62)}`,
    `M 0 ${f(len * 0.68)} L ${f(-hw * 0.26)} ${f(len * 0.79)}`,
    `M 0 ${f(len * 0.68)} L ${f(hw * 0.26)} ${f(len * 0.79)}`,
  ].join(' ');
  return `<g transform="translate(${f(cx)} ${f(cy)}) rotate(${f(angleDeg)})" opacity="${opacity.toFixed(2)}">
    <path d="${leafPath}" fill="${fill}" stroke="#14532d" stroke-opacity="0.28" stroke-width="1"/>
    <path d="${veins}" fill="none" stroke="#dcfce7" stroke-width="1.1" stroke-opacity="0.52" stroke-linecap="round"/>
  </g>`;
}

function buildHungerSvg(): string {
  const backBlades: BladeSpec[] = [
    { x: 26, w: 30, len: 165, curve: 42, fill: 'url(#vw-hunger-deep)', opacity: 0.72 },
    { x: 118, w: 26, len: 128, curve: -24, fill: 'url(#vw-hunger-deep)', opacity: 0.66 },
    { x: 222, w: 32, len: 172, curve: 48, fill: 'url(#vw-hunger-deep)', opacity: 0.74 },
    { x: 302, w: 28, len: 146, curve: -34, fill: 'url(#vw-hunger-deep)', opacity: 0.68 },
    { x: 388, w: 34, len: 184, curve: 54, fill: 'url(#vw-hunger-deep)', opacity: 0.70 },
    { x: 478, w: 26, len: 132, curve: -26, fill: 'url(#vw-hunger-deep)', opacity: 0.64 },
    { x: 562, w: 30, len: 162, curve: 44, fill: 'url(#vw-hunger-deep)', opacity: 0.68 },
    { x: 646, w: 28, len: 144, curve: -38, fill: 'url(#vw-hunger-deep)', opacity: 0.66 },
    { x: 726, w: 34, len: 178, curve: 32, fill: 'url(#vw-hunger-deep)', opacity: 0.72 },
    { x: 814, w: 28, len: 148, curve: -46, fill: 'url(#vw-hunger-deep)', opacity: 0.68 },
    { x: 904, w: 32, len: 168, curve: 42, fill: 'url(#vw-hunger-deep)', opacity: 0.70 },
    { x: 992, w: 28, len: 152, curve: -36, fill: 'url(#vw-hunger-deep)', opacity: 0.68 },
    { x: 1076, w: 34, len: 186, curve: 48, fill: 'url(#vw-hunger-deep)', opacity: 0.72 },
    { x: 1164, w: 28, len: 142, curve: -34, fill: 'url(#vw-hunger-deep)', opacity: 0.66 },
    { x: 1262, w: 32, len: 168, curve: -44, fill: 'url(#vw-hunger-deep)', opacity: 0.72 },
    { x: 1378, w: 30, len: 158, curve: -38, fill: 'url(#vw-hunger-deep)', opacity: 0.70 },
  ];

  const midBlades: BladeSpec[] = [
    { x: -4, w: 26, len: 142, curve: 58, fill: 'url(#vw-hunger-mid)', opacity: 0.84, dew: 0.56 },
    { x: 78, w: 24, len: 118, curve: 32, fill: 'url(#vw-hunger-mid)', opacity: 0.76 },
    { x: 178, w: 24, len: 136, curve: -28, fill: 'url(#vw-hunger-mid)', opacity: 0.78 },
    { x: 262, w: 26, len: 188, curve: 62, fill: 'url(#vw-hunger-mid)', opacity: 0.86, dew: 0.62 },
    { x: 348, w: 22, len: 154, curve: -40, fill: 'url(#vw-hunger-mid)', opacity: 0.82 },
    { x: 432, w: 24, len: 166, curve: 48, fill: 'url(#vw-hunger-mid)', opacity: 0.84, dew: 0.48 },
    { x: 518, w: 26, len: 176, curve: -46, fill: 'url(#vw-hunger-mid)', opacity: 0.82 },
    { x: 604, w: 22, len: 148, curve: 36, fill: 'url(#vw-hunger-mid)', opacity: 0.78 },
    { x: 688, w: 24, len: 168, curve: -24, fill: 'url(#vw-hunger-mid)', opacity: 0.84, dew: 0.58 },
    { x: 774, w: 26, len: 184, curve: 54, fill: 'url(#vw-hunger-mid)', opacity: 0.85 },
    { x: 862, w: 22, len: 146, curve: -38, fill: 'url(#vw-hunger-mid)', opacity: 0.80, dew: 0.52 },
    { x: 948, w: 26, len: 178, curve: 52, fill: 'url(#vw-hunger-mid)', opacity: 0.84 },
    { x: 1034, w: 24, len: 158, curve: -48, fill: 'url(#vw-hunger-mid)', opacity: 0.82 },
    { x: 1122, w: 26, len: 182, curve: 38, fill: 'url(#vw-hunger-mid)', opacity: 0.86, dew: 0.64 },
    { x: 1212, w: 24, len: 138, curve: -42, fill: 'url(#vw-hunger-mid)', opacity: 0.78 },
    { x: 1320, w: 26, len: 156, curve: -54, fill: 'url(#vw-hunger-mid)', opacity: 0.84, dew: 0.54 },
  ];

  const frontBlades: BladeSpec[] = [
    { x: 54, w: 18, len: 106, curve: 46, fill: 'url(#vw-hunger-bright)', opacity: 0.88 },
    { x: 244, w: 18, len: 128, curve: -34, fill: 'url(#vw-hunger-bright)', opacity: 0.88 },
    { x: 326, w: 20, len: 148, curve: 62, fill: 'url(#vw-hunger-bright)', opacity: 0.90, dew: 0.70 },
    { x: 454, w: 16, len: 116, curve: -38, fill: 'url(#vw-hunger-bright)', opacity: 0.85 },
    { x: 586, w: 20, len: 152, curve: 44, fill: 'url(#vw-hunger-bright)', opacity: 0.90, dew: 0.66 },
    { x: 706, w: 16, len: 122, curve: 30, fill: 'url(#vw-hunger-bright)', opacity: 0.84 },
    { x: 838, w: 20, len: 154, curve: -58, fill: 'url(#vw-hunger-bright)', opacity: 0.90, dew: 0.68 },
    { x: 968, w: 18, len: 130, curve: -44, fill: 'url(#vw-hunger-bright)', opacity: 0.86 },
    { x: 1098, w: 20, len: 156, curve: 50, fill: 'url(#vw-hunger-bright)', opacity: 0.90, dew: 0.62 },
    { x: 1188, w: 18, len: 124, curve: -32, fill: 'url(#vw-hunger-bright)', opacity: 0.86 },
    { x: 1344, w: 18, len: 112, curve: -48, fill: 'url(#vw-hunger-bright)', opacity: 0.88 },
  ];

  const broadLeaves = [
    renderBroadLeaf(294, -6, 126, 48, -24, 'url(#vw-hunger-leaf)', 0.86),
    renderBroadLeaf(418, -8, 118, 44, 28, 'url(#vw-hunger-leaf-bright)', 0.84),
    renderBroadLeaf(542, -6, 134, 52, -18, 'url(#vw-hunger-leaf)', 0.88),
    renderBroadLeaf(668, -8, 112, 42, 22, 'url(#vw-hunger-leaf-bright)', 0.82),
    renderBroadLeaf(796, -6, 130, 50, -26, 'url(#vw-hunger-leaf)', 0.86),
    renderBroadLeaf(928, -8, 124, 46, 20, 'url(#vw-hunger-leaf-bright)', 0.86),
    renderBroadLeaf(1056, -6, 136, 52, -22, 'url(#vw-hunger-leaf)', 0.88),
    renderBroadLeaf(1152, -8, 114, 42, 30, 'url(#vw-hunger-leaf-bright)', 0.82),
    renderBroadLeaf(138, -6, 108, 40, 26, 'url(#vw-hunger-leaf)', 0.78),
    renderBroadLeaf(1296, -6, 116, 44, -28, 'url(#vw-hunger-leaf)', 0.80),
  ].join('');

  return `
    <svg viewBox="0 0 1440 240" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <defs>
        <linearGradient id="vw-hunger-deep" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#14532d" stop-opacity="0.92"/>
          <stop offset="55%" stop-color="#15803d" stop-opacity="0.82"/>
          <stop offset="100%" stop-color="#22c55e" stop-opacity="0.48"/>
        </linearGradient>
        <linearGradient id="vw-hunger-mid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#15803d" stop-opacity="0.92"/>
          <stop offset="50%" stop-color="#22c55e" stop-opacity="0.86"/>
          <stop offset="100%" stop-color="#4ade80" stop-opacity="0.62"/>
        </linearGradient>
        <linearGradient id="vw-hunger-bright" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#22c55e" stop-opacity="0.92"/>
          <stop offset="55%" stop-color="#4ade80" stop-opacity="0.88"/>
          <stop offset="100%" stop-color="#86efac" stop-opacity="0.72"/>
        </linearGradient>
        <linearGradient id="vw-hunger-leaf" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#15803d" stop-opacity="0.90"/>
          <stop offset="52%" stop-color="#22c55e" stop-opacity="0.82"/>
          <stop offset="100%" stop-color="#86efac" stop-opacity="0.68"/>
        </linearGradient>
        <linearGradient id="vw-hunger-leaf-bright" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#16a34a" stop-opacity="0.88"/>
          <stop offset="58%" stop-color="#4ade80" stop-opacity="0.84"/>
          <stop offset="100%" stop-color="#bbf7d0" stop-opacity="0.66"/>
        </linearGradient>
      </defs>
      <g class="vital-anim leaf-sway-b">${backBlades.map(renderGrassBlade).join('')}</g>
      <g class="vital-anim leaf-sway-c">${broadLeaves}</g>
      <g class="vital-anim leaf-sway-a">${midBlades.map(renderGrassBlade).join('')}</g>
      <g class="vital-anim leaf-sway-b">${frontBlades.map(renderGrassBlade).join('')}</g>
    </svg>
  `;
}

interface DropletSpec {
  x: number;
  y: number;
  h: number;
  w: number;
  group: 'a' | 'b' | 'c';
  trail?: number;
  ripple?: boolean;
}

function renderDroplet(d: DropletSpec): string {
  const hw = d.w * 0.5;
  const topY = -d.h * 0.58;
  const botY = d.h * 0.42;
  const bulgeY = d.h * 0.14;
  const teardrop = [
    `M 0 ${f(topY)}`,
    `C ${f(hw * 0.24)} ${f(topY + d.h * 0.28)}, ${f(hw * 1.12)} ${f(bulgeY - d.h * 0.12)}, ${f(hw * 0.96)} ${f(bulgeY)}`,
    `C ${f(hw * 0.86)} ${f(botY * 0.92)}, ${f(hw * 0.42)} ${f(botY)}, 0 ${f(botY)}`,
    `C ${f(-hw * 0.42)} ${f(botY)}, ${f(-hw * 0.86)} ${f(botY * 0.92)}, ${f(-hw * 0.96)} ${f(bulgeY)}`,
    `C ${f(-hw * 1.12)} ${f(bulgeY - d.h * 0.12)}, ${f(-hw * 0.24)} ${f(topY + d.h * 0.28)}, 0 ${f(topY)}`,
    'Z',
  ].join(' ');

  const glintArc = `M ${f(-hw * 0.38)} ${f(-d.h * 0.12)} Q ${f(-hw * 0.62)} ${f(d.h * 0.08)}, ${f(-hw * 0.30)} ${f(d.h * 0.26)}`;
  const bounceArc = `M ${f(hw * 0.18)} ${f(d.h * 0.31)} Q ${f(hw * 0.48)} ${f(d.h * 0.24)}, ${f(hw * 0.56)} ${f(d.h * 0.06)}`;

  let trailSvg = '';
  if (d.trail) {
    trailSvg = `<line x1="0" y1="${f(topY - 4)}" x2="0" y2="${f(topY - d.trail)}" stroke="url(#vw-water-trail)" stroke-width="${f(Math.max(1.2, d.w * 0.08))}" stroke-linecap="round"/>`;
    if (d.trail > 32) {
      trailSvg += `<circle cx="0" cy="${f(topY - d.trail * 0.52)}" r="${f(Math.max(1.8, d.w * 0.09))}" fill="#bae6fd" fill-opacity="0.72"/>`;
    }
  }

  let rippleSvg = '';
  if (d.ripple) {
    rippleSvg = `
      <ellipse class="vital-anim ripple-pulse" cx="0" cy="${f(botY + 5)}" rx="${f(hw * 1.45)}" ry="${f(hw * 0.36)}" fill="none" stroke="#bae6fd" stroke-opacity="0.52" stroke-width="1.3"/>
      <ellipse cx="0" cy="${f(botY + 5)}" rx="${f(hw * 2.15)}" ry="${f(hw * 0.50)}" fill="none" stroke="#38bdf8" stroke-opacity="0.28" stroke-width="0.9"/>
    `;
  }

  return `
    <g transform="translate(${f(d.x)} ${f(d.y)})">
      ${trailSvg}
      ${rippleSvg}
      <path d="${teardrop}" fill="url(#vw-water-drop)" stroke="#bae6fd" stroke-opacity="0.78" stroke-width="1.25"/>
      <path d="${glintArc}" fill="none" stroke="#ffffff" stroke-opacity="0.82" stroke-width="${f(Math.max(1.8, d.w * 0.10))}" stroke-linecap="round"/>
      <circle cx="${f(-hw * 0.24)}" cy="${f(-d.h * 0.22)}" r="${f(Math.max(1.6, d.w * 0.085))}" fill="#ffffff" fill-opacity="0.88"/>
      <path d="${bounceArc}" fill="none" stroke="#e0f2fe" stroke-opacity="0.56" stroke-width="${f(Math.max(1.1, d.w * 0.055))}" stroke-linecap="round"/>
    </g>
  `;
}

function buildWaterSvg(): string {
  // 20 varied translucent glossy blue teardrops and beads across the upper sky
  const droplets: DropletSpec[] = [
    { x: 96, y: 66, h: 48, w: 30, group: 'a', trail: 34 },
    { x: 184, y: 122, h: 36, w: 22, group: 'b', trail: 24 },
    { x: 268, y: 58, h: 66, w: 40, group: 'c', trail: 38, ripple: true },
    { x: 336, y: 142, h: 44, w: 28, group: 'a', trail: 30 },
    { x: 404, y: 84, h: 74, w: 46, group: 'b', trail: 44, ripple: true },
    { x: 472, y: 40, h: 34, w: 22, group: 'c', trail: 20 },
    { x: 526, y: 132, h: 58, w: 36, group: 'a', trail: 42 },
    { x: 598, y: 68, h: 48, w: 30, group: 'b', trail: 36 },
    { x: 668, y: 118, h: 76, w: 48, group: 'c', trail: 48, ripple: true },
    { x: 742, y: 54, h: 42, w: 26, group: 'a', trail: 28 },
    { x: 812, y: 138, h: 60, w: 38, group: 'b', trail: 40 },
    { x: 882, y: 74, h: 70, w: 44, group: 'c', trail: 44, ripple: true },
    { x: 948, y: 42, h: 34, w: 22, group: 'a', trail: 20 },
    { x: 1012, y: 116, h: 64, w: 40, group: 'b', trail: 42, ripple: true },
    { x: 1082, y: 62, h: 46, w: 28, group: 'c', trail: 32 },
    { x: 1146, y: 134, h: 54, w: 34, group: 'a', trail: 38 },
    { x: 1212, y: 78, h: 40, w: 26, group: 'b', trail: 26 },
    { x: 1288, y: 122, h: 58, w: 36, group: 'c', trail: 36, ripple: true },
    { x: 1358, y: 60, h: 42, w: 26, group: 'a', trail: 26 },
    { x: 628, y: 162, h: 28, w: 18, group: 'b' },
  ];

  const groupA = droplets.filter((d) => d.group === 'a').map(renderDroplet).join('');
  const groupB = droplets.filter((d) => d.group === 'b').map(renderDroplet).join('');
  const groupC = droplets.filter((d) => d.group === 'c').map(renderDroplet).join('');

  return `
    <svg viewBox="0 0 1440 240" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <defs>
        <radialGradient id="vw-water-drop" cx="35%" cy="32%" r="72%">
          <stop offset="0%" stop-color="#e0f2fe" stop-opacity="0.94"/>
          <stop offset="28%" stop-color="#7dd3fc" stop-opacity="0.86"/>
          <stop offset="62%" stop-color="#0ea5e9" stop-opacity="0.82"/>
          <stop offset="100%" stop-color="#0284c7" stop-opacity="0.92"/>
        </radialGradient>
        <linearGradient id="vw-water-trail" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#bae6fd" stop-opacity="0.72"/>
          <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <g opacity="0.45">
        <ellipse cx="404" cy="18" rx="92" ry="12" fill="none" stroke="#bae6fd" stroke-width="1.2"/>
        <ellipse cx="668" cy="16" rx="112" ry="13" fill="none" stroke="#7dd3fc" stroke-width="1.1"/>
        <ellipse cx="1012" cy="18" rx="96" ry="12" fill="none" stroke="#bae6fd" stroke-width="1.2"/>
      </g>
      <g class="vital-anim drop-drift-a">${groupA}</g>
      <g class="vital-anim drop-drift-b">${groupB}</g>
      <g class="vital-anim drop-drift-c">${groupC}</g>
    </svg>
  `;
}

function renderHexCrystal(x: number, y: number, len: number, hw: number, angleDeg: number): string {
  const shoulder = len * 0.72;
  const iwx = hw * 0.36;
  const outline = `${f(-hw)},0 ${f(hw)},0 ${f(hw)},${f(shoulder)} 0,${f(len)} ${f(-hw)},${f(shoulder)}`;
  const leftFacet = `${f(-hw)},0 ${f(-iwx)},0 ${f(-iwx)},${f(shoulder * 1.02)} ${f(-hw)},${f(shoulder)}`;
  const midFacet = `${f(-iwx)},0 ${f(iwx)},0 ${f(iwx)},${f(shoulder * 1.02)} ${f(-iwx)},${f(shoulder * 1.02)}`;
  const rightFacet = `${f(iwx)},0 ${f(hw)},0 ${f(hw)},${f(shoulder)} ${f(iwx)},${f(shoulder * 1.02)}`;
  const tipLeft = `${f(-hw)},${f(shoulder)} ${f(-iwx)},${f(shoulder * 1.02)} 0,${f(len)}`;
  const tipMid = `${f(-iwx)},${f(shoulder * 1.02)} ${f(iwx)},${f(shoulder * 1.02)} 0,${f(len)}`;
  const tipRight = `${f(iwx)},${f(shoulder * 1.02)} ${f(hw)},${f(shoulder)} 0,${f(len)}`;

  return `
    <g transform="translate(${f(x)} ${f(y)}) rotate(${f(angleDeg)})">
      <polygon points="${leftFacet}" fill="#ffffff" fill-opacity="0.86"/>
      <polygon points="${midFacet}" fill="#ecfeff" fill-opacity="0.72"/>
      <polygon points="${rightFacet}" fill="#22d3ee" fill-opacity="0.58"/>
      <polygon points="${tipLeft}" fill="#ecfeff" fill-opacity="0.82"/>
      <polygon points="${tipMid}" fill="#a5f3fc" fill-opacity="0.72"/>
      <polygon points="${tipRight}" fill="#0891b2" fill-opacity="0.54"/>
      <polygon points="${outline}" fill="none" stroke="#ffffff" stroke-opacity="0.88" stroke-width="1.15" stroke-linejoin="round"/>
      <line x1="${f(-iwx)}" y1="0" x2="${f(-iwx)}" y2="${f(shoulder * 1.02)}" stroke="#ffffff" stroke-opacity="0.65" stroke-width="0.9"/>
      <line x1="${f(iwx)}" y1="0" x2="${f(iwx)}" y2="${f(shoulder * 1.02)}" stroke="#cffafe" stroke-opacity="0.62" stroke-width="0.9"/>
      <line x1="${f(-iwx)}" y1="${f(shoulder * 1.02)}" x2="0" y2="${f(len)}" stroke="#ffffff" stroke-opacity="0.72" stroke-width="0.9"/>
    </g>
  `;
}

function renderOctahedron(x: number, y: number, rx: number, ry: number, angleDeg: number): string {
  const tl = `0,${f(-ry)} ${f(-rx)},0 0,0`;
  const tr = `0,${f(-ry)} ${f(rx)},0 0,0`;
  const bl = `0,${f(ry)} ${f(-rx)},0 0,0`;
  const br = `0,${f(ry)} ${f(rx)},0 0,0`;
  const outline = `0,${f(-ry)} ${f(rx)},0 0,${f(ry)} ${f(-rx)},0`;
  return `
    <g transform="translate(${f(x)} ${f(y)}) rotate(${f(angleDeg)})">
      <polygon points="${tl}" fill="#ffffff" fill-opacity="0.90"/>
      <polygon points="${tr}" fill="#a5f3fc" fill-opacity="0.76"/>
      <polygon points="${bl}" fill="#ecfeff" fill-opacity="0.74"/>
      <polygon points="${br}" fill="#22d3ee" fill-opacity="0.66"/>
      <polygon points="${outline}" fill="none" stroke="#ffffff" stroke-opacity="0.86" stroke-width="1.05" stroke-linejoin="round"/>
      <line x1="0" y1="${f(-ry)}" x2="0" y2="${f(ry)}" stroke="#ffffff" stroke-opacity="0.58" stroke-width="0.85"/>
    </g>
  `;
}

function renderSparkle(x: number, y: number, r: number): string {
  const d = `M 0 ${f(-r)} Q 0 0 ${f(r)} 0 Q 0 0 0 ${f(r)} Q 0 0 ${f(-r)} 0 Q 0 0 0 ${f(-r)} Z`;
  return `<path transform="translate(${f(x)} ${f(y)})" d="${d}" fill="#ffffff" fill-opacity="0.92"/>`;
}

function buildSaltSvg(): string {
  const prismsA = [
    renderHexCrystal(112, -8, 122, 18, 18),
    renderHexCrystal(148, -10, 96, 13, -14),
    renderHexCrystal(308, -12, 146, 22, 16),
    renderHexCrystal(348, -6, 108, 16, -22),
    renderHexCrystal(562, -10, 152, 24, 12),
    renderHexCrystal(608, -8, 114, 15, -18),
    renderHexCrystal(828, -12, 142, 21, -14),
    renderHexCrystal(870, -6, 106, 14, 20),
    renderHexCrystal(1092, -10, 156, 23, 14),
    renderHexCrystal(1134, -8, 112, 16, -20),
    renderHexCrystal(1324, -8, 126, 19, -16),
  ].join('');

  const prismsB = [
    renderHexCrystal(268, -6, 86, 13, 28),
    renderHexCrystal(438, -8, 126, 19, -12),
    renderHexCrystal(476, -6, 88, 12, 24),
    renderHexCrystal(704, -10, 136, 20, 8),
    renderHexCrystal(744, -6, 92, 13, -26),
    renderHexCrystal(964, -8, 128, 18, 16),
    renderHexCrystal(1004, -6, 90, 13, -22),
    renderHexCrystal(1206, -8, 104, 15, 22),
    renderHexCrystal(1284, -6, 84, 12, -28),
  ].join('');

  const floatingShards = [
    renderOctahedron(214, 108, 15, 22, 14),
    renderOctahedron(392, 136, 18, 28, -12),
    renderOctahedron(518, 114, 14, 21, 20),
    renderOctahedron(652, 144, 19, 29, -8),
    renderOctahedron(786, 118, 15, 24, 16),
    renderOctahedron(918, 140, 18, 27, -14),
    renderOctahedron(1048, 122, 14, 22, 18),
    renderOctahedron(1176, 142, 16, 25, -16),
    renderOctahedron(62, 116, 13, 20, -10),
    renderOctahedron(1378, 112, 14, 22, 12),
  ].join('');

  const sparkles = [
    renderSparkle(322, 122, 11),
    renderSparkle(446, 104, 8),
    renderSparkle(574, 132, 12),
    renderSparkle(708, 118, 10),
    renderSparkle(838, 112, 11),
    renderSparkle(972, 106, 9),
    renderSparkle(1106, 128, 12),
    renderSparkle(652, 144, 9),
    renderSparkle(918, 140, 8),
    renderSparkle(1312, 102, 9),
  ].join('');

  return `
    <svg viewBox="0 0 1440 240" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <defs>
        <filter id="vw-salt-glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="2.4" result="blur"/>
          <feMerge>
            <feMergeNode in="blur"/>
            <feMergeNode in="SourceGraphic"/>
          </feMerge>
        </filter>
      </defs>
      <g class="vital-anim crystal-shimmer-a" filter="url(#vw-salt-glow)">${prismsA}</g>
      <g class="vital-anim crystal-shimmer-b">${prismsB}</g>
      <g class="vital-anim crystal-shimmer-c" filter="url(#vw-salt-glow)">${floatingShards}${sparkles}</g>
    </svg>
  `;
}

interface BloodDripSpec {
  x: number;
  w: number;
  len: number;
  bulb: number;
  group: 'a' | 'b';
  detatchDrop?: number;
}

function renderBloodDrip(d: BloodDripSpec): string {
  const hw = d.w * 0.5;
  const neckW = hw * 0.44;
  const neckY = Math.max(24, d.len - d.bulb * 1.9);
  const bulbY = d.len - d.bulb * 0.85;
  const path = [
    `M ${f(d.x - hw * 1.38)} -4`,
    `C ${f(d.x - hw * 1.15)} 18, ${f(d.x - neckW)} ${f(neckY * 0.58)}, ${f(d.x - neckW * 0.86)} ${f(neckY)}`,
    `C ${f(d.x - d.bulb)} ${f(bulbY - d.bulb * 0.25)}, ${f(d.x - d.bulb * 0.96)} ${f(d.len)}, ${f(d.x)} ${f(d.len)}`,
    `C ${f(d.x + d.bulb * 0.96)} ${f(d.len)}, ${f(d.x + d.bulb)} ${f(bulbY - d.bulb * 0.25)}, ${f(d.x + neckW * 0.86)} ${f(neckY)}`,
    `C ${f(d.x + neckW)} ${f(neckY * 0.58)}, ${f(d.x + hw * 1.15)} 18, ${f(d.x + hw * 1.38)} -4`,
    'Z',
  ].join(' ');

  const highlight = `M ${f(d.x - d.bulb * 0.46)} ${f(bulbY - d.bulb * 0.36)} Q ${f(d.x - d.bulb * 0.62)} ${f(bulbY + d.bulb * 0.16)}, ${f(d.x - d.bulb * 0.26)} ${f(d.len - d.bulb * 0.28)}`;
  const neckGlint = `M ${f(d.x - neckW * 0.45)} 16 L ${f(d.x - neckW * 0.36)} ${f(neckY * 0.86)}`;

  let detached = '';
  if (d.detatchDrop) {
    const dy = d.len + d.detatchDrop;
    const r = Math.max(4.5, d.bulb * 0.46);
    const dropPath = `M ${f(d.x)} ${f(dy - r * 1.5)} C ${f(d.x + r * 0.95)} ${f(dy - r * 0.3)}, ${f(d.x + r)} ${f(dy + r * 0.95)}, ${f(d.x)} ${f(dy + r)} C ${f(d.x - r)} ${f(dy + r * 0.95)}, ${f(d.x - r * 0.95)} ${f(dy - r * 0.3)}, ${f(d.x)} ${f(dy - r * 1.5)} Z`;
    detached = `
      <path d="${dropPath}" fill="url(#vw-blood-grad)" stroke="#7f1d1d" stroke-opacity="0.45" stroke-width="0.9"/>
      <circle cx="${f(d.x - r * 0.32)}" cy="${f(dy + r * 0.08)}" r="${f(Math.max(1.2, r * 0.22))}" fill="#fecaca" fill-opacity="0.65"/>
    `;
  }

  return `
    <g>
      <path d="${path}" fill="url(#vw-blood-grad)" stroke="#7f1d1d" stroke-opacity="0.5" stroke-width="1"/>
      <path d="${neckGlint}" fill="none" stroke="#ef4444" stroke-opacity="0.48" stroke-width="1.6" stroke-linecap="round"/>
      <path d="${highlight}" fill="none" stroke="#fecaca" stroke-opacity="0.48" stroke-width="${f(Math.max(1.8, d.bulb * 0.18))}" stroke-linecap="round"/>
      ${detached}
    </g>
  `;
}

function buildHealthSvg(): string {
  const poolingBand = `
    M -10 -4 L 1450 -4 L 1450 28
    Q 1390 48, 1322 24 Q 1244 46, 1172 22 Q 1102 52, 1024 24
    Q 948 54, 868 20 Q 796 50, 720 26 Q 642 54, 566 22
    Q 488 52, 408 20 Q 332 48, 256 26 Q 178 46, 98 22
    Q 38 42, -10 24 Z
  `;

  const drips: BloodDripSpec[] = [
    { x: 58, w: 30, len: 108, bulb: 13, group: 'a' },
    { x: 146, w: 24, len: 82, bulb: 10, group: 'b' },
    { x: 256, w: 34, len: 152, bulb: 16, group: 'a', detatchDrop: 24 },
    { x: 326, w: 22, len: 94, bulb: 11, group: 'b' },
    { x: 404, w: 38, len: 178, bulb: 18, group: 'a', detatchDrop: 22 },
    { x: 472, w: 26, len: 116, bulb: 13, group: 'b' },
    { x: 556, w: 36, len: 164, bulb: 17, group: 'a' },
    { x: 632, w: 22, len: 88, bulb: 10, group: 'b' },
    { x: 716, w: 40, len: 192, bulb: 19, group: 'a', detatchDrop: 20 },
    { x: 794, w: 26, len: 112, bulb: 12, group: 'b' },
    { x: 874, w: 36, len: 168, bulb: 17, group: 'a', detatchDrop: 24 },
    { x: 948, w: 24, len: 96, bulb: 11, group: 'b' },
    { x: 1028, w: 38, len: 182, bulb: 18, group: 'a' },
    { x: 1104, w: 26, len: 124, bulb: 13, group: 'b' },
    { x: 1188, w: 34, len: 148, bulb: 15, group: 'a', detatchDrop: 24 },
    { x: 1284, w: 26, len: 106, bulb: 12, group: 'b' },
    { x: 1372, w: 32, len: 128, bulb: 14, group: 'a' },
  ];

  const splatterArcs = `
    <g opacity="0.46">
      <path d="M 338 56 Q 380 86, 446 72" fill="none" stroke="#dc2626" stroke-width="3.2" stroke-linecap="round"/>
      <circle cx="458" cy="70" r="4.5" fill="#b91c1c"/>
      <circle cx="472" cy="64" r="2.8" fill="#ef4444"/>
      <path d="M 604 68 Q 666 106, 762 78" fill="none" stroke="#b91c1c" stroke-width="3.6" stroke-linecap="round"/>
      <circle cx="778" cy="72" r="5" fill="#dc2626"/>
      <circle cx="792" cy="66" r="3" fill="#ef4444"/>
      <path d="M 926 62 Q 974 96, 1054 74" fill="none" stroke="#dc2626" stroke-width="3.2" stroke-linecap="round"/>
      <circle cx="1070" cy="70" r="4.6" fill="#b91c1c"/>
      <circle cx="1084" cy="62" r="2.6" fill="#ef4444"/>
      <ellipse cx="486" cy="144" rx="5.2" ry="7.4" fill="#dc2626" opacity="0.72" transform="rotate(14 486 144)"/>
      <ellipse cx="648" cy="128" rx="4.2" ry="6.2" fill="#b91c1c" opacity="0.68" transform="rotate(-12 648 128)"/>
      <ellipse cx="964" cy="136" rx="4.8" ry="6.8" fill="#dc2626" opacity="0.72" transform="rotate(18 964 136)"/>
    </g>
  `;

  const groupA = drips.filter((d) => d.group === 'a').map(renderBloodDrip).join('');
  const groupB = drips.filter((d) => d.group === 'b').map(renderBloodDrip).join('');

  return `
    <svg viewBox="0 0 1440 240" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <defs>
        <linearGradient id="vw-blood-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#7f1d1d" stop-opacity="0.96"/>
          <stop offset="42%" stop-color="#b91c1c" stop-opacity="0.92"/>
          <stop offset="78%" stop-color="#dc2626" stop-opacity="0.88"/>
          <stop offset="100%" stop-color="#ef4444" stop-opacity="0.92"/>
        </linearGradient>
      </defs>
      ${splatterArcs}
      <path d="${poolingBand}" fill="url(#vw-blood-grad)"/>
      <g class="vital-anim blood-pulse-a">${groupA}</g>
      <g class="vital-anim blood-pulse-b">${groupB}</g>
    </svg>
  `;
}

export class VitalWarningOverlay {
  private readonly root: HTMLDivElement;
  private readonly styleEl: HTMLStyleElement;
  private readonly layers: Record<VitalWarningKind, HTMLDivElement>;

  private prevHealth: number | null = null;
  private healthLossTimer = 0;
  private snapshot: VitalWarningSnapshot = {
    hunger: 0,
    water: 0,
    salt: 0,
    health: 0,
    active: [],
  };

  constructor(parent: HTMLElement) {
    let styleEl = document.getElementById(STYLE_TAG_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_TAG_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = VITAL_WARNINGS_CSS;
    this.styleEl = styleEl;

    const root = document.createElement('div');
    root.className = 'vital-warning-overlay';
    root.setAttribute('aria-hidden', 'true');
    this.root = root;

    this.layers = {
      hunger: this.createLayer('hunger', buildHungerSvg()),
      water: this.createLayer('water', buildWaterSvg()),
      salt: this.createLayer('salt', buildSaltSvg()),
      health: this.createLayer('health', buildHealthSvg()),
    };

    for (const kind of WARNING_KINDS) {
      this.root.appendChild(this.layers[kind]);
    }

    parent.insertBefore(this.root, parent.firstChild);
  }

  private createLayer(kind: VitalWarningKind, svgMarkup: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = `vital-warn-layer warn-${kind}`;
    el.innerHTML = svgMarkup;
    return el;
  }

  update(player: PlayerState, dt: number): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));

    if (this.prevHealth !== null && player.health < this.prevHealth - 0.01) {
      this.healthLossTimer = HEALTH_LOSS_HOLD_SEC;
    } else {
      this.healthLossTimer = Math.max(0, this.healthLossTimer - safeDt);
    }
    this.prevHealth = player.health;

    const hungerRatio = clamp01(player.hunger / Math.max(1, player.maxHunger));
    const waterRatio = clamp01(player.water / Math.max(1, player.maxWater));
    const saltRatio = clamp01(player.salt / Math.max(1, player.maxSalt));
    const healthRatio = clamp01(player.health / Math.max(1, player.maxHealth));

    let hunger =
      hungerRatio < 0.25 ? 0.48 + 0.34 * clamp01((0.25 - hungerRatio) / 0.25) : 0;
    let water =
      waterRatio < 0.25 ? 0.48 + 0.34 * clamp01((0.25 - waterRatio) / 0.25) : 0;
    let salt =
      saltRatio < 0.2 && player.mineralRushTimer <= 0
        ? 0.48 + 0.34 * clamp01((0.2 - saltRatio) / 0.2)
        : 0;

    const lowHealthOp =
      healthRatio < 0.3 ? 0.52 + 0.36 * clamp01((0.3 - healthRatio) / 0.3) : 0;
    const lossHealthOp =
      this.healthLossTimer > 0
        ? Math.min(0.84, 0.42 + 0.42 * (this.healthLossTimer / HEALTH_LOSS_HOLD_SEC))
        : 0;
    const health = Math.max(lowHealthOp, lossHealthOp);

    const activeCount =
      (hunger > ACTIVE_THRESHOLD ? 1 : 0) +
      (water > ACTIVE_THRESHOLD ? 1 : 0) +
      (salt > ACTIVE_THRESHOLD ? 1 : 0) +
      (health > ACTIVE_THRESHOLD ? 1 : 0);

    if (activeCount >= 2) {
      hunger *= MULTI_WARNING_SCALE;
      water *= MULTI_WARNING_SCALE;
      salt *= MULTI_WARNING_SCALE;
    }

    const values: Record<VitalWarningKind, number> = { hunger, water, salt, health };
    const active: VitalWarningKind[] = [];

    for (const kind of WARNING_KINDS) {
      const op = values[kind];
      const layer = this.layers[kind];
      layer.style.opacity = op.toFixed(3);
      const isActive = op > ACTIVE_THRESHOLD;
      layer.classList.toggle('active', isActive);
      if (isActive) active.push(kind);
    }

    this.snapshot = { hunger, water, salt, health, active };
  }

  reset(): void {
    this.prevHealth = null;
    this.healthLossTimer = 0;

    for (const kind of WARNING_KINDS) {
      const layer = this.layers[kind];
      layer.style.opacity = '0.000';
      layer.classList.remove('active');
    }

    this.snapshot = {
      hunger: 0,
      water: 0,
      salt: 0,
      health: 0,
      active: [],
    };
  }

  getSnapshot(): VitalWarningSnapshot {
    return {
      ...this.snapshot,
      active: [...this.snapshot.active],
    };
  }

  dispose(): void {
    this.root.remove();
    this.styleEl.remove();
  }
}
