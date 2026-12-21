import type { RivalDirective } from '../types.ts';

export const RIVAL_JEV_MODEL = 'jev-1.16.0';

export const DEFAULT_RIVAL_JEV_ENDPOINT = './api/typesafe/systemone';

/**
 * Thresholds for mapping Jev judgments to concrete rival goat directives.
 * Kept alongside the questions and criteria so the entire decision policy
 * can be audited and tuned in one place.
 */
export const RIVAL_JEV_THRESHOLDS = {
  threatFleeScore: 1.85,
  vitalNeedNoul: 0.62,
  criticalVitalPct: 30,
  challengePlayerNoul: 0.65,
  challengeMaxDistanceM: 16,
  confrontMaxDistanceM: 22,
} as const;

export const DIRECTIVE_LABELS: Record<RivalDirective, string> = {
  flee_cliff: 'Fleeing to Cliff',
  evade_crows: 'Dodging Crows',
  eat_grass: 'Grazing Grass',
  drink_water: 'Drinking Water',
  lick_salt: 'Seeking Salt',
  court_nanny: 'Courting Nanny',
  headbutt_player: 'Challenging You',
  claim_summit: 'Claiming Summit',
};

export interface RivalJevState {
  alpha_vitals: {
    health_pct: number;
    hunger_pct: number;
    water_pct: number;
    salt_pct: number;
    salt_thirst_pct: number;
    stamina_pct: number;
    mineral_rush_active: boolean;
  };
  position: {
    elevation_m: number;
    slope_deg: number;
    on_steep_cliff: boolean;
    cliff_idle_seconds: number;
    cliff_idle_risk: 'safe' | 'crows_gathering';
  };
  nearest_predator: {
    species: 'wolf' | 'lion' | 'bear' | 'none';
    distance_m: number | null;
    behavior: 'none' | 'patrol' | 'alert' | 'chase' | 'attack';
    can_reach_this_slope: boolean;
  };
  player_rival: {
    distance_m: number;
    alpha_score_lead: number;
    headbutt_ready: boolean;
    player_on_cliff: boolean;
  };
  nearby_targets: {
    grass_distance_m: number | null;
    water_distance_m: number | null;
    salt_distance_m: number | null;
    available_nanny_distance_m: number | null;
    summit_distance_m: number;
  };
}

export type PriorityResourceOption = 'grass' | 'water' | 'salt';

export type OpportunityModeOption =
  | 'forage_salt'
  | 'court_nanny'
  | 'claim_summit'
  | 'forage_grass'
  | 'confront_player';

export interface NoulQuestionSpec {
  type: 'noul';
  instructions: string;
  criteria: {
    true: string;
    false: string;
  };
}

export interface ChoiceQuestionSpec<K extends string> {
  type: 'choice';
  instructions: string;
  criteria: Record<K, string>;
}

export interface ScoreQuestionSpec {
  type: 'score';
  instructions: string;
  criteria: readonly string[];
}

