import type {
  CrowStatus,
  DangerInfo,
  InteractPrompt,
  MapArchetype,
  MapInfo,
  MinimapBlip,
  PlayerState,
  PredatorKind,
  RivalStatus,
} from '../types';
import { VitalWarningOverlay, type VitalWarningSnapshot } from './vitalWarnings';

export interface HudCallbacks {
  onStart: () => void;
  onRestart: () => void;
  onToggleMute: () => boolean;
  onNewMap: (seed?: string) => void;
}

export type ToastTone = 'info' | 'good' | 'love' | 'danger';

const MINIMAP_SIZE = 140;
const CARDINAL_HALF_ANGLE_DEG = 20;
const TOAST_MAX = 4;
const TOAST_LIFETIME_MS = 3200;
const STYLE_TAG_ID = 'alpine-goat-hud-scoped-style';

const SCOPED_CSS = `
/* Scoped additions for Alpine Goat HUD telemetry, crest, and toast tones */
.hud-left {
  position: fixed;
  top: 18px;
  left: 18px;
  width: 248px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  pointer-events: none;
  z-index: 3;
}

.hud-left .hud-vitals,
.hud-left .hud-telemetry {
  position: relative;
  top: auto;
  left: auto;
  width: 100%;
}

.hud-telemetry {
  padding: 9px 12px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
}

.hud-telemetry.on-cliff {
  background: rgba(6, 46, 38, 0.72);
  border-color: rgba(110, 231, 183, 0.72);
  box-shadow: 0 10px 30px rgba(16, 185, 129, 0.28), 0 0 18px rgba(253, 224, 71, 0.22);
}

.telemetry-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  font-variant-numeric: tabular-nums;
  color: #e2f1ff;
}

.telemetry-metrics {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.telemetry-slope-pill {
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  background: rgba(255, 255, 255, 0.1);
  color: #e0f2fe;
  border: 1px solid rgba(255, 255, 255, 0.14);
}

.hud-telemetry.on-cliff .telemetry-slope-pill {
  background: linear-gradient(90deg, #34d399, #fde047);
  color: #052e16;
  border-color: rgba(254, 249, 195, 0.85);
}

.cliff-grip-banner {
  display: none;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #a7f3d0;
  text-shadow: 0 0 10px rgba(52, 211, 153, 0.55);
}

.telemetry-map {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: rgba(186, 230, 253, 0.84);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-top: 4px;
  border-top: 1px solid rgba(255, 255, 255, 0.09);
  font-variant-numeric: tabular-nums;
}

.telemetry-map.hidden {
  display: none;
}

.hud-telemetry.on-cliff .telemetry-map {
  color: rgba(167, 243, 208, 0.9);
  border-top-color: rgba(110, 231, 183, 0.24);
}

.hud-telemetry.on-cliff .cliff-grip-banner {
  display: flex;
}

.cliff-grip-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #fde047;
  box-shadow: 0 0 8px #fde047;
  flex-shrink: 0;
  animation: cliff-dot-pulse 0.8s ease-in-out infinite alternate;
}

@keyframes cliff-dot-pulse {
  from { opacity: 0.65; transform: scale(0.9); }
  to { opacity: 1; transform: scale(1.2); }
}

.vital-row.low .vital-track {
  border-color: rgba(248, 113, 113, 0.85);
  box-shadow: 0 0 12px rgba(239, 68, 68, 0.5);
}

.vital-row.low .vital-label {
  color: #fca5a5;
}

.toast-item.tone-good {
  background: rgba(6, 56, 38, 0.86);
  border-color: rgba(110, 231, 183, 0.52);
  color: #ecfdf5;
}

.toast-item.tone-love {
  background: rgba(88, 22, 54, 0.86);
  border-color: rgba(249, 168, 212, 0.58);
  color: #fdf2f8;
}

.toast-item.tone-danger {
  background: rgba(115, 22, 22, 0.88);
  border-color: rgba(252, 165, 165, 0.62);
  color: #fef2f2;
}

.toast-item.tone-info {
  background: rgba(12, 28, 46, 0.85);
  border-color: rgba(125, 211, 252, 0.4);
  color: #f0f9ff;
}

.title-crest {
  display: flex;
  justify-content: center;
  margin: 0 auto 4px;
}

.title-crest svg {
  width: 60px;
  height: 38px;
  filter: drop-shadow(0 4px 14px rgba(103, 232, 249, 0.35));
}

.feature-chips {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 5px;
  margin: 0 0 9px;
}

.feature-chip {
  padding: 2.5px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  color: #e0f2fe;
  background: rgba(14, 116, 144, 0.28);
  border: 1px solid rgba(103, 232, 249, 0.3);
}

.overlay-screen {
  background: linear-gradient(
    180deg,
    rgba(8, 18, 30, 0.14) 0%,
    rgba(6, 14, 24, 0.38) 100%
  );
  padding: 14px;
}

.overlay-card {
  width: min(560px, 94vw);
  padding: 16px 24px 18px;
  background: rgba(10, 18, 30, 0.72);
  max-height: 94vh;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(186, 230, 253, 0.32) transparent;
}

.overlay-card .title-eyebrow {
  margin-bottom: 3px;
  font-size: 10px;
}

.overlay-card .title-heading {
  margin: 0 0 5px;
  font-size: clamp(23px, 3.1vw, 30px);
}

.overlay-card .title-subtitle {
  margin: 0 0 9px;
  font-size: 12.5px;
  line-height: 1.35;
}

.controls-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px 10px;
  margin: 0 0 9px;
  padding: 8px 11px;
  text-align: left;
  font-size: 11.5px;
  background: rgba(255, 255, 255, 0.045);
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.09);
}

.controls-item {
  display: flex;
  align-items: center;
  gap: 7px;
  color: rgba(226, 240, 255, 0.88);
  line-height: 1.25;
}

.controls-item .kbd {
  flex-shrink: 0;
  padding: 2px 6px;
  font-size: 10px;
}

.overlay-card .goals-summary {
  margin: 0 0 10px;
  padding: 7px 11px;
  font-size: 11.5px;
  line-height: 1.38;
}

.overlay-card .primary-btn {
  min-width: 172px;
  padding: 10px 26px;
  font-size: 13.5px;
}

.secondary-btn {
  pointer-events: auto;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: 999px;
  border: 1px solid rgba(186, 230, 253, 0.32);
  background: rgba(15, 32, 52, 0.78);
  color: #e0f2fe;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  white-space: nowrap;
  transition: transform 0.12s ease, background 0.15s ease, border-color 0.15s ease;
}

.secondary-btn:hover {
  background: rgba(26, 52, 82, 0.88);
  border-color: rgba(186, 230, 253, 0.56);
  transform: translateY(-1px);
}

.secondary-btn:active {
  transform: translateY(0);
}

/* Title Map Picker */
.map-picker {
  margin: 0 0 11px;
  padding: 8px 11px;
  border-radius: 12px;
  background: rgba(15, 29, 46, 0.58);
  border: 1px solid rgba(125, 211, 252, 0.24);
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: left;
}

.map-picker-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.map-picker-name {
  font-size: 12px;
  font-weight: 800;
  color: #f0f9ff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.map-picker-archetype {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: #bae6fd;
  background: rgba(14, 116, 144, 0.34);
  border: 1px solid rgba(103, 232, 249, 0.32);
}

.map-picker-controls {
  display: flex;
  align-items: center;
  gap: 7px;
}

.map-seed-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 31px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(186, 230, 253, 0.26);
  background: rgba(6, 14, 24, 0.65);
  color: #e0f2fe;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  outline: none;
  user-select: text;
  -webkit-user-select: text;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.map-seed-input::placeholder {
  color: rgba(186, 230, 253, 0.42);
  font-weight: 600;
  letter-spacing: 0.05em;
}

.map-seed-input:focus {
  border-color: rgba(103, 232, 249, 0.78);
  box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.24);
}

.map-reroll-btn {
  flex-shrink: 0;
  height: 31px;
  padding: 0 12px;
  border-radius: 8px;
  font-size: 11.5px;
}

.overlay-card .gameover-cause {
  margin: 0 0 16px;
}

.overlay-card .gameover-stats {
  margin: 0 0 16px;
}

.hud-top-actions {
  order: -1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  z-index: 3;
}

.hud-right .mute-btn {
  order: 0;
  white-space: nowrap;
}

.new-map-btn {
  pointer-events: auto;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 7px 11px;
  border-radius: 999px;
  color: var(--text-main);
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  white-space: nowrap;
  transition: transform 0.12s ease, background 0.15s ease, border-color 0.15s ease;
}

.new-map-btn:hover {
  background: rgba(24, 42, 62, 0.78);
  border-color: rgba(220, 240, 255, 0.42);
  transform: translateY(-1px);
}

.new-map-btn:active {
  transform: translateY(0);
}

.action-icon {
  font-size: 13px;
  line-height: 1;
}

.minimap-legend {
  position: absolute;
  bottom: -20px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  font-size: 9px;
  font-weight: 700;
  color: rgba(226, 240, 255, 0.78);
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);
  pointer-events: none;
}

.legend-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  margin-right: 2px;
  vertical-align: middle;
}

.predator-warning-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #fca5a5;
  box-shadow: 0 0 10px #f87171;
  flex-shrink: 0;
}

.predator-warning.alert .predator-warning-dot {
  background: #fde047;
  box-shadow: 0 0 10px #facc15;
}

.predator-warning.crow-dizzy {
  background: rgba(46, 16, 68, 0.88);
  border-color: rgba(192, 132, 252, 0.72);
  color: #f3e8ff;
  box-shadow: 0 8px 28px rgba(88, 28, 135, 0.58), 0 0 18px rgba(168, 85, 247, 0.42);
  animation: crow-warning-pulse 0.9s ease-in-out infinite alternate;
}

.predator-warning.crow-dizzy .predator-warning-dot {
  background: #d8b4fe;
  box-shadow: 0 0 10px #a855f7;
}

@keyframes crow-warning-pulse {
  from { box-shadow: 0 0 14px rgba(126, 34, 206, 0.5); }
  to { box-shadow: 0 0 28px rgba(192, 132, 252, 0.92); }
}

.danger-vignette.crow-dizzy {
  background: radial-gradient(
    ellipse at center,
    rgba(30, 12, 54, 0) 36%,
    rgba(59, 7, 100, 0.48) 76%,
    rgba(15, 7, 28, 0.86) 100%
  );
}

.muted-icon {
  font-size: 13px;
  line-height: 1;
}

/* Light-touch Sky Cardinal Indicator */
.sky-cardinal {
  position: fixed;
  top: 18px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0.08em;
  line-height: 1;
  color: rgba(248, 250, 252, 0.92);
  text-shadow: 0 2px 10px rgba(0, 0, 0, 0.58), 0 0 2px rgba(0, 0, 0, 0.45);
  pointer-events: none;
  user-select: none;
  opacity: 0;
  transition: opacity 0.14s ease;
  z-index: 3;
}

.predator-warning {
  top: 52px;
  z-index: 3;
}

.minimap-compass {
  display: none;
}

.hud-right {
  gap: 8px;
  z-index: 3;
}

/* Alpha Rivalry Duel Card */
.alpha-duel {
  width: 210px;
  padding: 8px 11px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-color: rgba(253, 224, 71, 0.28);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.alpha-duel.hidden {
  display: none;
}

.alpha-duel.rival-leading {
  border-color: rgba(250, 204, 21, 0.56);
  box-shadow: 0 10px 28px rgba(4, 10, 18, 0.45), 0 0 14px rgba(250, 204, 21, 0.16);
}

.alpha-duel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
  line-height: 1.15;
}

.alpha-duel-side {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: rgba(226, 240, 255, 0.76);
  white-space: nowrap;
  transition: color 0.18s ease, text-shadow 0.18s ease;
}

.alpha-duel-side.leading {
  color: #fde047;
  text-shadow: 0 0 10px rgba(250, 204, 21, 0.58);
}

.alpha-duel-side.rival.knocked-out {
  opacity: 0.55;
}

.alpha-duel-vs {
  font-size: 9px;
  font-weight: 700;
  color: rgba(226, 240, 255, 0.38);
  text-transform: uppercase;
}

.alpha-duel-bar {
  position: relative;
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.08);
  overflow: hidden;
  display: flex;
}

.alpha-duel-bar::after {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 1px;
  background: rgba(255, 255, 255, 0.32);
  transform: translateX(-0.5px);
  pointer-events: none;
}

.alpha-duel-fill-player {
  height: 100%;
  width: 50%;
  background: linear-gradient(90deg, #06b6d4, #34d399);
  transition: width 0.2s ease;
}

.alpha-duel-fill-rival {
  height: 100%;
  width: 50%;
  background: linear-gradient(90deg, #f59e0b, #fde047);
  transition: width 0.2s ease;
}

.alpha-duel-jev {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.2;
  color: rgba(226, 240, 255, 0.82);
}

.jev-status-left {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
}

.jev-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: #fbbf24;
}

.jev-dot.live {
  background: #4ade80;
  box-shadow: 0 0 7px rgba(74, 222, 128, 0.9);
}

.jev-dot.connecting {
  background: #fbbf24;
  box-shadow: 0 0 7px rgba(251, 191, 36, 0.85);
  animation: jev-dot-pulse 0.85s ease-in-out infinite alternate;
}

.jev-dot.error {
  background: #f87171;
  box-shadow: 0 0 7px rgba(248, 113, 113, 0.9);
}

@keyframes jev-dot-pulse {
  from { opacity: 0.45; transform: scale(0.85); }
  to { opacity: 1; transform: scale(1.18); }
}

.jev-directive {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.jev-directive.error {
  color: #fca5a5;
}

.jev-latency {
  flex-shrink: 0;
  font-size: 9.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: rgba(186, 230, 253, 0.72);
}

/* Golden Rival interact prompt & title chip */
.interact-prompt.type-goat_rival {
  border-color: rgba(253, 224, 71, 0.56);
}

.interact-prompt.type-goat_rival .interact-key {
  background: #fde047;
  color: #422006;
}

.feature-chip.rival-chip {
  background: rgba(161, 98, 7, 0.28);
  border-color: rgba(253, 224, 71, 0.42);
  color: #fef08a;
}

/* Game Over Alpha Rivalry Verdict */
.overlay-card .gameover-cause {
  margin: 0 0 10px;
}

.gameover-rivalry {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 0 auto 8px;
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: #f8fafc;
}

.gameover-rivalry.hidden {
  display: none;
}

.gameover-rivalry.win {
  background: rgba(234, 179, 8, 0.18);
  border-color: rgba(253, 224, 71, 0.58);
  color: #fef08a;
  box-shadow: 0 0 18px rgba(250, 204, 21, 0.16);
}

.gameover-rivalry.loss {
  background: rgba(245, 158, 11, 0.14);
  border-color: rgba(251, 191, 36, 0.44);
  color: #fde68a;
}

.gameover-rivalry.tie {
  background: rgba(56, 189, 248, 0.14);
  border-color: rgba(125, 211, 252, 0.44);
  color: #e0f2fe;
}

.gameover-map-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  margin: 0 auto 14px;
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  color: #bae6fd;
  background: rgba(14, 116, 144, 0.22);
  border: 1px solid rgba(103, 232, 249, 0.28);
}

.gameover-map-chip.hidden {
  display: none;
}

.gameover-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  flex-wrap: wrap;
}

.gameover-new-map-btn {
  min-width: 148px;
  padding: 10px 22px;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
`;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatPredatorName(kind: PredatorKind): string {
  switch (kind) {
    case 'wolf':
      return 'WOLF';
    case 'lion':
      return 'MOUNTAIN LION';
    case 'bear':
      return 'GRIZZLY BEAR';
  }
}

