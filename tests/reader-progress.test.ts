import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BAND, comprehension } from "../src/reader/model";
import { FRESH_TARGET, SentencePool } from "../src/reader/pool";
import {
	AGAIN_AFTER_DAYS,
	Progress,
	dayNumber,
	isAvailable,
	parseIds,
	parseLater,
	parseWords,
	serializeIds,
	serializeLater,
	serializeWords,
} from "../src/reader/progress";
import type { Sentence, Word } from "../src/reader/session";
import { MemoryStorage } from "./helpers/memory-storage";
import { linesWithTokens, menuPosition, segments, tokenCount } from "../src/reader/tokens";

describe("stored sentence history", () => {
	it("round-trips ids, sorted, and drops malformed entries", () => {
		const ids = new Set(["t12", "s9zz", "wabc"]);
		expect(serializeIds(ids)).toBe("s9zz,t12,wabc");
		expect(parseIds(serializeIds(ids))).toEqual(ids);
		expect(parseIds("t1,,x9,T2,s-1,w0")).toEqual(new Set(["t1", "w0"]));
		expect(parseIds(null)).toEqual(new Set());
	});

	it("round-trips the come-back-later list and drops malformed entries", () => {
		const later = new Map([
			["t5", 20_000],
			["s1", 20_001],
		]);
		expect(serializeLater(later)).toBe("s1:20001,t5:20000");
		expect(parseLater(serializeLater(later))).toEqual(later);
		expect(parseLater("t1:x,t2,t3:5,:4,s9:-1")).toEqual(new Map([["t3", 5]]));
		expect(parseLater(null)).toEqual(new Map());
	});

	it("round-trips word statistics, rounding offsets and repairing damage", () => {
		const words = new Map([
			["дом", { offset: 0.12345, seen: 3 }],
			["кот", { offset: -2, seen: 1 }],
		]);
		const parsed = parseWords(serializeWords(words));
		expect(parsed.get("дом")).toEqual({ offset: 0.123, seen: 3 });
		expect(parsed.get("кот")).toEqual({ offset: -2, seen: 1 });
		expect(parseWords('{"a":[99,2],"b":"x","c":[1,0],"d":[null,4]}')).toEqual(
			new Map([
				["a", { offset: 6, seen: 2 }],
				["d", { offset: 0, seen: 4 }],
			]),
		);
		for (const damaged of ["not json", "[]", "null", "7", null]) {
			expect(parseWords(damaged)).toEqual(new Map());
		}
	});

	it("never shows Good sentences again and shows Again ones after three days", () => {
		const understood = new Set(["t1"]);
		const later = new Map([["t2", 100]]);
		expect(isAvailable("t1", understood, later, 9999)).toBe(false);
		expect(isAvailable("t2", understood, later, 100)).toBe(false);
		expect(isAvailable("t2", understood, later, 100 + AGAIN_AFTER_DAYS - 1)).toBe(false);
		expect(isAvailable("t2", understood, later, 100 + AGAIN_AFTER_DAYS)).toBe(true);
		expect(isAvailable("t3", understood, later, 0)).toBe(true);
	});

	it("counts local calendar days, so the day changes at local midnight", () => {
		vi.stubEnv("TZ", "UTC");
		expect(dayNumber(0)).toBe(0);
		expect(dayNumber(86_400_000 - 1)).toBe(0);
		expect(dayNumber(86_400_000)).toBe(1);

		// Moscow is UTC+3: 22:30 UTC is already 01:30 on the next local day
		vi.stubEnv("TZ", "Europe/Moscow");
		const lateEvening = dayNumber(Date.parse("2026-12-08T20:00:00Z"));
		const afterMidnight = dayNumber(Date.parse("2026-12-08T22:30:00Z"));
		const nextNoon = dayNumber(Date.parse("2026-12-09T09:00:00Z"));
		expect(afterMidnight).toBe(lateEvening + 1);
		expect(afterMidnight).toBe(nextNoon);
		vi.unstubAllEnvs();
	});
});

