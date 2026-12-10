import { describe, expect, it } from "vitest";
import { frontCode } from "../scripts/lib/front-code.mjs";
import { LexiconCollector, parseLexiconSupplement } from "../scripts/ru-lexicon/entries.mjs";
import { ruLexicon } from "../src/validators/ru-lexicon";
import { Lexicon } from "../src/validators/ru-lexicon/lexicon";
import { StressDictionary } from "../src/validators/ru-stress/dictionary";
import type { CheckedNote } from "../src/validators/types";
import { findRules, runOne } from "./helpers/validators";

const NOTE_ID = "ru:тест:general";

/** Builds a Wiktionary entry as wiktextract writes it. */
function entry(word: string, pos: string, fields: Record<string, unknown> = {}) {
	return { word, pos, senses: [{ tags: [] }], ...fields };
}
function nounHead(stressed: string, genders: string) {
	return [{ name: "ru-noun+", expansion: `${stressed} • (x) ${genders} (genitive …)` }];
}

describe("LexiconCollector", () => {
	function collect(entries: object[], supplement = new Map<string, string>()) {
		const collector = new LexiconCollector();
		for (const item of entries) collector.visit(item);
		return Object.fromEntries(collector.lines(supplement).map((line: string) => line.split("\t")));
	}

	it("records parts of speech and noun genders of dictionary forms", () => {
		const lines = collect([
			entry("книга", "noun", { head_templates: nounHead("кни́га", "f inan") }),
			entry("сирота", "noun", { head_templates: nounHead("сирота́", "m anim or f anim by sense") }),
			entry("ножницы", "noun", { head_templates: nounHead("но́жницы", "f inan pl") }),
			entry("кофе", "noun", {
				head_templates: [{ expansion: "ко́фе • (kófe) m inan or n inan (indeclinable)" }],
			}),
			entry("делать", "verb"),
			entry("Китай", "name", { head_templates: nounHead("Кита́й", "m inan") }),
		]);

		expect(lines).toEqual({
			книга: "Nf",
			сирота: "Nmfc",
			ножницы: "Nfp",
			кофе: "Nmni",
			делать: "V",
			китай: "Nm",
		});
	});

	it("keeps derived words but skips inflected forms", () => {
		const lines = collect([
			entry("актриса", "noun", { senses: [{ tags: ["feminine", "form-of"], form_of: [{}] }] }),
			entry("книги", "noun", { senses: [{ tags: ["form-of", "genitive", "singular"] }] }),
			entry("прикольно", "adj", {
				senses: [{ tags: ["form-of", "neuter", "short-form", "singular"] }],
			}),
		]);

		expect(lines).toEqual({ актриса: "N", прикольно: "D" });
	});

	it("marks imperative forms of verbs", () => {
		const forget = entry("забыть", "verb", {
			forms: [
				{ form: "забу́дь", tags: ["imperative", "singular"] },
				{ form: "забу́дьте", tags: ["imperative", "plural"] },
				{ form: "zabýtʹ", tags: ["romanization"] },
			],
		});

		expect(collect([forget])).toEqual({ забыть: "V", забудь: "I", забудьте: "I" });
	});

	it("marks an е-spelling that only exists as an alternative of the ё-spelling", () => {
		const lines = collect([
			entry("ещё", "adv"),
			entry("еще", "adv", { senses: [{ tags: ["alt-of", "alternative"], alt_of: [{}] }] }),
			entry("всё", "pron"),
			entry("все", "pron"),
			entry("трёхъёмкостный", "adj"),
		]);

		expect(lines.еще).toBe("E2");
		expect(lines.все).toBe("R");
		expect(lines.трехъемкостный).toBe("E2E5");
	});

	it("applies supplement rows last, replacing or removing codes", () => {
		const supplement = parseLexiconSupplement("# comment\nтипа\tDP\nкнига\t\n");

		const lines = collect(
			[entry("типа", "adv"), entry("книга", "noun", { head_templates: nounHead("кни́га", "f") })],
			supplement,
		);

		expect(lines).toEqual({ типа: "DP" });
	});

	it("rejects supplement keys with stress marks or capitals", () => {
		expect(() => parseLexiconSupplement("Ти́па\tDP\n")).toThrow("Invalid lexicon supplement row");
	});
});

