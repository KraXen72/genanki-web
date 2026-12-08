import { readFileSync } from 'node:fs';
import { decompress } from 'fzstd';
import { describe, expect, it } from 'vitest';
import type {
  WordStat,
  LearnerState,
  Rating,
} from '../src/reader/model';
import {
  BAND,
  MAX_OFFSET,
  MAX_WORD_STEP,
  UNMARKED_CONFIDENCE,
  WORD_STEP_FLOOR,
  WORD_STEP_START,
  normalizeWordStat,
  updateWords,
  wordStepSize,
  DEFAULT_VOCABULARY,
  MAX_STEP,
  MAX_THETA,
  MAX_VOCABULARY,
  MIN_CANDIDATES,
  MIN_THETA,
  MIN_VOCABULARY,
  SLOPE,
  STEP_FLOOR,
  STEP_MULTIPLIER,
  STEP_START,
  TARGET,
  bucketsFor,
  clampTheta,
  comprehension,
  gradientWeight,
  initialState,
  migrateLevelScore,
  nearestPreset,
  normalizeState,
  pick,
  stepSize,
  thetaForVocabulary,
  update,
  usefulRankRange,
  vocabularyOf,
  wordKnown,
} from '../src/reader/model';
import type { Sentence } from '../src/reader/session';
import { sentenceRanks, } from '../src/reader/session';

/** Small seeded generator so every random test is reproducible. */
function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sentences of 3–10 distinct words drawn from a Zipf distribution over 20,000 ranks. */
function zipfPool(size: number, seed: number): number[][] {
  const random = mulberry32(seed);
  const cumulative: number[] = [];
  let total = 0;
  for (let rank = 1; rank <= 20_000; rank++) {
    total += 1 / rank;
    cumulative.push(total);
  }
  const draw = () => {
    const target = random() * total;
    let low = 0;
    let high = cumulative.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (cumulative[middle] < target) low = middle + 1;
      else high = middle;
    }
    return low + 1;
  };
  return Array.from({ length: size }, () => {
    const words = new Set<number>();
    const count = 3 + Math.floor(random() * 8);
    while (words.size < count) words.add(draw());
    return [...words].sort((a, b) => b - a);
  });
}

const randomRanks = (random: () => number, count: number) =>
  Array.from({ length: count }, () => 1 + Math.floor(Math.exp(random() * Math.log(50_000))));

/** d/dθ of the answer's log-likelihood, by central differences. */
function numericGradient(theta: number, ranks: number[], outcome: number): number {
  const h = 1e-5;
  const logLikelihood = (t: number) => {
    const p = comprehension(t, ranks);
    return outcome * Math.log(p) + (1 - outcome) * Math.log1p(-p);
  };
  return (logLikelihood(theta + h) - logLikelihood(theta - h)) / (2 * h);
}

describe('word knowledge', () => {
  it('is one half exactly at the vocabulary size', () => {
    for (const vocabulary of [100, 1500, 30_000]) {
      expect(wordKnown(Math.log(vocabulary), vocabulary)).toBeCloseTo(0.5, 12);
    }
  });

  it('falls with rarer words and rises with a larger vocabulary', () => {
    const theta = Math.log(2000);
    let previous = 1;
    for (const rank of [1, 10, 100, 1000, 2000, 5000, 50_000, 1e9]) {
      const known = wordKnown(theta, rank);
      expect(known).toBeLessThan(previous);
      previous = known;
    }
    expect(wordKnown(Math.log(4000), 3000)).toBeGreaterThan(wordKnown(Math.log(2000), 3000));
  });

  it('follows the slope: a word at a quarter of the vocabulary is known σ(1.5·ln 4)', () => {
    const expected = 1 / (1 + Math.exp(-SLOPE * Math.log(4)));
    expect(wordKnown(Math.log(4000), 1000)).toBeCloseTo(expected, 12);
  });

  it('treats invalid ranks as the most common word and stays a probability', () => {
    const theta = Math.log(1000);
    for (const rank of [0, -5, Number.NaN, -Infinity]) {
      expect(wordKnown(theta, rank)).toBeCloseTo(wordKnown(theta, 1), 12);
    }
    expect(wordKnown(theta, Infinity)).toBe(wordKnown(theta, 1));
    for (const theta of [-1e6, -50, 0, 50, 1e6]) {
      for (const rank of [1, 1e3, 1e12]) {
        const known = wordKnown(theta, rank);
        expect(known).toBeGreaterThanOrEqual(0);
        expect(known).toBeLessThanOrEqual(1);
        expect(Number.isNaN(known)).toBe(false);
      }
    }
  });
});

