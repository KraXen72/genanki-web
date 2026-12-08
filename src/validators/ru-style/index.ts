import type { CheckedNote, Validator } from "../types";
import type { Report } from "../report";
import type { Lexicon } from "../ru-lexicon/lexicon";
import { fold } from "../text";

const SENTENCE_FIELDS = ["Sentence1", "Sentence2", "Sentence3"];
/** A sentence opening repeated this often in one batch reads as a template. */
const MAX_SAME_OPENER = 2;
const MIN_SENTENCES_FOR_IMPERATIVES = 10;
const MAX_IMPERATIVE_SHARE = 0.3;
const MIN_NOTES_FOR_MEANINGS = 8;
const MAX_MULTI_MEANING_SHARE = 0.5;

/**
 * Pronouns, prepositions, conjunctions and particles. An opening made of two of these, such as
 * "у меня", is ordinary Russian and may repeat.
 */
const FUNCTION_WORDS = new Set(
	`я ты он она оно мы вы они меня тебя его ее нас вас их мне тебе ему ей нам вам им
  него нее нему ней ним нем них ними
  мой моя мое мои твой твоя твое твои наш наша ваш ваша свой себя себе
  у в во на с со к ко по за из от до о об обо при для без над под про через
  не ни и а но да ну что как это то же ли бы вот так уже еще тоже только даже ведь
  или если когда где кто чем там тут здесь все`.split(/\s+/u),
);

/** Lowercase words without stress marks; ё stays. */
function wordsOf(sentence: string): string[] {
	return fold(sentence).match(/[\p{Script=Cyrillic}]+(?:-[\p{Script=Cyrillic}]+)*/gu) ?? [];
}

function sentencesOf(notes: readonly CheckedNote[]): string[] {
	return notes.flatMap(({ fields }) =>
		SENTENCE_FIELDS.map((field) => fields[field]).filter((value) => value !== undefined),
	);
}

function checkOpeners(sentences: string[], report: Report): void {
	const counts = new Map<string, number>();
	for (const sentence of sentences) {
		// openers and FUNCTION_WORDS read ё as е, so "её" and "ее" count as the same word
		const [first, second] = wordsOf(sentence)
			.slice(0, 2)
			.map((word) => word.replaceAll("ё", "е"));
		if (!second || (FUNCTION_WORDS.has(first) && FUNCTION_WORDS.has(second))) continue;
		const opener = `${first} ${second}`;
		counts.set(opener, (counts.get(opener) ?? 0) + 1);
	}

	for (const [opener, count] of counts) {
		if (count <= MAX_SAME_OPENER) continue;
		report.add(
			"review",
			"style.opener",
			`${count} sentences start with "${opener}"; vary how the sentences begin.`,
			"batch",
		);
	}
}

/**
 * An imperative that is also a pronoun, such as мой, does not count. A word written without its ё,
 * such as дерни, is looked up with it.
 */
function isImperative(word: string, lexicon: Lexicon): boolean {
	const written = lexicon.entryFor(word);
	const entry = written?.yoSpelling ? lexicon.entryFor(written.yoSpelling) : written;
	return Boolean(entry?.isImperative && !entry.partsOfSpeech.includes("R"));
}

function checkImperatives(sentences: string[], lexicon: Lexicon, report: Report): void {
	if (sentences.length < MIN_SENTENCES_FOR_IMPERATIVES) return;

	const imperatives = sentences.filter((sentence) =>
		wordsOf(sentence).some((word) => isImperative(word, lexicon)),
	).length;
	if (imperatives / sentences.length > MAX_IMPERATIVE_SHARE) {
		report.add(
			"review",
			"style.imperatives",
			`${imperatives} of ${sentences.length} sentences use an imperative; keep it to ${MAX_IMPERATIVE_SHARE * 100}% or fewer.`,
			"batch",
		);
	}
}

function checkMeaningCounts(notes: readonly CheckedNote[], report: Report): void {
	if (notes.length < MIN_NOTES_FOR_MEANINGS) return;

	const withSeveral = notes.filter(({ fields }) => fields.SlovakMeaning2 !== undefined).length;
	if (withSeveral / notes.length > MAX_MULTI_MEANING_SHARE) {
		report.add(
			"review",
			"style.meanings",
			`${withSeveral} of ${notes.length} notes have two or more meanings; most notes should have one.`,
			"batch",
		);
	}
}

/** Looks at the whole batch for repetitive sentence openings and imbalanced notes. */
export const ruStyle: Validator<"lexicon"> = {
	assets: ["lexicon"],
	check(notes, { lexicon }, report) {
		const sentences = sentencesOf(notes);
		checkOpeners(sentences, report);
		checkImperatives(sentences, lexicon, report);
		checkMeaningCounts(notes, report);
	},
};
