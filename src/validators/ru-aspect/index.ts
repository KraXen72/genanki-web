import type { CheckedNote, Validator } from "../types";
import type { Report } from "../report";
import type { AspectDictionary, AspectEntry } from "./dictionary";
import { fold, INFINITIVE } from "../text";

/** The 14 unprefixed pairs: one-direction verb first, multidirectional verb second. */
export const MOTION_PAIRS = [
	["идти", "ходить"],
	["ехать", "ездить"],
	["бежать", "бегать"],
	["лететь", "летать"],
	["плыть", "плавать"],
	["нести", "носить"],
	["вести", "водить"],
	["везти", "возить"],
	["тащить", "таскать"],
	["катить", "катать"],
	["гнать", "гонять"],
	["ползти", "ползать"],
	["лезть", "лазить"],
	["брести", "бродить"],
] as const;
const motionByWord = new Map<string, string>(
	MOTION_PAIRS.flatMap(([unidir, multidir]) => [
		[unidir, "unidir"],
		[multidir, "multidir"],
	]),
);

/** Kinds whose headwords are often verbs or verb forms, such as прости́ or так де́лать. */
const VERB_LIKE_KINDS = new Set(["fráza", "cito", "čast"]);

/** Verb-only fields are not allowed on other kinds; a verb-like word suggests a wrong kind unless verbs are common in that kind. */
function checkNonVerb(
	{ noteId, fields }: CheckedNote,
	lastWord: string,
	dictionary: AspectDictionary,
	report: Report,
): void {
	const verbFields = { aspect: fields.Aspect, partner: fields.Partner, motion: fields.Motion };
	for (const [field, value] of Object.entries(verbFields)) {
		if (value === undefined) continue;
		report.add("error", "verb-field.kind", `${field} is only allowed when kind = "slov". Remove ${field}.`, { noteId });
	}

	if (VERB_LIKE_KINDS.has(fields.Kind ?? "")) return;
	const key = fold(lastWord);
	if (INFINITIVE.test(key) && dictionary.entriesFor(key).length) {
		report.add("review", "kind.verb-like", `"${fields.Word}" looks like a verb; check kind.`, {
			noteId,
		});
	}
}

function checkMotion({ noteId, fields }: CheckedNote, normalized: string, report: Report): void {
	const { Word: word, Motion: motion } = fields;
	const expected = motionByWord.get(fold(normalized));

	if (expected && motion !== expected) {
		report.add("error", "motion.missing", `motion verb "${word}" needs motion = "${expected}".`, {
			noteId,
		});
	} else if (!expected && motion !== undefined) {
		report.add(
			"error",
			"motion.unexpected",
			`motion is only allowed for the 14 unprefixed paired verbs of motion. Remove motion from "${word}".`,
			{ noteId },
		);
	}
}

/** Compares a verb's aspect and partner with the dictionary entries of its first word. */
function checkVerb(note: CheckedNote, headword: string, dictionary: AspectDictionary, report: Report): void {
	const { noteId } = note;
	const aspect = note.fields.Aspect;
	const entries = dictionary.entriesFor(fold(headword));
	const exact = entries.filter((entry) => entry.stressed === headword);
	const matched = exact.length ? exact : entries;
	if (!matched.length) {
		report.add("notice", "aspect.unknown", `Aspect not checked (not in the dictionary): ${headword}.`, { noteId });
		return;
	}

	const partners = [...new Set(matched.flatMap((entry) => entry.partners))];
	const accepted = new Set(
		matched.flatMap((entry) => (entry.aspect === "both" ? ["impf", "pf", "both"] : [entry.aspect])),
	);
	if (aspect !== undefined && !accepted.has(aspect)) {
		const facts = matched.map((entry) => `"${entry.stressed || entry.key}" as "${entry.aspect}"`).join(" or ");
		const partnerHint = partners.length ? ` (partner: ${partners.join(", ")})` : "";
		report.add(
			"error",
			"aspect.dictionary",
			`aspect is "${aspect}", but the dictionary has ${facts}${partnerHint}. Fix aspect.`,
			{ noteId },
		);
	} else if (aspect !== undefined && aspect !== "both" && matched.some((entry) => entry.aspect === "both")) {
		report.add(
			"notice",
			"aspect.biaspectual",
			`the dictionary lists "${headword}" as biaspectual (both); "${aspect}" is accepted.`,
			{ noteId },
		);
	}

	checkPartners(note, headword, matched, dictionary, report);
}

function writtenPartners(partner: string | undefined): string[] {
	return (partner ?? "")
		.split(",")
		.map((value) => value.trim())
		.filter(Boolean);
}

function quoteAll(words: readonly string[]): string {
	return words.map((word) => `"${word}"`).join(", ");
}

/** True when every dictionary entry of the partner has the same aspect as the headword. */
function hasSameAspect(partner: string, aspect: string, dictionary: AspectDictionary): boolean {
	const entries = dictionary.entriesFor(fold(partner));
	const exact = entries.filter((entry) => entry.stressed === partner.toLowerCase());
	const matched = exact.length ? exact : entries;
	return matched.length > 0 && matched.every((entry) => entry.aspect === aspect);
}

