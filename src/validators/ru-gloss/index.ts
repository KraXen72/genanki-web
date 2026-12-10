import type { CheckedNote, Validator } from "../types";
import type { Report } from "../report";

const GLOSS_FIELD = /^(?:SlovakMeaning|EnglishGloss)\d$/u;
const PARENTHESIZED = /\(([^()]*)\)/gu;
const RUSSIAN = /\p{Script=Cyrillic}+(?:[\s-]+\p{Script=Cyrillic}+)*/gu;

/**
 * Register and word-kind labels in English and Slovak, lowercase, without a trailing period.
 * Glosses hold the meaning; the register belongs in `usage` and the word kind in `kind`.
 */
const LABELS = new Set(
	[
		// English register
		"colloquial colloq coll informal inf slang vulgar vulg crude rude coarse obscene offensive",
		"derogatory pejorative bookish literary formal archaic obsolete dated old-fashioned poetic jargon",
		"euphemism euphemistic figurative figuratively fig ironic humorous jocular",
		// English word kind
		"idiom idiomatic phrase expression verb noun adjective adverb pronoun preposition conjunction",
		"particle interjection perfective imperfective pf impf",
		// Slovak register
		"hovorové hovorovo hovor slang slangovo slangové hrubšie hrubé hrubo vulgárne knižné knižne kniž",
		"zastarané zastaralé zastar expresívne expr pejoratívne pejor obrazne obr prenesene pren",
		"ironicky žartovne",
		// Slovak word kind
		"idióm frazeologizmus fráza sloveso príslovka citoslovce častica dokonavé nedokonavé dok nedok",
	]
		.join(" ")
		.split(" ")
		.concat([
			"set phrase",
			"idiomatic expression",
			"ustálené spojenie",
			"podstatné meno",
			"podst. meno",
			"prídavné meno",
		]),
);
/** A label followed by a colon or period at the start of a gloss: `colloquial: to drink`, `hovor. piť`. */
const LEADING_LABEL = /^([\p{L} -]+?)[.:]\s/u;

function isLabel(text: string): boolean {
	return LABELS.has(text.trim().toLowerCase().replace(/\.$/u, ""));
}

/** Parenthesized groups that contain a label as one of their comma-separated items. */
function labeledGroups(gloss: string): string[] {
	return [...gloss.matchAll(PARENTHESIZED)]
		.filter((match) => match[1].split(/[,;/]/u).some(isLabel))
		.map((match) => match[0]);
}

/**
 * A label in the gloss of a single-meaning note names the word's register, which belongs in
 * `usage`. Notes with several meanings may label each sense's register, as in са́мка: "chick,
 * woman (crude)" next to "female (animal)", because `usage` covers the whole word.
 */
function checkLabels(at: { noteId: string; field: string }, gloss: string, report: Report): void {
	const labels = labeledGroups(gloss);
	const leading = gloss.match(LEADING_LABEL)?.[1];
	if (leading && isLabel(leading)) labels.unshift(leading);
	if (!labels.length) return;

	const quoted = labels.map((label) => `"${label}"`).join(", ");
	report.add(
		"review",
		"gloss.label",
		`${quoted} looks like a register or word-kind label; put the register in usage and keep only the meaning here.`,
		at,
	);
}

/**
 * Russian in a Slovak meaning gives the answer away on the Slovak → Russian card, which shows the
 * Slovak meanings on its front. English glosses appear only on the back, so there it is a notice.
 */
function checkRussian(at: { noteId: string; field: string }, gloss: string, report: Report): void {
	const russian = gloss.match(RUSSIAN);
	if (!russian) return;

	const quoted = russian.map((text) => `"${text}"`).join(", ");
	if (at.field.startsWith("SlovakMeaning")) {
		report.add(
			"review",
			"gloss.russian",
			`contains Russian ${quoted}, which gives the answer away on the Slovak → Russian card; move it to a sentence.`,
			at,
		);
	} else {
		report.add(
			"notice",
			"gloss.russian-en",
			`contains Russian ${quoted}; the gloss usually holds only the English meaning.`,
			at,
		);
	}
}

/** Finds Slovak meanings and English glosses that carry labels or Russian text instead of only the meaning. */
export const ruGloss: Validator<never> = {
	assets: [],
	check(notes: readonly CheckedNote[], _assets, report) {
		for (const note of notes) {
			const hasOneMeaning = note.fields.SlovakMeaning2 === undefined;
			for (const [field, value] of Object.entries(note.fields)) {
				if (!GLOSS_FIELD.test(field)) continue;
				const at = { noteId: note.noteId, field };
				if (hasOneMeaning) checkLabels(at, value, report);
				checkRussian(at, value, report);
			}
		}
	},
};
