/** A sentence from `src/reader/data/level-N.json`: Tatoeba id, stressed Russian, English, flags. */
export type Sentence = [id: number, russian: string, english: string, flags: number];

export const HAS_AUDIO = 1;
export const UNCERTAIN_STRESS = 2;

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 7;
export const DEFAULT_LEVEL = 3;

export type Rating = 'again' | 'hard' | 'good' | 'easy';

/**
 * How far each answer moves the level score; the level is the whole part of the score.
 * Swipes only give "again" and "good", so those two set the balance: the level holds steady
 * when about 85% of sentences are "good" (0.34 / (0.34 + 0.06)), rises one level after about
 * 17 "good" answers in a row, and drops one after about three "again" answers.
 */
export const RATING_STEP: Record<Rating, number> = {
  again: -0.34,
  hard: -0.12,
  good: 0.06,
  easy: 0.2,
};

/** Sentences rated "again" come back after this many other sentences. */
export const AGAIN_DELAY = 5;
/** Sentences seen this recently are not picked again. */
export const RECENT_LIMIT = 500;

export function clampScore(score: number): number {
  // the top level keeps a little room below the next whole number so it stays reachable
  return Math.min(MAX_LEVEL + 0.99, Math.max(MIN_LEVEL, score));
}

export function levelOf(score: number): number {
  return Math.floor(clampScore(score));
}

/** The score a chosen level starts at: the middle of the level. */
export function scoreForLevel(level: number): number {
  return clampScore(Math.round(level) + 0.5);
}

export function rate(score: number, rating: Rating): number {
  return clampScore(score + RATING_STEP[rating]);
}

/** Picks a random sentence that was not seen recently, or any sentence when all were. */
export function pickSentence(
  sentences: Sentence[],
  recent: ReadonlySet<number>,
  random: () => number = Math.random,
): Sentence | undefined {
  if (!sentences.length) return undefined;

  // a few random tries are enough because the recent list is much smaller than a level
  for (let attempt = 0; attempt < 20; attempt++) {
    const sentence = sentences[Math.floor(random() * sentences.length)];
    if (!recent.has(sentence[0])) return sentence;
  }
  const fresh = sentences.filter((sentence) => !recent.has(sentence[0]));
  const pool = fresh.length ? fresh : sentences;
  return pool[Math.floor(random() * pool.length)];
}

/** Adds an id to the end of the recent list, dropping the oldest ids past the limit. */
export function remember(recent: number[], id: number, limit = RECENT_LIMIT): number[] {
  const next = recent.filter((seen) => seen !== id);
  next.push(id);
  return next.slice(-limit);
}
