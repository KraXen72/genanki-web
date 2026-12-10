import { describe, expect, it } from "vitest";
import { ruText } from "../src/validators/ru-text";
import type { CheckedNote } from "../src/validators/types";
import { findRules, runOne } from "./helpers/validators";

const NOTE_ID = "ru:делать:general";

/** A clean verb note that passes every ru-text rule; tests override single fields. */
const CLEAN_FIELDS: Record<string, string> = {
	Word: "де́лать",
	Kind: "slov",
	SlovakMeaning1: "robiť",
	EnglishGloss1: "to do, to make",
	Sentence1: "Я де́лаю э́то сам.",
	Translation1: "Robím to sám.",
};

function note(fields: Record<string, string | undefined>, noteId = NOTE_ID): CheckedNote {
	const merged = Object.entries({ ...CLEAN_FIELDS, ...fields }).filter(
		(entry): entry is [string, string] => entry[1] !== undefined,
	);
	return { noteId, fields: Object.fromEntries(merged) };
}

function rulesFor(...notes: CheckedNote[]) {
	return findRules(ruText, notes, {});
}

function check(...notes: CheckedNote[]) {
	return runOne(ruText, notes, {});
}

it("finds nothing in a clean note", () => {
	expect(rulesFor(note({}))).toEqual([]);
});

describe("marks.non-russian", () => {
	it("requests review of a stress mark in a Slovak meaning", () => {
		expect(rulesFor(note({ SlovakMeaning1: "robi\u0301ť" }))).toEqual(["review marks.non-russian"]);
	});

	it("accepts Slovak diacritics and emoji with a variation selector", () => {
		expect(rulesFor(note({ SlovakMeaning1: "ľúbiť ❤️", Translation1: "Robím to sám 👍🏽." }))).toEqual([]);
	});
});

describe("script.mixed", () => {
	it("reports a word mixing Cyrillic and a Latin look-alike", () => {
		// "с" is Cyrillic, "am" is Latin
		expect(check(note({ Sentence1: "Я де́лаю э́то сam." })).errors).toEqual([
			`note "${NOTE_ID}", Sentence1: "сam" mixes Cyrillic and Latin letters; retype it in one alphabet.`,
		]);
	});

	it("accepts Latin and Cyrillic words joined by a hyphen", () => {
		expect(rulesFor(note({ Sentence1: "Я де́лаю VIP-зо́ну сам." }))).toEqual([]);
	});
});

describe("quotes", () => {
	it("reports « » in a translation", () => {
		expect(rulesFor(note({ Translation1: "Povedal «nie»." }))).toEqual(["error quotes.translation"]);
	});

	it("requests review of straight quotes in a Russian sentence", () => {
		expect(rulesFor(note({ Sentence1: 'Я де́лаю "э́то" сам.' }))).toEqual(["review quotes.straight"]);
	});

	it("accepts straight quotes in Slovak and English text", () => {
		expect(rulesFor(note({ Translation1: 'Robím "to" sám.', EnglishGloss1: 'to "do"' }))).toEqual([]);
	});
});

describe("length.sentence", () => {
	const words = (count: number) => Array.from({ length: count }, () => "сло́во").join(" ");

	it.each([
		[12, words(12), false],
		[13, words(13), true],
		[16, `- ${words(15)}`, false],
		[17, `- ${words(8)}\n- ${words(9)}`, true],
	])("reviews a sentence of %i words: %#", (_count, sentence, flagged) => {
		const rules = rulesFor(note({ Sentence1: sentence, Translation1: sentence }));

		expect(rules.includes("review length.sentence")).toBe(flagged);
	});
});