function formatArchetypeLabel(archetype: MapArchetype): string {
  switch (archetype) {
    case 'grand_wall':
      return 'Grand Wall';
    case 'twin_peaks':
      return 'Twin Peaks';
    case 'caldera_spires':
      return 'Caldera Spires';
    case 'ridge_cascade':
      return 'Ridge Cascade';
    default: {
      const raw: string = archetype;
      return raw
        .split('_')
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
        .join(' ');
    }
  }
}

function formatSeedTag(seed: string): string {
  const cleaned = seed.trim();
  if (!cleaned) return '';
  return cleaned.startsWith('#') ? cleaned : `#${cleaned}`;
}

export class HudController {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;
  private styleEl: HTMLStyleElement;
  private muted = false;

  // Root layers
  private readonly vignetteEl: HTMLDivElement;
  private readonly hudLayerEl: HTMLDivElement;
  private readonly vitalWarnings: VitalWarningOverlay;
  private readonly titleOverlayEl: HTMLDivElement;
  private readonly gameOverOverlayEl: HTMLDivElement;

  // Vitals
  private readonly healthRow: HTMLDivElement;
  private readonly healthFill: HTMLDivElement;
  private readonly healthVal: HTMLSpanElement;
  private readonly hungerRow: HTMLDivElement;
  private readonly hungerFill: HTMLDivElement;
  private readonly hungerVal: HTMLSpanElement;
  private readonly waterRow: HTMLDivElement;
  private readonly waterFill: HTMLDivElement;
  private readonly waterVal: HTMLSpanElement;
  private readonly saltyThirstBadge: HTMLDivElement;
  private readonly saltRow: HTMLDivElement;
  private readonly saltFill: HTMLDivElement;
  private readonly saltVal: HTMLSpanElement;
  private readonly mineralRushBadge: HTMLDivElement;
  private readonly staminaFill: HTMLDivElement;
  private readonly staminaVal: HTMLSpanElement;