describe('sentence comprehension', () => {
  it('is 1 for a sentence without rated words and equals the word for one word', () => {
    expect(comprehension(Math.log(500), [])).toBe(1);
    expect(comprehension(Math.log(500), [800])).toBeCloseTo(wordKnown(Math.log(500), 800), 12);
  });

  it('multiplies the word probabilities and ignores word order', () => {
    const theta = Math.log(1500);
    const ranks = [4000, 900, 120, 7];
    const product = ranks.reduce((p, rank) => p * wordKnown(theta, rank), 1);
    expect(comprehension(theta, ranks)).toBeCloseTo(product, 12);
    expect(comprehension(theta, [...ranks].reverse())).toBeCloseTo(product, 12);
  });

  it('never rises when a word is added and rises with the vocabulary', () => {
    const random = mulberry32(3);
    for (let i = 0; i < 500; i++) {
      const theta = MIN_THETA + random() * (MAX_THETA - MIN_THETA);
      const ranks = randomRanks(random, 1 + Math.floor(random() * 12));
      const extra = randomRanks(random, 1);
      expect(comprehension(theta, [...ranks, ...extra])).toBeLessThanOrEqual(
        comprehension(theta, ranks),
      );
      expect(comprehension(theta + 0.1, ranks)).toBeGreaterThan(comprehension(theta, ranks));
    }
  });

  it('stays finite for long sentences and extreme estimates', () => {
    const long = Array.from({ length: 1000 }, (_, i) => 1 + i * 37);
    for (const theta of [-1e6, MIN_THETA, MAX_THETA, 1e6]) {
      const p = comprehension(theta, long);
      expect(Number.isFinite(p)).toBe(true);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
  });
});

describe('gradient weight', () => {
  it('is 1 for one word and for no words', () => {
    expect(gradientWeight(Math.log(800), [2000])).toBeCloseTo(1, 12);
    expect(gradientWeight(Math.log(800), [])).toBe(1);
  });

  it('always lies between 1 and the number of words', () => {
    const random = mulberry32(11);
    for (let i = 0; i < 2000; i++) {
      const theta = -5 + random() * 20;
      const ranks = randomRanks(random, 1 + Math.floor(random() * 15));
      const weight = gradientWeight(theta, ranks);
      expect(weight).toBeGreaterThanOrEqual(1);
      expect(weight).toBeLessThanOrEqual(ranks.length);
    }
  });

  it('tends to 1 as every word becomes certain', () => {
    expect(gradientWeight(1e6, [1, 2, 3])).toBe(1);
    expect(gradientWeight(Math.log(30_000), [1, 1, 1])).toBeCloseTo(1, 2);
  });

  it('makes (outcome − p) · w · slope the exact log-likelihood gradient', () => {
    const random = mulberry32(5);
    for (let i = 0; i < 300; i++) {
      const theta = MIN_THETA + random() * (MAX_THETA - MIN_THETA);
      const ranks = randomRanks(random, 1 + Math.floor(random() * 8));
      const p = comprehension(theta, ranks);
      // skip near-certain sentences, where the finite difference itself loses precision
      if (p < 1e-6 || p > 1 - 1e-6) continue;
      for (const outcome of [0, 0.5, 1]) {
        const analytic = (outcome - p) * gradientWeight(theta, ranks) * SLOPE;
        const numeric = numericGradient(theta, ranks, outcome);
        expect(analytic).toBeCloseTo(numeric, 4);
      }
    }
  });
});

describe('step size', () => {
  it('starts high, never grows, and settles at the floor', () => {
    expect(stepSize(0)).toBe(STEP_START);
    let previous = Infinity;
    for (let answers = 0; answers < 1000; answers++) {
      const step = stepSize(answers);
      expect(step).toBeLessThanOrEqual(previous);
      expect(step).toBeGreaterThanOrEqual(STEP_FLOOR);
      previous = step;
    }
    expect(stepSize(1e9)).toBe(STEP_FLOOR);
  });

  it('treats a damaged answer count as a fresh start', () => {
    for (const answers of [-3, Number.NaN, -Infinity, Infinity]) {
      expect(stepSize(answers)).toBe(STEP_START);
    }
  });
});

describe('update', () => {
  const state = (vocabulary: number, answers = 0): LearnerState => ({
    theta: Math.log(vocabulary),
    answers,
  });

  it('raises the estimate on Good and lowers it on Again', () => {
    const random = mulberry32(17);
    for (let i = 0; i < 500; i++) {
      const start = state(300 + random() * 9000, Math.floor(random() * 300));
      const ranks = randomRanks(random, 1 + Math.floor(random() * 10));
      expect(update(start, ranks, 'good').theta).toBeGreaterThanOrEqual(start.theta);
      expect(update(start, ranks, 'again').theta).toBeLessThanOrEqual(start.theta);
    }
  });

  it('moves a lot on surprises and almost not at all on expected answers', () => {
    const start = state(2000, 100);
    const easy = [50, 20, 3];
    const hard = [20_000, 15_000];
    expect(update(start, easy, 'good').theta - start.theta).toBeLessThan(0.01);
    expect(start.theta - update(start, hard, 'again').theta).toBeLessThan(0.01);
    expect(start.theta - update(start, easy, 'again').theta).toBeGreaterThan(0.05);
    expect(update(start, hard, 'good').theta - start.theta).toBeGreaterThan(0.05);
  });

  it('never moves more than a factor of two in one answer', () => {
    const random = mulberry32(23);
    for (let i = 0; i < 2000; i++) {
      const start = state(MIN_VOCABULARY + random() * MAX_VOCABULARY, 0);
      const ranks = randomRanks(random, 1 + Math.floor(random() * 15));
      for (const rating of ['again', 'hard', 'good', 'easy'] as Rating[]) {
        const next = update(start, ranks, rating);
        expect(Math.abs(next.theta - clampTheta(start.theta))).toBeLessThanOrEqual(
          MAX_STEP + 1e-12,
        );
      }
    }
  });

  it('orders the ratings: again ≤ hard ≤ good ≤ easy', () => {
    const random = mulberry32(29);
    for (let i = 0; i < 500; i++) {
      const start = state(200 + random() * 15_000, Math.floor(random() * 200));
      const ranks = randomRanks(random, 1 + Math.floor(random() * 10));
      const [again, hard, good, easy] = (['again', 'hard', 'good', 'easy'] as Rating[]).map(
        (rating) => update(start, ranks, rating).theta,
      );
      expect(again).toBeLessThanOrEqual(hard);
      expect(hard).toBeLessThanOrEqual(good);
      expect(good).toBeLessThanOrEqual(easy);
    }
  });

  it('is balanced: the expected step is zero when answers match the prediction', () => {
    const random = mulberry32(31);
    for (let i = 0; i < 300; i++) {
      // late answers use the smallest step, so the cap never cuts in
      const start = state(500 + random() * 8000, 10_000);
      const ranks = randomRanks(random, 1 + Math.floor(random() * 8));
      const p = comprehension(start.theta, ranks);
      const good = update(start, ranks, 'good').theta - start.theta;
      const again = update(start, ranks, 'again').theta - start.theta;
      expect(p * good + (1 - p) * again).toBeCloseTo(0, 10);
    }
  });

  it('at the 85% target, one Again undoes about 5.7 Goods', () => {
    // a one-word sentence predicted at exactly the target
    const theta = Math.log(1000);
    const rank = Math.exp(theta - Math.log(TARGET / (1 - TARGET)) / SLOPE);
    expect(comprehension(theta, [rank])).toBeCloseTo(TARGET, 10);
    const start = { theta, answers: 10_000 };
    const good = update(start, [rank], 'good').theta - theta;
    const again = theta - update(start, [rank], 'again').theta;
    expect(again / good).toBeCloseTo(TARGET / (1 - TARGET), 8);
  });

  it('counts answers and repairs damaged states', () => {
    expect(update(state(1000, 4), [500], 'good').answers).toBe(5);
    expect(update({ theta: Number.NaN, answers: Number.NaN }, [500], 'good')).toEqual({
      theta: expect.any(Number),
      answers: 1,
    });
    const repaired = update({ theta: Number.NaN, answers: -2 }, [500], 'again');
    expect(Number.isFinite(repaired.theta)).toBe(true);
    expect(repaired.answers).toBe(1);
  });

  it('stays inside the vocabulary limits however long the streak', () => {
    let up = initialState(DEFAULT_VOCABULARY);
    let down = initialState(DEFAULT_VOCABULARY);
    for (let i = 0; i < 5000; i++) {
      up = update(up, [MAX_VOCABULARY * 10], 'easy');
      down = update(down, [1], 'again');
    }
    expect(up.theta).toBeCloseTo(MAX_THETA, 10);
    expect(down.theta).toBeCloseTo(MIN_THETA, 10);
    expect(vocabularyOf(up.theta)).toBe(MAX_VOCABULARY);
    expect(vocabularyOf(down.theta)).toBe(MIN_VOCABULARY);
  });

  it('a sentence without rated words still moves on a surprising Again', () => {
    const start = state(1000, 50);
    expect(update(start, [], 'good').theta).toBe(start.theta);
    expect(update(start, [], 'again').theta).toBeLessThan(start.theta);
  });
});

describe('vocabulary conversions and stored state', () => {
  it('round-trips vocabulary sizes and rounds them for display', () => {
    expect(vocabularyOf(thetaForVocabulary(1500))).toBe(1500);
    expect(vocabularyOf(Math.log(1234))).toBe(1250);
    expect(vocabularyOf(Math.log(987))).toBe(990);
    expect(vocabularyOf(Math.log(2347))).toBe(2350);
    expect(vocabularyOf(Math.log(12_345))).toBe(12_300);
    expect(vocabularyOf(Number.NaN)).toBe(DEFAULT_VOCABULARY);
    expect(vocabularyOf(-1e9)).toBe(MIN_VOCABULARY);
    expect(thetaForVocabulary(50)).toBe(MIN_THETA);
    // sizes that are not positive and finite are damaged input, not a tiny vocabulary
    for (const size of [0, -5, Number.NaN, Infinity]) {
      expect(thetaForVocabulary(size)).toBe(Math.log(DEFAULT_VOCABULARY));
    }
    expect(thetaForVocabulary(1e9)).toBe(MAX_THETA);
  });

  it('accepts only usable stored states', () => {
    const fallback = initialState();
    for (const value of [undefined, null, 'x', 42, [], {}, { theta: '7' }, { answers: 3 }]) {
      expect(normalizeState(value)).toEqual(fallback);
    }
    expect(normalizeState({ theta: Number.NaN, answers: 4 })).toEqual({ ...fallback, answers: 4 });
    expect(normalizeState({ theta: 1e9, answers: 4.7 })).toEqual({ theta: MAX_THETA, answers: 4 });
    expect(normalizeState({ theta: 7, answers: -1 })).toEqual({ theta: 7, answers: 0 });
    expect(normalizeState({ theta: 7, answers: Infinity })).toEqual({ theta: 7, answers: 0 });
  });

  it('migrates the old 1–7 level scores to 1.5× their word limit', () => {
    expect(vocabularyOf(migrateLevelScore(3.5)!.theta)).toBe(3000);
    expect(vocabularyOf(migrateLevelScore(1)!.theta)).toBe(750);
    expect(vocabularyOf(migrateLevelScore(7.99)!.theta)).toBe(MAX_VOCABULARY);
    expect(vocabularyOf(migrateLevelScore(-4)!.theta)).toBe(750);
    expect(vocabularyOf(migrateLevelScore(99)!.theta)).toBe(MAX_VOCABULARY);
    for (const value of [undefined, null, '3', Number.NaN, Infinity, {}]) {
      expect(migrateLevelScore(value)).toBeUndefined();
    }
  });

  it('finds the nearest preset on a log scale', () => {
    const presets = [500, 1000, 2000, 4000];
    expect(nearestPreset(Math.log(1400), presets)).toBe(1000);
    expect(nearestPreset(Math.log(1450), presets)).toBe(2000);
    expect(nearestPreset(Math.log(10), presets)).toBe(500);
    expect(nearestPreset(Math.log(1e9), presets)).toBe(4000);
    expect(nearestPreset(Math.log(1000), [])).toBeUndefined();
    expect(nearestPreset(Math.log(1000), [0, -1, Number.NaN])).toBeUndefined();
  });
});

describe('picking', { timeout: 30_000 }, () => {
  const ranksOf = (ranks: number[]) => ranks;
  const never = () => false;

  it('returns nothing for an empty pool', () => {
    expect(pick([], ranksOf, 7, never)).toBeUndefined();
  });

  it('only picks sentences inside the band when there are enough', () => {
    const pool = zipfPool(3000, 1);
    const random = mulberry32(2);
    const theta = Math.log(2000);
    for (let i = 0; i < 300; i++) {
      const picked = pick(pool, ranksOf, theta, never, random)!;
      expect(picked.predicted).toBeGreaterThanOrEqual(BAND[0]);
      expect(picked.predicted).toBeLessThanOrEqual(BAND[1]);
      expect(picked.predicted).toBeCloseTo(comprehension(theta, picked.item), 12);
    }
  });

  it('falls back to the sentences closest to the target when the band is thin', () => {
    // every sentence is far too easy, except a few that are slightly closer
    const pool = [[1], [2], [3], [4], [5], [6], [7], [8], [9], [10], [11], [12], [13], [400]];
    const theta = Math.log(30_000);
    const seen = new Set<number[]>();
    const random = mulberry32(4);
    for (let i = 0; i < 400; i++) seen.add(pick(pool, ranksOf, theta, never, random)!.item);
    expect(seen.size).toBe(MIN_CANDIDATES);
    expect(seen.has(pool[13])).toBe(true);
    expect(seen.has(pool[0])).toBe(false);
  });

  it('skips recent sentences and reuses them only when nothing else is left', () => {
    const pool = zipfPool(200, 9);
    const recent = new Set(pool.slice(0, 199));
    const random = mulberry32(10);
    for (let i = 0; i < 50; i++) {
      expect(pick(pool, ranksOf, Math.log(1500), (item) => recent.has(item), random)!.item).toBe(
        pool[199],
      );
    }
    expect(pick(pool, ranksOf, Math.log(1500), () => true, random)).toBeDefined();
  });

  it('survives random generators that return the edges of their range', () => {
    const pool = zipfPool(100, 12);
    for (const value of [0, 0.999999999, 1, -0.2, 7]) {
      expect(pick(pool, ranksOf, Math.log(1500), never, () => value)).toBeDefined();
    }
  });

  it('spreads its picks over the whole band instead of repeating favourites', () => {
    const pool = zipfPool(3000, 13);
    const random = mulberry32(14);
    const counts = new Map<number[], number>();
    for (let i = 0; i < 2000; i++) {
      const item = pick(pool, ranksOf, Math.log(3000), never, random)!.item;
      counts.set(item, (counts.get(item) ?? 0) + 1);
    }
    expect(counts.size).toBeGreaterThan(200);
    expect(Math.max(...counts.values())).toBeLessThan(20);
  });
});

describe('buckets to download', () => {
  const buckets = [
    { minRank: 1, maxRank: 500 },
    { minRank: 501, maxRank: 1000 },
    { minRank: 1001, maxRank: 2000 },
    { minRank: 2001, maxRank: 3500 },
    { minRank: 3501, maxRank: 6000 },
    { minRank: 6001, maxRank: 10_000 },
    { minRank: 10_001, maxRank: 20_000 },
  ];

  it('covers a sixteenth of the vocabulary up to the vocabulary itself', () => {
    expect(usefulRankRange(Math.log(1600))).toEqual([100, 1600]);
    expect(usefulRankRange(-1e9)).toEqual([6, 100]);
    expect(usefulRankRange(1e9)).toEqual([1875, 30_000]);
  });

  it('downloads the overlapping buckets', () => {
    expect(bucketsFor(buckets, Math.log(1600))).toEqual(buckets.slice(0, 3));
    // rank 1000 is the lower edge for 16,000 words, so the 501–1000 bucket is still needed
    expect(bucketsFor(buckets, Math.log(16_000))).toEqual(buckets.slice(1, 7));
    expect(bucketsFor(buckets, Math.log(20_000))).toEqual(buckets.slice(2, 7));
    expect(bucketsFor(buckets, Math.log(100))).toEqual(buckets.slice(0, 1));
  });

  it('falls back to the nearest bucket when none overlap, and handles no buckets', () => {
    const high = [{ minRank: 50_000, maxRank: 60_000 }];
    expect(bucketsFor(high, Math.log(1000))).toEqual(high);
    const gap = [
      { minRank: 1, maxRank: 10 },
      { minRank: 9000, maxRank: 9500 },
    ];
    // distance is a ratio: 12 / 10 beats 9000 / 200, and 9000 / 7000 beats 437 / 10
    expect(bucketsFor(gap, Math.log(200))).toEqual([gap[0]]);
    expect(bucketsFor(gap, Math.log(7000))).toEqual([gap[1]]);
    expect(bucketsFor([], Math.log(1000))).toEqual([]);
  });
});

/**
 * Simulated readers: a hidden true vocabulary answers each picked sentence Good with the
 * model's own probability, which is the setting the estimator has to get right.
 */
function simulate(
  pool: number[][],
  trueVocabulary: number,
  startVocabulary: number,
  answers: number,
  seed: number,
) {
  const random = mulberry32(seed);
  const trueTheta = Math.log(trueVocabulary);
  let state = initialState(startVocabulary);
  const errors: number[] = [];
  let understood = 0;
  let late = 0;
  for (let i = 0; i < answers; i++) {
    const picked = pick(
      pool,
      (ranks) => ranks,
      state.theta,
      () => false,
      random,
    )!;
    const good = random() < comprehension(trueTheta, picked.item);
    state = update(state, picked.item, good ? 'good' : 'again');
    errors.push(state.theta - trueTheta);
    if (i >= answers / 2) {
      late++;
      if (good) understood++;
    }
  }
  return { errors, successRate: understood / late };
}

// simulations pick from thousands of sentences per answer, which is slow on shared CI runners
describe('simulated readers (Again and Good only)', { timeout: 30_000 }, () => {
  const pool = zipfPool(2500, 42);

  it('finds a reader whose estimate started 4× off within 100 answers', () => {
    const errors: number[] = [];
    for (let seed = 0; seed < 12; seed++) {
      for (const [truth, start] of [
        [375, 1500],
        [6000, 1500],
      ]) {
        errors.push(Math.abs(simulate(pool, truth, start, 100, seed).errors[99]));
      }
    }
    errors.sort((a, b) => a - b);
    // median within 1.35×, and nine in ten within 1.8×
    expect(errors[Math.floor(errors.length / 2)]).toBeLessThan(Math.log(1.35));
    expect(errors[Math.floor(errors.length * 0.9)]).toBeLessThan(Math.log(1.8));
  });

  it('keeps the understood share near the 85% target once settled', () => {
    for (const truth of [400, 1500, 6000]) {
      let rate = 0;
      for (let seed = 0; seed < 6; seed++)
        rate += simulate(pool, truth, 1500, 300, seed).successRate;
      expect(rate / 6).toBeGreaterThan(TARGET - 0.05);
      expect(rate / 6).toBeLessThan(TARGET + 0.05);
    }
  });

  it('holds a calibrated estimate steady instead of wandering', () => {
    for (let seed = 0; seed < 6; seed++) {
      const { errors } = simulate(pool, 2000, 2000, 300, seed + 100);
      const tail = errors.slice(150);
      expect(Math.max(...tail.map(Math.abs))).toBeLessThan(Math.log(1.6));
    }
  });

  it('follows a reader who keeps learning', () => {
    const random = mulberry32(77);
    let state = initialState(1000);
    let truth = Math.log(1000);
    for (let i = 0; i < 600; i++) {
      truth += Math.log(4) / 600; // the reader's vocabulary quadruples over 600 sentences
      const picked = pick(
        pool,
        (ranks) => ranks,
        state.theta,
        () => false,
        random,
      )!;
      const good = random() < comprehension(truth, picked.item);
      state = update(state, picked.item, good ? 'good' : 'again');
    }
    expect(Math.abs(state.theta - truth)).toBeLessThan(Math.log(1.6));
  });

  it('moves steadily toward the edges for readers who always answer the same', () => {
    let always = initialState();
    let never = initialState();
    const random = mulberry32(5);
    let previousUp = always.theta;
    let previousDown = never.theta;
    for (let i = 0; i < 200; i++) {
      always = update(
        always,
        pick(
          pool,
          (r) => r,
          always.theta,
          () => false,
          random,
        )!.item,
        'good',
      );
      never = update(
        never,
        pick(
          pool,
          (r) => r,
          never.theta,
          () => false,
          random,
        )!.item,
        'again',
      );
      expect(always.theta).toBeGreaterThanOrEqual(previousUp);
      expect(never.theta).toBeLessThanOrEqual(previousDown);
      previousUp = always.theta;
      previousDown = never.theta;
    }
    expect(vocabularyOf(always.theta)).toBeGreaterThan(15_000);
    expect(vocabularyOf(never.theta)).toBeLessThan(200);
  });
});

describe('the real sentence pool', { timeout: 30_000 }, () => {
  const directory = new URL('../src/reader/data/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', directory), 'utf8')) as {
    buckets: { bucket: number; minRank: number; maxRank: number; shards: { file: string }[] }[];
  };
  const unpack = <T>(file: string) =>
    JSON.parse(new TextDecoder().decode(decompress(readFileSync(new URL(file, directory))))) as T;
  const words = unpack<[string, number][]>('words.json.zst');
  const ranksOf = (sentence: Sentence) => sentenceRanks(sentence, words);
  const load = (bucket: number) =>
    manifest.buckets
      .find((entry) => entry.bucket === bucket)!
      .shards.flatMap((shard) => unpack<Sentence[]>(shard.file));
  const buckets = manifest.buckets;

  it('offers in-band sentences from the downloaded buckets at every preset', () => {
    for (const vocabulary of [500, 1000, 2000, 4000, 8000, 16_000]) {
      const theta = Math.log(vocabulary);
      const sentences = bucketsFor(buckets, theta).flatMap((bucket) => load(bucket.bucket));
      const inBand = sentences.filter((sentence) => {
        const p = comprehension(theta, ranksOf(sentence));
        return p >= BAND[0] && p <= BAND[1];
      });
      // the committed pool is large; a development sample only needs a few per preset
      expect(inBand.length / sentences.length, `${vocabulary} words`).toBeGreaterThan(0.02);
    }
  });

  it('loses few in-band sentences by skipping the other buckets', () => {
    const all = buckets.map((bucket) => load(bucket.bucket));
    for (const vocabulary of [500, 2000, 8000]) {
      const theta = Math.log(vocabulary);
      const chosen = new Set(bucketsFor(buckets, theta).map((bucket) => bucket.bucket));
      let kept = 0;
      let total = 0;
      all.forEach((sentences, index) => {
        for (const sentence of sentences) {
          const p = comprehension(theta, ranksOf(sentence));
          if (p < BAND[0] || p > BAND[1]) continue;
          total++;
          if (chosen.has(buckets[index].bucket)) kept++;
        }
      });
      expect(kept / total, `${vocabulary} words`).toBeGreaterThan(0.9);
    }
  });

  it('calibrates a simulated reader on the real sentences', () => {
    // every 10th sentence keeps the simulation quick while covering every bucket
    const pool = buckets
      .flatMap((bucket) => load(bucket.bucket))
      .filter((_, index) => index % 10 === 0)
      .map(ranksOf);
    for (const [truth, start] of [
      [700, 2000],
      [5000, 1500],
    ]) {
      const { errors } = simulate(pool, truth, start, 120, truth);
      expect(Math.abs(errors[119]), `${truth} from ${start}`).toBeLessThan(Math.log(1.6));
    }
  });
});

