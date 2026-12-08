import type { CheckedNote, Validator } from '../types';
import type { Report } from '../report';
import { aspectKey, type AspectDictionary } from './dictionary';

/** The 14 unprefixed pairs: one-direction verb first, multidirectional verb second. */
export const MOTION_PAIRS = [
  ['идти', 'ходить'],
  ['ехать', 'ездить'],
  ['бежать', 'бегать'],
  ['лететь', 'летать'],
  ['плыть', 'плавать'],
  ['нести', 'носить'],
  ['вести', 'водить'],
  ['везти', 'возить'],
  ['тащить', 'таскать'],
  ['катить', 'катать'],
  ['гнать', 'гонять'],
  ['ползти', 'ползать'],
  ['лезть', 'лазить'],
  ['брести', 'бродить'],
] as const;
const motionByWord = new Map<string, string>(
  MOTION_PAIRS.flatMap(([unidir, multidir]) => [
    [unidir, 'unidir'],
    [multidir, 'multidir'],
  ]),
);
const INFINITIVE = /(?:ть|ти|чь|ться|тись|чься)$/u;

/** Verb-only fields are not allowed on other kinds; a verb-like word suggests a wrong kind. */
function checkNonVerb(
  { noteId, fields }: CheckedNote,
  lastWord: string,
  dictionary: AspectDictionary,
  report: Report,
): void {
  const verbFields = { aspect: fields.Aspect, partner: fields.Partner, motion: fields.Motion };
  for (const [field, value] of Object.entries(verbFields)) {
    if (value === undefined) continue;
    report.add(
      'error',
      'verb-field.kind',
      `${field} is only allowed when kind = "slov". Remove ${field}.`,
      { noteId },
    );
  }

  const key = aspectKey(lastWord);
  if (INFINITIVE.test(key) && dictionary.entriesFor(key).length) {
    report.add('review', 'kind.verb-like', `"${fields.Word}" looks like a verb; check kind.`, {
      noteId,
    });
  }
}

function checkMotion({ noteId, fields }: CheckedNote, normalized: string, report: Report): void {
  const { Word: word, Motion: motion } = fields;
  const expected = motionByWord.get(aspectKey(normalized));

  if (expected && motion !== expected) {
    report.add('error', 'motion.missing', `motion verb "${word}" needs motion = "${expected}".`, {
      noteId,
    });
  } else if (!expected && motion !== undefined) {
    report.add(
      'error',
      'motion.unexpected',
      `motion is only allowed for the 14 unprefixed paired verbs of motion. Remove motion from "${word}".`,
      { noteId },
    );
  }
}

/** Compares a verb's aspect and partner with the dictionary entries of its first word. */
function checkVerb(
  note: CheckedNote,
  headword: string,
  dictionary: AspectDictionary,
  report: Report,
): void {
  const { noteId } = note;
  const { Aspect: aspect, Partner: partner } = note.fields;
  const entries = dictionary.entriesFor(aspectKey(headword));
  const exact = entries.filter((entry) => entry.stressed === headword);
  const matched = exact.length ? exact : entries;
  if (!matched.length) {
    report.add(
      'notice',
      'aspect.unknown',
      `Aspect not checked (not in the dictionary): ${headword}.`,
      { noteId },
    );
    return;
  }

  const partners = [...new Set(matched.flatMap((entry) => entry.partners))];
  const accepted = new Set(
    matched.flatMap((entry) => (entry.aspect === 'both' ? ['impf', 'pf', 'both'] : [entry.aspect])),
  );
  if (aspect !== undefined && !accepted.has(aspect)) {
    const facts = matched
      .map((entry) => `"${entry.stressed || entry.key}" as "${entry.aspect}"`)
      .join(' or ');
    const partnerHint = partners.length ? ` (partner: ${partners.join(', ')})` : '';
    report.add(
      'error',
      'aspect.dictionary',
      `aspect is "${aspect}", but the dictionary has ${facts}${partnerHint}. Fix aspect.`,
      { noteId },
    );
  } else if (
    aspect !== undefined &&
    aspect !== 'both' &&
    matched.some((entry) => entry.aspect === 'both')
  ) {
    report.add(
      'notice',
      'aspect.biaspectual',
      `the dictionary lists "${headword}" as biaspectual (both); "${aspect}" is accepted.`,
      { noteId },
    );
  }

  if (partner !== undefined && partners.length) {
    const knownPartners = new Set(partners.map(aspectKey));
    const writtenPartners = partner.split(',').map((value) => aspectKey(value.trim()));
    if (!writtenPartners.some((value) => knownPartners.has(value))) {
      report.add(
        'review',
        'partner.dictionary',
        `partner "${partner}" differs from the dictionary (${partners.join(', ')}). Check partner.`,
        { noteId },
      );
    }
  }
}

/** Checks verb fields and dictionary facts, requesting review of supplied partner disagreements. */
export const ruAspect: Validator<'aspect'> = {
  assets: ['aspect'],
  check(notes, { aspect: dictionary }, report) {
    for (const note of notes) {
      const { Kind: kind, Aspect: aspect, Word: word = '' } = note.fields;
      const normalized = word.normalize('NFC').toLowerCase().trim();
      const tokens = normalized.split(/\s+/u);

      if (kind !== 'slov') {
        checkNonVerb(note, tokens.at(-1) ?? '', dictionary, report);
        continue;
      }

      if (aspect === undefined) {
        report.add(
          'error',
          'aspect.missing',
          'kind is "slov" but aspect is missing. Add aspect = "impf" | "pf" | "both".',
          { noteId: note.noteId },
        );
      }
      checkMotion(note, normalized, report);
      checkVerb(note, tokens[0], dictionary, report);
    }
  },
};
