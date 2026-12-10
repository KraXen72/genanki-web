import { describe, expect, it } from "vitest";
import { ruGloss } from "../src/validators/ru-gloss";
import type { CheckedNote } from "../src/validators/types";
import { findRules, runOne } from "./helpers/validators";

function note(fields: Record<string, string>): CheckedNote {
	return { noteId: "ru:закладывать:general", fields };
}

describe("ru-gloss", () => {
	it("flags register labels and Russian packed into a gloss", () => {
		const result = runOne(
			ruGloss,
			[
				note({
					SlovakMeaning1: "(закладывать за воротник, hovorové) piť, opíjať sa",
					EnglishGloss1: "(idiom, colloquial) to drink heavily, to hit the bottle",
				}),
			],
			{},
		);

		expect(result.reviewWarnings).toEqual([
			'note "ru:закладывать:general", SlovakMeaning1: "(закладывать за воротник, hovorové)" looks like a register or word-kind label; put the register in usage and keep only the meaning here.',
			'note "ru:закладывать:general", SlovakMeaning1: contains Russian "закладывать за воротник", which gives the answer away on the Slovak → Russian card; move it to a sentence.',
			'note "ru:закладывать:general", EnglishGloss1: "(idiom, colloquial)" looks like a register or word-kind label; put the register in usage and keep only the meaning here.',
		]);
	});

	it.each([
		["SlovakMeaning1", "hovor. piť"],
		["EnglishGloss1", "colloquial: to drink"],
		["EnglishGloss1", "fire, awesome (slang)"],
		["SlovakMeaning1", "penis (vulg.)"],
	])("flags the label in %s %j", (field, gloss) => {
		expect(findRules(ruGloss, [note({ [field]: gloss })], {})).toEqual(["review gloss.label"]);
	});

	it("accepts labels that set apart each meaning's register in a note with several meanings", () => {
		const fields = {
			SlovakMeaning1: "baba",
			EnglishGloss1: "chick, woman (crude)",
			SlovakMeaning2: "samica",
			EnglishGloss2: "female (animal)",
		};

		expect(findRules(ruGloss, [note(fields)], {})).toEqual([]);
	});

	it("only notes Russian in an English gloss, which shows on the back", () => {
		expect(findRules(ruGloss, [note({ EnglishGloss2: "no way, come on (as да ладно)" })], {})).toEqual([
			"notice gloss.russian-en",
		]);
	});

	it.each([
		"to lose (a game, bet, or fight)",
		"pepper (spice)",
		"zaobchádzať (s čím, s kým)",
		"good (in greetings)",
		"slang",
		"phrase book",
	])("accepts the clarifying gloss %j", (gloss) => {
		expect(findRules(ruGloss, [note({ EnglishGloss2: gloss })], {})).toEqual([]);
	});

	it("ignores fields other than meanings and glosses", () => {
		expect(findRules(ruGloss, [note({ Sentence1: "(разг.) Он пьёт." })], {})).toEqual([]);
	});
});
