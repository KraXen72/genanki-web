import { createSignal } from "solid-js";
import type { LearnerState } from "./model";
import { initialState, migrateLevelScore, normalizeState } from "./model";
import type { Source } from "./session";
import { readJson, remove, writeJson } from "./storage";

export interface ReaderSettings {
	autoplay: boolean;
	transliteration: boolean;
	nativeAudio: boolean;
	speechRate: number;
	/** Russian sentence size in CSS pixels. */
	textSize: number;
	/** Transliteration and translation size in CSS pixels. */
	latinSize: number;
	/** Which sentence sources to read from. */
	sources: Record<Source, boolean>;
}

export const FONT_SIZE_LIMITS = {
	textSize: { min: 14, max: 48 },
	latinSize: { min: 11, max: 32 },
} as const;

export const SPEECH_RATE_LIMITS = { min: 0.5, max: 1.2 } as const;

export const DEFAULT_SETTINGS: ReaderSettings = {
	autoplay: true,
	transliteration: true,
	nativeAudio: true,
	speechRate: 0.9,
	textSize: 26,
	latinSize: 17,
	sources: { t: true, s: true, w: true },
};

const savedModel = readJson("model");
// the 1–7 level score from before the comprehension model becomes a starting estimate
const migrated = savedModel === undefined ? migrateLevelScore(readJson("level")) : undefined;
/** False on a device with no estimate yet, which opens the settings on the first visit. */
export const hadSavedEstimate = savedModel !== undefined || migrated !== undefined;

const [learner, setLearnerSignal] = createSignal<LearnerState>(
	migrated ?? (savedModel === undefined ? initialState() : normalizeState(savedModel)),
);
/** Bumped when the estimate is set by hand, so the shown sentence can follow it. */
const [estimateVersion, setEstimateVersion] = createSignal(0);
const [settings, setSettingsSignal] = createSignal<ReaderSettings>(normalizeSettings(readJson("settings")));

export { estimateVersion, learner, settings };

/** Stores the learner state after an answer or an undo. */
export function setLearner(state: LearnerState): void {
	const next = normalizeState(state);
	setLearnerSignal(next);
	writeJson("model", next);
	remove("level");
}

/** Sets the estimate by hand: a chosen vocabulary size, recalibrating from scratch. */
export function setVocabulary(vocabulary?: number): void {
	setLearner(initialState(vocabulary));
	setEstimateVersion(estimateVersion() + 1);
}

/** Saves the shown estimate, e.g. when the first-visit settings close without a choice. */
export function keepEstimate(): void {
	setLearner(learner());
}

export function updateSettings(change: Partial<ReaderSettings>): void {
	const next = { ...settings(), ...change };
	setSettingsSignal(next);
	writeJson("settings", next);
}

export function resetSettings(): void {
	setSettingsSignal({ ...DEFAULT_SETTINGS });
	remove("settings");
}

/** Stored settings with every missing or wrongly typed field replaced by its default. */
export function normalizeSettings(value: unknown): ReaderSettings {
	const saved = isRecord(value) ? value : {};
	const savedSources = isRecord(saved.sources) ? saved.sources : {};
	const flag = (stored: unknown, fallback: boolean) => (typeof stored === "boolean" ? stored : fallback);
	const fontSize = (key: keyof typeof FONT_SIZE_LIMITS) => {
		const stored = saved[key];
		const { min, max } = FONT_SIZE_LIMITS[key];
		if (typeof stored !== "number" || !Number.isFinite(stored)) return DEFAULT_SETTINGS[key];
		return Math.min(max, Math.max(min, Math.round(stored)));
	};
	const speechRate = saved.speechRate;
	const validSpeechRate = typeof speechRate === "number" && Number.isFinite(speechRate);

	return {
		autoplay: flag(saved.autoplay, DEFAULT_SETTINGS.autoplay),
		transliteration: flag(saved.transliteration, DEFAULT_SETTINGS.transliteration),
		nativeAudio: flag(saved.nativeAudio, DEFAULT_SETTINGS.nativeAudio),
		speechRate: validSpeechRate
			? Math.min(SPEECH_RATE_LIMITS.max, Math.max(SPEECH_RATE_LIMITS.min, speechRate))
			: DEFAULT_SETTINGS.speechRate,
		textSize: fontSize("textSize"),
		latinSize: fontSize("latinSize"),
		sources: {
			t: flag(savedSources.t, DEFAULT_SETTINGS.sources.t),
			s: flag(savedSources.s, DEFAULT_SETTINGS.sources.s),
			w: flag(savedSources.w, DEFAULT_SETTINGS.sources.w),
		},
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The local calendar date, e.g. "2026-12-08", which the daily count belongs to. */
export function currentDay(): string {
	return new Date().toLocaleDateString("sv");
}

/** How many sentences were rated on a day on this device; today by default. */
export function readTodayCount(day = currentDay()): number {
	const saved = readJson("today");
	if (!isRecord(saved) || saved.day !== day) return 0;
	const count = saved.count;
	return Number.isInteger(count) && (count as number) >= 0 ? (count as number) : 0;
}

export function writeTodayCount(count: number, day = currentDay()): void {
	writeJson("today", { day, count });
}
