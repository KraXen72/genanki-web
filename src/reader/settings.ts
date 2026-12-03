import { createSignal } from 'solid-js';
import { DEFAULT_LEVEL, RECENT_LIMIT, clampScore, scoreForLevel } from './session';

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

const savedScore = read<unknown>('level');
/** False on a device that never chose a level, which opens the settings on the first visit. */
export const hadSavedLevel = typeof savedScore === 'number' && Number.isFinite(savedScore);

const [score, setScoreSignal] = createSignal(
  hadSavedLevel ? clampScore(savedScore as number) : scoreForLevel(DEFAULT_LEVEL),
);
const [settings, setSettingsSignal] = createSignal<ReaderSettings>({
  ...DEFAULT_SETTINGS,
  ...read<Partial<ReaderSettings>>('settings'),
});

export { score, settings };

export function setScore(value: number): void {
  const next = clampScore(value);
  setScoreSignal(next);
  write('level', next);
}

export function resetLevel(): void {
  setScore(scoreForLevel(DEFAULT_LEVEL));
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

export function readRecent(): number[] {
  const recent = read<number[]>('recent');
  return Array.isArray(recent) ? recent.slice(-RECENT_LIMIT) : [];
}

export function writeRecent(recent: number[]): void {
  write('recent', recent);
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
