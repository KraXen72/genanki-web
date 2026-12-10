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

function checkGloss(at: { noteId: string; field: string }, gloss: string, report: Report): void {
	const labels = labeledGroups(gloss);
	const leading = gloss.match(LEADING_LABEL)?.[1];
	if (leading && isLabel(leading)) labels.unshift(leading);
	if (labels.length) {
		const quoted = labels.map((label) => `"${label}"`).join(", ");
		report.add(
			"review",
			"gloss.label",
			`${quoted} looks like a register or word-kind label; put the register in usage and keep only the meaning here.`,
			at,
		);
	}

	const russian = gloss.match(RUSSIAN);
	if (russian) {
		const quoted = russian.map((text) => `"${text}"`).join(", ");
		report.add(
			"review",
			"gloss.russian",
			`contains Russian ${quoted}; keep the gloss to the meaning and show the Russian in the word or a sentence.`,
			at,
		);
	}
}

/** Finds Slovak meanings and English glosses that carry labels or Russian text instead of only the meaning. */
export const ruGloss: Validator<never> = {
	assets: [],
	check(notes: readonly CheckedNote[], _assets, report) {
		for (const note of notes) {
			for (const [field, value] of Object.entries(note.fields)) {
				if (GLOSS_FIELD.test(field)) checkGloss({ noteId: note.noteId, field }, value, report);
			}
		}
	},
};
