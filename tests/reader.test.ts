import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MAX_LEVEL,
  MIN_LEVEL,
  levelOf,
  pickSentence,
  rate,
  remember,
  scoreForLevel,
  type Sentence,
} from '../src/reader/session';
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

describe('reader level', () => {
  it('moves up slowly with good answers and down quickly with again', () => {
    let score = scoreForLevel(3);
    for (let i = 0; i < 7; i++) score = rate(score, 'good');
    expect(levelOf(score)).toBe(3);
    score = rate(score, 'good');
    expect(levelOf(score)).toBe(3);
    for (let i = 0; i < 2; i++) score = rate(score, 'good');
    expect(levelOf(score)).toBe(4);
    for (let i = 0; i < 4; i++) score = rate(score, 'again');
    expect(levelOf(score)).toBe(2);
  });

  it('holds the level at about 85% good answers', () => {
    let score = scoreForLevel(4);
    for (let round = 0; round < 50; round++) {
      for (let i = 0; i < 17; i++) score = rate(score, 'good');
      for (let i = 0; i < 3; i++) score = rate(score, 'again');
    }
    expect(levelOf(score)).toBe(4);
  });

  it('stays within the available levels', () => {
    expect(levelOf(rate(scoreForLevel(MIN_LEVEL), 'again'))).toBe(MIN_LEVEL);
    let score = scoreForLevel(MAX_LEVEL);
    for (let i = 0; i < 20; i++) score = rate(score, 'easy');
    expect(levelOf(score)).toBe(MAX_LEVEL);
  });
});

describe('reader picking', () => {
  const sentences: Sentence[] = [1, 2, 3, 4].map((id) => [id, 'Да.', 'Yes.', 0]);

  it('skips recently seen sentences while fresh ones remain', () => {
    const recent = new Set([1, 2, 3]);
    for (let i = 0; i < 20; i++) expect(pickSentence(sentences, recent)?.[0]).toBe(4);
  });

  it('falls back to any sentence once all were seen', () => {
    expect(pickSentence(sentences, new Set([1, 2, 3, 4]))).toBeDefined();
  });

  it('keeps the recent list bounded and moves repeats to the end', () => {
    expect(remember([1, 2, 3], 2, 3)).toEqual([1, 3, 2]);
    expect(remember([1, 2, 3], 4, 3)).toEqual([2, 3, 4]);
  });
});

describe('reader data', () => {
  const directory = new URL('../src/reader/data/', import.meta.url);
  const files = readdirSync(directory).filter((name) => /^level-\d+\.json$/.test(name));

  it('has one file per level', () => {
    expect(files.length).toBe(MAX_LEVEL - MIN_LEVEL + 1);
  });

  it('stores well-formed sentences with unique ids', () => {
    const ids = new Set<number>();
    for (const file of files) {
      const rows = JSON.parse(readFileSync(new URL(file, directory), 'utf8')) as Sentence[];
      expect(rows.length).toBeGreaterThan(1000);
      for (const [id, russian, english, flags] of rows) {
        expect(ids.has(id)).toBe(false);
        ids.add(id);
        expect(russian).toMatch(/[а-яё]/i);
        expect(english.length).toBeGreaterThan(0);
        expect(flags & ~3).toBe(0);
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