/** Compares the written partners with the dictionary's usual and rare partners. */
function checkPartners(
	note: CheckedNote,
	headword: string,
	matched: readonly AspectEntry[],
	dictionary: AspectDictionary,
	report: Report,
): void {
	const at = { noteId: note.noteId };
	const { Aspect: aspect, Partner: partnerField } = note.fields;
	// homographs such as вы́глядеть (impf, no partner) and вы́глядеть (pf) differ by aspect
	const sameAspect = matched.filter((entry) => entry.aspect === aspect || entry.aspect === "both");
	const relevant = sameAspect.length ? sameAspect : matched;
	const common = [...new Set(relevant.flatMap((entry) => entry.partners))];
	const rare = [...new Set(relevant.flatMap((entry) => entry.rarePartners))];

	const written = writtenPartners(partnerField);
	const others = written.filter((partner) => fold(partner) !== fold(headword));
	for (const partner of written.filter((candidate) => !others.includes(candidate))) {
		report.add("error", "partner.self", `partner "${partner}" is the word itself; remove it.`, at);
	}

	if (!others.length) {
		if (!partnerField && common.length) {
			// бу́хнуть and кри́кнуть name one instance of бу́хать and крича́ть; they are not aspect pairs
			const isSemelfactive =
				!/нуть(?:ся)?$/u.test(fold(headword)) && common.every((partner) => /нуть(?:ся)?$/u.test(fold(partner)));
			const semelfactiveHint = isSemelfactive
				? ' A -нуть verb may name a single action ("крикнуть" for "кричать"); then it is not a pair, so leave partner out.'
				: "";
			report.add(
				"notice",
				"partner.missing",
				`the dictionary has the ${common.length === 1 ? "partner" : "partners"} ${quoteAll(common)}; consider adding ${common.length === 1 ? "it" : "them"}.${semelfactiveHint}`,
				at,
			);
		}
		return;
	}

	if (!common.length && !rare.length) {
		report.add(
			"review",
			"partner.invented",
			`partner ${quoteAll(others)}: the dictionary lists no partner for "${headword}". Check that the pair exists, or remove partner.`,
			at,
		);
	} else {
		const keys = others.map(fold);
		const writesUsual = common.some((partner) => keys.includes(fold(partner)));
		const writesRare = rare.some((partner) => keys.includes(fold(partner)));
		if (!writesUsual && writesRare) {
			const advice = common.length
				? `rare partner; usual: ${quoteAll(common)}.`
				: "the dictionary lists only rare partners; consider omitting partner.";
			report.add("notice", "partner.rare", `partner ${quoteAll(others)}: ${advice}`, at);
		} else if (!writesUsual) {
			report.add(
				"review",
				"partner.dictionary",
				`partner "${partnerField}" differs from the dictionary (${[...common, ...rare].join(", ")}). Check partner.`,
				at,
			);
		}
	}

	if (aspect === "impf" || aspect === "pf") {
		for (const partner of others.filter((candidate) => hasSameAspect(candidate, aspect, dictionary))) {
			report.add(
				"review",
				"partner.same-aspect",
				`partner "${partner}" is also "${aspect}" in the dictionary; a partner has the other aspect.`,
				at,
			);
		}
	}
}

/** A verb listed as a partner should list the first verb back when it has partners itself. */
function checkReciprocalPartners(notes: readonly CheckedNote[], report: Report): void {
	const verbs = notes.filter((note) => note.fields.Kind === "slov" && note.fields.Word);
	const byHeadword = new Map(verbs.map((note) => [fold(note.fields.Word.trim().split(/\s+/u)[0]), note]));

	for (const note of verbs) {
		const headword = fold(note.fields.Word.trim().split(/\s+/u)[0]);
		for (const partner of writtenPartners(note.fields.Partner)) {
			const other = byHeadword.get(fold(partner));
			if (!other || other === note) continue;
			const listedBack = writtenPartners(other.fields.Partner).map(fold);
			if (!listedBack.length || listedBack.includes(headword)) continue;
			report.add(
				"review",
				"partner.reciprocal",
				`note "${note.noteId}" lists "${partner}" as its partner, but note "${other.noteId}" lists "${other.fields.Partner}" and not "${note.fields.Word}".`,
				"batch",
			);
		}
	}
}

/** Checks verb fields and dictionary facts, requesting review of supplied partner disagreements. */
export const ruAspect: Validator<"aspect"> = {
	assets: ["aspect"],
	check(notes, { aspect: dictionary }, report) {
		for (const note of notes) {
			const { Kind: kind, Aspect: aspect, Word: word = "" } = note.fields;
			const normalized = word.normalize("NFC").toLowerCase().trim();
			const tokens = normalized.split(/\s+/u);

			if (kind !== "slov") {
				checkNonVerb(note, tokens.at(-1) ?? "", dictionary, report);
				continue;
			}

			if (aspect === undefined) {
				report.add(
					"error",
					"aspect.missing",
					'kind is "slov" but aspect is missing. Add aspect = "impf" | "pf" | "both".',
					{ noteId: note.noteId },
				);
			}
			checkMotion(note, normalized, report);
			checkVerb(note, tokens[0], dictionary, report);
		}
		checkReciprocalPartners(notes, report);
	},
};