export const RIVAL_JEV_QUESTIONS = {
  threat_level: {
    type: 'score',
    instructions:
      'How severe is the immediate physical threat to the alpha goat from `nearest_predator` and `position.cliff_idle_risk`?',
    criteria: [
      'Safe: `nearest_predator.species` is none or far away in patrol with `position.cliff_idle_risk` equal to safe.',
      'Cautious: a predator is patrolling or alert at a moderate distance, or cannot reach this steep slope, and crows are not gathering.',
      'Active danger: a predator is actively chasing or alerted close by on reachable ground, or `position.cliff_idle_risk` is crows_gathering.',
      'Imminent attack: a predator is attacking or chasing within striking range on reachable terrain, or prolonged cliff idling has triggered gathering crows.',
    ],
  } satisfies ScoreQuestionSpec,

  has_vital_need: {
    type: 'noul',
    instructions:
      'Does the alpha goat have a pressing survival need in `alpha_vitals` that should take priority over scoring opportunities?',
    criteria: {
      true: 'One or more vital meters are depleted or strained: `hunger_pct`, `water_pct`, or `salt_pct` is below roughly 45%, or `salt_thirst_pct` is elevated above roughly 55%.',
      false: 'All core meters (`hunger_pct`, `water_pct`, `salt_pct`, and `health_pct`) are comfortably healthy and `salt_thirst_pct` is low, so the goat is free to pursue alpha points.',
    },
  } satisfies NoulQuestionSpec,

  priority_resource: {
    type: 'choice',
    instructions:
      'Which survival resource in `alpha_vitals` and `nearby_targets` does the alpha goat most urgently need to replenish right now?',
    criteria: {
      grass:
        'Food/hunger need: `alpha_vitals.hunger_pct` is the lowest or most pressing meter (0 means starving, 100 means full).',
      water:
        'Hydration need: `alpha_vitals.water_pct` is critically low (0 means dehydrated, 100 means hydrated) or `alpha_vitals.salt_thirst_pct` is high (100 means parched after licking salt).',
      salt:
        'Mineral need: `alpha_vitals.salt_pct` is depleted (0 means empty, 100 means full) while water is sufficient and `salt_thirst_pct` is not dangerously high.',
    },
  } satisfies ChoiceQuestionSpec<PriorityResourceOption>,

  challenge_player: {
    type: 'noul',
    instructions:
      'Does contesting the nearby rival player goat in `player_rival` make tactical sense right now for the alpha goat?',
    criteria: {
      true: 'The rival player is within short charging reach (under roughly 16 meters), `player_rival.headbutt_ready` is true, the alpha goat has healthy vitals and stamina, and no predator threat or severe hunger/thirst deficit makes fighting unwise.',
      false: 'The rival player is beyond short charging reach (more than roughly 16 meters away), `player_rival.headbutt_ready` is false, the alpha goat is depleted on health, stamina, water, or hunger, or a predator threat makes fighting unwise.',
    },
  } satisfies NoulQuestionSpec,

  opportunity_mode: {
    type: 'choice',
    instructions:
      'When safe and fed, which high-value alpha-score opportunity in `nearby_targets`, `player_rival`, and `alpha_vitals` best fits the situation right now?',
    criteria: {
      court_nanny:
        'An available nanny goat is present (`nearby_targets.available_nanny_distance_m` is not null) and reasonably close to reach for a high-value courtship bonus (+50 points for a kid).',
      forage_salt:
        'A salt lick is nearby (`nearby_targets.salt_distance_m` is not null), salt is below full or `mineral_rush_active` is false, and no closer nanny or urgent player duel stands out.',
      confront_player:
        'The rival player is close with `player_rival.headbutt_ready` true, making a head-butt duel (+35 points) the best immediate play.',
      forage_grass:
        'A grass patch is close (`nearby_targets.grass_distance_m` is not null) and grazing offers easy safe points while other targets are distant or unavailable.',
      claim_summit:
        'No nanny is close, no salt lick or duel is more compelling, so climbing toward the peak (`nearby_targets.summit_distance_m`) for elevation points and cliff safety is best.',
    },
  } satisfies ChoiceQuestionSpec<OpportunityModeOption>,
} as const;

export interface NoulAnswer {
  type: 'noul';
  noul: number;
}

export interface ChoiceAnswer<K extends string = string> {
  type: 'choice';
  choice: K;
  confidence: number;
  probabilities: Record<string, number>;
}

export interface ScoreAnswer {
  type: 'score';
  score: number;
  confidence: number;
  legend: Record<string, string>;
  probabilities: Record<string, number>;
}

export interface RivalJevAnswers {
  threat_level: ScoreAnswer;
  has_vital_need: NoulAnswer;
  priority_resource: ChoiceAnswer<PriorityResourceOption>;
  challenge_player: NoulAnswer;
  opportunity_mode: ChoiceAnswer<OpportunityModeOption>;
}

export interface RivalJevPayload {
  model: string;
  state: RivalJevState;
  questions: typeof RIVAL_JEV_QUESTIONS;
}

