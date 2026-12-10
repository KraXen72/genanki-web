import type { CheckedNote, Validator } from "../types";
import type { Report } from "../report";
import { countWords, fold, INFINITIVE } from "../text";
import { FALSE_FRIENDS } from "./false-friends";

const MEANING_NUMBERS = [1, 2, 3] as const;
const ID_FORMAT = /^ru:[^:\s](?:[^:]*[^:\s])?:[^:\s](?:[^:]*[^:\s])?$/u;
const MAX_SENTENCE_WORDS = 12;
/** Dialogues (a newline or a leading `- `) may be longer. */
const MAX_DIALOGUE_WORDS = 16;
const MIN_WORDS_FOR_RATIO = 4;
const MIN_TRANSLATION_RATIO = 0.5;
const MAX_TRANSLATION_RATIO = 2;
/** Combining marks, except variation selectors and the keycap mark, which emoji use. */
const COMBINING_MARK = /(?![\uFE00-\uFE0F\u20E3\u{E0100}-\u{E01EF}])\p{M}/u;
const MIXED_SCRIPT_WORD = /[\p{L}\p{M}]+/gu;
const WORD_PUNCTUATION = /[.,!;:…«»"]|\?(?!$)/u;
const MIN_STEM_LENGTH = 3;

type FieldLocation = { noteId: string; field: string };

function meaningFields(fields: Record<string, string>, prefix: string) {
	return MEANING_NUMBERS.map((number) => ({
		field: `${prefix}${number}`,
		value: fields[`${prefix}${number}`],
	})).filter((entry): entry is { field: string; value: string } => entry.value !== undefined);
}

/** Lowercase, without stress, punctuation or repeated spaces: how two sentences are compared. */
function sentenceKey(sentence: string): string {
	return fold(sentence)
		.replace(/[\p{P}\p{S}]+/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
}

function checkCharacters(note: CheckedNote, report: Report): void {
	for (const [field, value] of Object.entries(note.fields)) {
		const at = { noteId: note.noteId, field };
		for (const word of value.match(MIXED_SCRIPT_WORD) ?? []) {
			if (/\p{Script=Cyrillic}/u.test(word) && /\p{Script=Latin}/u.test(word)) {
				report.add(
					"error",
					"script.mixed",
					`"${word}" mixes Cyrillic and Latin letters; retype it in one alphabet.`,
					at,
				);
			}
		}

		const isNonRussian = /^(?:SlovakMeaning|EnglishGloss|Translation)\d$/u.test(field);
		if (isNonRussian && COMBINING_MARK.test(value)) {
			report.add(
				"review",
				"marks.non-russian",
				"contains a combining mark such as a stress mark; Slovak and English text needs none.",
				at,
			);
		}
		if (/^Translation\d$/u.test(field) && /[«»]/u.test(value)) {
			report.add("error", "quotes.translation", "uses « »; use „ “ in Slovak.", at);
		}
		if (/^Sentence\d$/u.test(field) && value.includes('"')) {
			report.add("review", "quotes.straight", 'uses straight quotes "; use « » in Russian.', at);
		}
	}
}

function checkLengths(note: CheckedNote, report: Report): void {
	for (const { field, value: sentence } of meaningFields(note.fields, "Sentence")) {
		const at = { noteId: note.noteId, field };
		const words = countWords(sentence);
		const isDialogue = sentence.includes("\n") || sentence.startsWith("- ");
		const limit = isDialogue ? MAX_DIALOGUE_WORDS : MAX_SENTENCE_WORDS;
		if (words > limit) {
			report.add("review", "length.sentence", `has ${words} words; keep it to ${limit}.`, at);
		}

		const translation = note.fields[field.replace("Sentence", "Translation")];
		if (translation === undefined || words < MIN_WORDS_FOR_RATIO) continue;
		const ratio = countWords(translation) / words;
		if (ratio < MIN_TRANSLATION_RATIO || ratio > MAX_TRANSLATION_RATIO) {
			report.add(
				"review",
				"length.ratio",
				`the translation has ${countWords(translation)} words for ${words} Russian words; check that it translates the whole sentence.`,
				at,
			);
		}
	}
}

/** Splits a list on commas that are not inside parentheses: `to lose (a game, a bet), to fail`. */
function splitItems(list: string): string[] {
	return list
		.split(/,(?![^(]*\))/u)
		.map((item) => item.trim())
		.filter(Boolean);
}

/**
 * English glosses of verbs start each item with "to".
 *
 * A notice: older notes write "to" only before the first item, which puts this rule above the
 * 2% limit for review warnings on the vetted deck.
 */
function checkGlosses(note: CheckedNote, report: Report): void {
	const { Kind: kind, Word: word = "" } = note.fields;
	const firstWord = fold(word).split(/\s+/u)[0] ?? "";
	if (kind !== "slov" || !INFINITIVE.test(firstWord)) return;

	for (const { field, value } of meaningFields(note.fields, "EnglishGloss")) {
		const missing = splitItems(value).filter((item) => !item.startsWith("to "));
		if (missing.length) {
			const listed = missing.map((item) => `"${item}"`).join(", ");
			report.add("notice", "gloss.verb-to", `${listed} should start with "to".`, {
				noteId: note.noteId,
				field,
			});
		}
	}
}

function checkDuplicateMeanings(note: CheckedNote, report: Report): void {
	const seen = new Map<string, string>();
	for (const { field, value } of meaningFields(note.fields, "SlovakMeaning")) {
		const key = value.trim().toLowerCase();
		const earlier = seen.get(key);
		if (earlier) {
			report.add("error", "duplicate.meaning", `repeats ${earlier}; merge the meanings.`, {
				noteId: note.noteId,
				field,
			});
		} else {
			seen.set(key, field);
		}
	}
}

/** The same sentence may not appear twice in a note or in the batch. */
function checkDuplicateSentences(notes: readonly CheckedNote[], report: Report): void {
	const seen = new Map<string, FieldLocation>();
	for (const note of notes) {
		for (const { field, value } of meaningFields(note.fields, "Sentence")) {
			const key = sentenceKey(value);
			const earlier = seen.get(key);
			if (!earlier) {
				seen.set(key, { noteId: note.noteId, field });
				continue;
			}
			const where = earlier.noteId === note.noteId ? earlier.field : `note "${earlier.noteId}", ${earlier.field}`;
			report.add("error", "duplicate.sentence", `repeats the sentence of ${where}; write a different example.`, {
				noteId: note.noteId,
				field,
			});
		}
	}
}

function checkIdentity(note: CheckedNote, report: Report): void {
	const { noteId } = note;
	const word = note.fields.Word ?? "";
	if (!ID_FORMAT.test(noteId)) {
		report.add(
			"error",
			"id.format",
			'the ID must look like "ru:<word>:<sense>", with exactly two colons and no spaces around the parts.',
			{ noteId },
		);
		return;
	}

	const idWord = noteId.split(":")[1].toLowerCase().replaceAll("ё", "е");
	const headword = fold(word)
		.replace(/[?!.]+$/u, "")
		.replaceAll("ё", "е");
	if (idWord !== headword) {
		report.add(
			"notice",
			"id.word",
			`the ID names "${noteId.split(":")[1]}" but the word is "${word}"; if you corrected the word, keep the old ID, otherwise make the ID match the word.`,
			{ noteId },
		);
	}
}

function checkWord(note: CheckedNote, report: Report): void {
	const { Kind: kind, Word: word } = note.fields;
	if (word === undefined) return;
	const at = { noteId: note.noteId, field: "Word" };

	if (kind === "fráza" && !/\s/u.test(word.trim())) {
		report.add(
			"review",
			"word.fraza-single",
			`is a single word, but kind is "fráza"; use the word's part of speech.`,
			at,
		);
	}
	if (WORD_PUNCTUATION.test(word)) {
		report.add(
			"review",
			"word.punctuation",
			'contains punctuation; write the bare word or phrase (a final "?" is fine).',
			at,
		);
	}
}

/** Noun and adjective endings, longest first so that `ами` wins over `и`. */
const ENDINGS =
	"ами|ями|ого|его|ому|ему|ыми|ими|ых|их|ый|ий|ой|ая|яя|ое|ее|ые|ие|ую|юю|ым|им|ом|ем|ам|ям|ах|ях|ов|ев|ей|а|я|о|е|ы|и|у|ю|ь|й";
const NOMINAL_ENDING = new RegExp(`(?:${ENDINGS})$`, "u");
/** A reflexive participle or adjective in its dictionary form: запомина́ющийся. */
const REFLEXIVE_ADJECTIVE = /(?:ий|ый|ая|ое|ее|ие|ые)ся$/u;
/** A stem ending in two consonants, optionally with ь between them: трудн, коротк, больн. */
const FINAL_CLUSTER = /^(.*[^аеиоуыэюяь])ь?([^аеиоуыэюяь])$/u;
/** A stem whose last vowel drops in other forms: перец (перца), камушек (камушки). */
const FLEETING_VOWEL = /^(.*[^аеиоуыэюяь])[ео]([^аеиоуыэюяь])$/u;
/**
 * How the last consonants of a verb stem change in some forms: проси́ть → прошу́,
 * опусти́ть → опущу́, щекота́ть → щекочу́, люби́ть → люблю́.
 */
const CONSONANT_CHANGES: [RegExp, string[]][] = [
	[/с[тк]$/u, ["щ"]],
	[/с$/u, ["ш"]],
	[/з$/u, ["ж"]],
	[/т$/u, ["ч", "щ"]],
	[/д$/u, ["ж", "жд"]],
	[/к$/u, ["ч"]],
	[/г$/u, ["ж"]],
	[/([бпвфм])$/u, ["$1л"]],
];

function verbStems(verb: string): string[] {
	const base = verb.replace(/[аеиоуыяю]?(?:ть|ти|чь)$/u, "");
	const stems = [base];
	if (/[ое]вать$/u.test(verb)) stems.push(verb.replace(/[ое]вать$/u, ""));
	if (/ереть$/u.test(verb)) stems.push(verb.replace(/ереть$/u, "р"));
	// попа́сть → попа́л, попаду́; обокра́сть → обокра́ли
	if (/[сз]т[ьи]$/u.test(verb)) stems.push(base.slice(0, -1));

	for (const [pattern, replacements] of CONSONANT_CHANGES) {
		if (!pattern.test(base)) continue;
		stems.push(...replacements.map((replacement) => base.replace(pattern, replacement)));
		break;
	}
	return stems;
}

function nominalStems(word: string): string[] {
	const stem = word.replace(REFLEXIVE_ADJECTIVE, (ending) => ending.slice(0, -2)).replace(NOMINAL_ENDING, "");
	// a word that is all ending, such as я, is matched whole
	if (stem.length < 2) return [word];
	const stems = [stem];
	if (stem.endsWith("нн")) {
		stems.push(stem.slice(0, -1));
	} else {
		const cluster = stem.match(FINAL_CLUSTER);
		if (cluster) stems.push(`${cluster[1]}е${cluster[2]}`, `${cluster[1]}о${cluster[2]}`);
	}
	const fleeting = stem.match(FLEETING_VOWEL);
	if (fleeting) stems.push(fleeting[1] + fleeting[2]);
	return stems;
}

/**
 * Removes a word's ending so that its inflected forms still contain one of the returned stems.
 *
 * Verbs also get the stems of forms that change the stem:
 * - a present tense with another stem: практикова́ться → практик (практику́юсь), умере́ть → умр (умру́)
 * - a changed last consonant: проси́ть → прош (прошу́), опусти́ться → опущ (опущу́сь)
 * - -сть verbs without their с: попа́сть → попа (попа́ли, попаду́)
 *
 * Nouns and adjectives also get the spellings that short adjectives and some noun forms use:
 * - one н for -нный adjectives: расстро́енный → расстроен (расстро́ена)
 * - a vowel between two final consonants: тру́дный → труден, коро́ткий → короток,
 *   больно́й → болен, окно́ → окон
 * - a dropped last vowel: пе́рец → перц (пе́рцем), ка́мушек → камушк (ка́мушком)
 *
 * Verb stems keep at least three letters. Nominal stems may be shorter (ше́я → ше); a sentence
 * must then contain them as a whole word with an ending (ше́ю).
 */
function stemsOf(word: string): string[] {
	const folded = fold(word).replaceAll("ё", "е");
	if (!INFINITIVE.test(folded)) return nominalStems(folded);

	const stems = verbStems(folded.replace(/(?:ся|сь)$/u, ""));
	return stems.map((stem) => (stem.length >= MIN_STEM_LENGTH ? stem : folded.slice(0, MIN_STEM_LENGTH)));
}

/** Whether a folded sentence contains a stem; a short stem must form a whole word with an ending. */
function containsStem(sentence: string, stem: string): boolean {
	if (stem.length >= MIN_STEM_LENGTH) return sentence.includes(stem);
	return new RegExp(`(?<!\\p{L})${stem}(?:${ENDINGS})?(?!\\p{L})`, "u").test(sentence);
}

function checkSentenceUsesWord(note: CheckedNote, report: Report): void {
	const words = fold(note.fields.Word ?? "")
		.split(/[\s-]+/u)
		.map((word) => word.replace(/[^\p{L}]/gu, ""));
	const longest = words.reduce((best, word) => (word.length > best.length ? word : best), "");
	if (!longest) return;
	const stems = stemsOf(longest);

	for (const { field, value } of meaningFields(note.fields, "Sentence")) {
		const sentence = fold(value).replaceAll("ё", "е");
		if (stems.some((stem) => containsStem(sentence, stem))) continue;
		report.add("notice", "sentence.missing-word", `does not seem to contain "${note.fields.Word}".`, {
			noteId: note.noteId,
			field,
		});
	}
}

function checkFalseFriends(note: CheckedNote, report: Report): void {
	const lookalikes = FALSE_FRIENDS[fold(note.fields.Word ?? "").trim()];
	if (!lookalikes) return;

	for (const { field, value } of meaningFields(note.fields, "SlovakMeaning")) {
		// a leading note in parentheses, as in "(čínske) paličky", is not part of the word
		const items = splitItems(value).map((item) => item.replace(/^\([^)]*\)\s*/u, "").toLowerCase());
		if (lookalikes.some((stem) => items.some((item) => item.startsWith(stem)))) {
			report.add(
				"review",
				"sk.false-friend",
				`"${value}" may be the Slovak look-alike of "${note.fields.Word}", which means something else; check the meaning.`,
				{ noteId: note.noteId, field },
			);
		}
	}
}

/** Checks text quality across meanings, glosses, sentences and translations. Needs no data. */
export const ruText: Validator<never> = {
	assets: [],
	check(notes, _assets, report) {
		for (const note of notes) {
			checkIdentity(note, report);
			checkWord(note, report);
			checkCharacters(note, report);
			checkDuplicateMeanings(note, report);
			checkLengths(note, report);
			checkGlosses(note, report);
			checkSentenceUsesWord(note, report);
			checkFalseFriends(note, report);
		}
		checkDuplicateSentences(notes, report);
	},
};