describe('personal word offsets', () => {
  const theta = Math.log(2000);

  it('shift a word in log-odds and are clamped to ±6', () => {
    const rank = 3000;
    const base = wordKnown(theta, rank);
    const logOdds = (p: number) => Math.log(p / (1 - p));
    expect(logOdds(wordKnown(theta, rank, 1.25)) - logOdds(base)).toBeCloseTo(1.25, 10);
    expect(wordKnown(theta, rank, 0)).toBe(base);
    expect(wordKnown(theta, rank, 100)).toBe(wordKnown(theta, rank, MAX_OFFSET));
    expect(wordKnown(theta, rank, -100)).toBe(wordKnown(theta, rank, -MAX_OFFSET));
    for (const bad of [Number.NaN, Infinity, -Infinity, undefined]) {
      // a damaged offset counts as no offset, not as an extreme one
      expect(wordKnown(theta, rank, bad)).toBe(base);
    }
  });

  it('enter comprehension and θ updates word by word', () => {
    const ranks = [5000, 800, 40];
    const offsets = [2, -1, 0];
    const product = ranks.reduce((p, rank, i) => p * wordKnown(theta, rank, offsets[i]), 1);
    expect(comprehension(theta, ranks, offsets)).toBeCloseTo(product, 12);
    // missing offsets count as zero
    expect(comprehension(theta, ranks, [2])).toBeCloseTo(
      wordKnown(theta, 5000, 2) * wordKnown(theta, 800) * wordKnown(theta, 40),
      12,
    );
    const random = mulberry32(41);
    for (let i = 0; i < 200; i++) {
      const t = MIN_THETA + random() * (MAX_THETA - MIN_THETA);
      const r = randomRanks(random, 1 + Math.floor(random() * 6));
      const o = r.map(() => (random() - 0.5) * 8);
      const p = comprehension(t, r, o);
      if (p < 1e-6 || p > 1 - 1e-6) continue;
      const h = 1e-5;
      const logLik = (x: number) => Math.log(comprehension(x, r, o));
      const numeric = (logLik(t + h) - logLik(t - h)) / (2 * h);
      expect((1 - p) * gradientWeight(t, r, o) * SLOPE).toBeCloseTo(numeric, 4);
    }
  });

  it('have a step size that starts at 1 and settles at the floor', () => {
    expect(wordStepSize(0)).toBe(WORD_STEP_START);
    expect(wordStepSize(1e9)).toBe(WORD_STEP_FLOOR);
    let previous = Infinity;
    for (let seen = 0; seen < 200; seen++) {
      expect(wordStepSize(seen)).toBeLessThanOrEqual(previous);
      previous = wordStepSize(seen);
    }
    for (const bad of [-1, Number.NaN, Infinity]) expect(wordStepSize(bad)).toBe(WORD_STEP_START);
  });

  it('repair damaged stored statistics', () => {
    for (const value of [undefined, null, 'x', 3, {}, { offset: 'a', seen: 'b' }]) {
      expect(normalizeWordStat(value)).toEqual({ offset: 0, seen: 0 });
    }
    expect(normalizeWordStat({ offset: 99, seen: 2.9 })).toEqual({ offset: MAX_OFFSET, seen: 2 });
    expect(normalizeWordStat({ offset: Number.NaN, seen: -4 })).toEqual({ offset: 0, seen: 0 });
  });
});