  // Telemetry / Cliff-Grip
  private readonly telemetryEl: HTMLDivElement;
  private readonly altitudeEl: HTMLSpanElement;
  private readonly slopeEl: HTMLSpanElement;
  private readonly telemetryMapEl: HTMLDivElement;
  private readonly cliffGripTextEl: HTMLSpanElement;

  // Title map picker
  private readonly mapPickerNameEl: HTMLSpanElement;
  private readonly mapPickerArchetypeEl: HTMLSpanElement;
  private readonly mapSeedInput: HTMLInputElement;
  private readonly titleNewMapBtn: HTMLButtonElement;

  // Stats & controls
  private readonly statGrass: HTMLSpanElement;
  private readonly statSalt: HTMLSpanElement;
  private readonly statWater: HTMLSpanElement;
  private readonly statHeadbutts: HTMLSpanElement;
  private readonly statKids: HTMLSpanElement;
  private readonly statTime: HTMLSpanElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly hudNewMapBtn: HTMLButtonElement;

  // Alpha Rivalry Duel Card
  private readonly alphaDuelEl: HTMLDivElement;
  private readonly duelPlayerSide: HTMLSpanElement;
  private readonly duelRivalSide: HTMLSpanElement;
  private readonly duelPlayerScore: HTMLSpanElement;
  private readonly duelRivalScore: HTMLSpanElement;
  private readonly duelPlayerFill: HTMLDivElement;
  private readonly duelRivalFill: HTMLDivElement;
  private readonly jevDotEl: HTMLSpanElement;
  private readonly jevDirectiveEl: HTMLSpanElement;
  private readonly jevLatencyEl: HTMLSpanElement;

  // Light-touch Sky Cardinal
  private readonly skyCardinalEl: HTMLDivElement;
  private lastSkyCardinal = '';

  // Minimap
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D | null;
  private minimapDpr = 1;

  // Warnings, prompt, toasts
  private readonly warningEl: HTMLDivElement;
  private readonly warningTextEl: HTMLSpanElement;
  private readonly promptEl: HTMLDivElement;
  private readonly promptKeyEl: HTMLSpanElement;
  private readonly promptLabelEl: HTMLSpanElement;
  private readonly toastStackEl: HTMLDivElement;
  private readonly toastTimers = new Set<number>();

  // Game Over
  private readonly gameOverCauseEl: HTMLParagraphElement;
  private readonly gameOverRivalryEl: HTMLDivElement;
  private readonly gameOverMapChipEl: HTMLDivElement;
  private readonly goTimeEl: HTMLSpanElement;
  private readonly goGrassEl: HTMLSpanElement;
  private readonly goSaltEl: HTMLSpanElement;
  private readonly goWaterEl: HTMLSpanElement;
  private readonly goHeadbuttsEl: HTMLSpanElement;
  private readonly goKidsEl: HTMLSpanElement;

  // Buttons for cleanup
  private readonly playBtn: HTMLButtonElement;
  private readonly restartBtn: HTMLButtonElement;
  private readonly gameOverNewMapBtn: HTMLButtonElement;

  private readonly onPlayClick: () => void;
  private readonly onRestartClick: () => void;
  private readonly onMuteClick: () => void;
  private readonly onTitleNewMapClick: () => void;
  private readonly onHudNewMapClick: () => void;
  private readonly onGameOverNewMapClick: () => void;
  private readonly onSeedKeyDown: (e: KeyboardEvent) => void;
  private readonly onSeedKeyUp: (e: KeyboardEvent) => void;

  private animClock = 0;
  private lastPerfNow = performance.now();

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.styleEl = document.createElement('style');
    this.styleEl.id = STYLE_TAG_ID;
    this.styleEl.textContent = SCOPED_CSS;
    document.head.appendChild(this.styleEl);

    this.root.innerHTML = '';

    // 1. Danger vignette
    this.vignetteEl = document.createElement('div');
    this.vignetteEl.className = 'danger-vignette';
    this.root.appendChild(this.vignetteEl);

    // 2. Active HUD Layer
    this.hudLayerEl = document.createElement('div');
    this.hudLayerEl.className = 'hud-layer hidden';
    this.root.appendChild(this.hudLayerEl);

    this.vitalWarnings = new VitalWarningOverlay(this.hudLayerEl);

    // Top-left column: Vitals + Slope / Elevation & Cliff-Grip telemetry
    const leftCol = document.createElement('div');
    leftCol.className = 'hud-left';
    this.hudLayerEl.appendChild(leftCol);

    const vitalsPanel = document.createElement('div');
    vitalsPanel.className = 'hud-vitals glass-panel';
    vitalsPanel.innerHTML = `
      <div class="vital-row" data-vital="health">
        <div class="vital-header">
          <span class="vital-label">❤ Health</span>
          <span class="vital-value">100</span>
        </div>
        <div class="vital-track"><div class="vital-fill health"></div></div>
      </div>
      <div class="vital-row" data-vital="hunger">
        <div class="vital-header">
          <span class="vital-label">🌿 Grass</span>
          <span class="vital-value">100</span>
        </div>
        <div class="vital-track"><div class="vital-fill hunger"></div></div>
      </div>
      <div class="vital-row" data-vital="water">
        <div class="vital-header">
          <span class="vital-label">💧 Water</span>
          <span class="vital-value">100</span>
        </div>
        <div class="vital-track"><div class="vital-fill water"></div></div>
        <div class="salty-thirst-badge hidden">🧂 Salty Thirst · ×1.0</div>
      </div>
      <div class="vital-row" data-vital="salt">
        <div class="vital-header">
          <span class="vital-label">💎 Salt Craving</span>
          <span class="vital-value">100</span>
        </div>
        <div class="vital-track salt-track"><div class="vital-fill salt"></div></div>
        <div class="mineral-rush-badge hidden">✦ Mineral Rush · 0.0s</div>
      </div>
      <div class="vital-row" data-vital="stamina">
        <div class="vital-header">
          <span class="vital-label">⚡ Stamina</span>
          <span class="vital-value">100</span>
        </div>
        <div class="vital-track"><div class="vital-fill stamina"></div></div>
      </div>
    `;
    leftCol.appendChild(vitalsPanel);

    this.healthRow = vitalsPanel.querySelector('[data-vital="health"]') as HTMLDivElement;
    this.healthFill = this.healthRow.querySelector('.vital-fill') as HTMLDivElement;
    this.healthVal = this.healthRow.querySelector('.vital-value') as HTMLSpanElement;

    this.hungerRow = vitalsPanel.querySelector('[data-vital="hunger"]') as HTMLDivElement;
    this.hungerFill = this.hungerRow.querySelector('.vital-fill') as HTMLDivElement;
    this.hungerVal = this.hungerRow.querySelector('.vital-value') as HTMLSpanElement;

    this.waterRow = vitalsPanel.querySelector('[data-vital="water"]') as HTMLDivElement;
    this.waterFill = this.waterRow.querySelector('.vital-fill') as HTMLDivElement;
    this.waterVal = this.waterRow.querySelector('.vital-value') as HTMLSpanElement;
    this.saltyThirstBadge = this.waterRow.querySelector('.salty-thirst-badge') as HTMLDivElement;

    this.saltRow = vitalsPanel.querySelector('[data-vital="salt"]') as HTMLDivElement;
    this.saltFill = this.saltRow.querySelector('.vital-fill') as HTMLDivElement;
    this.saltVal = this.saltRow.querySelector('.vital-value') as HTMLSpanElement;
    this.mineralRushBadge = this.saltRow.querySelector('.mineral-rush-badge') as HTMLDivElement;

    const staminaRow = vitalsPanel.querySelector('[data-vital="stamina"]') as HTMLDivElement;
    this.staminaFill = staminaRow.querySelector('.vital-fill') as HTMLDivElement;
    this.staminaVal = staminaRow.querySelector('.vital-value') as HTMLSpanElement;

    // Slope / Elevation & Cliff-Grip telemetry badge
    this.telemetryEl = document.createElement('div');
    this.telemetryEl.className = 'hud-telemetry glass-panel';
    this.telemetryEl.innerHTML = `
      <div class="telemetry-row">
        <span class="telemetry-metrics">
          <span class="telemetry-alt">⛰ 0m</span>
        </span>
        <span class="telemetry-slope-pill">0°</span>
      </div>
      <div class="telemetry-map hidden"></div>
      <div class="cliff-grip-banner">
        <span class="cliff-grip-dot"></span>
        <span class="cliff-grip-text">CLIFF GRIP · Wolves &amp; Bears Blocked (Watch for Lions!)</span>
      </div>
    `;
    leftCol.appendChild(this.telemetryEl);
    this.altitudeEl = this.telemetryEl.querySelector('.telemetry-alt') as HTMLSpanElement;
    this.slopeEl = this.telemetryEl.querySelector('.telemetry-slope-pill') as HTMLSpanElement;
    this.telemetryMapEl = this.telemetryEl.querySelector('.telemetry-map') as HTMLDivElement;
    this.cliffGripTextEl = this.telemetryEl.querySelector('.cliff-grip-text') as HTMLSpanElement;

