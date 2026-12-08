import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MOTION_PAIRS, ruAspect } from '../src/validators/ru-aspect';
import { AspectDictionary, ASPECT_HEADER } from '../src/validators/ru-aspect/dictionary';
import type { CheckedNote } from '../src/validators/types';
import { findRules, runOne } from './helpers/validators';

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/ru-aspect.json', import.meta.url), 'utf8'),
) as string[][];
const dictionary = new AspectDictionary(
  `${ASPECT_HEADER}\n${fixture.map((row) => row.join('\t')).join('\n')}\n`,
);

function check(fields: Record<string, string>) {
  return runOne(ruAspect, [{ noteId: 'ru:тест:general', fields }], { aspect: dictionary });
}

it('accepts an imperfective verb when the dictionary agrees', () => {
  const fields = { Word: 'де́лать', Kind: 'slov', Aspect: 'impf', Partner: 'сде́лать' };

  const result = check(fields);

  expect(result).toEqual({ errors: [], reviewWarnings: [], notices: [] });
});

it('returns a pasteable dictionary correction when the aspect is wrong', () => {
  const notes = [
    { noteId: 'ru:сделать:general', fields: { Word: 'сде́лать', Kind: 'slov', Aspect: 'impf' } },
  ];

  const result = runOne(ruAspect, notes, { aspect: dictionary });

  expect(result.errors).toEqual([
    'note "ru:сделать:general": aspect is "impf", but the dictionary has "сде́лать" as "pf" (partner: де́лать). Fix aspect.',
  ]);
});

it('requires aspect when kind identifies a verb', () => {
  const fields = { Word: 'де́лать', Kind: 'slov' };

  const result = check(fields);

  expect(result.errors).toEqual([
    'note "ru:тест:general": kind is "slov" but aspect is missing. Add aspect = "impf" | "pf" | "both".',
  ]);
});

it('rejects all verb-only fields when kind identifies a noun', () => {
  const fields = {
    Word: 'кни́га',
    Kind: 'pod.m:ž',
    Aspect: 'impf',
    Partner: 'сде́лать',
    Motion: 'unidir',
  };

  const result = check(fields);

  expect(result.errors).toEqual(
    ['aspect', 'partner', 'motion'].map(
      (field) =>
        `note "ru:тест:general": ${field} is only allowed when kind = "slov". Remove ${field}.`,
    ),
  );
});

it('allows export with a notice when a verb is missing from the dictionary', () => {
  const fields = { Word: 'блабла́ть', Kind: 'slov', Aspect: 'impf' };

  const result = check(fields);

  expect(result).toEqual({
    errors: [],
    reviewWarnings: [],
    notices: ['note "ru:тест:general": Aspect not checked (not in the dictionary): блабла́ть.'],
  });
});

it.each(['impf', 'pf', 'both'])('accepts %s when the verb is biaspectual', (aspect) => {
  const fields = { Word: 'испо́льзовать', Kind: 'slov', Aspect: aspect };

  const result = check(fields);

  expect(result.errors).toEqual([]);
  expect(result.reviewWarnings).toEqual([]);
  expect(result.notices).toEqual(
    aspect === 'both'
      ? []
      : [
          `note "ru:тест:general": the dictionary lists "испо́льзовать" as biaspectual (both); "${aspect}" is accepted.`,
        ],
  );
});

it.each([
  ['засы́пать', 'pf', false],
  ['засыпа́ть', 'pf', true],
  ['засыпать', 'pf', false],
  ['засыпать', 'impf', false],
  ['засыпать', 'both', true],
])('resolves %s as %s using written stress', (word, aspect, rejected) => {
  const fields = { Word: word, Kind: 'slov', Aspect: aspect };

  const result = check(fields);

  expect(result.errors.length > 0).toBe(rejected);
});

it('checks the first token when a phrase is headed by a verb', () => {
  const fields = { Word: 'ИМЕ́ТЬ в виду́'.normalize('NFD'), Kind: 'slov', Aspect: 'pf' };

  const result = check(fields);

  expect(result.errors).toEqual([
    'note "ru:тест:general": aspect is "pf", but the dictionary has "име́ть" as "impf". Fix aspect.',
  ]);
});

it.each([
  ['чита́ть', true],
  ['читать, де́лать', false],
  ['де́лать', false],
])('requests partner review only when none of %s match', (partner, warn) => {
  const fields = { Word: 'сде́лать', Kind: 'slov', Aspect: 'pf', Partner: partner };

  const result = check(fields);

  expect(result.errors).toEqual([]);
  expect(result.reviewWarnings).toEqual(
    warn
      ? [
          'note "ru:тест:general": partner "чита́ть" differs from the dictionary (де́лать). Check partner.',
        ]
      : [],
  );
});