describe('word updates without marks', () => {
  const theta = Math.log(1500);
  const fresh = (n: number): WordStat[] =>
    Array.from({ length: n }, () => ({ offset: 0, seen: 0 }));

  it('on Good raise each word by step · (1 − p_i)', () => {
    const ranks = [4000, 1200, 30];
    const next = updateWords(theta, ranks, fresh(3), 'good');
    ranks.forEach((rank, i) => {
      expect(next[i].offset).toBeCloseTo(WORD_STEP_START * (1 - wordKnown(theta, rank)), 12);
      expect(next[i].seen).toBe(1);
    });
  });

  it('on Again lower every word and blame the likeliest unknown word most', () => {
    const ranks = [9000, 1200, 30];
    const next = updateWords(theta, ranks, fresh(3), 'again');
    expect(next.every((stat) => stat.offset < 0)).toBe(true);
    expect(next[0].offset).toBeLessThan(next[1].offset);
    expect(next[1].offset).toBeLessThan(next[2].offset);
    expect(Math.abs(next[2].offset)).toBeLessThan(0.05);
  });

  it('equal the gradient of the sentence log-likelihood for each word', () => {
    const random = mulberry32(43);
    for (let trial = 0; trial < 200; trial++) {
      const t = MIN_THETA + random() * (MAX_THETA - MIN_THETA);
      const ranks = randomRanks(random, 1 + Math.floor(random() * 6));
      const stats = ranks.map(() => ({ offset: (random() - 0.5) * 4, seen: 10_000 }));
      const offsets = stats.map((stat) => stat.offset);
      const p = comprehension(t, ranks, offsets);
      if (p < 1e-6 || p > 1 - 1e-6) continue;
      for (const [rating, outcome] of [
        ['again', 0],
        ['good', 1],
        ['hard', 0.5],
      ] as const) {
        const next = updateWords(t, ranks, stats, rating);
        ranks.forEach((_, i) => {
          const h = 1e-5;
          const logLik = (delta: number) => {
            const shifted = offsets.map((o, j) => (j === i ? o + delta : o));
            const q = comprehension(t, ranks, shifted);
            return outcome * Math.log(q) + (1 - outcome) * Math.log1p(-q);
          };
          const numeric = (logLik(h) - logLik(-h)) / (2 * h);
          const step = next[i].offset - stats[i].offset;
          // the step is the gradient times the floor step size, unless clamped
          if (Math.abs(step) < MAX_WORD_STEP && Math.abs(next[i].offset) < MAX_OFFSET) {
            expect(step).toBeCloseTo(WORD_STEP_FLOOR * numeric, 6);
          }
        });
      }
    }
  });

  it('never assign a word more than all of the sentence-level surprise', () => {
    const random = mulberry32(47);
    for (let trial = 0; trial < 1000; trial++) {
      const t = -2 + random() * 14;
      const ranks = randomRanks(random, 1 + Math.floor(random() * 12));
      const stats = ranks.map(() => ({ offset: (random() - 0.5) * 12, seen: 0 }));
      for (const rating of ['again', 'hard', 'good', 'easy'] as Rating[]) {
        const next = updateWords(t, ranks, stats, rating);
        next.forEach((stat, i) => {
          const step = stat.offset - normalizeWordStat(stats[i]).offset;
          expect(Number.isFinite(stat.offset)).toBe(true);
          expect(Math.abs(step)).toBeLessThanOrEqual(MAX_WORD_STEP + 1e-12);
          expect(Math.abs(stat.offset)).toBeLessThanOrEqual(MAX_OFFSET);
          if (rating === 'good' || rating === 'easy') expect(step).toBeGreaterThanOrEqual(0);
          if (rating === 'again') expect(step).toBeLessThanOrEqual(0);
        });
      }
    }
  });

  it('stay finite when every word is certain', () => {
    const next = updateWords(30, [1, 2, 3], fresh(3), 'again');
    expect(next.every((stat) => Number.isFinite(stat.offset))).toBe(true);
    expect(next.every((stat) => stat.offset <= 0)).toBe(true);
    const sum = next.reduce((total, stat) => total + stat.offset, 0);
    expect(sum).toBeGreaterThanOrEqual(-WORD_STEP_START - 1e-9);
  });

  it('handle empty sentences and missing statistics', () => {
    expect(updateWords(theta, [], [], 'again')).toEqual([]);
    const next = updateWords(theta, [800, 50], [], 'good');
    expect(next).toHaveLength(2);
    expect(next.every((stat) => stat.seen === 1 && stat.offset > 0)).toBe(true);
  });

  it('move Easy twice as far as Good and Hard between Again and Good', () => {
    const ranks = [3000, 300];
    const stats = [
      { offset: 0, seen: 50 },
      { offset: 0, seen: 50 },
    ];
    const by = (rating: Rating) => updateWords(theta, ranks, stats, rating)[0].offset;
    expect(by('easy')).toBeCloseTo(2 * by('good'), 12);
    expect(by('again')).toBeLessThan(by('hard'));
    expect(by('hard')).toBeLessThan(by('good'));
  });
});

