import { expect, it } from "vitest";
import { ruAspect } from "../src/validators/ru-aspect";
import { AspectDictionary, ASPECT_HEADER, loadAspectDictionary } from "../src/validators/ru-aspect/dictionary";
import { fold } from "../src/validators/text";
import { findRules, runOne } from "./helpers/validators";

const realDictionary = await loadAspectDictionary();

it.each([
	["де́лать", "impf", false],
	["сде́лать", "impf", true],
	["засы́пать", "pf", false],
	["засыпа́ть", "pf", true],
	["засыпать", "pf", false],
	["засыпать", "impf", false],
	["име́ть в виду́", "impf", false],
])("checks real-data aspect of %s as %s", (word, aspect, rejected) => {
	const notes = [{ noteId: "ru:реальные-данные:general", fields: { Word: word, Kind: "slov", Aspect: aspect } }];

	const result = runOne(ruAspect, notes, { aspect: realDictionary });

	expect(result.errors.length > 0).toBe(rejected);
	expect(findRules(ruAspect, notes, { aspect: realDictionary })).not.toContain("notice aspect.unknown");
});

it("names the usual partner when a real-data verb has none", () => {
	const notes = [
		{
			noteId: "ru:практиковаться:general",
			fields: { Word: "практикова́ться", Kind: "slov", Aspect: "impf" },
		},
	];

	const result = runOne(ruAspect, notes, { aspect: realDictionary });

	expect(result.notices).toEqual([
		'note "ru:практиковаться:general": the dictionary has the partner "попрактикова́ться"; consider adding it.',
	]);
});

it("explains that a missing -нуть partner may name a single action", () => {
	const notes = [{ noteId: "ru:бухать:general", fields: { Word: "буха́ть", Kind: "slov", Aspect: "impf" } }];

	expect(runOne(ruAspect, notes, { aspect: realDictionary }).notices).toEqual([
		'note "ru:бухать:general": the dictionary has the partner "бухну́ть"; consider adding it. A -нуть verb may name a single action ("крикнуть" for "кричать"); then it is not a pair, so leave partner out.',
	]);
});

it("suggests omitting a partner that real data lists only as rare", () => {
	const notes = [
		{
			noteId: "ru:помнить:general",
			fields: { Word: "по́мнить", Kind: "slov", Aspect: "impf", Partner: "упо́мнить" },
		},
	];

	const result = runOne(ruAspect, notes, { aspect: realDictionary });

	expect(result.reviewWarnings).toEqual([]);
	expect(result.notices).toEqual([
		'note "ru:помнить:general": partner "упо́мнить": the dictionary lists only rare partners; consider omitting partner.',
	]);
});

it.each(["врать", "скрыть", "ржать"])(
	"lists no stray stress mark or self-partner for the one-syllable verb %s",
	(key) => {
		const entries = realDictionary.entriesFor(key);

		expect(entries.length).toBeGreaterThan(0);
		for (const entry of entries) {
			expect(entry.stressed).toBe(key);
			expect([...entry.partners, ...entry.rarePartners].map(fold)).not.toContain(key);
		}
	},
);

it("accepts a specific aspect with a notice when real data lists a biaspectual verb", () => {
	const notes = [
		{
			noteId: "ru:использовать:general",
			fields: { Word: "испо́льзовать", Kind: "slov", Aspect: "impf" },
		},
	];

	const result = runOne(ruAspect, notes, { aspect: realDictionary });

	expect(result.errors).toEqual([]);
	expect(result.notices).toEqual([
		'note "ru:использовать:general": the dictionary lists "испо́льзовать" as biaspectual (both); "impf" is accepted.',
	]);
});

it("preserves ё when normalizing dictionary keys", () => {
	const word = "Ё́ЖИТЬСЯ".normalize("NFD");
	const dictionary = new AspectDictionary(`${ASPECT_HEADER}\nёжиться\tёжиться\timpf\t\twikt\n`);

	const entries = dictionary.entriesFor(fold(word));

	expect(entries).toEqual([
		{
			key: "ёжиться",
			stressed: "ёжиться",
			aspect: "impf",
			partners: [],
			rarePartners: [],
			sources: "wikt",
		},
	]);
});

it.each([
	`wrong\n`,
	`${ASPECT_HEADER}\nделать\tде́лать\tunknown\t\twikt\n`,
	`${ASPECT_HEADER}\nсделать\tсде́лать\tpf\t\twikt\nделать\tде́лать\timpf\t\twikt\n`,
])("rejects corrupt dictionary content before it can approve an aspect", (text) => {
	const construct = () => new AspectDictionary(text);

	expect(construct).toThrow(/(header|row)/);
});
