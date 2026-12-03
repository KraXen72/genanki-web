import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { remember, type Sentence } from '../src/reader/session';
import { removeStress, transliterate } from '../src/reader/text';

describe('reader text', () => {
  it('removes stress marks without touching ё', () => {
    expect(removeStress('Её нет до́ма, все ушли́.')).toBe('Её нет дома, все ушли.');
  });

  it('transliterates in Slovak-friendly scientific style with stress marks', () => {
    expect(transliterate('Хорошо́, её нет.')).toBe('Chorošó, ejo net.'.normalize('NFC'));
    expect(transliterate('Пришёл с рабо́ты.')).toBe('Prišjol s rabóty.');
    expect(transliterate('Щу́ка в ручье́.')).toBe('Ščúka v ručʹé.');
  });
});

describe('reader recent list', () => {
  it('keeps the recent list bounded and moves repeats to the end', () => {
    expect(remember([1, 2, 3], 2, 3)).toEqual([1, 3, 2]);
    expect(remember([1, 2, 3], 4, 3)).toEqual([2, 3, 4]);
    expect(remember([], 9, 3)).toEqual([9]);
    expect(remember([1, 2, 3], 1, 1)).toEqual([1]);
  });
});

describe('reader data', () => {
  const directory = new URL('../src/reader/data/', import.meta.url);
  const buckets = JSON.parse(readFileSync(new URL('buckets.json', directory), 'utf8')) as {
    bucket: number;
    minRank: number;
    maxRank: number;
    sentences: number;
  }[];

  it('lists contiguous, ascending buckets that all have a file', () => {
    expect(buckets.length).toBeGreaterThan(3);
    expect(buckets[0].minRank).toBe(1);
    buckets.forEach((bucket, index) => {
      expect(bucket.bucket).toBe(index + 1);
      expect(bucket.maxRank).toBeGreaterThanOrEqual(bucket.minRank);
      if (index > 0) expect(bucket.minRank).toBe(buckets[index - 1].maxRank + 1);
    });
    const files = readdirSync(directory).filter((name) => /^bucket-\d+\.json$/.test(name));
    expect(files.length).toBe(buckets.length);
  });

  it('stores well-formed sentences whose rarest word fits their bucket', () => {
    const ids = new Set<number>();
    for (const bucket of buckets) {
      const file = new URL(`bucket-${bucket.bucket}.json`, directory);
      const rows = JSON.parse(readFileSync(file, 'utf8')) as Sentence[];
      expect(rows.length).toBe(bucket.sentences);
      expect(rows.length).toBeGreaterThan(1000);
      for (const [id, russian, english, flags, ranks] of rows) {
        expect(ids.has(id)).toBe(false);
        ids.add(id);
        expect(russian).toMatch(/[а-яё]/i);
        expect(english.length).toBeGreaterThan(0);
        expect(flags & ~3).toBe(0);
        expect(ranks.length).toBeGreaterThan(0);
        expect(ranks.every((rank) => Number.isInteger(rank) && rank >= 1)).toBe(true);
        expect([...ranks].sort((a, b) => b - a)).toEqual(ranks);
        expect(ranks[0]).toBeGreaterThanOrEqual(bucket.minRank);
        expect(ranks[0]).toBeLessThanOrEqual(bucket.maxRank);
      }
    }
  });
});

describe('reader swipes', () => {
  it('recognises clear swipes and ignores short or diagonal ones', async () => {
    const { classifySwipe } = await import('../src/reader/swipe');
    expect(classifySwipe(0, -80)).toBe('up');
    expect(classifySwipe(-90, 10)).toBe('left');
    expect(classifySwipe(90, -20)).toBe('right');
    expect(classifySwipe(0, 80)).toBeUndefined();
    expect(classifySwipe(30, -20)).toBeUndefined();
    expect(classifySwipe(70, -70)).toBeUndefined();
  });
});