describe("progress in browser storage", () => {
	let storage: MemoryStorage;
	beforeEach(() => {
		storage = new MemoryStorage();
		(globalThis as { localStorage?: unknown }).localStorage = storage;
	});
	afterEach(() => {
		delete (globalThis as { localStorage?: unknown }).localStorage;
	});

	it("records answers, persists them, and restores them for undo", () => {
		const progress = new Progress();
		const before = progress.record("t1", "good", 50);
		expect(before).toEqual({ understood: false, later: undefined });
		progress.record("t2", "again", 50);
		progress.record("t3", "hard", 51);

		const reloaded = new Progress();
		expect(reloaded.available("t1", 60)).toBe(false);
		expect(reloaded.available("t2", 52)).toBe(false);
		expect(reloaded.available("t2", 53)).toBe(true);
		expect(reloaded.recordOf("t3")).toEqual({ understood: false, later: 51 });

		// a Good after an earlier Again clears the come-back date
		const again = reloaded.record("t2", "good", 54);
		expect(again).toEqual({ understood: false, later: 50 });
		reloaded.restore("t2", again);
		expect(reloaded.recordOf("t2")).toEqual({ understood: false, later: 50 });
		reloaded.restore("t1", { understood: false });
		expect(new Progress().available("t1", 60)).toBe(true);
	});

	it("moves a sentence from understood to later when it is answered Again after Good", () => {
		const progress = new Progress();
		progress.record("t1", "good", 50);
		progress.record("t1", "again", 50);

		expect(progress.recordOf("t1")).toEqual({ understood: false, later: 50 });
		expect(new Progress().available("t1", 50 + AGAIN_AFTER_DAYS)).toBe(true);
	});

	it("persists word statistics and forgets words reset to unseen", () => {
		const progress = new Progress();
		progress.setWords([
			["дом", { offset: 1, seen: 2 }],
			["кот", { offset: -1, seen: 1 }],
		]);
		expect(new Progress().word("дом")).toEqual({ offset: 1, seen: 2 });
		progress.setWords([["кот", { offset: 0, seen: 0 }]]);
		expect(new Progress().word("кот")).toEqual({ offset: 0, seen: 0 });
		expect(new Progress().words.has("кот")).toBe(false);
	});

	it("keeps working in memory when storage is full or missing", () => {
		storage.failWrites = true;
		const progress = new Progress();
		expect(() => progress.record("t1", "good", 1)).not.toThrow();
		expect(progress.available("t1", 2)).toBe(false);
		delete (globalThis as { localStorage?: unknown }).localStorage;
		expect(() => new Progress()).not.toThrow();
	});

	it("stays small: a year of reading fits in a few hundred kilobytes", () => {
		const progress = new Progress();
		for (let i = 0; i < 20_000; i++) progress.understood.add(`s${(i * 7919).toString(36)}x9q2`);
		progress.record("t1", "good", 1);
		expect(storage.getItem("genanki-web:reader:understood")!.length).toBeLessThan(250_000);
	});
});

describe("sentence tokens", () => {
	it("splits text into words and the text between them, keeping every character", () => {
		const text = "Ну, кто-то при́шёл — э́то я!";
		const parts = segments(text);
		expect(parts.map((part) => part.text).join("")).toBe(text);
		expect(parts.filter((part) => part.token >= 0).map((part) => part.text)).toEqual([
			"Ну",
			"кто-то",
			"при́шёл",
			"э́то",
			"я",
		]);
		expect(parts.filter((part) => part.token >= 0).map((part) => part.token)).toEqual([0, 1, 2, 3, 4]);
		expect(tokenCount(text)).toBe(5);
		expect(segments("")).toEqual([]);
		expect(segments("?!")).toEqual([{ text: "?!", token: -1 }]);
	});

	it("numbers tokens across lines of one sentence", () => {
		const entries = linesWithTokens("Привет, мир. Как дела? Хорошо!");
		expect(entries.map((entry) => entry.line)).toEqual(["Привет, мир.", "Как дела?", "Хорошо!"]);
		expect(entries.map((entry) => entry.first)).toEqual([0, 2, 4]);
		expect(segments(entries[1].line, entries[1].first).filter((p) => p.token >= 0)[1].token).toBe(3);
	});
});

