/**
 * Runs the Russian vocabulary validators on notes exported from an APKG, one batch per deck, and
 * proposes edits for the findings that have one safe fix.
 *
 * Input: JSON `[{ nid, deck, fields: { Word: "…", … } }]` with plain-text Anki field values.
 * With a list of field names, it runs only the stress and lexicon validators, directly on those
 * fields; this suits other note types, such as Russian Core 5000.
 * Output: JSON `{ findings, edits, unresolved }`:
 * - `findings`: `{ nid, deck, severity, rule, text }` for every finding
 * - `edits`: `{ nid, field, find, replace, reason }`: ё spellings, and stress marks for unmarked,
 *   misplaced, doubled or unexpected stress on words the dictionary lists with exactly one stress,
 *   and marks removed from one-syllable words
 * - `unresolved`: `{ nid, field, word, forms }`: unmarked words with no stress or several
 */
import { readFileSync, writeFileSync } from "node:fs";
import { normalizeNotes } from "../../../src/core/normalize";
import { bundledPacks } from "../../../src/core/packs";
import { validateNotes } from "../../../src/validators";
import { Report } from "../../../src/validators/report";
import { ruLexicon } from "../../../src/validators/ru-lexicon";
import { loadLexicon } from "../../../src/validators/ru-lexicon/lexicon";
import { ruStress } from "../../../src/validators/ru-stress";
import { loadStressDictionary, type StressDictionary } from "../../../src/validators/ru-stress/dictionary";
import { STRESS_MARK, syllables } from "../../../src/validators/text";

interface ExportedNote {
	nid: number;
	deck: string;
	fields: Record<string, string>;
}

const pack = bundledPacks().find((candidate) => candidate.manifest.key === "russian-vocabulary")!;

/** Builds the pack's input shape from Anki fields, turning label text back into slugs. */
function toInput(fields: Record<string, string>): Record<string, unknown> {
	const note: Record<string, unknown> = {};
	for (const field of pack.manifest.fields) {
		const value = fields[field.name];
		if (!value) continue;

		const slugByLabel = Object.fromEntries(Object.entries(field.labels ?? {}).map(([slug, label]) => [label, slug]));
		const keys = field.path.split(".");
		let container = note;
		for (const [index, key] of keys.slice(0, -1).entries()) {
			const isArray = /^\d+$/u.test(keys[index + 1]);
			container[key] ??= isArray ? [] : {};
			container = container[key] as Record<string, unknown>;
		}
		container[keys.at(-1)!] = slugByLabel[value] ?? value;
	}
	return note;
}

async function validatePack(notes: ExportedNote[]): Promise<Report> {
	const document = { notes: notes.map((note) => toInput(note.fields)) };
	normalizeNotes(document, pack);
	return validateNotes(pack, document.notes);
}