    // Light-touch Sky Cardinal (top-center, fades in only when facing N/E/S/W)
    this.skyCardinalEl = document.createElement('div');
    this.skyCardinalEl.className = 'sky-cardinal';
    this.skyCardinalEl.setAttribute('aria-hidden', 'true');
    this.hudLayerEl.appendChild(this.skyCardinalEl);

    // Predator warning banner
    this.warningEl = document.createElement('div');
    this.warningEl.className = 'predator-warning hidden';
    this.warningEl.innerHTML = `
      <span class="predator-warning-dot"></span>
      <span class="predator-warning-text">PREDATOR NEARBY</span>
    `;
    this.hudLayerEl.appendChild(this.warningEl);
    this.warningTextEl = this.warningEl.querySelector('.predator-warning-text') as HTMLSpanElement;

    // Top-right container: Actions (New Map, Mute), Stats, Alpine Minimap
    const rightCol = document.createElement('div');
    rightCol.className = 'hud-right';
    rightCol.innerHTML = `
      <div class="hud-top-actions">
        <button type="button" class="new-map-btn glass-panel" data-action="hud-new-map" aria-label="Generate New Map">
          <span class="action-icon">🗺</span>
          <span>New Map</span>
        </button>
        <button type="button" class="mute-btn glass-panel" aria-label="Toggle Sound">
          <span class="muted-icon">🔊</span>
          <span class="muted-text">Sound On</span>
        </button>
      </div>
      <div class="alpha-duel glass-panel hidden">
        <div class="alpha-duel-header">
          <span class="alpha-duel-side player">👑 YOU <span data-duel="player-score">0</span></span>
          <span class="alpha-duel-vs">vs</span>
          <span class="alpha-duel-side rival">α ALPHA <span data-duel="rival-score">0</span></span>
        </div>
        <div class="alpha-duel-bar">
          <div class="alpha-duel-fill-player"></div>
          <div class="alpha-duel-fill-rival"></div>
        </div>
        <div class="alpha-duel-jev">
          <span class="jev-status-left">
            <span class="jev-dot connecting"></span>
            <span class="jev-directive">Jev · Connecting</span>
          </span>
          <span class="jev-latency"></span>
        </div>
      </div>
      <div class="hud-stats glass-panel">
        <span class="stat-label">🌿 Grass Eaten</span><span class="stat-val" data-stat="grass">0</span>
        <span class="stat-label">💎 Salt Licked</span><span class="stat-val" data-stat="salt">0</span>
        <span class="stat-label">💧 Water Drunk</span><span class="stat-val" data-stat="water">0</span>
        <span class="stat-label">💥 Head-Butts</span><span class="stat-val" data-stat="headbutts">0</span>
        <span class="stat-label">🐐 Kids Born</span><span class="stat-val" data-stat="kids">0</span>
        <span class="stat-label">⏱ Time</span><span class="stat-val" data-stat="time">0:00</span>
      </div>
      <div class="minimap-wrap glass-panel">
        <canvas class="minimap-canvas"></canvas>
        <span class="minimap-compass">N</span>
        <div class="minimap-legend">
          <span><i class="legend-dot" style="background:#4ade80"></i>Grass</span>
          <span><i class="legend-dot" style="background:#67e8f9"></i>Salt</span>
          <span><i class="legend-dot" style="background:#38bdf8"></i>Water</span>
          <span><i class="legend-dot" style="background:#f87171"></i>Pred</span>
        </div>
      </div>
    `;
    this.hudLayerEl.appendChild(rightCol);

    this.muteBtn = rightCol.querySelector('.mute-btn') as HTMLButtonElement;
    this.hudNewMapBtn = rightCol.querySelector('[data-action="hud-new-map"]') as HTMLButtonElement;
    this.alphaDuelEl = rightCol.querySelector('.alpha-duel') as HTMLDivElement;
    this.duelPlayerSide = this.alphaDuelEl.querySelector('.alpha-duel-side.player') as HTMLSpanElement;
    this.duelRivalSide = this.alphaDuelEl.querySelector('.alpha-duel-side.rival') as HTMLSpanElement;
    this.duelPlayerScore = this.alphaDuelEl.querySelector('[data-duel="player-score"]') as HTMLSpanElement;
    this.duelRivalScore = this.alphaDuelEl.querySelector('[data-duel="rival-score"]') as HTMLSpanElement;
    this.duelPlayerFill = this.alphaDuelEl.querySelector('.alpha-duel-fill-player') as HTMLDivElement;
    this.duelRivalFill = this.alphaDuelEl.querySelector('.alpha-duel-fill-rival') as HTMLDivElement;
    this.jevDotEl = this.alphaDuelEl.querySelector('.jev-dot') as HTMLSpanElement;
    this.jevDirectiveEl = this.alphaDuelEl.querySelector('.jev-directive') as HTMLSpanElement;
    this.jevLatencyEl = this.alphaDuelEl.querySelector('.jev-latency') as HTMLSpanElement;
    this.statGrass = rightCol.querySelector('[data-stat="grass"]') as HTMLSpanElement;
    this.statSalt = rightCol.querySelector('[data-stat="salt"]') as HTMLSpanElement;
    this.statWater = rightCol.querySelector('[data-stat="water"]') as HTMLSpanElement;
    this.statHeadbutts = rightCol.querySelector('[data-stat="headbutts"]') as HTMLSpanElement;
    this.statKids = rightCol.querySelector('[data-stat="kids"]') as HTMLSpanElement;
    this.statTime = rightCol.querySelector('[data-stat="time"]') as HTMLSpanElement;

    this.minimapCanvas = rightCol.querySelector('.minimap-canvas') as HTMLCanvasElement;
    this.minimapDpr = Math.min(window.devicePixelRatio || 1, 2);
    this.minimapCanvas.width = MINIMAP_SIZE * this.minimapDpr;
    this.minimapCanvas.height = MINIMAP_SIZE * this.minimapDpr;
    this.minimapCanvas.style.width = `${MINIMAP_SIZE}px`;
    this.minimapCanvas.style.height = `${MINIMAP_SIZE}px`;
    this.minimapCtx = this.minimapCanvas.getContext('2d');

    // Bottom-center toast stack & interact prompt
    this.toastStackEl = document.createElement('div');
    this.toastStackEl.className = 'toast-stack';
    this.hudLayerEl.appendChild(this.toastStackEl);

    this.promptEl = document.createElement('div');
    this.promptEl.className = 'interact-prompt hidden';
    this.promptEl.innerHTML = `
      <span class="interact-key">E</span>
      <span class="interact-label">Interact</span>
    `;
    this.hudLayerEl.appendChild(this.promptEl);
    this.promptKeyEl = this.promptEl.querySelector('.interact-key') as HTMLSpanElement;
    this.promptLabelEl = this.promptEl.querySelector('.interact-label') as HTMLSpanElement;