describe("Lexicon", () => {
	it("reads codes and restores the ё-spelling", () => {
		const lexicon = new Lexicon(frontCode(["еще\tE2", "забудь\tI", "сирота\tNmfc"]));

		expect(lexicon.entryFor("еще")).toEqual({
			partsOfSpeech: "",
			genders: "",
			isImperative: false,
			yoSpelling: "ещё",
		});
		expect(lexicon.entryFor("сирота")).toMatchObject({ partsOfSpeech: "N", genders: "mfc" });
		expect(lexicon.entryFor("забудь")?.isImperative).toBe(true);
		expect(lexicon.entryFor("книга")).toBeUndefined();
	});
});

describe("ruLexicon", () => {
	const lexicon = new Lexicon(
		frontCode([
			"больше\tD",
			"делать\tV",
			"еще\tE2",
			"ещё\tD",
			"забудь\tI",
			"книга\tNf",
			"красивый\tA",
			"сирота\tNmfc",
			"тяжелый\tE3",
		]),
	);
	const stress = new StressDictionary(frontCode(["изма́тывающий", "кни́ги", "расстро́ен", "хва́тит"]));
	const assets = { lexicon, stress };

	function note(fields: Record<string, string>): CheckedNote {
		return { noteId: NOTE_ID, fields };
	}
	const rulesFor = (fields: Record<string, string>) => findRules(ruLexicon, [note(fields)], assets);

	it.each([
		["кни́га", "pod.m:ž"],
		["де́лать", "slov"],
		["бо́льше", "prís"],
		["краси́вый", "príd.m"],
		["де́лать что-то", "pod.m:ž"],
		["кни́га", "fráza"],
	])("accepts %s as %s", (word, kind) => {
		expect(rulesFor({ Word: word, Kind: kind })).toEqual([]);
	});

	it("requests review when the kind does not fit the part of speech", () => {
		expect(runOne(ruLexicon, [note({ Word: "Кни́га", Kind: "slov" })], assets).reviewWarnings).toEqual([
			`note "${NOTE_ID}": kind is "slov", but the dictionary lists "Кни́га" as noun. Check kind.`,
		]);
	});

	it("requests review when the noun gender does not fit", () => {
		expect(runOne(ruLexicon, [note({ Word: "кни́га", Kind: "pod.m:m" })], assets).reviewWarnings).toEqual([
			`note "${NOTE_ID}": kind is "pod.m:m", but the dictionary lists "кни́га" as feminine. Check kind.`,
		]);
	});

	it.each(["pod.m:oboj", "pod.m:m", "pod.m:ž"])("accepts a common-gender noun as %s", (kind) => {
		expect(rulesFor({ Word: "сирота́", Kind: kind })).toEqual([]);
	});

	it.each([
		["кни́ги", "pod.m:ž"],
		["расстро́ен", "príd.m"],
	])("only notes the inflected form %s used as a headword", (word, kind) => {
		expect(rulesFor({ Word: word, Kind: kind })).toEqual(["notice word.not-lemma"]);
	});

	it.each([
		["забу́дь", "fráza"],
		["забу́дь", "slov"],
		["хва́тит", "čast"],
		["изма́тывающий", "príd.m"],
	])("keeps %s as %s without a lemma notice", (word, kind) => {
		expect(rulesFor({ Word: word, Kind: kind })).toEqual([]);
	});

	it("lists unknown headwords in one notice", () => {
		const notes = [note({ Word: "хайп", Kind: "pod.m:m" }), note({ Word: "кринж", Kind: "pod.m:m" })];

		expect(runOne(ruLexicon, notes, assets).notices).toEqual(["Kind not checked (not in the lexicon): хайп, кринж."]);
	});

	it("requests review of a missing ё in the word and in sentences", () => {
		const fields = { Word: "еще", Kind: "prís", Sentence1: "Он тяжелый, а я еще́ нет." };

		expect(runOne(ruLexicon, [note(fields)], assets).reviewWarnings).toEqual([
			`note "${NOTE_ID}", Word: "еще": write "ещё".`,
			`note "${NOTE_ID}", Sentence1: "тяжелый": write "тяжёлый".`,
			`note "${NOTE_ID}", Sentence1: "еще́": write "ещё".`,
		]);
	});

	it("checks a headword written without its ё as the ё word, keeping capitals in the suggestion", () => {
		const result = runOne(ruLexicon, [note({ Word: "Еще́", Kind: "prís" })], assets);

		expect(result.notices).toEqual([]);
		expect(result.reviewWarnings).toEqual([`note "${NOTE_ID}", Word: "Еще́": write "Ещё".`]);
	});

	it("accepts words already written with ё", () => {
		expect(rulesFor({ Word: "книга", Kind: "pod.m:ž", Sentence1: "Ещё одна тяжёлая книга." })).toEqual([]);
	});
});
