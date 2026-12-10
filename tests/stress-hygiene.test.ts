import { describe, expect, it } from "vitest";
import { ruStress } from "../src/validators/ru-stress";
import { StressDictionary } from "../src/validators/ru-stress/dictionary";
import type { CheckedNote } from "../src/validators/types";
import { findRules, runOne } from "./helpers/validators";

const NOTE_ID = "ru:тест:general";
// hygiene rules need no dictionary entries; an empty dictionary only adds "not checked" notices
const stress = new StressDictionary("");

function check(sentence: string) {
	return runOne(ruStress, [{ noteId: NOTE_ID, fields: { Sentence1: sentence } }], { stress });
}

/** The rules that fired, without the dictionary notice about unknown words. */
function rulesFor(sentence: string) {
	const notes = [{ noteId: NOTE_ID, fields: { Sentence1: sentence } }];
	return findRules(ruStress, notes, { stress }).filter((rule) => rule !== "notice stress.unknown");
}

describe("stress.missing", () => {
	it.each([
		["Я де́лаю э́то сам.", "every word of two or more syllables is marked"],
		["кто́-нибудь и что́-либо", "particles in hyphenated groups need no mark"],
		["по-ру́сски", "a one-syllable part needs no mark when the other part has it"],
		["всё ещё идёт", "ё already shows the stress"],
		["ДТП и МГУ", "abbreviations are read letter by letter"],
		["Skidaddle, skidoodle", "Latin text is not Russian"],
	])('accepts "%s" because %s', (sentence) => {
		expect(rulesFor(sentence)).toEqual([]);
	});

	it("reports an unmarked word of two syllables", () => {
		expect(check("Я делаю э́то.").errors).toEqual([`note "${NOTE_ID}", Sentence1: "делаю" has no stress mark.`]);
	});

	it("reports an unmarked hyphenated group even when each part has one syllable", () => {
		expect(rulesFor("кто-то")).toEqual(["error stress.missing"]);
	});

	it("reports an unmarked part next to a part with ё", () => {
		expect(check("чёрно-белый").errors).toEqual([
			`note "${NOTE_ID}", Sentence1: "чёрно-белый": "белый" has no stress mark.`,
		]);
	});

	it("names every unmarked part of a hyphenated group with a plural verb", () => {
		expect(check("Ри́о-де-Жанейро-Сантьяго").errors).toEqual([
			`note "${NOTE_ID}", Sentence1: "Ри́о-де-Жанейро-Сантьяго": "Жанейро", "Сантьяго" have no stress mark.`,
		]);
	});

	it("names the unmarked part of a hyphenated group", () => {
		expect(check("Росто́в-на-Дону").errors).toEqual([
			`note "${NOTE_ID}", Sentence1: "Росто́в-на-Дону": "Дону" has no stress mark.`,
		]);
	});
});

describe("stress.monosyllable", () => {
	it("requests review of a mark on a standalone one-syllable word", () => {
		expect(rulesFor("Он са́м пришёл.")).toEqual(["review stress.monosyllable"]);
	});

	it("accepts a marked one-syllable part of a hyphenated group", () => {
		expect(rulesFor("кто́-нибудь")).toEqual([]);
	});

	it.each([
		["Там не́ было вечери́нок.", "не́ before было"],
		["Там не́ бы́ло вечери́нок.", "не́ before a marked было"],
		["Мы е́дем за́ город.", "за́ before город"],
		["Он упа́л на́ пол.", "на́ before пол"],
	])('accepts "%s": the stress of the set phrase moves onto the short word (%s)', (sentence) => {
		expect(rulesFor(sentence)).toEqual([]);
	});

	it.each([
		["Э́то не́ была́ она́.", "не́ before a word outside the set phrases"],
		["Не́, бы́ло по́здно.", "a comma between не́ and было"],
	])('requests review of "%s" (%s)', (sentence) => {
		expect(rulesFor(sentence)).toContain("review stress.monosyllable");
	});

	it("still requires a mark on the next word when the short word is unmarked", () => {
		expect(rulesFor("Там не было вечери́нок.")).toEqual(["error stress.missing"]);
	});
});

describe("stress.double", () => {
	it("reports two marks in one word", () => {
		expect(check("Э́то хоро́шо́.").errors).toEqual([
			`note "${NOTE_ID}", Sentence1: "хоро́шо́" has more than one stress mark; keep one.`,
		]);
	});

	it("accepts one mark in each part of a hyphenated group", () => {
		expect(rulesFor("Ри́о-де-Жане́йро")).toEqual([]);
	});
});

describe("stress.placement", () => {
	it("reports a mark after a consonant", () => {
		expect(rulesFor("сло́во и дел́о")).toEqual(["error stress.placement"]);
	});

	it("reports a mark on ё, which is always stressed", () => {
		expect(check("Он идё́т.").errors).toEqual([
			`note "${NOTE_ID}", Sentence1: "идё́т" has a stress mark on ё, which is always stressed; remove the mark.`,
		]);
	});

	it("accepts a mark after an uppercase vowel", () => {
		expect(rulesFor("Э́то О́льга.")).toEqual([]);
	});
});

describe("stress.lookalike", () => {
	it.each([
		["grave accent", "де\u0300лать"],
		["acute accent U+00B4", "де\u00B4лать"],
		["modifier letter acute U+02CA", "де\u02CAлать"],
		["modifier letter prime U+02B9", "де\u02B9лать"],
		["modifier letter grave U+02CB", "де\u02CBлать"],
		["prime U+2032", "де\u2032лать"],
		["backtick", "де`лать"],
	])("reports a %s after a vowel as a single error", (_name, word) => {
		expect(rulesFor(`Я люблю́ ${word}.`)).toEqual(["error stress.lookalike"]);
	});

	it.each([
		["ó", "слóво"],
		["á", "дáча"],
		["é", "дéло"],
	])("reports a Latin %s inside a Russian word as a single error", (_letter, word) => {
		expect(rulesFor(`Я люблю́ ${word}.`)).toEqual(["error stress.lookalike"]);
	});

	it("finds a grave accent that NFC merged into the letter ѐ", () => {
		const composed = "дѐлать".normalize("NFC");

		expect(rulesFor(composed)).toEqual(["error stress.lookalike"]);
	});

	it("requests review of an apostrophe inside a word, as in де'лать", () => {
		expect(check("Я люблю́ де'лать.").reviewWarnings).toEqual([
			`note "${NOTE_ID}", Sentence1: "де'лать" has an apostrophe after a vowel; if it marks stress, use the combining acute accent U+0301.`,
		]);
	});

	it("ignores an apostrophe at the end of a word", () => {
		expect(rulesFor("сло́во' и э́то’")).toEqual([]);
	});
});

it("checks every declared field and reports by note and field", () => {
	const notes: CheckedNote[] = [
		{ noteId: "ru:a:general", fields: { Word: "сло́во", Sentence1: "Хорошее сло́во." } },
		{ noteId: "ru:b:general", fields: { Word: "дело", Partner: "де́ло" } },
	];

	const result = runOne(ruStress, notes, { stress });

	expect(result.errors).toEqual([
		'note "ru:a:general", Sentence1: "Хорошее" has no stress mark.',
		'note "ru:b:general", Word: "дело" has no stress mark.',
	]);
});
