/**
 * A sentence from a `src/reader/data/b*.json.zst` shard: a stable id ("t" + Tatoeba id, or
 * "s"/"w" + a text hash for subtitles and web text), stressed Russian, English, flags, and one
 * entry per Cyrillic word token (see WORD) with the word's index in words.json.zst, or -1.
 */
export type Sentence = [
  id: string,
  russian: string,
  english: string,
  flags: number,
  words: number[],
];

/** An entry of words.json.zst: lemma and 1-based frequency rank. */
export type Word = [lemma: string, rank: number];

export const HAS_AUDIO = 1;
export const UNCERTAIN_STRESS = 2;
export const MACHINE_TRANSLATED = 4;

export type Source = 't' | 's' | 'w';
export const SOURCES: Record<Source, string> = {
  t: 'Tatoeba',
  s: 'Film and TV subtitles',
  w: 'Web',
};

export function sourceOf(sentence: Sentence): Source {
  const prefix = sentence[0][0];
  return prefix === 's' || prefix === 'w' ? prefix : 't';
}

/** The Tatoeba number, for audio; undefined for other sources. */
export function tatoebaId(sentence: Sentence): number | undefined {
  return sentence[0][0] === 't' ? Number(sentence[0].slice(1)) || undefined : undefined;
}

/**
 * One token per Cyrillic word, stress marks and hyphenated compounds included; mirrors WORD in
 * tools/reader-data (reader_data/export.py), so tokens line up with a sentence's word entries.
 */
// biome-ignore lint/suspicious/noMisleadingCharacterClass: the stress mark is matched on its own, after any letter
export const WORD = /[А-Яа-яЁё\u0301-]+/g;

/** Distinct word indices of a sentence, in order of first appearance. */
export function sentenceWords(sentence: Sentence): number[] {
  return [...new Set(sentence[4].filter((index) => index >= 0))];
}

/** Frequency ranks of a sentence's distinct words, for the model. */
export function sentenceRanks(sentence: Sentence, words: readonly Word[]): number[] {
  return sentenceWords(sentence).map((index) => words[index]?.[1] ?? 1);
}

export type { Rating } from './model';

/** Sentences rated "again" come back after this many other sentences. */
export const AGAIN_DELAY = 5;
