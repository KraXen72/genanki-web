/**
 * Reading-comprehension model for genanki read.
 *
 * Each word is known with a Rasch (one-parameter logistic) probability that falls with its
 * frequency rank: P(known) = σ(SLOPE · (θ − ln rank)), where θ = ln(vocabulary size). A word
 * whose rank equals the vocabulary size is known half the time. A sentence is understood when
 * all of its words are known, so its probability is the product over its distinct words; this
 * matches the lexical-coverage finding that one or two unknown words break a sentence.
 *
 * After each answer θ takes one online gradient step on the log-likelihood of that answer, the
 * Elo-style update of adaptive practice systems: θ += K · (outcome − p) · w. The weight w is
 * Σ(1 − p_i) / (1 − p), the exact gradient of the product model divided by the slope; for a
 * one-word sentence it is 1 and the step is the classic Elo step. K shrinks with the number of
 * answers, so a new learner settles quickly and a calibrated one stays steady.
 *
 * The reader answers almost only Again or Good, so those two carry the model: Again is outcome
 * 0 and Good is outcome 1. Sentences are picked so about 85% are understood; at that rate a
 * Good moves θ by about K · 0.15 and an Again by about K · 0.85, so the estimate stays put when
 * the reader understands as much as predicted.
 */

export type Rating = 'again' | 'hard' | 'good' | 'easy';

export interface LearnerState {
  /** ln(estimated vocabulary size). */
  theta: number;
  /** Answers since the estimate was last set by hand; drives the step size. */
  answers: number;
}

/** How sharply word knowledge drops around the vocabulary size (Rasch discrimination). */
export const SLOPE = 1.5;
export const MIN_VOCABULARY = 100;
export const MAX_VOCABULARY = 30_000;
export const DEFAULT_VOCABULARY = 2000;
/** Share of sentences the reader should understand. */
export const TARGET = 0.85;
/** Predicted comprehension that still counts as a good pick. */
export const BAND: readonly [number, number] = [0.75, 0.93];
/** When the band holds fewer fresh sentences, the ones closest to the target are used. */
export const MIN_CANDIDATES = 12;

/** Step size for the first answer and the floor it decays to. */
export const STEP_START = 1.2;
export const STEP_FLOOR = 0.06;
/** Answers after which the step has halved. */
export const STEP_HALF_LIFE = 12;
/** No single answer moves the estimate by more than a factor of two. */
export const MAX_STEP = Math.LN2;

export const OUTCOME: Record<Rating, number> = { again: 0, hard: 0.5, good: 1, easy: 1 };
/** Easy is a Good that also says the sentence was too easy, so it moves twice as far. */
export const STEP_MULTIPLIER: Record<Rating, number> = { again: 1, hard: 1, good: 1, easy: 2 };

export const MIN_THETA = Math.log(MIN_VOCABULARY);
export const MAX_THETA = Math.log(MAX_VOCABULARY);

export function clampTheta(theta: number): number {
  if (!Number.isFinite(theta)) return Math.log(DEFAULT_VOCABULARY);
  return Math.min(MAX_THETA, Math.max(MIN_THETA, theta));
}

export function thetaForVocabulary(vocabulary: number): number {
  return clampTheta(Math.log(vocabulary));
}

/** Estimated vocabulary size, rounded to a readable number. */
export function vocabularyOf(theta: number): number {
  const size = Math.exp(clampTheta(theta));
  const unit = size < 1000 ? 10 : size < 10_000 ? 50 : 100;
  return Math.round(size / unit) * unit;
}

export function initialState(vocabulary = DEFAULT_VOCABULARY): LearnerState {
  return { theta: thetaForVocabulary(vocabulary), answers: 0 };
}

/** A stored state that is missing or damaged falls back to the default. */
export function normalizeState(value: unknown): LearnerState {
  const state = value as Partial<LearnerState> | null;
  if (!state || typeof state !== 'object' || typeof state.theta !== 'number') {
    return initialState();
  }
  const answers =
    typeof state.answers === 'number' && Number.isFinite(state.answers) && state.answers > 0
      ? Math.floor(state.answers)
      : 0;
  return { theta: clampTheta(state.theta), answers };
}

/** ln σ(x), accurate for large |x|. */
function logSigmoid(x: number): number {
  return x >= 0 ? -Math.log1p(Math.exp(-x)) : x - Math.log1p(Math.exp(x));
}

function logit(theta: number, rank: number): number {
  const safeRank = Number.isFinite(rank) && rank >= 1 ? rank : 1;
  return SLOPE * (theta - Math.log(safeRank));
}

/** Probability that a word of this frequency rank (1 = most common) is known. */
export function wordKnown(theta: number, rank: number): number {
  return Math.exp(logSigmoid(logit(theta, rank)));
}

/** Probability that every word of the sentence is known; a sentence without words is 1. */
export function comprehension(theta: number, ranks: readonly number[]): number {
  let logP = 0;
  for (const rank of ranks) logP += logSigmoid(logit(theta, rank));
  return Math.exp(logP);
}