describe('partner rules', () => {
  it('reports a partner that is the word itself', () => {
    const fields = { Word: 'де́лать', Kind: 'slov', Aspect: 'impf', Partner: 'делать, сде́лать' };

    expect(check(fields).errors).toEqual([
      'note "ru:тест:general": partner "делать" is the word itself; remove it.',
    ]);
  });

  it('requests review of a partner when the dictionary lists none', () => {
    const fields = { Word: 'име́ть', Kind: 'slov', Aspect: 'impf', Partner: 'заиме́ть' };

    expect(check(fields).reviewWarnings).toEqual([
      'note "ru:тест:general": partner "заиме́ть": the dictionary lists no partner for "име́ть". Check that the pair exists, or remove partner.',
    ]);
  });

  it('names the usual partners when the note has none', () => {
    const fields = { Word: 'практикова́ться', Kind: 'slov', Aspect: 'impf' };

    expect(check(fields).notices).toEqual([
      'note "ru:тест:general": the dictionary has the partner "попрактикова́ться"; consider adding it.',
    ]);
  });

  it('mentions nothing when the dictionary has only rare partners and the note has none', () => {
    const fields = { Word: 'по́мнить', Kind: 'slov', Aspect: 'impf' };

    expect(check(fields)).toEqual({ errors: [], reviewWarnings: [], notices: [] });
  });

  it('names the usual partner when the note writes a rare one', () => {
    const fields = {
      Word: 'практикова́ться',
      Kind: 'slov',
      Aspect: 'impf',
      Partner: 'напрактикова́ться',
    };

    expect(check(fields)).toEqual({
      errors: [],
      reviewWarnings: [],
      notices: [
        'note "ru:тест:general": partner "напрактикова́ться": rare partner; usual: "попрактикова́ться".',
      ],
    });
  });

  it('suggests omitting a partner when the dictionary lists only rare ones', () => {
    const fields = { Word: 'по́мнить', Kind: 'slov', Aspect: 'impf', Partner: 'упо́мнить' };

    expect(check(fields).notices).toEqual([
      'note "ru:тест:general": partner "упо́мнить": the dictionary lists only rare partners; consider omitting partner.',
    ]);
  });

  it('requests review of a partner with the same aspect as the word', () => {
    const fields = { Word: 'практикова́ться', Kind: 'slov', Aspect: 'impf', Partner: 'де́лать' };

    expect(
      findRules(ruAspect, [{ noteId: 'ru:тест:general', fields }], { aspect: dictionary }),
    ).toEqual(['review partner.dictionary', 'review partner.same-aspect']);
  });

  it.each([
    ['impf', []],
    [
      'pf',
      ['note "ru:тест:general": the dictionary has the partner "выгля́дывать"; consider adding it.'],
    ],
  ])('names only the partners of the %s homograph', (aspect, notices) => {
    const fields = { Word: 'вы́глядеть', Kind: 'slov', Aspect: aspect };

    expect(check(fields).notices).toEqual(notices);
  });

  it('accepts a partner of the other aspect', () => {
    const fields = { Word: 'сде́лать', Kind: 'slov', Aspect: 'pf', Partner: 'де́лать' };

    expect(check(fields)).toEqual({ errors: [], reviewWarnings: [], notices: [] });
  });

  it('requests review when a partner in the batch does not list the verb back', () => {
    const notes = [
      {
        noteId: 'ru:сделать:general',
        fields: { Word: 'сде́лать', Kind: 'slov', Aspect: 'pf', Partner: 'де́лать' },
      },
      {
        noteId: 'ru:делать:general',
        fields: { Word: 'де́лать', Kind: 'slov', Aspect: 'impf', Partner: 'поде́лать' },
      },
    ];

    const result = runOne(ruAspect, notes, { aspect: dictionary });

    expect(result.reviewWarnings).toContain(
      'batch: note "ru:сделать:general" lists "де́лать" as its partner, but note "ru:делать:general" lists "поде́лать" and not "сде́лать".',
    );
  });

  it('accepts partners that list each other, or a partner note without a partner', () => {
    const notes: CheckedNote[] = [
      {
        noteId: 'ru:сделать:general',
        fields: { Word: 'сде́лать', Kind: 'slov', Aspect: 'pf', Partner: 'де́лать' },
      },
      {
        noteId: 'ru:делать:general',
        fields: { Word: 'де́лать', Kind: 'slov', Aspect: 'impf', Partner: 'сде́лать' },
      },
      {
        noteId: 'ru:попрактиковаться:general',
        fields: { Word: 'попрактикова́ться', Kind: 'slov', Aspect: 'pf', Partner: 'практикова́ться' },
      },
      {
        noteId: 'ru:практиковаться:general',
        fields: { Word: 'практикова́ться', Kind: 'slov', Aspect: 'impf' },
      },
    ];

    expect(runOne(ruAspect, notes, { aspect: dictionary }).reviewWarnings).toEqual([]);
  });
});

it.each(
  MOTION_PAIRS.flatMap(([unidir, multidir]) => [
    [unidir, 'unidir'],
    [multidir, 'multidir'],
  ]),
)('requires %s to have motion = %s', (word, motion) => {
  const fields = { Word: word, Kind: 'slov', Aspect: 'impf' };

  const missing = check(fields);
  const wrong = check({ ...fields, Motion: motion === 'unidir' ? 'multidir' : 'unidir' });
  const correct = check({ ...fields, Motion: motion });

  expect(missing.errors).toEqual([
    `note "ru:тест:general": motion verb "${word}" needs motion = "${motion}".`,
  ]);
  expect(wrong.errors).toEqual(missing.errors);
  expect(correct.errors).toEqual([]);
});

it.each(['прийти́', 'блабла́ть'])(
  'rejects motion when %s is outside the unprefixed table',
  (word) => {
    const fields = { Word: word, Kind: 'slov', Aspect: 'pf', Motion: 'unidir' };

    const result = check(fields);

    expect(result.errors).toEqual([
      `note "ru:тест:general": motion is only allowed for the 14 unprefixed paired verbs of motion. Remove motion from "${word}".`,
    ]);
  },
);

it.each([
  ['так де́лать', true],
  ['блабла́ть', false],
  ['кни́га', false],
])('reviews kind for %s when the final verb-like token is known', (word, warn) => {
  const fields = { Word: word, Kind: 'fráza' };

  const result = check(fields);

  expect(result.errors).toEqual([]);
  expect(result.reviewWarnings).toEqual(
    warn ? [`note "ru:тест:general": "${word}" looks like a verb; check kind.`] : [],
  );
});
