import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	DEFAULT_SETTINGS,
	FONT_SIZE_LIMITS,
	SPEECH_RATE_LIMITS,
	normalizeSettings,
	readTodayCount,
	writeTodayCount,
} from "../src/reader/settings";
import { MemoryStorage } from "./helpers/memory-storage";

describe("stored reader settings", () => {
	it("keeps valid fields and replaces wrongly typed ones with defaults", () => {
		const settings = normalizeSettings({
			autoplay: false,
			transliteration: "yes",
			speechRate: null,
			textSize: 30,
			latinSize: "17",
			sources: { t: false, s: 1 },
		});

		expect(settings).toEqual({
			...DEFAULT_SETTINGS,
			autoplay: false,
			textSize: 30,
			sources: { ...DEFAULT_SETTINGS.sources, t: false },
		});
	});

	it("clamps sizes and voice speed to the ranges the settings offer", () => {
		const settings = normalizeSettings({ textSize: 400, latinSize: 1, speechRate: 9 });

		expect(settings.textSize).toBe(FONT_SIZE_LIMITS.textSize.max);
		expect(settings.latinSize).toBe(FONT_SIZE_LIMITS.latinSize.min);
		expect(settings.speechRate).toBe(SPEECH_RATE_LIMITS.max);
	});

	it("falls back to the defaults for damaged values", () => {
		for (const damaged of [undefined, null, 7, "x", [], { sources: [true] }]) {
			expect(normalizeSettings(damaged)).toEqual(DEFAULT_SETTINGS);
		}
	});
});

describe("daily count", () => {
	let storage: MemoryStorage;
	beforeEach(() => {
		storage = new MemoryStorage();
		(globalThis as { localStorage?: unknown }).localStorage = storage;
	});
	afterEach(() => {
		delete (globalThis as { localStorage?: unknown }).localStorage;
	});

	it("belongs to one local date and starts over on the next", () => {
		writeTodayCount(2, "2026-12-08");

		expect(readTodayCount("2026-12-08")).toBe(2);
		expect(readTodayCount("2026-12-09")).toBe(0);
	});

	it("ignores a stored count that is not a whole non-negative number", () => {
		for (const count of ["5", -1, 1.5, null]) {
			storage.setItem("genanki-web:reader:today", JSON.stringify({ day: "2026-12-08", count }));
			expect(readTodayCount("2026-12-08")).toBe(0);
		}
	});
});
