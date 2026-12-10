import type { StressDictionary } from "./dictionary";
import type { CheckedNote, Validator } from "../types";
import type { Report } from "../report";
import type { WordGroup } from "../text";
import { fold, STRESS_MARK, STRESSABLE_VOWELS, syllables, wordGroups } from "../text";

/** Parts of hyphenated groups that take no stress of their own, as in `кто́-нибудь`. */
const PARTICLES = new Set(["нибудь", "либо", "кое", "таки"]);
/**
 * Set phrases where the stress moves onto a one-syllable word, which then takes the mark:
 * `не́ было`, `за́ город`, `на́ пол`. Keys and words are lowercase and unstressed.
 */
const STRESS_SHIFTS: Record<string, ReadonlySet<string>> = Object.fromEntries(
	Object.entries({
		не: "был было были дал дало дали жил жило жили пил пило пили",
		за: "город городом руку руки ногу ноги голову зиму год ночь день борт уши волосы спину",
		на: "пол берег гору руку руки ногу ноги голову спину зиму ночь день дом нос бок смерть ветер память море воду поле",
		по: "полю морю лесу полу носу уши двое трое сто",
		под: "гору ноги руку руки вечер нос",
		из: "дому лесу виду носу",
		без: "вести толку году",
		до: "смерти дому ночи полу верху низу",
		от: "роду",
	}).map(([word, following]) => [word, new Set(following.split(" "))]),
);
const STRESSABLE_VOWEL = new RegExp(`[${STRESSABLE_VOWELS}]`, "iu");
/**
 * Characters that look like a stress mark: grave accent, acute accent, modifier letters acute,
 * grave and prime, prime, and backtick.
 */
const LOOKALIKE_AFTER_VOWEL = new RegExp(
	`([${STRESSABLE_VOWELS}])[\\u0300\\u00B4\\u02CA\\u02CB\\u02B9\\u2032\`]`,
	"giu",
);
/** An apostrophe between a vowel and another Cyrillic letter, as in `де'лать`. */
const APOSTROPHE_IN_WORD = new RegExp(`([${STRESSABLE_VOWELS}])['’](?=\\p{Script=Cyrillic})`, "giu");
/** Cyrillic vowels by the Latin letters that look the same. */
const CYRILLIC_BY_LATIN: Record<string, string> = { a: "а", e: "е", o: "о", y: "у", A: "А", E: "Е", O: "О", Y: "У" };
/** A decomposed Latin vowel with an accent next to a Cyrillic letter, as in `слóво` typed with ó. */
const ACCENTED_LATIN_VOWEL =
	/(?<=\p{Script=Cyrillic})([aeoyAEOY])[\u0300\u0301]|([aeoyAEOY])[\u0300\u0301](?=\p{Script=Cyrillic})/gu;

type FieldLocation = { noteId: string; field: string };

/** The word around a position, without surrounding punctuation, to name it in a message. */
function tokenAt(text: string, index: number): string {
	const before = text.slice(0, index).match(/\S*$/u)![0];
	const after = text.slice(index).match(/^\S*/u)![0];
	return (before + after).replace(/^\p{P}+|\p{P}+$/gu, "");
}

/**
 * Reports stress-mark look-alikes and returns the text with them replaced by real marks, so the
 * other rules see the intended stress and report each problem once.
 */