describe("length.ratio", () => {
	it("requests review when the translation is much shorter than the sentence", () => {
		const fields = { Sentence1: "Я де́лаю э́то со́всем сам.", Translation1: "Robím." };

		expect(rulesFor(note(fields))).toEqual(["review length.ratio"]);
	});

	it("skips sentences of fewer than four words", () => {
		const fields = { Sentence1: "Де́лай сам!", Translation1: "Urob to úplne sám, prosím ťa." };

		expect(rulesFor(note(fields))).toEqual([]);
	});
});

describe("gloss.verb-to", () => {
	it('lists the items of a verb gloss that do not start with "to"', () => {
		expect(check(note({ EnglishGloss1: "to do, make (something, anything)" })).notices).toEqual([
			`note "${NOTE_ID}", EnglishGloss1: "make (something, anything)" should start with "to".`,
		]);
	});

	it("ignores glosses of other kinds", () => {
		const fields = {
			Kind: "pod.m:s",
			Word: "де́ло",
			EnglishGloss1: "deed",
			Sentence1: "Э́то моё де́ло.",
			Translation1: "To je moja vec.",
		};

		expect(rulesFor(note(fields, "ru:дело:general"))).toEqual([]);
	});
});

describe("duplicates", () => {
	it("reports the same Slovak meaning twice in a note", () => {
		const fields = { SlovakMeaning2: " Robiť ", EnglishGloss2: "to act" };

		expect(check(note(fields)).errors).toEqual([
			`note "${NOTE_ID}", SlovakMeaning2: repeats SlovakMeaning1; merge the meanings.`,
		]);
	});

	it("reports a sentence repeated in another note, ignoring stress, case and punctuation", () => {
		const first = note({}, "ru:делать:general");
		const second = note({ Sentence1: "я делаю это сам" }, "ru:делать:other");

		expect(check(first, second).errors).toEqual([
			'note "ru:делать:other", Sentence1: repeats the sentence of note "ru:делать:general", Sentence1; write a different example.',
		]);
	});

	it("reports a sentence repeated within one note", () => {
		expect(rulesFor(note({ Sentence2: "Я де́лаю э́то сам!", Translation2: "Robím to." }))).toEqual([
			"error duplicate.sentence",
		]);
	});
});

describe("id.format", () => {
	it.each(["ru:степень риска:degree of risk", "ru:делать:general"])("accepts %s", (noteId) => {
		expect(rulesFor(note({}, noteId))).not.toContain("error id.format");
	});

	it.each([
		"ruv1-delat-do",
		"ru:делать",
		"ru:делать:general:extra",
		"ru: делать:general",
		"ru:делать:general ",
		"ru::general",
	])("reports %j", (noteId) => {
		expect(rulesFor(note({}, noteId))).toEqual(["error id.format"]);
	});
});

describe("id.word", () => {
	it("notes an ID whose word differs from the headword", () => {
		expect(check(note({}, "ru:сделать:general")).notices).toEqual([
			'note "ru:сделать:general": the ID names "сделать" but the word is "де́лать"; if you corrected the word, keep the old ID, otherwise make the ID match the word.',
		]);
	});

	it("treats ё and е as equal and ignores a final question mark", () => {
		const fields = {
			Word: "Всё?",
			Kind: "zám",
			Sentence1: "Э́то всё?",
			Translation1: "To je všetko?",
		};

		expect(rulesFor(note(fields, "ru:все:general"))).toEqual([]);
	});
});

describe("word rules", () => {
	it("requests review of a single word marked as a phrase", () => {
		expect(rulesFor(note({ Kind: "fráza", EnglishGloss1: "to do" }))).toEqual(["review word.fraza-single"]);
	});

	it.each(["де́лать!", "де́лать, сде́лать", "Как? Где"])("requests review of punctuation in %s", (word) => {
		expect(rulesFor(note({ Word: word }))).toContain("review word.punctuation");
	});

	it.each(["Как дела́?", "по-ру́сски"])("accepts %s", (word) => {
		expect(rulesFor(note({ Word: word, Kind: "fráza" }))).not.toContain("review word.punctuation");
	});
});

