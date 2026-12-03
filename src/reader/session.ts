/**
 * A sentence from `src/reader/data/bucket-N.json`: Tatoeba id, stressed Russian, English,
 * flags, and the frequency rank of each distinct word (rarest first) for the model.
 */
export type Sentence = [
  id: number,
  russian: string,
  english: string,
  flags: number,
  ranks: number[],
];

export const HAS_AUDIO = 1;
export const UNCERTAIN_STRESS = 2;

export type { Rating } from './model';

/** Sentences rated "again" come back after this many other sentences. */
export const AGAIN_DELAY = 5;
/** Sentences seen this recently are not picked again. */
export const RECENT_LIMIT = 500;

/** Adds an id to the end of the recent list, dropping the oldest ids past the limit. */
export function remember(recent: number[], id: number, limit = RECENT_LIMIT): number[] {
  const next = recent.filter((seen) => seen !== id);
  next.push(id);
  return next.slice(-limit);
}