function checkLookalikes(text: string, report: Report, at: FieldLocation): string {
	// NFC turns е or и plus a grave accent into one letter, so search the decomposed text
	const decomposed = text.normalize("NFD");

	for (const match of decomposed.matchAll(LOOKALIKE_AFTER_VOWEL)) {
		const word = tokenAt(decomposed, match.index).normalize("NFC");
		report.add(
			"error",
			"stress.lookalike",
			`"${word}" has a character that looks like a stress mark; use the combining acute accent U+0301.`,
			at,
		);
	}
	for (const match of decomposed.matchAll(APOSTROPHE_IN_WORD)) {
		const word = tokenAt(decomposed, match.index).normalize("NFC");
		report.add(
			"review",
			"stress.lookalike",
			`"${word}" has an apostrophe after a vowel; if it marks stress, use the combining acute accent U+0301.`,
			at,
		);
	}
	for (const match of decomposed.matchAll(ACCENTED_LATIN_VOWEL)) {
		const word = tokenAt(decomposed, match.index).normalize("NFC");
		report.add(
			"error",
			"stress.lookalike",
			`"${word}" has a Latin letter with an accent; use the Russian vowel and the combining acute accent U+0301.`,
			at,
		);
	}

	return decomposed
		.replace(LOOKALIKE_AFTER_VOWEL, `$1${STRESS_MARK}`)
		.replace(APOSTROPHE_IN_WORD, `$1${STRESS_MARK}`)
		.replace(ACCENTED_LATIN_VOWEL, (_match, before: string | undefined, after: string | undefined) => {
			const latin = before ?? after ?? "";
			return CYRILLIC_BY_LATIN[latin] + STRESS_MARK;
		})
		.normalize("NFC");
}

function checkPlacement(text: string, report: Report, at: FieldLocation) {
	for (let index = text.indexOf(STRESS_MARK); index >= 0; index = text.indexOf(STRESS_MARK, index + 1)) {
		const previous = text[index - 1] ?? "";
		if (STRESSABLE_VOWEL.test(previous)) continue;

		const word = tokenAt(text, index);
		const message = /[ёЁ]/u.test(previous)
			? `"${word}" has a stress mark on ё, which is always stressed; remove the mark.`
			: `"${word}" has a stress mark that does not follow a vowel; put it directly after the stressed vowel.`;
		report.add("error", "stress.placement", message, at);
	}
}

function countMarks(text: string): number {
	return text.split(STRESS_MARK).length - 1;
}

function hasYo(text: string): boolean {
	return /[ёЁ]/u.test(text);
}

/**
 * Whether a stress-marked one-syllable word takes the stress of a set phrase with the next word,
 * as in `не́ было` or `за́ город`. The next word is then unstressed and may go unmarked.
 */
function takesPhraseStress(text: string, group: WordGroup, next: WordGroup | undefined): boolean {
	if (!next || countMarks(group.text) !== 1) return false;

	const between = text.slice(group.index + group.text.length, next.index);
	return /^\s+$/u.test(between) && Boolean(STRESS_SHIFTS[fold(group.text)]?.has(fold(next.text)));
}

/**
 * Each Russian word of two or more syllables needs exactly one mark; one-syllable words need none.
 * Words with ё need no mark, because ё is always stressed.
 */
function checkWords(text: string, report: Report, at: FieldLocation) {
	const groups = wordGroups(text);
	for (const [index, group] of groups.entries()) {
		const shiftsStress = takesPhraseStress(text, group, groups[index + 1]);
		const losesStress = index > 0 && takesPhraseStress(text, groups[index - 1], group);
		const letters = group.text.replaceAll(STRESS_MARK, "").replaceAll("-", "");
		// abbreviations such as ДТП are read letter by letter
		if (letters.length >= 2 && letters === letters.toUpperCase()) continue;

		for (const part of group.parts) {
			if (countMarks(part) > 1) {
				report.add("error", "stress.double", `"${part}" has more than one stress mark; keep one.`, at);
			}
		}

		const groupMarks = countMarks(group.text);
		const unmarkedParts = group.parts.filter((part) => {
			const isParticle = PARTICLES.has(part.toLowerCase());
			return !isParticle && !hasYo(part) && countMarks(part) === 0 && syllables(part) >= 2;
		});
		// in a phrase such as `не́ было`, the stress is on the one-syllable word before this one
		const needsMark = !losesStress;
		const groupHasStress = groupMarks > 0 || hasYo(group.text);
		if (needsMark && !groupHasStress && syllables(group.text) >= 2) {
			report.add("error", "stress.missing", `"${group.text}" has no stress mark.`, at);
		} else if (needsMark && unmarkedParts.length) {
			const listed = unmarkedParts.map((part) => `"${part}"`).join(", ");
			const verb = unmarkedParts.length === 1 ? "has" : "have";
			report.add("error", "stress.missing", `"${group.text}": ${listed} ${verb} no stress mark.`, at);
		}

		const isOneSyllable = group.parts.length === 1 && syllables(group.text) === 1;
		if (isOneSyllable && groupMarks === 1 && !hasYo(group.text) && !shiftsStress) {
			report.add(
				"review",
				"stress.monosyllable",
				`"${group.text}" is one syllable but has a stress mark; remove it unless the stress moves onto this word, as in "за́ город".`,
				at,
			);
		}
	}
}

