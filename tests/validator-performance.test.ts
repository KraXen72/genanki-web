/**
 * Download size and speed limits for the Russian validators.
 *
 * The time limits are checked only with `MEASURE_RUNTIME=1`, because the parallel test suite slows
 * loading down unpredictably. Run this file alone with it; it also writes the measurements to
 * /tmp/genanki-validator-metrics.json.
 */
import { stat, writeFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { bundledPacks } from '../src/core/packs';
import { validateNotes } from '../src/validators';
import { loadAspectDictionary } from '../src/validators/ru-aspect/dictionary';
import { loadLexicon } from '../src/validators/ru-lexicon/lexicon';
import { loadStressDictionary } from '../src/validators/ru-stress/dictionary';

const KIB = 1024;
const MAX_ASSET_BYTES = {
  'src/validators/ru-stress/dictionary.txt.zst': 420 * KIB,
  'src/validators/ru-aspect/aspects.tsv.zst': 200 * KIB,
  'src/validators/ru-lexicon/lexicon.txt.zst': 400 * KIB,
};
const MAX_COLD_LOAD_MS = 300;
const MAX_CHECK_MS = 25;
const BATCH_SIZE = 30;

const russian = bundledPacks().find((pack) => pack.manifest.key === 'russian-vocabulary')!;

/** Ordinary entries of the kinds a batch usually mixes: verbs, nouns, adjectives and adverbs. */
const sampleNotes = [
  {
    word: 'де́лать',
    kind: 'slov',
    aspect: 'impf',
    partner: 'сде́лать',
    sk: 'robiť',
    en: 'to do',
    sentence: 'Что ты де́лаешь сего́дня ве́чером?',
    translation: 'Čo robíš dnes večer?',
  },
  {
    word: 'написа́ть',
    kind: 'slov',
    aspect: 'pf',
    partner: 'писа́ть',
    sk: 'napísať',
    en: 'to write',
    sentence: 'Я написа́л письмо́ ма́ме.',
    translation: 'Napísal som list mame.',
  },
  {
    word: 'чита́ть',
    kind: 'slov',
    aspect: 'impf',
    partner: 'прочита́ть',
    sk: 'čítať',
    en: 'to read',
    sentence: 'Она́ чита́ет кни́гу в па́рке.',
    translation: 'Číta knihu v parku.',
  },
  {
    word: 'купи́ть',
    kind: 'slov',
    aspect: 'pf',
    partner: 'покупа́ть',
    sk: 'kúpiť',
    en: 'to buy',
    sentence: 'Мы купи́ли но́вую маши́ну.',
    translation: 'Kúpili sme nové auto.',
  },
  {
    word: 'говори́ть',
    kind: 'slov',
    aspect: 'impf',
    partner: 'сказа́ть',
    sk: 'hovoriť',
    en: 'to speak',
    sentence: 'Он говори́т по-ру́сски.',
    translation: 'Hovorí po rusky.',
  },
  {
    word: 'кни́га',
    kind: 'pod.m:ž',
    sk: 'kniha',
    en: 'book',
    sentence: 'Э́та кни́га о́чень интере́сная.',
    translation: 'Táto kniha je veľmi zaujímavá.',
  },
  {
    word: 'дом',
    kind: 'pod.m:m',
    sk: 'dom',
    en: 'house',
    sentence: 'Наш дом стои́т у реки́.',
    translation: 'Náš dom stojí pri rieke.',
  },
  {
    word: 'окно́',
    kind: 'pod.m:s',
    sk: 'okno',
    en: 'window',
    sentence: 'Откро́й окно́, пожа́луйста.',
    translation: 'Otvor okno, prosím.',
  },
  {
    word: 'доро́га',
    kind: 'pod.m:ž',
    sk: 'cesta',
    en: 'road',
    sentence: 'Доро́га домо́й заняла́ час.',
    translation: 'Cesta domov trvala hodinu.',
  },
  {
    word: 'кра́сный',
    kind: 'príd.m',
    sk: 'červený',
    en: 'red',
    sentence: 'На столе́ лежи́т кра́сное я́блоко.',
    translation: 'Na stole leží červené jablko.',
  },
  {
    word: 'бы́стрый',
    kind: 'príd.m',
    sk: 'rýchly',
    en: 'fast',
    sentence: 'У него́ бы́страя маши́на.',
    translation: 'Má rýchle auto.',
  },
  {
    word: 'ча́сто',
    kind: 'prís',
    sk: 'často',
    en: 'often',
    sentence: 'Мы ча́сто гуля́ем вме́сте.',
    translation: 'Často sa prechádzame spolu.',
  },
  {
    word: 'всегда́',
    kind: 'prís',
    sk: 'vždy',
    en: 'always',
    sentence: 'Она́ всегда́ прихо́дит во́время.',
    translation: 'Vždy prichádza načas.',
  },
  {
    word: 'жить',
    kind: 'slov',
    aspect: 'impf',
    sk: 'žiť',
    en: 'to live',
    sentence: 'Где ты живёшь?',
    translation: 'Kde bývaš?',
  },
  {
    word: 'понима́ть',
    kind: 'slov',
    aspect: 'impf',
    partner: 'поня́ть',
    sk: 'rozumieť',
    en: 'to understand',
    sentence: 'Я не понима́ю э́тот вопро́с.',
    translation: 'Nerozumiem tejto otázke.',
  },
];

/** A 30-note batch in input shape, repeating the samples under distinct IDs; repeats are reported as duplicates. */
function sampleBatch(): Record<string, unknown>[] {
  return Array.from({ length: BATCH_SIZE }, (_, index) => {
    const { sk, en, sentence, translation, ...entry } = sampleNotes[index % sampleNotes.length];
    return {
      id: `ru:${entry.word.replace('\u0301', '')}:sample-${index}`,
      ...entry,
      meanings: [{ sk, en, sentence, translation }],
    };
  });
}

it('keeps each compressed validator asset within its download budget', async () => {
  const sizes = await Promise.all(
    Object.keys(MAX_ASSET_BYTES).map(async (path) => [path, (await stat(path)).size] as const),
  );

  for (const [path, bytes] of sizes) {
    expect(bytes, path).toBeLessThanOrEqual(MAX_ASSET_BYTES[path as keyof typeof MAX_ASSET_BYTES]);
  }
});

it('loads all assets and checks a 30-note batch within the time budget', async () => {
  const notes = sampleBatch();

  const loadStarted = performance.now();
  await Promise.all([loadStressDictionary(), loadAspectDictionary(), loadLexicon()]);
  const coldLoadMs = performance.now() - loadStarted;
  // the first run compiles the validator code; the second one measures the checks alone
  await validateNotes(russian, notes);
  const checkStarted = performance.now();
  const report = await validateNotes(russian, notes);
  const checkMs = performance.now() - checkStarted;

  expect(report.findings.length).toBeGreaterThan(0);
  if (!process.env.MEASURE_RUNTIME) return;

  expect(coldLoadMs).toBeLessThan(MAX_COLD_LOAD_MS);
  expect(checkMs).toBeLessThan(MAX_CHECK_MS);
  const metrics = {
    notes: notes.length,
    coldLoadMs: Math.round(coldLoadMs),
    checkMs: Number(checkMs.toFixed(2)),
    findings: report.findings.length,
  };
  await writeFile('/tmp/genanki-validator-metrics.json', JSON.stringify(metrics, null, 2));
});