describe('word updates with marks', () => {
  const theta = Math.log(1500);
  const stats = (n: number) => Array.from({ length: n }, () => ({ offset: 0, seen: 0 }));

  it('lower marked words by step · p_i and raise the rest by c · step · (1 − p_i)', () => {
    const ranks = [400, 6000, 50];
    for (const rating of ['again', 'good'] as Rating[]) {
      const next = updateWords(theta, ranks, stats(3), rating, [true, false, false]);
      expect(next[0].offset).toBeCloseTo(-WORD_STEP_START * wordKnown(theta, 400), 12);
      const c = UNMARKED_CONFIDENCE[rating];
      expect(next[1].offset).toBeCloseTo(c * WORD_STEP_START * (1 - wordKnown(theta, 6000)), 12);
      expect(next[2].offset).toBeGreaterThan(0);
    }
  });

  it('blame exactly the marked word, even when a rarer word is in the sentence', () => {
    const ranks = [12_000, 90];
    const unmarked = updateWords(theta, ranks, stats(2), 'again');
    const marked = updateWords(theta, ranks, stats(2), 'again', [false, true]);
    expect(unmarked[0].offset).toBeLessThan(unmarked[1].offset);
    expect(marked[1].offset).toBeLessThan(-0.5);
    expect(marked[0].offset).toBeGreaterThan(0);
  });

  it('count every word as known when only a name was marked', () => {
    const ranks = [12_000, 90];
    for (const rating of ['again', 'hard', 'good'] as Rating[]) {
      const next = updateWords(theta, ranks, stats(2), rating, [false, false], true);
      ranks.forEach((rank, i) => {
        const c = UNMARKED_CONFIDENCE[rating];
        const expected = Math.min(
          MAX_WORD_STEP,
          WORD_STEP_START * STEP_MULTIPLIER[rating] * c * (1 - wordKnown(theta, rank)),
        );
        expect(next[i].offset).toBeCloseTo(expected, 12);
      });
    }
    // with a word marked too, that word still takes the blame
    const both = updateWords(theta, ranks, stats(2), 'again', [false, true], true);
    expect(both[1].offset).toBeLessThan(0);
    expect(both[0].offset).toBeGreaterThan(0);
  });

  it('treat a short or empty mark list as unmarked words', () => {
    const ranks = [3000, 200];
    expect(updateWords(theta, ranks, stats(2), 'again', [])).toEqual(
      updateWords(theta, ranks, stats(2), 'again'),
    );
    const short = updateWords(theta, ranks, stats(2), 'again', [true]);
    expect(short[0].offset).toBeLessThan(0);
    expect(short[1].offset).toBeGreaterThan(0);
  });

  it('push a word marked again and again down to the floor and no further', () => {
    let stat: WordStat = { offset: 0, seen: 0 };
    let previous = Infinity;
    for (let i = 0; i < 200; i++) {
      stat = updateWords(theta, [200, 30], [stat, { offset: 0, seen: 0 }], 'again', [true])[0];
      expect(stat.offset).toBeLessThanOrEqual(previous);
      previous = stat.offset;
    }
    expect(stat.offset).toBeLessThan(-3);
    expect(stat.offset).toBeGreaterThanOrEqual(-MAX_OFFSET);
  });
});

