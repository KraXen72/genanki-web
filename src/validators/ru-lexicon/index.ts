import type { CheckedNote, Validator } from "../types";
import type { Report } from "../report";
import type { StressDictionary } from "../ru-stress/dictionary";
import { fold, STRESS_MARK, wordGroups } from "../text";
import type { Lexicon, LexiconEntry } from "./lexicon";

/** Parts of speech that fit each kind; `fráza` is never checked. */
const POS_BY_KIND: Record<string, string> = {
	"pod.m:m": "N",
	"pod.m:ž": "N",
	"pod.m:s": "N",
	"pod.m:oboj": "N",
	"pod.m:pomn": "N",
	"príd.m": "A",
	slov: "V",
	// comparatives such as бо́льше are adjective forms used as adverbs
	prís: "DA",
	čast: "P",
	cito: "J",
	zám: "R",
	čísl: "U",
	spoj: "C",
	pred: "S",
};
const POS_NAMES: Record<string, string> = {
	N: "noun",
	A: "adjective",
	V: "verb",
	D: "adverb",
	P: "particle",
	J: "interjection",
	R: "pronoun",
	U: "numeral",
	C: "conjunction",
	S: "preposition",
};
/** Noun kinds each gender code accepts; a common-gender noun such as сирота́ fits three. */
const KINDS_BY_GENDER: Record<string, string[]> = {
	m: ["pod.m:m"],
	f: ["pod.m:ž"],
	n: ["pod.m:s"],
	p: ["pod.m:pomn"],
	c: ["pod.m:oboj", "pod.m:m", "pod.m:ž"],
};
const GENDER_NAMES: Record<string, string> = {
	m: "masculine",
	f: "feminine",
	n: "neuter",
	p: "plural only",
	c: "common gender",
};
/** Kinds whose headwords are often inflected forms used as words, such as хва́тит. */
const FORM_KINDS = new Set(["cito", "čast"]);
/**
 * The nominative masculine ending of adjectives. An adjective headword with it is in dictionary
 * form even when Wiktionary files it as a participle form of a verb, such as изма́тывающий.
 */
const ADJECTIVE_HEADWORD = /(?:ый|ий|ой)(?:ся)?$/u;

/** The headword as a lexicon key when it is one word, without a final ?, ! or period. */
function singleWordKey(word: string | undefined): string | undefined {
	const key = fold(word ?? "")
		.trim()
		.replace(/[?!.]+$/u, "");
	return key && !/\s/u.test(key) ? key : undefined;
}

function acceptedKinds(genders: string): Set<string> {
	const kinds = new Set([...genders].flatMap((gender) => KINDS_BY_GENDER[gender] ?? []));
	if (genders.includes("m") && genders.includes("f")) kinds.add("pod.m:oboj");
	return kinds;
}

function checkKind(noteId: string, kind: string, word: string, entry: LexiconEntry, report: Report): void {
	const fitting = POS_BY_KIND[kind];
	const listed = [...entry.partsOfSpeech].map((code) => POS_NAMES[code]).join(" or ");
	if (![...entry.partsOfSpeech].some((code) => fitting.includes(code))) {
		report.add(
			"review",
			"kind.pos",
			`kind is "${kind}", but the dictionary lists "${word}" as ${listed}. Check kind.`,
			{ noteId },
		);
		return;
	}

	const genders = entry.genders.replace("i", "");
	if (!kind.startsWith("pod.m:") || !entry.partsOfSpeech.includes("N") || !genders) return;
	if (!acceptedKinds(genders).has(kind)) {
		const names = [...genders].map((gender) => GENDER_NAMES[gender]).join(" and ");
		report.add(
			"review",
			"kind.gender",
			`kind is "${kind}", but the dictionary lists "${word}" as ${names}. Check kind.`,
			{ noteId },
		);
	}
}

/** Compares kinds with the dictionary and finds inflected forms used as headwords. */
function checkHeadwords(
	notes: readonly CheckedNote[],
	lexicon: Lexicon,
	stress: StressDictionary,
	report: Report,
): void {
	const unknown = new Set<string>();

	for (const { noteId, fields } of notes) {
		const { Kind: kind = "", Word: word = "" } = fields;
		const key = singleWordKey(word);
		if (!key || kind === "fráza" || !(kind in POS_BY_KIND)) continue;

		const written = lexicon.entryFor(key);
		// a spelling without its ё, such as еще, stands for the ё word; checkYo reports the spelling
		const entry = written?.yoSpelling && !written.partsOfSpeech ? lexicon.entryFor(written.yoSpelling) : written;
		if (entry?.partsOfSpeech) {
			checkKind(noteId, kind, word.trim(), entry, report);
			continue;
		}

		const isKnownForm = Boolean(entry) || stress.stressesOf(key).length > 0;
		const isAdjectiveHeadword = kind === "príd.m" && ADJECTIVE_HEADWORD.test(key);
		if (!isKnownForm) {
			unknown.add(key);
		} else if (!entry?.isImperative && !FORM_KINDS.has(kind) && !isAdjectiveHeadword) {
			// a notice: Wiktionary files many derived words as forms, which made this rule fire on
			// more than 2% of the vetted deck
			report.add(
				"notice",
				"word.not-lemma",
				`"${word.trim()}" is an inflected form; use the dictionary form unless the form itself is the expression.`,
				{ noteId },
			);
		}
	}

	if (unknown.size) {
		report.add("notice", "kind.unknown", `Kind not checked (not in the lexicon): ${[...unknown].join(", ")}.`);
	}
}

/**
 * Puts ё into a written word where its ё spelling has it, keeping capitals and dropping a stress
 * mark on the new ё, which is always stressed.
 */
function withYo(written: string, yoSpelling: string): string {
	const letters = [...yoSpelling];
	let letterIndex = 0;
	let previousIsYo = false;
	let result = "";

	for (const character of written) {
		if (character === STRESS_MARK) {
			if (!previousIsYo) result += character;
			continue;
		}
		previousIsYo = letters[letterIndex++] === "ё" && /[еЕ]/u.test(character);
		if (!previousIsYo) result += character;
		else result += character === "Е" ? "Ё" : "ё";
	}

	return result;
}

/** Finds е-spellings of words that are always written with ё, such as еще. */
function checkYo(notes: readonly CheckedNote[], lexicon: Lexicon, report: Report): void {
	for (const { noteId, fields } of notes) {
		for (const [field, text] of Object.entries(fields)) {
			if (field !== "Word" && !field.startsWith("Sentence")) continue;

			for (const group of wordGroups(text.normalize("NFC"))) {
				const candidates = [group.text, ...(group.parts.length > 1 ? group.parts : [])];
				for (const candidate of candidates) {
					const key = fold(candidate);
					if (!key.includes("е") || key.includes("ё")) continue;
					const yoSpelling = lexicon.entryFor(key)?.yoSpelling;
					if (!yoSpelling) continue;
					report.add("review", "yo.missing", `"${candidate}": write "${withYo(candidate, yoSpelling)}".`, {
						noteId,
						field,
					});
					break;
				}
			}
		}
	}
}

/** Checks headwords against Wiktionary's parts of speech, genders and ё spellings. */
export const ruLexicon: Validator<"lexicon" | "stress"> = {
	assets: ["lexicon", "stress"],
	check(notes, { lexicon, stress }, report) {
		checkHeadwords(notes, lexicon, stress, report);
		checkYo(notes, lexicon, report);
	},
};