/** The field a finding names, from its `note "<id>", <Field>: …` prefix. */
const FIELD = /^note "[^"]*", ([^:]+): /u;
/** `"еще": write "ещё".` from the yo.missing rule. */
const YO_FIX = /"([^"]+)": write "([^"]+)"\.$/u;

/** One-syllable words that take the stress of the next word, as in "не́ было" and "за́ город". */
const STRESS_TAKING_WORDS = new Set(["не", "ни", "за", "на", "по", "до", "из", "от", "без", "под", "над", "про"]);

/** Rules about a marked word whose stress the dictionary can settle. */
const MARKED_RULES = new Set(["stress.dictionary", "stress.placement", "stress.double"]);

/** Puts the mark of a lowercase dictionary form into the written word, keeping its capitals. */
function withStress(written: string, form: string): string {
	const index = form.indexOf(STRESS_MARK);
	return written.slice(0, index) + STRESS_MARK + written.slice(index);
}

/** Unmarked words named by a stress.missing message, split at hyphens. */
function unmarkedWords(text: string): string[] {
	const message = text.replace(FIELD, "");
	const quoted = [...message.matchAll(/"([^"]+)"/gu)].map((match) => match[1]);
	return quoted
		.flatMap((word) => word.split("-"))
		.filter((word) => !word.includes(STRESS_MARK) && !/[ёЁ]/u.test(word) && syllables(word) >= 2);
}

function proposeEdits(findings: { nid?: number; rule: string; text: string }[], stress: StressDictionary) {
	const edits = [];
	const unresolved = [];
	// a ё spelling already shows the stress, so its word gets no stress edit
	const yoWords = new Set(
		findings
			.filter(({ rule }) => rule === "yo.missing")
			.map(({ nid, text }) => `${nid} ${text.match(FIELD)?.[1]} ${text.match(YO_FIX)?.[1]}`),
	);
	for (const { nid, rule, text } of findings) {
		const field = text.match(FIELD)?.[1];
		if (!nid || !field) continue;

		if (rule === "yo.missing") {
			const [, find, replace] = text.match(YO_FIX)!;
			edits.push({ nid, field, find, replace, reason: "yo" });
		}
		if (rule === "stress.monosyllable") {
			const written = text.replace(FIELD, "").match(/^"([^"]+)"/u)![1];
			const unstressed = written.replaceAll(STRESS_MARK, "");
			if (!STRESS_TAKING_WORDS.has(unstressed.toLowerCase()))
				edits.push({ nid, field, find: written, replace: unstressed, reason: "stress" });
		}
		if (MARKED_RULES.has(rule)) {
			const written = text.replace(FIELD, "").match(/^"([^"]+)"/u)![1];
			const unstressed = written.replaceAll(STRESS_MARK, "");
			const forms = stress.stressesOf(unstressed.toLowerCase());
			if (forms.length === 1)
				edits.push({ nid, field, find: written, replace: withStress(unstressed, forms[0]), reason: "stress" });
		}
		if (rule !== "stress.missing") continue;
		for (const word of new Set(unmarkedWords(text))) {
			if (yoWords.has(`${nid} ${field} ${word}`)) continue;
			const forms = stress.stressesOf(word.toLowerCase());
			if (forms.length === 1)
				edits.push({ nid, field, find: word, replace: withStress(word, forms[0]), reason: "stress" });
			else unresolved.push({ nid, field, word, forms });
		}
	}
	return { edits, unresolved };
}

/** Runs the stress and lexicon validators on the named fields of any note type. */
async function validateFields(notes: ExportedNote[], fieldNames: string[]): Promise<Report> {
	const checked = notes.map((note) => ({
		noteId: String(note.nid),
		fields: Object.fromEntries(fieldNames.map((name) => [name, note.fields[name].normalize("NFC")])),
	}));
	const stress = await loadStressDictionary();
	const report = new Report();
	ruStress.check(checked, { stress }, report);
	ruLexicon.check(checked, { lexicon: await loadLexicon(), stress }, report);
	return report;
}

export async function main(inputPath: string, outputPath: string, fieldList?: string): Promise<void> {
	const exported: ExportedNote[] = JSON.parse(readFileSync(inputPath, "utf8"));
	const nidById = new Map(exported.map((note) => [fieldList ? String(note.nid) : note.fields.ID, note]));

	const decks = Map.groupBy(exported, (note) => note.deck);
	const results = [];
	for (const [deck, notes] of decks) {
		const report = fieldList ? await validateFields(notes, fieldList.split(",")) : await validatePack(notes);
		for (const finding of report.findings) {
			const nid = finding.noteId ? nidById.get(finding.noteId)?.nid : undefined;
			results.push({ nid, deck, severity: finding.severity, rule: finding.rule, text: finding.text });
		}
	}

	const { edits, unresolved } = proposeEdits(results, await loadStressDictionary());
	writeFileSync(outputPath, JSON.stringify({ findings: results, edits, unresolved }, null, 1));
}
