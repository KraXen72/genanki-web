import { createSignal } from 'solid-js';
import type { LearnerState } from './model';
import { initialState, migrateLevelScore, normalizeState, } from './model';
import type { Source } from './session';

const PREFIX = 'genanki-web:reader:';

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

export const DEFAULT_SETTINGS: ReaderSettings = {
  autoplay: true,
  transliteration: true,
  nativeAudio: true,
  speechRate: 0.9,
  textSize: 26,
  latinSize: 17,
  sources: { t: true, s: true, w: true },
};

function read<T>(key: string): T | undefined {
  try {
    const value = localStorage.getItem(PREFIX + key);
    return value === null ? undefined : (JSON.parse(value) as T);
  } catch {
    return undefined;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // reading still works for this visit when browser storage is unavailable
  }
}

function remove(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    // nothing to clear when browser storage is unavailable
  }
}

const savedModel = read<unknown>('model');
// the 1–7 level score from before the comprehension model becomes a starting estimate
const migrated = savedModel === undefined ? migrateLevelScore(read<unknown>('level')) : undefined;
/** False on a device with no estimate yet, which opens the settings on the first visit. */
export const hadSavedEstimate = savedModel !== undefined || migrated !== undefined;

const [learner, setLearnerSignal] = createSignal<LearnerState>(
  migrated ?? (savedModel === undefined ? initialState() : normalizeState(savedModel)),
);
/** Bumped when the estimate is set by hand, so the shown sentence can follow it. */
const [estimateVersion, setEstimateVersion] = createSignal(0);
const savedSettings = read<Partial<ReaderSettings>>('settings') ?? {};
const [settings, setSettingsSignal] = createSignal<ReaderSettings>({
  ...DEFAULT_SETTINGS,
  ...savedSettings,
  sources: { ...DEFAULT_SETTINGS.sources, ...savedSettings.sources },
});

export { estimateVersion, learner, settings };

/** Stores the learner state after an answer or an undo. */
export function setLearner(state: LearnerState): void {
  const next = normalizeState(state);
  setLearnerSignal(next);
  write('model', next);
  remove('level');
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
  write('settings', next);
}

export function resetSettings(): void {
  setSettingsSignal({ ...DEFAULT_SETTINGS });
  remove('settings');
}

function today(): string {
  return new Date().toLocaleDateString('sv');
}

/** How many sentences were rated today on this device. */
export function readTodayCount(): number {
  const saved = read<{ day: string; count: number }>('today');
  return saved?.day === today() ? saved.count : 0;
}

export function writeTodayCount(count: number): void {
  write('today', { day: today(), count });
}