describe("word menu position", () => {
	const viewport = { width: 390, height: 800 };
	const menu = { width: 132, height: 44 };

	it("opens under the word, starting at its left edge", () => {
		expect(menuPosition({ left: 40, top: 100, bottom: 130 }, menu, viewport)).toEqual({
			left: 40,
			top: 134,
		});
	});

	it("moves left just enough to stay on screen, and never past the left margin", () => {
		expect(menuPosition({ left: 330, top: 100, bottom: 130 }, menu, viewport).left).toBe(250);
		expect(menuPosition({ left: -20, top: 100, bottom: 130 }, menu, viewport).left).toBe(8);
		// a viewport narrower than the menu pins it to the margin
		expect(menuPosition({ left: 50, top: 0, bottom: 20 }, menu, { width: 100, height: 800 }).left).toBe(8);
	});

	it("flips above the word near the bottom, unless there is no room above either", () => {
		expect(menuPosition({ left: 10, top: 760, bottom: 790 }, menu, viewport).top).toBe(712);
		expect(menuPosition({ left: 10, top: 20, bottom: 50 }, menu, { width: 390, height: 60 }).top).toBe(54);
	});
});

describe("sentence pool loading", () => {
	// words: index = rank − 1, so a sentence's word entries are its ranks minus one
	const words: Word[] = Array.from({ length: 20_000 }, (_, i) => [`w${i}`, i + 1]);
	const sentence = (id: string, ranks: number[]): Sentence => [id, "А б.", "A b.", 0, ranks.map((rank) => rank - 1)];
	const buckets = [
		{ bucket: 1, minRank: 1, maxRank: 500, shards: [{ file: "b1-1" }, { file: "b1-2" }] },
		{ bucket: 2, minRank: 501, maxRank: 2000, shards: [{ file: "b2-1" }, { file: "b2-2" }] },
		{ bucket: 3, minRank: 2001, maxRank: 20_000, shards: [{ file: "b3-1" }] },
	];
	// every shard holds 200 identical-difficulty sentences in the target band for ~2,000 words
	const shardSentences = (file: string) => Array.from({ length: 200 }, (_, i) => sentence(`${file}-${i}`, [300, 20]));

	it("loads one shard per useful bucket first, and more only while fresh sentences are short", async () => {
		const loaded: string[] = [];
		const pool = new SentencePool(buckets, words, async (file) => {
			loaded.push(file);
			return shardSentences(file);
		});
		const theta = Math.log(1000);
		expect(comprehension(theta, [300, 20])).toBeGreaterThan(BAND[0]);
		await pool.ensure(theta, () => true);
		// buckets 1 and 2 are useful for 1,000 words; one shard each gives 400 ≥ FRESH_TARGET
		expect(FRESH_TARGET).toBeLessThanOrEqual(400);
		expect(loaded.sort()).toEqual(["b1-1", "b2-1"]);
		await pool.ensure(theta, (item) => !item[0].startsWith("b1-1"));
		expect(loaded.sort()).toEqual(["b1-1", "b1-2", "b2-1", "b2-2"]);
		// with nothing usable it stops once every useful shard is loaded
		await pool.ensure(theta, () => false);
		expect(loaded).toHaveLength(4);
		expect(pool.loadedShards(3)).toBe(0);
	});

	it("caches ranks and lemmas per sentence and maps unknown indices safely", () => {
		const pool = new SentencePool(buckets, words, async () => []);
		const item = sentence("x", [40, 7, 40]);
		expect(pool.ranks(item)).toEqual([40, 7]);
		expect(pool.ranks(item)).toBe(pool.ranks(item));
		expect(pool.lemmas(item)).toEqual(["w39", "w6"]);
		const broken: Sentence = ["y", "", "", 0, [999_999, -1]];
		expect(pool.ranks(broken)).toEqual([1]);
		expect(pool.lemmas(broken)).toEqual([""]);
	});

	it("retries after a failed shard download instead of giving up", async () => {
		let fail = true;
		const pool = new SentencePool(buckets.slice(0, 1), words, async (file) => {
			if (fail) throw new Error("offline");
			return shardSentences(file);
		});
		await expect(pool.ensure(Math.log(1000), () => true)).rejects.toThrow("offline");
		fail = false;
		await pool.ensure(Math.log(1000), () => true);
		expect(pool.loadedShards(1)).toBeGreaterThan(0);
	});
});
