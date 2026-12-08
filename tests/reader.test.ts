import { readFileSync, readdirSync } from 'node:fs';
import { decompress } from 'fzstd';
import { describe, expect, it } from 'vitest';
import type {
  Sentence,
  Word,
} from '../src/reader/session';
import {
  WORD,
  sentenceRanks,
  sentenceWords,
  sourceOf,
  tatoebaId,
} from '../src/reader/session';
import { removeStress, transliterate } from '../src/reader/text';

describe('reader text', () => {
  it('removes stress marks without touching ё', () => {
    expect(removeStress('Её нет до́ма, все ушли́.')).toBe('Её нет дома, все ушли.');
  });

  it('transliterates in Slovak-friendly scientific style without stress marks', () => {
    expect(transliterate('Хорошо́, её нет.')).toBe('Chorošo, ejo net.');
    expect(transliterate('Пришёл с рабо́ты.')).toBe('Prišjol s raboty.');
    expect(transliterate('Щу́ка в ручье́, мой.')).toBe('Ščuka v ručʹe, moj.');
    expect(transliterate('Э́то')).toBe('Èto');
  });
});

describe('reader sentences', () => {
  const sentence: Sentence = [
    't123',
    'Я зна́ю, что Ма́ша зна́ет.',
    'I know that Masha knows.',
    1,
    [0, 1, 2, -1, 1],
  ];
  const words: Word[] = [
    ['я', 7],
    ['знать', 50],
    ['что', 9],
  ];

  it('lists distinct words in order and maps them to ranks', () => {
    expect(sentenceWords(sentence)).toEqual([0, 1, 2]);
    expect(sentenceRanks(sentence, words)).toEqual([7, 50, 9]);
    // unknown indices count as the most common word rather than breaking the model
    expect(sentenceRanks(['t1', 'Да.', 'Yes.', 0, [5]], words)).toEqual([1]);
    expect(sentenceWords(['t1', 'Том!', 'Tom!', 0, [-1]])).toEqual([]);
  });

  it('reads the source and Tatoeba number from the id', () => {
    expect(sourceOf(sentence)).toBe('t');
    expect(tatoebaId(sentence)).toBe(123);
    expect(sourceOf(['s1x9', '', '', 0, []])).toBe('s');
    expect(tatoebaId(['s1x9', '', '', 0, []])).toBeUndefined();
    expect(sourceOf(['wzz', '', '', 0, []])).toBe('w');
    expect(tatoebaId(['tabc', '', '', 0, []])).toBeUndefined();
  });
});

// the full pool is about 200,000 sentences; checking each one takes several seconds on CI
describe('reader data', { timeout: 60_000 }, () => {
  const directory = new URL('../src/reader/data/', import.meta.url);
  const unpack = <T>(file: string) =>
    JSON.parse(new TextDecoder().decode(decompress(readFileSync(new URL(file, directory))))) as T;
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', directory), 'utf8')) as {
    words: number;
    buckets: {
      bucket: number;
      minRank: number;
      maxRank: number;
      sentences: number;
      shards: { file: string; sentences: number }[];
    }[];
    sources: Record<string, number>;
  };
  const words = unpack<Word[]>('words.json.zst');

  it('lists contiguous buckets whose shard files all exist, and nothing else', () => {
    expect(manifest.buckets.length).toBeGreaterThan(3);
    expect(manifest.buckets[0].minRank).toBe(1);
    const files = new Set(readdirSync(directory).filter((name) => name.endsWith('.json.zst')));
    const listed = new Set(['words.json.zst']);
    manifest.buckets.forEach((bucket, index) => {
      expect(bucket.bucket).toBe(index + 1);
      if (index > 0) expect(bucket.minRank).toBe(manifest.buckets[index - 1].maxRank + 1);
      expect(bucket.shards.reduce((sum, shard) => sum + shard.sentences, 0)).toBe(bucket.sentences);
      for (const shard of bucket.shards) listed.add(shard.file);
    });
    expect([...files].sort()).toEqual([...listed].sort());
    expect(words.length).toBe(manifest.words);
  });

  it('has a word table sorted by rank with unique lemmas', () => {
    const lemmas = new Set<string>();
    words.forEach(([lemma, rank], index) => {
      expect(lemma).toMatch(/^[а-я-]+$/);
      expect(lemmas.has(lemma)).toBe(false);
      lemmas.add(lemma);
      expect(Number.isInteger(rank) && rank >= 1).toBe(true);
      if (index > 0) expect(rank).toBeGreaterThanOrEqual(words[index - 1][1]);
    });
  });

  it('stores well-formed sentences whose words line up with their tokens', () => {
    const ids = new Set<string>();
    const sources: Record<string, number> = {};
    for (const bucket of manifest.buckets) {
      for (const shard of bucket.shards) {
        const rows = unpack<Sentence[]>(shard.file);
        expect(rows.length).toBe(shard.sentences);
        for (const row of rows) {
          const [id, russian, english, flags, entries] = row;
          expect(id).toMatch(/^(t\d+|[sw][0-9a-z]+)$/);
          expect(ids.has(id)).toBe(false);
          ids.add(id);
          sources[id[0]] = (sources[id[0]] ?? 0) + 1;
          expect(russian).toMatch(/[а-яё]/i);
          expect(english.trim().length).toBeGreaterThan(0);
          expect(flags & ~7).toBe(0);
          if (flags & 4) expect(id[0]).toBe('w');
          if (flags & 1) expect(id[0]).toBe('t');
          expect(entries.length).toBe(russian.match(WORD)?.length ?? 0);
          expect(
            entries.every((entry) => entry === -1 || (entry >= 0 && entry < words.length)),
          ).toBe(true);
          const ranks = sentenceRanks(row, words);
          expect(ranks.length).toBeGreaterThan(0);
          expect(Math.max(...ranks)).toBeGreaterThanOrEqual(bucket.minRank);
          expect(Math.max(...ranks)).toBeLessThanOrEqual(bucket.maxRank);
        }
      }
    }
    expect(sources).toEqual(manifest.sources);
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
