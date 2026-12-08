import { describe, expect, it } from "vitest";
import { frontCode } from "../scripts/lib/front-code.mjs";
import { FrontCodedList } from "../src/validators/front-coded";
import { StressDictionary } from "../src/validators/ru-stress/dictionary";

/** Deterministic pseudo-random words, so the torture test is the same on every run. */
function seededWords(count: number, seed: number): string[] {
	const letters = "абвгдеёжзийклмнопрстуфхцчшщъыьэюя";
	let state = seed;
	const next = () => {
		state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
		return state;
	};
	return Array.from({ length: count }, () => {
		const length = 1 + (next() % 12);
		return Array.from({ length }, () => letters[next() % letters.length]).join("");
	});
}

describe("FrontCodedList", () => {
	it("stores each line as its shared prefix length plus the rest", () => {
		expect(frontCode(["кни́га", "за́мок", "замо́к"])).toBe("0за́мок\n2мо́к\n0кни́га\n");
	});

	it("finds every key with its payload, and nothing between them", () => {
		const list = new FrontCodedList(frontCode(["абв\tN", "абвг", "абвгд\tVI", "яблоко\tNn"]));

		const found = ["абв", "абвг", "абвгд", "яблоко"].map((key) => list.get(key));
		const missing = ["", "аб", "абвгде", "абвв", "яблок", "яблоки"].map((key) => list.has(key));

		expect(found).toEqual(["N", "", "VI", "Nn"]);
		expect(missing).toEqual(Array(6).fill(false));
	});

	it("finds keys across many blocks, including long shared prefixes", () => {
		const words = [...new Set(seededWords(5_000, 42))];
		const longWords = Array.from({ length: 100 }, (_, index) => `${"о".repeat(40)}${index}`);
		const keys = [...words, ...longWords];
		const list = new FrontCodedList(frontCode(keys.map((key) => `${key}\t${key.length}`)));

		const wrong = keys.filter((key) => list.get(key) !== String(key.length));
		const absent = seededWords(2_000, 7).filter((word) => !words.includes(word));

		expect(wrong).toEqual([]);
		expect(absent.filter((word) => list.has(word))).toEqual([]);
	});

	it("keeps an empty list usable", () => {
		expect(new FrontCodedList(frontCode([])).has("слово")).toBe(false);
	});

	it.each([
		["a later line sorting first", "0за́мок\n2мо́к\n0а́ист\n", 3],
		["a repeated line", "0слово\n5\n", 2],
		["a line claiming more shared letters than exist", "0да\n3нет\n", 2],
	])("refuses %s, which binary search would silently miss", (_case, text, line) => {
		expect(() => new FrontCodedList(text)).toThrow(`Front-coded list is not sorted at line ${line}.`);
	});

	it("refuses a list without a final line break", () => {
		expect(() => new FrontCodedList("0слово")).toThrow("line 1 has no line break");
	});

	it("refuses to write an empty line, which the reader cannot load", () => {
		expect(() => frontCode(["", "слово"])).toThrow("cannot hold an empty line");
	});
});

describe("StressDictionary", () => {
	it("returns every listed stress of a homograph", () => {
		const dictionary = new StressDictionary(frontCode(["за́мок", "замо́к", "кни́га"]));

		expect(dictionary.stressesOf("замок")).toEqual(["за́мок", "замо́к"]);
		expect(dictionary.stressesOf("книга")).toEqual(["кни́га"]);
		expect(dictionary.stressesOf("блабла")).toEqual([]);
	});
});
