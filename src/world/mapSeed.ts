import type { MapArchetype } from '../types';

const SEED_PREFIXES = ['PEAK', 'CRAG', 'ALPINE', 'RIDGE', 'SPIRE', 'FROST', 'SUMMIT'] as const;

const ARCHETYPES: readonly MapArchetype[] = [
  'grand_wall',
  'twin_peaks',
  'caldera_spires',
  'ridge_cascade',
];

const MAP_ADJECTIVES = [
  'Frostfang',
  'Glacier',
  'Silverhorn',
  'Thunder',
  'Ironbark',
  'Cloudveil',
  'Suncrest',
  'Stormwatch',
  'Whitewolf',
  'Eagle',
  'Granite',
  'Starfall',
  'Icewind',
  'Skyreach',
  'Highland',
  'Timberline',
] as const;

const ARCHETYPE_NOUNS: Record<MapArchetype, readonly string[]> = {
  grand_wall: ['Wall', 'Bastion', 'Massif', 'Escarpment'],
  twin_peaks: ['Twin Peaks', 'Sisters', 'Pass', 'Horns'],
  caldera_spires: ['Caldera', 'Amphitheater', 'Spires', 'Bowl'],
  ridge_cascade: ['Ridge', 'Spine', 'Cascades', 'Crest'],
};

/** Generate a friendly shareable seed code such as `PEAK-4821`. */
export function generateRandomSeed(): string {
  const prefix = SEED_PREFIXES[Math.floor(Math.random() * SEED_PREFIXES.length)];
  const num = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${num}`;
}

/** Normalize user-supplied seed text; falls back to a random seed when blank. */
export function normalizeSeed(input?: string): string {
  if (!input) return generateRandomSeed();
  const cleaned = input
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 20);
  return cleaned.length > 0 ? cleaned : generateRandomSeed();
}

/** Deterministic FNV-1a 32-bit hash (always nonzero). */
export function hashSeedToUint32(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const u = h >>> 0;
  return u === 0 ? 0x9e3779b9 : u;
}

/** Mulberry32 deterministic PRNG returning floats in [0, 1). */
export function createSeededRng(seedInt: number): () => number {
  let s = seedInt >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bit-mixed uint32 sub-seed so subsystems never correlate. */
export function deriveSubSeed(seedInt: number, salt: number): number {
  let x = (seedInt ^ (salt >>> 0)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x === 0 ? 0xa5a5a5a5 : x;
}

/** Pick deterministic map archetype with optional explicit prefix keywords. */
export function pickMapArchetype(seedInt: number, seed: string): MapArchetype {
  const upper = seed.toUpperCase();
  if (upper === 'CLASSIC' || upper.startsWith('WALL-')) return 'grand_wall';
  if (upper.startsWith('TWIN-')) return 'twin_peaks';
  if (upper.startsWith('CALDERA-')) return 'caldera_spires';
  if (upper.startsWith('RIDGE-')) return 'ridge_cascade';
  const sub = deriveSubSeed(seedInt, 0x41524348);
  return ARCHETYPES[sub % ARCHETYPES.length];
}

/** Format an evocative deterministic peak name for HUD display. */
export function generateMapName(seedInt: number, archetype: MapArchetype): string {
  const sub = deriveSubSeed(seedInt, 0x4e414d45);
  const adj = MAP_ADJECTIVES[sub % MAP_ADJECTIVES.length];
  const nouns = ARCHETYPE_NOUNS[archetype];
  const noun = nouns[(sub >>> 8) % nouns.length];
  return `${adj} ${noun}`;
}

export function getUrlSeed(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('seed');
    if (!raw) return null;
    const cleaned = raw
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 20);
    return cleaned.length > 0 ? cleaned : null;
  } catch {
    return null;
  }
}

export function setUrlSeed(seed: string): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('seed', seed);
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore history API restrictions in embedded/sandboxed frames
  }
}
