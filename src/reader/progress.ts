import type { Rating, WordStat } from './model';
import { normalizeWordStat, } from './model';

/**
 * What the reader has read, kept in localStorage under `genanki-web:reader:`:
 * - `understood`: ids of sentences answered Good or Easy, which never come back,
 * - `later`: ids answered Again or Hard with the day they were answered; they come back after
 *   AGAIN_AFTER_DAYS,
 * - `words`: the per-word statistics of the comprehension model, keyed by lemma.
 *
 * Ids are short and stable across data regenerations, and a sorted comma-joined string keeps a
 * year of daily reading (about 20,000 sentences) near 200 KB, far below the storage limit.
 */

const PREFIX = 'genanki-web:reader:';
export const AGAIN_AFTER_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

function read(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(PREFIX + key, value);
  } catch {
    // reading still works for this visit when browser storage is full or unavailable
  }
}

/** Days since the Unix epoch, which is all the precision "come back in three days" needs. */
export function dayNumber(time = Date.now()): number {
  return Math.floor(time / DAY_MS);
}

export function parseIds(value: string | null): Set<string> {
  return new Set((value ?? '').split(',').filter((id) => /^[tsw][0-9a-z]+$/.test(id)));
}

export function serializeIds(ids: Iterable<string>): string {
  return [...ids].sort().join(',');
}

export function parseLater(value: string | null): Map<string, number> {
  const later = new Map<string, number>();
  for (const entry of (value ?? '').split(',')) {
    const [id, day] = entry.split(':');
    if (/^[tsw][0-9a-z]+$/.test(id ?? '') && /^\d+$/.test(day ?? '')) later.set(id, Number(day));
  }
  return later;
}

export function serializeLater(later: Map<string, number>): string {
  return [...later]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, day]) => `${id}:${day}`)
    .join(',');
}

export function parseWords(value: string | null): Map<string, WordStat> {
  const words = new Map<string, WordStat>();
  try {
    const raw = JSON.parse(value ?? '{}') as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return words;
    for (const [lemma, entry] of Object.entries(raw)) {
      if (!Array.isArray(entry)) continue;
      const stat = normalizeWordStat({ offset: entry[0], seen: entry[1] });
      if (stat.seen > 0) words.set(lemma, stat);
    }
  } catch {
    // a damaged entry starts the word statistics over instead of breaking the reader
  }
  return words;
}

export function serializeWords(words: Map<string, WordStat>): string {
  const raw: Record<string, [number, number]> = {};
  for (const [lemma, stat] of words) {
    if (stat.seen > 0) raw[lemma] = [Math.round(stat.offset * 1000) / 1000, stat.seen];
  }
  return JSON.stringify(raw);
}

/** Whether a sentence may be shown: never after Good, and only days after Again. */
export function isAvailable(
  id: string,
  understood: ReadonlySet<string>,
  later: ReadonlyMap<string, number>,
  today: number,
): boolean {
  if (understood.has(id)) return false;
  const answered = later.get(id);
  return answered === undefined || today - answered >= AGAIN_AFTER_DAYS;
}

/** How one sentence was recorded before an answer, so undo can put it back. */
export interface SentenceRecord {
  understood: boolean;
  later?: number;
}

export class Progress {
  understood: Set<string>;
  later: Map<string, number>;
  words: Map<string, WordStat>;

  constructor() {
    this.understood = parseIds(read('understood'));
    this.later = parseLater(read('later'));
    this.words = parseWords(read('words'));
  }

  available(id: string, today = dayNumber()): boolean {
    return isAvailable(id, this.understood, this.later, today);
  }

  record(id: string, rating: Rating, today = dayNumber()): SentenceRecord {
    const before = this.recordOf(id);
    if (rating === 'good' || rating === 'easy') {
      this.understood.add(id);
      this.later.delete(id);
    } else {
      this.later.set(id, today);
    }
    this.saveSentences();
    return before;
  }

  recordOf(id: string): SentenceRecord {
    return { understood: this.understood.has(id), later: this.later.get(id) };
  }

  restore(id: string, record: SentenceRecord): void {
    if (record.understood) this.understood.add(id);
    else this.understood.delete(id);
    if (record.later === undefined) this.later.delete(id);
    else this.later.set(id, record.later);
    this.saveSentences();
  }

  word(lemma: string): WordStat {
    return this.words.get(lemma) ?? { offset: 0, seen: 0 };
  }

  setWords(changes: Iterable<[string, WordStat]>): void {
    for (const [lemma, stat] of changes) {
      if (stat.seen > 0) this.words.set(lemma, stat);
      else this.words.delete(lemma);
    }
    write('words', serializeWords(this.words));
  }

  private saveSentences(): void {
    write('understood', serializeIds(this.understood));
    write('later', serializeLater(this.later));
  }
}
