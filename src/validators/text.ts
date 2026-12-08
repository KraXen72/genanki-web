/** Shared Russian text helpers for validators. */

export const STRESS_MARK = "\u0301";
/** Lowercase Russian vowels that take a written stress mark; ё is always stressed and takes none. */
export const STRESSABLE_VOWELS = "аеиоуыэюя";
/** Lowercase Russian vowels; each one is a syllable. */
export const VOWELS = `${STRESSABLE_VOWELS}ё`;
const VOWEL = /[аеиоуыэюяё]/giu;

/** Cyrillic letters and stress marks, joined by hyphens: `по-ру́сски`, `кто́-нибудь`, `сло́во`. */
// biome-ignore lint/suspicious/noMisleadingCharacterClass: the stress mark is matched on its own, after any letter
const WORD_GROUP = /[\p{Script=Cyrillic}\u0301]+(?:-[\p{Script=Cyrillic}\u0301]+)*/gu;
/** Infinitive endings, including reflexive ones, of a lowercase unstressed verb. */
export const INFINITIVE = /(?:ть|ти|чь|ться|тись|чься)$/u;

/** Lowercase NFC text without stress marks; ё stays. */
export function fold(text: string): string {
	return text.normalize("NFC").toLowerCase().replaceAll(STRESS_MARK, "");
}

/** Counts vowels, which is the number of syllables in a Russian word. */
export function syllables(word: string): number {
	return word.match(VOWEL)?.length ?? 0;
}

/** A Cyrillic word or a hyphenated group of words, with its position in the text. */
export interface WordGroup {
	text: string;
	/** The hyphen-separated parts; a word without hyphens has one part. */
	parts: string[];
	index: number;
}

/** Finds Russian words and hyphenated groups such as `по-ру́сски` in NFC text. */
export function wordGroups(text: string): WordGroup[] {
	return [...text.matchAll(WORD_GROUP)].map((match) => ({
		text: match[0],
		parts: match[0].split("-"),
		index: match.index,
	}));
}

/** Words separated by whitespace that contain a letter or digit; a lone dash is not a word. */
export function countWords(text: string): number {
	return text.split(/\s+/u).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}