describe("sentence.missing-word", () => {
	it("notes a sentence that does not use the headword", () => {
		expect(check(note({ Sentence1: "Я рабо́таю сам." })).notices).toEqual([
			`note "${NOTE_ID}", Sentence1: does not seem to contain "де́лать".`,
		]);
	});

	it.each([
		["практикова́ться", "Я практику́юсь ка́ждый день."],
		["танцева́ть", "Она́ хорошо́ танцу́ет."],
		["умере́ть", "Я умру́ от сме́ха."],
		["умере́ть", "Он у́мер вчера́."],
		["кни́га", "Я чита́ю кни́ги."],
	])("finds an inflected form of %s", (word, sentence) => {
		expect(rulesFor(note({ Word: word, Kind: "fráza", Sentence1: sentence }))).not.toContain(
			"notice sentence.missing-word",
		);
	});

	it.each([
		["проси́ть", "Я прошу́ тебя́ не опа́здывать."],
		["опусти́ться", "Я никогда́ не опущу́сь до э́того."],
		["пощекота́ть", "Е́сли я тебя́ пощекочу́, что бу́дет?"],
		["люби́ть", "Я люблю́ ко́шек."],
		["обокра́сть", "Карма́нники обокра́ли тури́ста."],
		["попа́сть", "Мы попа́ли в VIP-зо́ну."],
		["ше́я", "Ты целу́ешь мою́ ше́ю."],
		["май", "В ма́е тепло́."],
		["запомина́ющийся", "О́чень запомина́ющиеся глаза́."],
	])("finds a changed stem of %s", (word, sentence) => {
		expect(rulesFor(note({ Word: word, Kind: "fráza", Sentence1: sentence }))).not.toContain(
			"notice sentence.missing-word",
		);
	});

	it.each([
		["набира́ть", "Набери́ мой но́мер."],
		["май", "Ма́ма до́ма."],
		["ше́я", "Э́то хоро́шее ме́сто."],
	])("still notes %s when the sentence only looks similar", (word, sentence) => {
		expect(rulesFor(note({ Word: word, Kind: "fráza", Sentence1: sentence }))).toContain(
			"notice sentence.missing-word",
		);
	});

	it.each([
		["расстро́енный", "Она́ сего́дня расстро́ена."],
		["тру́дный", "Э́тот экза́мен тру́ден."],
		["коро́ткий", "День зимо́й коро́ток."],
		["у́мный", "Он умён не по года́м."],
		["больно́й", "Я бо́лен уже́ неде́лю."],
		["окно́", "В до́ме мно́го о́кон."],
		["пе́рец", "Посы́пь стейк чёрным пе́рцем."],
		["ка́мушек", "Он нашёл два ка́мушка."],
	])("finds a form of %s whose stem is spelled differently", (word, sentence) => {
		const fields = { Word: word, Kind: "fráza", Sentence1: sentence };

		expect(rulesFor(note(fields))).not.toContain("notice sentence.missing-word");
	});
});

describe("sk.false-friend", () => {
	it("requests review when the Slovak meaning is the look-alike", () => {
		const fields = {
			Word: "живо́т",
			Kind: "pod.m:m",
			SlovakMeaning1: "život",
			EnglishGloss1: "life",
		};

		expect(check(note(fields)).reviewWarnings).toEqual([
			`note "${NOTE_ID}", SlovakMeaning1: "život" may be the Slovak look-alike of "живо́т", which means something else; check the meaning.`,
		]);
	});

	it("accepts the real meaning", () => {
		const fields = {
			Word: "живо́т",
			Kind: "pod.m:m",
			SlovakMeaning1: "(hovor.) brucho",
			EnglishGloss1: "belly",
			Sentence1: "У меня́ боли́т живо́т.",
			Translation1: "Bolí ma brucho.",
		};

		expect(rulesFor(note(fields, "ru:живот:general"))).toEqual([]);
	});
});