export interface RivalJevDecision {
  directive: RivalDirective;
  directiveLabel: string;
  sprint: boolean;
  answers: RivalJevAnswers;
  latencyMs: number;
  inputTokens: number;
  model: string;
  payload: RivalJevPayload;
}

const PRIORITY_RESOURCE_KEYS = new Set<PriorityResourceOption>(['grass', 'water', 'salt']);
const OPPORTUNITY_MODE_KEYS = new Set<OpportunityModeOption>([
  'forage_salt',
  'court_nanny',
  'claim_summit',
  'forage_grass',
  'confront_player',
]);

/**
 * Explicit, auditable truth table: Jev provides calibrated judgments,
 * and this function deterministically selects the rival goat's directive.
 */
export function decideActionFromJev(
  state: RivalJevState,
  answers: RivalJevAnswers,
): { directive: RivalDirective; directiveLabel: string; sprint: boolean } {
  const threatScore = answers.threat_level.score;
  const hasVitalNeed = answers.has_vital_need.noul;
  const challengePlayer = answers.challenge_player.noul;
  const priorityResource = answers.priority_resource.choice;
  const opportunityMode = answers.opportunity_mode.choice;

  const make = (directive: RivalDirective, sprint: boolean) => ({
    directive,
    directiveLabel: DIRECTIVE_LABELS[directive],
    sprint,
  });

  // 1. Immediate cliff-crow hazard overrides everything.
  if (state.position.cliff_idle_risk === 'crows_gathering') {
    return make('evade_crows', true);
  }

  // 2. High predator threat: sprint to steep cliff safety.
  if (threatScore >= RIVAL_JEV_THRESHOLDS.threatFleeScore) {
    return make('flee_cliff', true);
  }

  // 3. Pressing survival need: satisfy Jev's priority resource.
  if (hasVitalNeed >= RIVAL_JEV_THRESHOLDS.vitalNeedNoul) {
    switch (priorityResource) {
      case 'water':
        return make('drink_water', state.alpha_vitals.water_pct < RIVAL_JEV_THRESHOLDS.criticalVitalPct);
      case 'grass':
        return make('eat_grass', state.alpha_vitals.hunger_pct < RIVAL_JEV_THRESHOLDS.criticalVitalPct);
      case 'salt':
        return make('lick_salt', state.alpha_vitals.salt_pct < RIVAL_JEV_THRESHOLDS.criticalVitalPct);
    }
  }

  // 4. Tactical nearby player duel when headbutt is ready.
  if (
    challengePlayer >= RIVAL_JEV_THRESHOLDS.challengePlayerNoul &&
    state.player_rival.distance_m <= RIVAL_JEV_THRESHOLDS.challengeMaxDistanceM &&
    state.player_rival.headbutt_ready
  ) {
    return make('headbutt_player', true);
  }

  // 5. Safe & healthy opportunity selection.
  switch (opportunityMode) {
    case 'forage_salt':
      return make('lick_salt', false);
    case 'court_nanny':
      return state.nearby_targets.available_nanny_distance_m !== null
        ? make('court_nanny', false)
        : make('claim_summit', false);
    case 'claim_summit':
      return make('claim_summit', false);
    case 'forage_grass':
      return make('eat_grass', false);
    case 'confront_player':
      return state.player_rival.headbutt_ready &&
        state.player_rival.distance_m <= RIVAL_JEV_THRESHOLDS.confrontMaxDistanceM
        ? make('headbutt_player', true)
        : make('claim_summit', false);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function assertValidNoul(raw: unknown, key: string): NoulAnswer {
  if (!isRecord(raw) || raw.type !== 'noul' || !isFiniteNumber(raw.noul)) {
    throw new Error(`Malformed Jev answer for "${key}": expected noul with finite numeric "noul".`);
  }
  return { type: 'noul', noul: raw.noul };
}

function assertValidScore(raw: unknown, key: string): ScoreAnswer {
  if (
    !isRecord(raw) ||
    raw.type !== 'score' ||
    !isFiniteNumber(raw.score) ||
    !isFiniteNumber(raw.confidence) ||
    !isRecord(raw.legend) ||
    !isRecord(raw.probabilities)
  ) {
    throw new Error(
      `Malformed Jev answer for "${key}": expected score with finite "score", "confidence", "legend", and "probabilities".`,
    );
  }
  return {
    type: 'score',
    score: raw.score,
    confidence: raw.confidence,
    legend: raw.legend as Record<string, string>,
    probabilities: raw.probabilities as Record<string, number>,
  };
}

function assertValidChoice<K extends string>(
  raw: unknown,
  key: string,
  allowed: ReadonlySet<K>,
): ChoiceAnswer<K> {
  if (
    !isRecord(raw) ||
    raw.type !== 'choice' ||
    typeof raw.choice !== 'string' ||
    !allowed.has(raw.choice as K) ||
    !isFiniteNumber(raw.confidence) ||
    !isRecord(raw.probabilities)
  ) {
    throw new Error(
      `Malformed Jev answer for "${key}": expected choice in [${Array.from(allowed).join(', ')}].`,
    );
  }
  return {
    type: 'choice',
    choice: raw.choice as K,
    confidence: raw.confidence,
    probabilities: raw.probabilities as Record<string, number>,
  };
}

function parseSystemOneResponse(json: unknown): {
  model: string;
  answers: RivalJevAnswers;
  inputTokens: number;
} {
  if (!isRecord(json)) {
    throw new Error('Malformed Jev response: expected a JSON object.');
  }
  const { model, answers, usage } = json;
  if (typeof model !== 'string' || !isRecord(answers) || !isRecord(usage)) {
    throw new Error('Malformed Jev response: missing "model", "answers", or "usage".');
  }
  if (!isFiniteNumber(usage.input_tokens)) {
    throw new Error('Malformed Jev response: missing numeric "usage.input_tokens".');
  }

  return {
    model,
    inputTokens: usage.input_tokens,
    answers: {
      threat_level: assertValidScore(answers.threat_level, 'threat_level'),
      has_vital_need: assertValidNoul(answers.has_vital_need, 'has_vital_need'),
      priority_resource: assertValidChoice(
        answers.priority_resource,
        'priority_resource',
        PRIORITY_RESOURCE_KEYS,
      ),
      challenge_player: assertValidNoul(answers.challenge_player, 'challenge_player'),
      opportunity_mode: assertValidChoice(
        answers.opportunity_mode,
        'opportunity_mode',
        OPPORTUNITY_MODE_KEYS,
      ),
    },
  };
}

export async function queryRivalJev(
  state: RivalJevState,
  opts?: { endpoint?: string; apiKey?: string; signal?: AbortSignal },
): Promise<RivalJevDecision> {
  const endpoint = opts?.endpoint ?? DEFAULT_RIVAL_JEV_ENDPOINT;
  const payload: RivalJevPayload = {
    model: RIVAL_JEV_MODEL,
    state,
    questions: RIVAL_JEV_QUESTIONS,
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (opts?.apiKey) {
    headers.Authorization = `Bearer ${opts.apiKey}`;
  }

  const startedAt = performance.now();
  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: opts?.signal,
  });
  const latencyMs = Math.round(performance.now() - startedAt);

  if (!response.ok) {
    let detail = '';
    try {
      detail = (await response.text()).slice(0, 300);
    } catch {
      detail = '';
    }
    throw new Error(
      `Jev API request failed (${response.status} ${response.statusText})${detail ? `: ${detail}` : ''}`,
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (err) {
    throw new Error(`Jev API returned invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }

  const parsed = parseSystemOneResponse(body);
  const { directive, directiveLabel, sprint } = decideActionFromJev(state, parsed.answers);

  return {
    directive,
    directiveLabel,
    sprint,
    answers: parsed.answers,
    latencyMs,
    inputTokens: parsed.inputTokens,
    model: parsed.model,
    payload,
  };
}