/**
 * Readers whose true knowledge of some words differs from their frequency: 15% of words are
 * much easier (cognates, anime words) and 10% much harder than their rank suggests.
 */
function personalWorld(seed: number) {
  const random = mulberry32(seed);
  const truth = new Map<number, number>();
  const trueOffset = (rank: number) => {
    let value = truth.get(rank);
    if (value === undefined) {
      const u = random();
      value = u < 0.15 ? 3 : u < 0.25 ? -3 : 0;
      truth.set(rank, value);
    }
    return value;
  };
  return { trueOffset, random };
}

function simulateWords(pool: number[][], seed: number, answers: number, marks: boolean) {
  const { trueOffset, random } = personalWorld(seed);
  const trueTheta = Math.log(2000);
  let state = initialState(2000);
  const stats = new Map<number, WordStat>();
  const offsetsOf = (ranks: readonly number[]) => ranks.map((r) => stats.get(r)?.offset ?? 0);
  let logLossWith = 0;
  let logLossWithout = 0;
  let late = 0;
  let understood = 0;
  for (let i = 0; i < answers; i++) {
    const picked = pick(
      pool,
      (r) => r,
      state.theta,
      () => false,
      random,
      offsetsOf,
    )!;
    const ranks = picked.item;
    const knows = ranks.map((r) => random() < wordKnown(trueTheta, r, trueOffset(r)));
    const good = knows.every(Boolean);
    if (i >= answers / 2) {
      const pWith = Math.min(
        1 - 1e-9,
        Math.max(1e-9, comprehension(state.theta, ranks, offsetsOf(ranks))),
      );
      const pWithout = Math.min(1 - 1e-9, Math.max(1e-9, comprehension(state.theta, ranks)));
      logLossWith -= good ? Math.log(pWith) : Math.log1p(-pWith);
      logLossWithout -= good ? Math.log(pWithout) : Math.log1p(-pWithout);
      late++;
      if (good) understood++;
    }
    const rating: Rating = good ? 'good' : 'again';
    const offsets = offsetsOf(ranks);
    const next = updateWords(
      state.theta,
      ranks,
      ranks.map((r) => stats.get(r) ?? { offset: 0, seen: 0 }),
      rating,
      marks && !good ? knows.map((k) => !k) : [],
    );
    state = update(state, ranks, rating, offsets);
    for (const [j, r] of ranks.entries()) stats.set(r, next[j]);
  }
  return { logLossWith, logLossWithout, stats, trueOffset, successRate: understood / late };
}