    // 3. Title Overlay
    this.titleOverlayEl = document.createElement('div');
    this.titleOverlayEl.className = 'overlay-screen';
    this.titleOverlayEl.innerHTML = `
      <div class="overlay-card">
        <div class="title-crest" aria-hidden="true">
          <svg viewBox="0 0 120 76" fill="none" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="agPeakSnow" x1="60" y1="6" x2="60" y2="66" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#f8fafc"/>
                <stop offset="45%" stop-color="#bae6fd"/>
                <stop offset="100%" stop-color="#0ea5e9" stop-opacity="0.25"/>
              </linearGradient>
              <linearGradient id="agSun" x1="60" y1="0" x2="60" y2="48" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#fef08a" stop-opacity="0.85"/>
                <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
              </linearGradient>
            </defs>
            <circle cx="60" cy="24" r="21" fill="url(#agSun)"/>
            <path d="M8 66L36 26L52 47L60 12L74 36L86 22L112 66H8Z" fill="rgba(15, 23, 42, 0.72)" stroke="#bae6fd" stroke-width="1.6" stroke-linejoin="round"/>
            <path d="M60 12L50 32L56 29L60 35L65 29L71 33L60 12Z" fill="url(#agPeakSnow)"/>
            <path d="M36 26L28 38L34 36L37 40L41 35L45 38L36 26Z" fill="#e0f2fe" opacity="0.85"/>
            <path d="M86 22L79 33L84 31L87 35L91 31L95 34L86 22Z" fill="#e0f2fe" opacity="0.85"/>
            <path d="M51 54C47 47 40 44 36 47M69 54C73 47 80 44 84 47" stroke="#fde047" stroke-width="2.2" stroke-linecap="round"/>
            <path d="M55 58L60 66L65 58L62 52H58L55 58Z" fill="#f8fafc"/>
          </svg>
        </div>
        <div class="title-eyebrow">High-Altitude Survival</div>
        <h1 class="title-heading">Alpine Goat Simulator</h1>
        <p class="title-subtitle">
          Scale near-vertical peaks, feed your mineral cravings, outclimb predators, and grow your alpine herd.
        </p>
        <div class="feature-chips">
          <span class="feature-chip">⛰ Goat-Only Steep Cliffs</span>
          <span class="feature-chip">🌿 Grass, 💎 Salt &amp; 💧 Water</span>
          <span class="feature-chip">🐺 Wolf Packs &amp; Cliff Lions</span>
          <span class="feature-chip">💥 Head-Butts &amp; Baby Kids</span>
          <span class="feature-chip rival-chip">👑 Jev AI Golden Rival</span>
        </div>
        <div class="controls-grid">
          <div class="controls-item"><span class="kbd">WASD</span><span>Move &amp; climb</span></div>
          <div class="controls-item"><span class="kbd">SPACE</span><span>Jump / Cliff Leap</span></div>
          <div class="controls-item"><span class="kbd">SHIFT</span><span>Sprint (stamina)</span></div>
          <div class="controls-item"><span class="kbd">E</span><span>Eat / Lick / Drink</span></div>
          <div class="controls-item"><span class="kbd">Drag / ← →</span><span>Rotate camera</span></div>
          <div class="controls-item"><span class="kbd">Scroll</span><span>Zoom in / out</span></div>
        </div>
        <div class="goals-summary">
          <strong>Survive the Peaks:</strong> Graze <strong>grass</strong> and lick <strong>salt</strong> for a <strong>Mineral Rush</strong>. Licking salt spikes your thirst — descend to <strong>valley water holes</strong> and risk the predators! Outclimb wolves &amp; bears past 52°; sheer <strong>77°+</strong> walls shake off cliff lions. Don't idle on cliffs — crows will mesmerize you!
        </div>
        <div class="map-picker">
          <div class="map-picker-header">
            <span class="map-picker-name">⛰ Alpine Peak</span>
            <span class="map-picker-archetype">Grand Wall</span>
          </div>
          <div class="map-picker-controls">
            <input
              type="text"
              class="map-seed-input"
              data-input="map-seed"
              maxlength="20"
              placeholder="SEED (E.G. PEAK-4821)"
              aria-label="Map Seed"
              spellcheck="false"
              autocomplete="off"
            />
            <button type="button" class="secondary-btn map-reroll-btn" data-action="new-map">🎲 New Map</button>
          </div>
        </div>
        <button type="button" class="primary-btn" data-action="play">Play</button>
      </div>
    `;
    this.root.appendChild(this.titleOverlayEl);
    this.mapPickerNameEl = this.titleOverlayEl.querySelector('.map-picker-name') as HTMLSpanElement;
    this.mapPickerArchetypeEl = this.titleOverlayEl.querySelector('.map-picker-archetype') as HTMLSpanElement;
    this.mapSeedInput = this.titleOverlayEl.querySelector('[data-input="map-seed"]') as HTMLInputElement;
    this.titleNewMapBtn = this.titleOverlayEl.querySelector('[data-action="new-map"]') as HTMLButtonElement;
    this.playBtn = this.titleOverlayEl.querySelector('[data-action="play"]') as HTMLButtonElement;

    // 4. Game Over Overlay
    this.gameOverOverlayEl = document.createElement('div');
    this.gameOverOverlayEl.className = 'overlay-screen hidden';
    this.gameOverOverlayEl.innerHTML = `
      <div class="overlay-card">
        <div class="title-eyebrow" style="color:#fca5a5;">Run Ended</div>
        <h2 class="gameover-heading">Fallen on the Peak</h2>
        <p class="gameover-cause">Claimed by the mountain.</p>
        <div class="gameover-rivalry hidden"></div>
        <div class="gameover-map-chip hidden"></div>
        <div class="gameover-stats">
          <div class="gameover-stat">
            <span class="gameover-stat-label">⏱ Survival Time</span>
            <span class="gameover-stat-value" data-go="time">0:00</span>
          </div>
          <div class="gameover-stat">
            <span class="gameover-stat-label">🌿 Grass Eaten</span>
            <span class="gameover-stat-value" data-go="grass">0</span>
          </div>
          <div class="gameover-stat">
            <span class="gameover-stat-label">💎 Salt Licked</span>
            <span class="gameover-stat-value" data-go="salt">0</span>
          </div>
          <div class="gameover-stat">
            <span class="gameover-stat-label">💧 Water Drunk</span>
            <span class="gameover-stat-value" data-go="water">0</span>
          </div>
          <div class="gameover-stat">
            <span class="gameover-stat-label">💥 Head-Butts Won</span>
            <span class="gameover-stat-value" data-go="headbutts">0</span>
          </div>
          <div class="gameover-stat">
            <span class="gameover-stat-label">🐐 Kids Born</span>
            <span class="gameover-stat-value" data-go="kids">0</span>
          </div>
        </div>
        <div class="gameover-actions">
          <button type="button" class="primary-btn" data-action="restart">Play Same Map</button>
          <button type="button" class="secondary-btn gameover-new-map-btn" data-action="gameover-new-map">🎲 New Map</button>
        </div>
      </div>
    `;
    this.root.appendChild(this.gameOverOverlayEl);
    this.gameOverCauseEl = this.gameOverOverlayEl.querySelector('.gameover-cause') as HTMLParagraphElement;
    this.gameOverRivalryEl = this.gameOverOverlayEl.querySelector('.gameover-rivalry') as HTMLDivElement;
    this.gameOverMapChipEl = this.gameOverOverlayEl.querySelector('.gameover-map-chip') as HTMLDivElement;
    this.goTimeEl = this.gameOverOverlayEl.querySelector('[data-go="time"]') as HTMLSpanElement;
    this.goGrassEl = this.gameOverOverlayEl.querySelector('[data-go="grass"]') as HTMLSpanElement;
    this.goSaltEl = this.gameOverOverlayEl.querySelector('[data-go="salt"]') as HTMLSpanElement;
    this.goWaterEl = this.gameOverOverlayEl.querySelector('[data-go="water"]') as HTMLSpanElement;
    this.goHeadbuttsEl = this.gameOverOverlayEl.querySelector('[data-go="headbutts"]') as HTMLSpanElement;
    this.goKidsEl = this.gameOverOverlayEl.querySelector('[data-go="kids"]') as HTMLSpanElement;
    this.restartBtn = this.gameOverOverlayEl.querySelector('[data-action="restart"]') as HTMLButtonElement;
    this.gameOverNewMapBtn = this.gameOverOverlayEl.querySelector('[data-action="gameover-new-map"]') as HTMLButtonElement;