/** Checks that stress is marked with U+0301 on every word that needs it, once, after a vowel. */
function checkHygiene(notes: readonly CheckedNote[], report: Report): void {
	for (const { noteId, fields } of notes) {
		for (const [field, value] of Object.entries(fields)) {
			const at = { noteId, field };
			const text = checkLookalikes(value, report, at);
			checkPlacement(text, report, at);
			checkWords(text, report, at);
		}
	}
}

/** A stress-marked word found in a note. */
interface StressedWord {
	noteId: string;
	field: string;
	written: string;
	stressed: string;
	unstressed: string;
	/** Part of a hyphenated group such as `по-ру́сски`; the dictionary often lacks such parts. */
	inGroup: boolean;
}

/**
 * Finds words of two or more syllables with one mark after a vowel. Words without a mark have
 * nothing to check, and ё already shows the stress. Words with several or misplaced marks are
 * left to the hygiene rules.
 *
 * The part after `по-` in adverbs such as `по-мо́ему` is skipped: its stress can differ from the
 * same spelling on its own (`моему́`), and the dictionary lists no hyphenated adverbs.
 */
function findStressedWords(noteId: string, field: string, text: string): StressedWord[] {
	const words: StressedWord[] = [];

	for (const group of wordGroups(text.normalize("NFC"))) {
		for (const [index, written] of group.parts.entries()) {
			const followsPo = index > 0 && group.parts[index - 1].toLowerCase() === "по";
			if (followsPo) continue;

			const marks = written.match(/.\u0301/gu) ?? [];
			const isCheckable = marks.length === 1 && STRESSABLE_VOWEL.test(marks[0][0]) && !hasYo(written);
			if (!isCheckable || syllables(written) < 2) continue;

			const stressed = written.toLowerCase();
			const unstressed = stressed.replaceAll(STRESS_MARK, "");
			words.push({ noteId, field, written, stressed, unstressed, inGroup: group.parts.length > 1 });
		}
	}

	return words;
}

/** Compares stress marks with the dictionary; words it lacks are only listed. */
function checkDictionary(notes: readonly CheckedNote[], dictionary: StressDictionary, report: Report): void {
	const words = notes.flatMap(({ noteId, fields }) =>
		Object.entries(fields).flatMap(([field, text]) => findStressedWords(noteId, field, text)),
	);
	const acceptedForms = new Map<string, string[]>();
	for (const unstressed of new Set(words.map((word) => word.unstressed))) {
		const forms = dictionary.stressesOf(unstressed);
		if (forms.length) acceptedForms.set(unstressed, forms);
	}

	const uncheckedWords = new Set<string>();
	for (const word of words) {
		const accepted = acceptedForms.get(word.unstressed);
		if (!accepted) {
			if (!word.inGroup) uncheckedWords.add(word.stressed);
		} else if (!accepted.includes(word.stressed)) {
			const listed = accepted.map((form) => `"${form}"`).join(" or ");
			report.add(
				"review",
				"stress.dictionary",
				`"${word.written}" has unexpected stress; the dictionary has ${listed}.`,
				{ noteId: word.noteId, field: word.field },
			);
		}
	}

	if (uncheckedWords.size) {
		report.add(
			"notice",
			"stress.unknown",
			`Stress not checked (not in the dictionary): ${[...uncheckedWords].join(", ")}.`,
		);
	}
}

/** Checks Russian stress marks in the declared fields. */
export const ruStress: Validator<"stress"> = {
	assets: ["stress"],
	check(notes, { stress }, report) {
		checkHygiene(notes, report);
		checkDictionary(notes, stress, report);
	},
};
