import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stringify } from 'smol-toml';
import type { Compilation } from '../src/core/compiler';
import { compileBatch, } from '../src/core/compiler';
import { normalizeText } from '../src/core/normalize';
import { bundledPacks } from '../src/core/packs';
import { schemaExample } from '../src/core/prompt';

const packs = bundledPacks();
const russian = packs.find((pack) => pack.manifest.key === 'russian-vocabulary')!;
const VETTED_NOTES = new URL('./fixtures/private/vetted-notes.json', import.meta.url);

const ACUTE = '\u0301';
const ZERO_WIDTH_SPACE = '\u200B';
const SOFT_HYPHEN = '\u00AD';
const NO_BREAK_SPACE = '\u00A0';
const FAMILY_EMOJI = '👨\u200D👩\u200D👧';

interface ExampleNote {
  id: string;
  word: string;
  meanings: Record<string, string>[];
}

/** The Russian schema example with its first meaning changed. */
function batchWithMeaning(meaning: Record<string, string>, id?: string) {
  // the example validates against the Russian schema, which guarantees this shape
  const document = schemaExample(russian) as { notes: ExampleNote[] };
  if (id) document.notes[0].id = id;
  Object.assign(document.notes[0].meanings[0], meaning);
  return document;
}

function fieldValue(result: Compilation, name: string): string {
  const index = result.payload.model.fields.indexOf(name);
  return result.payload.notes[0].fields[index];
}

describe('normalizeText', () => {
  it('composes a decomposed stress mark and letters such as й', () => {
    const decomposed = `и\u0306 са${ACUTE}м`.normalize('NFD');

    expect(normalizeText(decomposed)).toBe(`й са${ACUTE}м`.normalize('NFC'));
  });

  it('removes invisible characters but keeps the joiners inside emoji', () => {
    const text = `za${SOFT_HYPHEN}bud${ZERO_WIDTH_SPACE}ni\uFEFF\u2060 ${FAMILY_EMOJI}`;

    expect(normalizeText(text)).toBe(`zabudni ${FAMILY_EMOJI}`);
  });

  it('collapses and trims ASCII spaces but leaves newlines and non-breaking spaces', () => {
    const text = `  - Ты где?  \n-  Дома${NO_BREAK_SPACE}${NO_BREAK_SPACE}сижу.  `;

    expect(normalizeText(text)).toBe(`- Ты где? \n- Дома${NO_BREAK_SPACE}${NO_BREAK_SPACE}сижу.`);
  });

  it('returns keyboard and ASCII text unchanged', () => {
    const texts = ['zabudni', 'Я де́лаю э́то сам.', 'Robím to sám.', 'to do, to make'];

    expect(texts.map(normalizeText)).toEqual(texts);
  });
});

describe('compileBatch normalization', () => {
  it('compiles normalized text and lists every changed field in one notice', async () => {
    const document = batchWithMeaning({
      sentence: `Я де${ACUTE}лаю  э${ACUTE}то сам.`.normalize('NFD'),
      translation: `Robím${ZERO_WIDTH_SPACE} to sám. `,
    });

    const result = await compileBatch(stringify(document), packs);

    expect(fieldValue(result, 'Sentence1')).toBe('Я де́лаю э́то сам.');
    expect(fieldValue(result, 'Translation1')).toBe('Robím to sám.');
    expect(result.warnings).toEqual([
      `Normalized 2 fields: note "${document.notes[0].id}", Sentence1, Translation1.`,
    ]);
  });

  it('adds no notice when nothing changed', async () => {
    const result = await compileBatch(stringify(batchWithMeaning({})), packs);

    expect(result.warnings).toEqual([]);
  });

  it('keeps the note ID byte-identical because the Anki GUID derives from it', async () => {
    const decomposedId = `ru:и\u0306ти:general`;
    const document = batchWithMeaning({}, decomposedId);

    const result = await compileBatch(stringify(document), packs);

    expect(result.payload.notes[0].id).toBe(decomposedId);
    expect(result.warnings.filter((warning) => warning.startsWith('Normalized'))).toEqual([]);
  });

  it('treats notes as duplicates when they differ only in encoding', async () => {
    const document = batchWithMeaning({});
    const decomposedCopy = structuredClone(document.notes[0]);
    decomposedCopy.word = decomposedCopy.word.normalize('NFD');
    document.notes.push(decomposedCopy);

    const result = await compileBatch(stringify(document), packs);

    expect(result.duplicates).toBe(1);
    expect(result.payload.notes).toHaveLength(1);
  });
});

describe.skipIf(!existsSync(VETTED_NOTES))('normalization of the vetted deck', () => {
  it('changes no Slovak or English meaning', () => {
    const notes = JSON.parse(readFileSync(VETTED_NOTES, 'utf8')) as {
      meanings: { sk?: string; en?: string }[];
    }[];
    const texts = notes.flatMap((note) => note.meanings.flatMap((m) => [m.sk ?? '', m.en ?? '']));

    const changed = texts.filter((text) => normalizeText(text) !== text);

    expect(changed).toEqual([]);
  });
});