    // Bind listeners (always blur buttons so Space doesn't re-trigger clicks)
    this.onPlayClick = () => {
      this.playBtn.blur();
      this.callbacks.onStart();
    };
    this.onRestartClick = () => {
      this.restartBtn.blur();
      this.callbacks.onRestart();
    };
    this.onMuteClick = () => {
      this.muteBtn.blur();
      const nowMuted = this.callbacks.onToggleMute();
      this.setMuted(nowMuted);
    };
    this.onTitleNewMapClick = () => {
      this.titleNewMapBtn.blur();
      this.callbacks.onNewMap();
    };
    this.onHudNewMapClick = () => {
      this.hudNewMapBtn.blur();
      this.callbacks.onNewMap();
    };
    this.onGameOverNewMapClick = () => {
      this.gameOverNewMapBtn.blur();
      this.callbacks.onNewMap();
    };
    this.onSeedKeyDown = (e: KeyboardEvent) => {
      // Stop game keyboard handlers (WASD/E/Space) from firing while typing a seed.
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        const raw = this.mapSeedInput.value.trim();
        this.mapSeedInput.blur();
        this.callbacks.onNewMap(raw.length > 0 ? raw : undefined);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.mapSeedInput.blur();
      }
    };
    this.onSeedKeyUp = (e: KeyboardEvent) => {
      e.stopPropagation();
    };

    this.playBtn.addEventListener('click', this.onPlayClick);
    this.restartBtn.addEventListener('click', this.onRestartClick);
    this.muteBtn.addEventListener('click', this.onMuteClick);
    this.titleNewMapBtn.addEventListener('click', this.onTitleNewMapClick);
    this.hudNewMapBtn.addEventListener('click', this.onHudNewMapClick);
    this.gameOverNewMapBtn.addEventListener('click', this.onGameOverNewMapClick);
    this.mapSeedInput.addEventListener('keydown', this.onSeedKeyDown);
    this.mapSeedInput.addEventListener('keyup', this.onSeedKeyUp);

    this.showTitle();
  }

  private clearToasts(): void {
    for (const timer of this.toastTimers) {
      window.clearTimeout(timer);
    }
    this.toastTimers.clear();
    this.toastStackEl.innerHTML = '';
  }

  public showTitle(): void {
    this.clearToasts();
    this.vitalWarnings.reset();
    this.titleOverlayEl.classList.remove('hidden');
    this.gameOverOverlayEl.classList.add('hidden');
    this.hudLayerEl.classList.add('hidden');
    this.vignetteEl.style.opacity = '0';
    this.vignetteEl.classList.remove('active', 'crow-dizzy');
  }

  public showPlaying(): void {
    this.clearToasts();
    this.vitalWarnings.reset();
    this.titleOverlayEl.classList.add('hidden');
    this.gameOverOverlayEl.classList.add('hidden');
    this.hudLayerEl.classList.remove('hidden');
  }

  public showGameOver(cause: string, player: PlayerState, rivalStatus?: RivalStatus): void {
    this.vitalWarnings.reset();
    this.titleOverlayEl.classList.add('hidden');
    this.hudLayerEl.classList.add('hidden');
    this.gameOverOverlayEl.classList.remove('hidden');
    this.vignetteEl.style.opacity = '0.55';
    this.vignetteEl.classList.remove('active', 'crow-dizzy');

    this.gameOverCauseEl.textContent = cause || 'The alpine wilderness proved too harsh.';
    if (rivalStatus) {
      const pScore = Math.max(0, Math.round(rivalStatus.playerScore));
      const rScore = Math.max(0, Math.round(rivalStatus.score));
      if (pScore > rScore) {
        this.gameOverRivalryEl.className = 'gameover-rivalry win';
        this.gameOverRivalryEl.textContent = `👑 You beat the Golden Alpha (${pScore} vs ${rScore})!`;
      } else if (rScore > pScore) {
        this.gameOverRivalryEl.className = 'gameover-rivalry loss';
        this.gameOverRivalryEl.textContent = `α Golden Alpha kept the crown (${rScore} vs ${pScore}).`;
      } else {
        this.gameOverRivalryEl.className = 'gameover-rivalry tie';
        this.gameOverRivalryEl.textContent = `⚔ Crown tied with Golden Alpha (${pScore} vs ${rScore}).`;
      }
    } else {
      this.gameOverRivalryEl.className = 'gameover-rivalry hidden';
      this.gameOverRivalryEl.textContent = '';
    }
    this.goTimeEl.textContent = formatTime(player.survivalTime);
    this.goGrassEl.textContent = String(player.grassEaten);
    this.goSaltEl.textContent = String(player.saltLicked);
    this.goWaterEl.textContent = String(player.waterDrunk);
    this.goHeadbuttsEl.textContent = String(player.headbuttsWon);
    this.goKidsEl.textContent = String(player.kidsBorn);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    const icon = this.muteBtn.querySelector('.muted-icon');
    const text = this.muteBtn.querySelector('.muted-text');
    if (icon) icon.textContent = this.muted ? '🔇' : '🔊';
    if (text) text.textContent = this.muted ? 'Muted' : 'Sound On';
  }

  public setMapInfo(info: MapInfo): void {
    const archetypeLabel = formatArchetypeLabel(info.archetype);
    const seedTag = formatSeedTag(info.seed);
    const summaryText = seedTag ? `⛰ ${info.mapName} · ${seedTag}` : `⛰ ${info.mapName}`;

    // Title picker
    this.mapPickerNameEl.textContent = `⛰ ${info.mapName}`;
    this.mapPickerArchetypeEl.textContent = archetypeLabel;
    this.mapSeedInput.value = info.seed;

    // In-game telemetry line
    this.telemetryMapEl.textContent = summaryText;
    this.telemetryMapEl.title = `${info.mapName} (${archetypeLabel}) · ${seedTag}`;
    this.telemetryMapEl.classList.remove('hidden');

    // Game Over map chip
    this.gameOverMapChipEl.textContent = summaryText;
    this.gameOverMapChipEl.classList.remove('hidden');
  }

  public pushToast(message: string, tone: ToastTone = 'info'): void {
    const toast = document.createElement('div');
    toast.className = `toast-item tone-${tone}`;
    toast.textContent = message;
    this.toastStackEl.appendChild(toast);

    while (this.toastStackEl.children.length > TOAST_MAX) {
      const oldest = this.toastStackEl.firstElementChild;
      if (oldest) oldest.remove();
    }

    const fadeTimer = window.setTimeout(() => {
      this.toastTimers.delete(fadeTimer);
      toast.classList.add('fade-out');
      const removeTimer = window.setTimeout(() => {
        this.toastTimers.delete(removeTimer);
        toast.remove();
      }, 320);
      this.toastTimers.add(removeTimer);
    }, TOAST_LIFETIME_MS);
    this.toastTimers.add(fadeTimer);
  }

  public update(
    player: PlayerState,
    prompt: InteractPrompt,
    danger: DangerInfo,
    blips: MinimapBlip[],
    slopeDeg: number,
    onCliff: boolean,
    elevation: number,
    worldRadius: number,
    cameraYaw?: number,
    crowStatus?: CrowStatus,
    rivalStatus?: RivalStatus,
  ): void {
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - this.lastPerfNow) / 1000));
    this.lastPerfNow = now;
    this.animClock += dt;

    // 1. Vitals
    const healthRatio = clamp01(player.health / Math.max(1, player.maxHealth));
    const hungerRatio = clamp01(player.hunger / Math.max(1, player.maxHunger));
    const waterRatio = clamp01(player.water / Math.max(1, player.maxWater));
    const saltRatio = clamp01(player.salt / Math.max(1, player.maxSalt));
    const staminaRatio = clamp01(player.stamina / Math.max(1, player.maxStamina));

    this.healthFill.style.width = `${(healthRatio * 100).toFixed(1)}%`;
    this.healthVal.textContent = String(Math.ceil(player.health));
    this.healthRow.classList.toggle('low', healthRatio < 0.3);

    this.hungerFill.style.width = `${(hungerRatio * 100).toFixed(1)}%`;
    this.hungerVal.textContent = String(Math.ceil(player.hunger));
    this.hungerRow.classList.toggle('low', hungerRatio < 0.25);

    this.waterFill.style.width = `${(waterRatio * 100).toFixed(1)}%`;
    this.waterVal.textContent = String(Math.ceil(player.water));
    this.waterRow.classList.toggle('low', waterRatio < 0.25);

    const saltyThirstActive = player.saltThirst > 15;
    this.waterRow.classList.toggle('salty-thirst', saltyThirstActive);
    this.saltyThirstBadge.classList.toggle('hidden', !saltyThirstActive);
    if (saltyThirstActive) {
      const drainMult =
        (1.05 + (player.saltThirst / 100) * 3.6 + (player.mineralRushTimer > 0 ? 0.95 : 0)) /
        1.05;
      this.saltyThirstBadge.textContent = `🧂 Salty Thirst · ×${drainMult.toFixed(1)}`;
    }

    this.saltFill.style.width = `${(saltRatio * 100).toFixed(1)}%`;
    this.saltVal.textContent = String(Math.ceil(player.salt));
    this.saltRow.classList.toggle('low', saltRatio < 0.2 && player.mineralRushTimer <= 0);

    const rushActive = player.mineralRushTimer > 0;
    this.saltRow.classList.toggle('mineral-rush', rushActive);
    this.mineralRushBadge.classList.toggle('hidden', !rushActive);
    if (rushActive) {
      this.mineralRushBadge.textContent = `✦ Mineral Rush · ${player.mineralRushTimer.toFixed(1)}s`;
    }

    this.staminaFill.style.width = `${(staminaRatio * 100).toFixed(1)}%`;
    this.staminaVal.textContent = String(Math.ceil(player.stamina));

    // 2. Slope / Elevation & Cliff-Grip telemetry
    const clampedSlope = Math.round(Math.max(0, Math.min(90, slopeDeg)));
    const clampedElev = Math.round(elevation);
    this.altitudeEl.textContent = `⛰ ${clampedElev}m`;
    this.slopeEl.textContent = `${clampedSlope}°`;
    const showCliffBanner = onCliff || clampedSlope >= 77;
    this.telemetryEl.classList.toggle('on-cliff', showCliffBanner);
    if (clampedSlope >= 77) {
      this.cliffGripTextEl.textContent = 'SHEER CLIFF · Only Goats Can Climb Here!';
    } else if (onCliff) {
      this.cliffGripTextEl.textContent = 'CLIFF GRIP · Wolves & Bears Blocked (Watch for Lions!)';
    }

    // 3. Alpha Rivalry Duel Card & Stats
    this.updateAlphaDuel(rivalStatus);
    this.statGrass.textContent = String(player.grassEaten);
    this.statSalt.textContent = String(player.saltLicked);
    this.statWater.textContent = String(player.waterDrunk);
    this.statHeadbutts.textContent = String(player.headbuttsWon);
    this.statKids.textContent = String(player.kidsBorn);
    this.statTime.textContent = formatTime(player.survivalTime);

    // 4. Interact Prompt
    if (prompt) {
      this.promptEl.className = `interact-prompt type-${prompt.type}`;
      this.promptKeyEl.textContent = prompt.key;
      this.promptLabelEl.textContent = prompt.label;
    } else {
      this.promptEl.className = 'interact-prompt hidden';
    }

    // 5. Predator Warning & Danger Vignette (plus Crow Hazard / Dizzy cues)
    this.updateDanger(danger, healthRatio, crowStatus);

    // 5b. Low-vital screen-edge warning overlays
    this.vitalWarnings.update(player, dt);

    // 6. Sky Compass & Rotating Heading-Up Minimap
    const activeYaw = cameraYaw ?? player.yaw;
    // Camera forward is (sin(yaw), cos(yaw)), North is -Z, East is +X:
    // headingRad = 0 at North (yaw = PI), +PI/2 at East (yaw = PI/2), PI at South (yaw = 0)
    const headingRad = Math.atan2(Math.sin(activeYaw), -Math.cos(activeYaw));
    const headingDeg = (((headingRad * 180) / Math.PI) % 360 + 360) % 360;
    this.updateSkyCardinal(headingDeg);
    this.drawMinimap(player, blips, worldRadius, headingRad);
  }

  private updateAlphaDuel(rivalStatus?: RivalStatus): void {
    if (!rivalStatus) {
      this.alphaDuelEl.classList.add('hidden');
      return;
    }

    this.alphaDuelEl.classList.remove('hidden');
    const pScore = Math.max(0, Math.round(rivalStatus.playerScore));
    const rScore = Math.max(0, Math.round(rivalStatus.score));

    this.duelPlayerScore.textContent = String(pScore);
    this.duelRivalScore.textContent = String(rScore);
    this.duelPlayerSide.classList.toggle('leading', pScore > rScore);
    this.duelRivalSide.classList.toggle('leading', rScore > pScore);
    this.duelRivalSide.classList.toggle('knocked-out', rivalStatus.knockedOut);
    this.alphaDuelEl.classList.toggle('rival-leading', rScore > pScore);

    const total = pScore + rScore;
    const playerPct =
      total === 0 ? 50 : Math.max(6, Math.min(94, (pScore / total) * 100));
    this.duelPlayerFill.style.width = `${playerPct.toFixed(1)}%`;
    this.duelRivalFill.style.width = `${(100 - playerPct).toFixed(1)}%`;

    this.jevDotEl.className = `jev-dot ${rivalStatus.jevStatus}`;
    const isError = rivalStatus.jevStatus === 'error';
    this.jevDirectiveEl.classList.toggle('error', isError);
    if (isError) {
      this.jevDirectiveEl.textContent = 'Jev · Offline';
      this.jevLatencyEl.textContent = '';
    } else {
      const label = rivalStatus.directiveLabel || (rivalStatus.jevStatus === 'connecting' ? 'Connecting' : 'Active');
      this.jevDirectiveEl.textContent = `Jev · ${label}`;
      this.jevLatencyEl.textContent =
        rivalStatus.lastLatencyMs !== null ? `${Math.round(rivalStatus.lastLatencyMs)}ms` : '';
    }
    this.alphaDuelEl.title = rivalStatus.lastError ?? '';
  }

  private updateSkyCardinal(headingDeg: number): void {
    const cardinals: ReadonlyArray<{ deg: number; label: string }> = [
      { deg: 0, label: 'N' },
      { deg: 90, label: 'E' },
      { deg: 180, label: 'S' },
      { deg: 270, label: 'W' },
    ];

    let nearestLabel = 'N';
    let minAbsDiff = 180;
    for (const c of cardinals) {
      let diff = ((c.deg - headingDeg) % 360 + 540) % 360 - 180;
      if (diff < -180) diff += 360;
      const absDiff = Math.abs(diff);
      if (absDiff < minAbsDiff) {
        minAbsDiff = absDiff;
        nearestLabel = c.label;
      }
    }

    if (minAbsDiff <= CARDINAL_HALF_ANGLE_DEG) {
      if (this.lastSkyCardinal !== nearestLabel) {
        this.skyCardinalEl.textContent = nearestLabel;
        this.lastSkyCardinal = nearestLabel;
      }
      const opacity = Math.pow(1 - minAbsDiff / CARDINAL_HALF_ANGLE_DEG, 0.75) * 0.85;
      this.skyCardinalEl.style.opacity = opacity.toFixed(3);
    } else {
      this.skyCardinalEl.style.opacity = '0';
    }
  }

  private updateDanger(
    danger: DangerInfo,
    healthRatio: number,
    crowStatus?: CrowStatus,
  ): void {
    const crowPhase = crowStatus?.phase ?? 'ambient';
    const crowActive = crowPhase !== 'ambient';
    const crowSevere =
      crowPhase === 'mesmerized' || crowPhase === 'falling' || crowPhase === 'feasting';
    const predatorUrgent =
      danger.nearestKind !== null && (danger.state === 'attack' || danger.state === 'chase');

    const showPredatorWarning =
      danger.nearestKind !== null &&
      (danger.state === 'alert' || danger.state === 'chase' || danger.state === 'attack');

    if (crowSevere || (crowActive && !predatorUrgent)) {
      let label = 'CROWS CIRCLING · KEEP MOVING!';
      if (crowPhase === 'mesmerized') label = 'MESMERIZED BY CROWS · DIZZY!';
      else if (crowPhase === 'falling') label = 'DIZZY FALL!';
      else if (crowPhase === 'feasting') label = 'CROWS FEASTING!';

      this.warningEl.className = 'predator-warning crow-dizzy';
      this.warningTextEl.textContent = label;
    } else if (showPredatorWarning && danger.nearestKind) {
      const name = formatPredatorName(danger.nearestKind);
      const dist = Math.max(0, Math.round(danger.nearestDist));
      let verb = 'NEARBY';
      if (danger.state === 'alert') verb = 'SPOTTED';
      else if (danger.state === 'chase') verb = 'CHASING';
      else if (danger.state === 'attack') verb = 'ATTACKING';
      const extra = danger.chasingCount > 1 ? ` · ×${danger.chasingCount}` : '';

      this.warningEl.className = `predator-warning ${danger.state}`;
      this.warningTextEl.textContent = `${name} ${verb} · ${dist}m${extra}`;
    } else {
      this.warningEl.className = 'predator-warning hidden';
    }

    let vignetteOpacity = 0;
    if (danger.nearestKind !== null) {
      const proximity = clamp01(1 - danger.nearestDist / 48);
      if (danger.state === 'attack') vignetteOpacity = 0.72 + proximity * 0.28;
      else if (danger.state === 'chase') vignetteOpacity = 0.3 + proximity * 0.52;
      else if (danger.state === 'alert') vignetteOpacity = 0.1 + proximity * 0.22;
    }
    if (healthRatio < 0.32) {
      const lowHealthVignette = clamp01((0.32 - healthRatio) / 0.32) * 0.55;
      vignetteOpacity = Math.max(vignetteOpacity, lowHealthVignette);
    }

    const dizzyOpacity = crowStatus ? clamp01(crowStatus.dizzyIntensity) : 0;
    const useCrowVignette = dizzyOpacity > 0.02 && (crowSevere || !predatorUrgent);
    this.vignetteEl.classList.toggle('crow-dizzy', useCrowVignette);
    if (useCrowVignette) {
      vignetteOpacity = Math.max(vignetteOpacity, dizzyOpacity);
    }

    this.vignetteEl.style.opacity = vignetteOpacity.toFixed(3);
    this.vignetteEl.classList.toggle('active', vignetteOpacity > 0.32);
  }

  private drawMinimap(
    player: PlayerState,
    blips: MinimapBlip[],
    worldRadius: number,
    headingRad: number,
  ): void {
    const ctx = this.minimapCtx;
    if (!ctx) return;

    const size = MINIMAP_SIZE;
    const cx = size / 2;
    const cy = size / 2;
    const mapRadius = size / 2 - 4;
    const invWorld = 1 / Math.max(1, worldRadius);
    const cosH = Math.cos(-headingRad);
    const sinH = Math.sin(-headingRad);

    ctx.save();
    ctx.setTransform(this.minimapDpr, 0, 0, this.minimapDpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    // Circular clip
    ctx.beginPath();
    ctx.arc(cx, cy, mapRadius, 0, Math.PI * 2);
    ctx.clip();

    // Elevation radial backdrop (snow peak center → rocky slopes → alpine valley)
    const bg = ctx.createRadialGradient(cx, cy, 2, cx, cy, mapRadius);
    bg.addColorStop(0.0, '#365066');
    bg.addColorStop(0.24, '#273c4d');
    bg.addColorStop(0.55, '#172936');
    bg.addColorStop(0.84, '#132a27');
    bg.addColorStop(1.0, '#09141d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    // Elevation contour rings
    const ringFracs = [0.2, 0.4, 0.62, 0.82];
    ctx.lineWidth = 1;
    for (let i = 0; i < ringFracs.length; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, mapRadius * ringFracs[i], 0, Math.PI * 2);
      ctx.strokeStyle =
        i === 0
          ? 'rgba(224, 242, 254, 0.32)'
          : i === 1
            ? 'rgba(186, 230, 253, 0.2)'
            : 'rgba(148, 197, 219, 0.14)';
      ctx.stroke();
    }

    // Rotated compass crosshairs (heading-up!)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-headingRad);
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.09)';
    ctx.beginPath();
    ctx.moveTo(0, -mapRadius);
    ctx.lineTo(0, mapRadius);
    ctx.moveTo(-mapRadius, 0);
    ctx.lineTo(mapRadius, 0);
    ctx.stroke();
    ctx.restore();

    // Central peak triangle mark
    ctx.fillStyle = 'rgba(240, 249, 255, 0.42)';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 4);
    ctx.lineTo(cx - 4, cy + 3);
    ctx.lineTo(cx + 4, cy + 3);
    ctx.closePath();
    ctx.fill();

    const pulse = 0.5 + 0.5 * Math.sin(this.animClock * 8.5);

    // Rotate world coordinates around center by -headingRad so camera forward is ALWAYS UP
    const mapPoint = (wx: number, wz: number): [number, number] => {
      const nx = wx * invWorld;
      const nz = wz * invWorld;
      const dist = Math.hypot(nx, nz);
      const scale = dist > 0.96 ? 0.96 / dist : 1;
      const ux = nx * scale;
      const uz = nz * scale;
      const rx = ux * cosH - uz * sinH;
      const ry = ux * sinH + uz * cosH;
      return [cx + rx * mapRadius, cy + ry * mapRadius];
    };

    // Draw water pools first, then resources, goats, and predators so markers stay visible on top
    for (const blip of blips) {
      if (blip.kind !== 'water') continue;
      const [bx, by] = mapPoint(blip.x, blip.z);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.strokeStyle = '#bae6fd';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(bx, by, 5.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    for (const blip of blips) {
      if (blip.kind !== 'grass' && blip.kind !== 'salt') continue;
      const [bx, by] = mapPoint(blip.x, blip.z);
      if (blip.kind === 'grass') {
        ctx.fillStyle = '#4ade80';
        ctx.beginPath();
        ctx.arc(bx, by, 2.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#67e8f9';
        ctx.beginPath();
        ctx.moveTo(bx, by - 3);
        ctx.lineTo(bx + 2.6, by);
        ctx.lineTo(bx, by + 3);
        ctx.lineTo(bx - 2.6, by);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Goats
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 10px system-ui, sans-serif';
    for (const blip of blips) {
      if (
        blip.kind !== 'goat_male' &&
        blip.kind !== 'goat_female' &&
        blip.kind !== 'goat_kid'
      ) {
        continue;
      }
      const [bx, by] = mapPoint(blip.x, blip.z);
      if (blip.kind === 'goat_male') {
        ctx.fillStyle = '#60a5fa';
        ctx.fillText('♂', bx, by);
      } else if (blip.kind === 'goat_female') {
        ctx.fillStyle = '#f472b6';
        ctx.fillText('♀', bx, by);
      } else {
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.arc(bx, by, 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Predators
    for (const blip of blips) {
      if (blip.kind !== 'wolf' && blip.kind !== 'lion' && blip.kind !== 'bear') continue;
      const [bx, by] = mapPoint(blip.x, blip.z);
      const color =
        blip.kind === 'bear' ? '#ef4444' : blip.kind === 'lion' ? '#fb923c' : '#f97316';
      const r = blip.kind === 'bear' ? 3.8 : 3.2;

      if (blip.alert) {
        ctx.strokeStyle = `rgba(248, 113, 113, ${(0.35 + pulse * 0.55).toFixed(2)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(bx, by, r + 2.5 + pulse * 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(bx, by, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fef2f2';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    // Crows (sleek tiny bird chevrons)
    for (const blip of blips) {
      if (blip.kind !== 'crow') continue;
      const [bx, by] = mapPoint(blip.x, blip.z);
      ctx.strokeStyle = blip.alert ? '#c084fc' : '#cbd5e1';
      ctx.lineWidth = blip.alert ? 1.5 : 1.15;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(bx - 3.6, by - 1.1);
      ctx.lineTo(bx - 1.2, by + 0.7);
      ctx.lineTo(bx, by - 0.7);
      ctx.lineTo(bx + 1.2, by + 0.7);
      ctx.lineTo(bx + 3.6, by - 1.1);
      ctx.stroke();
    }

    // Golden Alpha Rival (gleaming 4-point star/diamond ON TOP of regular goats)
    for (const blip of blips) {
      if (blip.kind !== 'rival') continue;
      const [bx, by] = mapPoint(blip.x, blip.z);

      // Subtle pulsing halo ring
      ctx.save();
      ctx.strokeStyle = `rgba(250, 204, 21, ${(0.32 + pulse * 0.45).toFixed(2)})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(bx, by, 5.8 + pulse * 2.4, 0, Math.PI * 2);
      ctx.stroke();

      // 4-point star / diamond
      const outer = 5.6;
      const inner = 2.0;
      ctx.shadowColor = 'rgba(250, 204, 21, 0.85)';
      ctx.shadowBlur = 5;
      ctx.fillStyle = '#facc15';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(bx, by - outer);
      ctx.lineTo(bx + inner, by - inner);
      ctx.lineTo(bx + outer, by);
      ctx.lineTo(bx + inner, by + inner);
      ctx.lineTo(bx, by + outer);
      ctx.lineTo(bx - inner, by + inner);
      ctx.lineTo(bx - outer, by);
      ctx.lineTo(bx - inner, by - inner);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Player heading cone & chevron arrow (rotated relative to heading-up radar!)
    // Shared convention: forward is +Z, yaw = atan2(dirX, dirZ)
    const [px, py] = mapPoint(player.position.x, player.position.z);
    const pFwdX = Math.sin(player.yaw);
    const pFwdZ = Math.cos(player.yaw);
    const rFwdX = pFwdX * cosH - pFwdZ * sinH;
    const rFwdY = pFwdX * sinH + pFwdZ * cosH;
    const angle = Math.atan2(rFwdY, rFwdX);

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);

    // Heading sight cone
    const coneGrad = ctx.createRadialGradient(0, 0, 1, 0, 0, 18);
    coneGrad.addColorStop(0, 'rgba(254, 249, 195, 0.42)');
    coneGrad.addColorStop(1, 'rgba(254, 249, 195, 0)');
    ctx.fillStyle = coneGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 18, -0.52, 0.52);
    ctx.closePath();
    ctx.fill();

    // Player triangle
    ctx.fillStyle = '#fde047';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(6.2, 0);
    ctx.lineTo(-4.2, -3.9);
    ctx.lineTo(-2.1, 0);
    ctx.lineTo(-4.2, 3.9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Rotating upright cardinal markers on radar rim (N / E / S / W)
    const rimMarkers: ReadonlyArray<{ label: string; worldAngle: number; highlight?: boolean }> = [
      { label: 'N', worldAngle: 0, highlight: true },
      { label: 'E', worldAngle: Math.PI * 0.5 },
      { label: 'S', worldAngle: Math.PI },
      { label: 'W', worldAngle: -Math.PI * 0.5 },
    ];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const rimDist = mapRadius - 9.5;
    for (const m of rimMarkers) {
      const a = m.worldAngle - headingRad;
      const mx = cx + Math.sin(a) * rimDist;
      const my = cy - Math.cos(a) * rimDist;
      if (m.highlight) {
        ctx.fillStyle = 'rgba(220, 38, 38, 0.9)';
        ctx.beginPath();
        ctx.arc(mx, my, 6.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = '800 8.5px system-ui, sans-serif';
        ctx.fillStyle = '#fef2f2';
      } else {
        ctx.font = '700 8px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(224, 242, 254, 0.78)';
      }
      ctx.fillText(m.label, mx, my + 0.5);
    }

    ctx.restore();
  }

  public getVitalWarnings(): VitalWarningSnapshot {
    return this.vitalWarnings.getSnapshot();
  }

  public dispose(): void {
    this.playBtn.removeEventListener('click', this.onPlayClick);
    this.restartBtn.removeEventListener('click', this.onRestartClick);
    this.muteBtn.removeEventListener('click', this.onMuteClick);
    this.titleNewMapBtn.removeEventListener('click', this.onTitleNewMapClick);
    this.hudNewMapBtn.removeEventListener('click', this.onHudNewMapClick);
    this.gameOverNewMapBtn.removeEventListener('click', this.onGameOverNewMapClick);
    this.mapSeedInput.removeEventListener('keydown', this.onSeedKeyDown);
    this.mapSeedInput.removeEventListener('keyup', this.onSeedKeyUp);

    this.clearToasts();
    this.vitalWarnings.dispose();
    this.styleEl.remove();
    this.root.innerHTML = '';
  }
}