/** Σ(1 − p_i) / (1 − p): how strongly θ moves this sentence's probability, 1 for one word. */
export function gradientWeight(theta: number, ranks: readonly number[]): number {
  if (!ranks.length) return 1;
  let logP = 0;
  let unknown = 0;
  for (const rank of ranks) {
    const z = logit(theta, rank);
    logP += logSigmoid(z);
    unknown += Math.exp(logSigmoid(-z));
  }
  const missing = -Math.expm1(logP);
  // as every word becomes certain the ratio tends to 1; it always lies between 1 and the word count
  if (missing < 1e-12) return 1;
  return Math.min(ranks.length, Math.max(1, unknown / missing));
}

export function stepSize(answers: number): number {
  const done = Number.isFinite(answers) && answers > 0 ? answers : 0;
  return Math.max(STEP_FLOOR, STEP_START / (1 + done / STEP_HALF_LIFE));
}

/** The learner state after answering a sentence with these word ranks. */
export function update(
  state: LearnerState,
  ranks: readonly number[],
  rating: Rating,
): LearnerState {
  const theta = clampTheta(state.theta);
  const predicted = comprehension(theta, ranks);
  const raw =
    stepSize(state.answers) *
    STEP_MULTIPLIER[rating] *
    (OUTCOME[rating] - predicted) *
    gradientWeight(theta, ranks);
  const step = Math.min(MAX_STEP, Math.max(-MAX_STEP, raw));
  return {
    theta: clampTheta(theta + step),
    answers: Math.max(0, Math.floor(state.answers) || 0) + 1,
  };
}

export interface Candidate<T> {
  item: T;
  predicted: number;
}

/**
 * Picks a random fresh item whose predicted comprehension is in the target band. With too few
 * in the band it picks among the MIN_CANDIDATES fresh items closest to the target, and only
 * when every item was seen recently does it reuse one.
 */
export function pick<T>(
  items: readonly T[],
  ranksOf: (item: T) => readonly number[],
  theta: number,
  isRecent: (item: T) => boolean,
  random: () => number = Math.random,
): Candidate<T> | undefined {
  if (!items.length) return undefined;

  const scored: Candidate<T>[] = [];
  for (const item of items) {
    if (!isRecent(item)) scored.push({ item, predicted: comprehension(theta, ranksOf(item)) });
  }
  const pool = scored.length
    ? scored
    : items.map((item) => ({ item, predicted: comprehension(theta, ranksOf(item)) }));

  let candidates = pool.filter(({ predicted }) => predicted >= BAND[0] && predicted <= BAND[1]);
  if (candidates.length < MIN_CANDIDATES) {
    candidates = [...pool]
      .sort((a, b) => Math.abs(a.predicted - TARGET) - Math.abs(b.predicted - TARGET))
      .slice(0, MIN_CANDIDATES);
  }
  const index = Math.min(candidates.length - 1, Math.floor(random() * candidates.length));
  return candidates[Math.max(0, index)];
}

/**
 * Rarest-word rank range worth downloading for a learner: sentences outside it are almost
 * always far from the target band, too hard above and too easy below.
 */
export function usefulRankRange(theta: number): [number, number] {
  // rounding first keeps exp(ln 1600) = 1599.999… from shifting the edges
  const vocabulary = Math.round(Math.exp(clampTheta(theta)));
  return [Math.max(1, Math.floor(vocabulary / 16)), vocabulary];
}

/** Buckets whose rarest-word range overlaps the useful range, or the nearest one if none do. */
export function bucketsFor<B extends { minRank: number; maxRank: number }>(
  buckets: readonly B[],
  theta: number,
): B[] {
  const [low, high] = usefulRankRange(theta);
  const overlapping = buckets.filter((bucket) => bucket.maxRank >= low && bucket.minRank <= high);
  if (overlapping.length || !buckets.length) return overlapping;
  const distance = (bucket: B) =>
    bucket.maxRank < low ? low / bucket.maxRank : bucket.minRank / high;
  return [buckets.reduce((best, bucket) => (distance(bucket) < distance(best) ? bucket : best))];
}

/** The preset closest to the estimate on a log scale, or undefined when the list is empty. */
export function nearestPreset(theta: number, presets: readonly number[]): number | undefined {
  let best: number | undefined;
  let bestDistance = Infinity;
  const target = clampTheta(theta);
  for (const preset of presets) {
    if (!(preset > 0)) continue;
    const distance = Math.abs(Math.log(preset) - target);
    if (distance < bestDistance) {
      best = preset;
      bestDistance = distance;
    }
  }
  return best;
}

/** Turns a score from the old 1–7 level system into a learner state. */
export function migrateLevelScore(score: unknown): LearnerState | undefined {
  if (typeof score !== 'number' || !Number.isFinite(score)) return undefined;
  const limits = [500, 1000, 2000, 3500, 6000, 10000, 20000];
  const level = Math.min(7, Math.max(1, Math.floor(score)));
  return initialState(limits[level - 1] * 1.5);
}
