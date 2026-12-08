import { describe, expect, it } from "vitest";
import { frontCode } from "../scripts/lib/front-code.mjs";
import { Lexicon } from "../src/validators/ru-lexicon/lexicon";
import { ruStyle } from "../src/validators/ru-style";
import type { CheckedNote } from "../src/validators/types";
import { findRules, runOne } from "./helpers/validators";

/** Different subjects, so that sentences built from them do not share an opening. */
const NAMES = ["Ма́ша", "Пе́тя", "Ко́ля", "Ва́ня", "О́ля", "Да́ша", "Ми́ша", "Са́ша", "Ди́ма", "Ле́на"];
const lexicon = new Lexicon(frontCode(["дай\tI", "дерни\tE1", "дёрни\tI", "забудь\tI", "мой\tRI"]));

/** One note per sentence, as a batch of single-meaning notes. */
function notesWith(sentences: string[], extra: Record<string, string> = {}): CheckedNote[] {
	return sentences.map((sentence, index) => ({
		noteId: `ru:слово${index}:general`,
		fields: { Sentence1: sentence, ...extra },
	}));
}
const rulesFor = (notes: CheckedNote[]) => findRules(ruStyle, notes, { lexicon });

describe("style.opener", () => {
	it("requests review when three sentences start with the same two words", () => {
		const notes = notesWith(["Ма́ма сказа́ла да.", "Ма́ма сказала нет.", "МАМА СКАЗАЛА: стоп!"]);

		expect(runOne(ruStyle, notes, { lexicon }).reviewWarnings).toEqual([
			'batch: 3 sentences start with "мама сказала"; vary how the sentences begin.',
		]);
	});

	it("allows two sentences with the same opening", () => {
		expect(rulesFor(notesWith(["Ма́ма сказа́ла да.", "Ма́ма сказа́ла нет."]))).toEqual([]);
	});

	it('allows openings made of function words, such as "у неё"', () => {
		const notes = notesWith(["У неё есть кот.", "У неё нет кота́.", "У неё боли́т голова́."]);

		expect(rulesFor(notes)).toEqual([]);
	});
});

describe("style.imperatives", () => {
	const plain = (count: number) => NAMES.slice(0, count).map((name) => `${name} чита́ет.`);

	it("requests review when more than 30% of ten or more sentences use an imperative", () => {
		const notes = notesWith([...plain(6), "Дай мне.", "Забудь.", "Дай ещё.", "Забудь это."]);

		expect(runOne(ruStyle, notes, { lexicon }).reviewWarnings).toEqual([
			"batch: 4 of 10 sentences use an imperative; keep it to 30% or fewer.",
		]);
	});

	it.each(["Дёрни", "Дерни"])("counts the imperative %s, written with or without ё", (verb) => {
		const notes = notesWith([...plain(6), ...NAMES.slice(6).map((name) => `${verb} ${name}.`)]);

		expect(rulesFor(notes)).toContain("review style.imperatives");
	});

	it("allows exactly 30%", () => {
		expect(rulesFor(notesWith([...plain(7), "Дай мне.", "Забудь.", "Дай ещё."]))).toEqual([]);
	});

	it("does not count an imperative that is also a pronoun, such as мой", () => {
		const notes = notesWith([...plain(6), "Мой кот.", "Мой дом.", "Мой брат.", "Мой друг."]);

		expect(rulesFor(notes)).not.toContain("review style.imperatives");
	});

	it("skips batches with fewer than ten sentences", () => {
		expect(rulesFor(notesWith(["Дай мне.", "Забудь.", "Дай ещё."]))).toEqual([]);
	});
});

describe("style.meanings", () => {
	const batch = (withSecondMeaning: number, total: number) =>
		notesWith(NAMES.slice(0, total).map((name) => `${name} чита́ет.`)).map((note, i) =>
			i < withSecondMeaning ? { ...note, fields: { ...note.fields, SlovakMeaning2: "iné" } } : note,
		);

	it("requests review when more than half of eight or more notes have several meanings", () => {
		expect(runOne(ruStyle, batch(5, 8), { lexicon }).reviewWarnings).toEqual([
			"batch: 5 of 8 notes have two or more meanings; most notes should have one.",
		]);
	});

	it.each([
		[4, 8],
		[5, 7],
	])("allows %i of %i notes with several meanings", (withSecond, total) => {
		expect(rulesFor(batch(withSecond, total))).toEqual([]);
	});
});