describe('simulated readers with personal words', { timeout: 60_000 }, () => {
  // a small vocabulary of sentences so words recur, as they do in real reading
  const pool = zipfPool(1500, 99).map((ranks) => ranks.map((rank) => Math.min(rank, 4000)));

  it('predict answers better with word offsets than without', () => {
    for (const seed of [1, 2]) {
      const result = simulateWords(pool, seed, 600, false);
      expect(result.logLossWith).toBeLessThan(result.logLossWithout);
    }
  });

  it('learn which frequently seen words are personally easy or hard, faster with marks', () => {
    for (const marks of [false, true]) {
      const { stats, trueOffset } = simulateWords(pool, 3, 1000, marks);
      let agree = 0;
      let total = 0;
      for (const [rank, stat] of stats) {
        const truth = trueOffset(rank);
        if (truth === 0 || stat.seen < 4 || rank < 100) continue;
        total++;
        if (Math.sign(stat.offset) === Math.sign(truth)) agree++;
      }
      expect(total).toBeGreaterThan(10);
      expect(agree / total, marks ? 'with marks' : 'without marks').toBeGreaterThan(
        marks ? 0.8 : 0.65,
      );
    }
  });

  it('keep the understood share near the target', () => {
    const { successRate } = simulateWords(pool, 4, 600, true);
    expect(successRate).toBeGreaterThan(TARGET - 0.08);
    expect(successRate).toBeLessThan(TARGET + 0.08);
  });
});
