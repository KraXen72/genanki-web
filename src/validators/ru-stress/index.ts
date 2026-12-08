import type { StressDictionary } from './dictionary';
import type { CheckedNote, Validator } from '../types';
import type { Report } from '../report';
import { STRESS_MARK, syllables, wordGroups } from '../text';

// biome-ignore lint/suspicious/noMisleadingCharacterClass: the stress mark is matched on its own, after any letter
const RUSSIAN_WORD = /[\p{Script=Cyrillic}\u0301]+/gu;
/** Parts of hyphenated groups that take no stress of their own, as in `кто́-нибудь`. */
const PARTICLES = new Set(['нибудь', 'либо', 'кое', 'таки']);
const STRESSABLE_VOWEL = /[аеиоуыэюяАЕИОУЫЭЮЯ]/u;
/** Characters that look like a stress mark: grave accent, acute accent, modifier letter acute and prime. */
const LOOKALIKE_AFTER_VOWEL = /([аеиоуыэюяАЕИОУЫЭЮЯ])[\u0300\u00B4\u02CA\u02B9]/gu;
/** An apostrophe between a vowel and another Cyrillic letter, as in `де'лать`. */
const APOSTROPHE_IN_WORD = /([аеиоуыэюяАЕИОУЫЭЮЯ])['’](?=\p{Script=Cyrillic})/gu;

type FieldLocation = { noteId: string; field: string };

/** The word around a position, without surrounding punctuation, to name it in a message. */
function tokenAt(text: string, index: number): string {
  const before = text.slice(0, index).match(/\S*$/u)![0];
  const after = text.slice(index).match(/^\S*/u)![0];
  return (before + after).replace(/^\p{P}+|\p{P}+$/gu, '');
}

/**
 * Reports stress-mark look-alikes and returns the text with them replaced by real marks, so the
 * other rules see the intended stress and report each problem once.
 */
function checkLookalikes(text: string, report: Report, at: FieldLocation): string {
  // NFC turns е or и plus a grave accent into one letter, so search the decomposed text
  const decomposed = text.normalize('NFD');

  for (const match of decomposed.matchAll(LOOKALIKE_AFTER_VOWEL)) {
    const word = tokenAt(decomposed, match.index).normalize('NFC');
    report.add(
      'error',
      'stress.lookalike',
      `"${word}" has a character that looks like a stress mark; use the combining acute accent U+0301.`,
      at,
    );
  }
  for (const match of decomposed.matchAll(APOSTROPHE_IN_WORD)) {
    const word = tokenAt(decomposed, match.index).normalize('NFC');
    report.add(
      'review',
      'stress.lookalike',
      `"${word}" has an apostrophe after a vowel; if it marks stress, use the combining acute accent U+0301.`,
      at,
    );
  }

  return decomposed
    .replace(LOOKALIKE_AFTER_VOWEL, `$1${STRESS_MARK}`)
    .replace(APOSTROPHE_IN_WORD, `$1${STRESS_MARK}`)
    .normalize('NFC');
}

function checkPlacement(text: string, report: Report, at: FieldLocation) {
  for (
    let index = text.indexOf(STRESS_MARK);
    index >= 0;
    index = text.indexOf(STRESS_MARK, index + 1)
  ) {
    const previous = text[index - 1] ?? '';
    if (STRESSABLE_VOWEL.test(previous)) continue;

    const word = tokenAt(text, index);
    const message = /[ёЁ]/u.test(previous)
      ? `"${word}" has a stress mark on ё, which is always stressed; remove the mark.`
      : `"${word}" has a stress mark that does not follow a vowel; put it directly after the stressed vowel.`;
    report.add('error', 'stress.placement', message, at);
  }
}

function countMarks(text: string): number {
  return text.split(STRESS_MARK).length - 1;
}

/** Each Russian word of two or more syllables needs exactly one mark; one-syllable words need none. */
function checkWords(text: string, report: Report, at: FieldLocation) {
  for (const group of wordGroups(text)) {
    const letters = group.text.replaceAll(STRESS_MARK, '').replaceAll('-', '');
    // abbreviations such as ДТП are read letter by letter
    if (letters.length >= 2 && letters === letters.toUpperCase()) continue;
    // ё always carries the stress
    if (/[ёЁ]/u.test(group.text)) continue;

    for (const part of group.parts) {
      if (countMarks(part) > 1) {
        report.add(
          'error',
          'stress.double',
          `"${part}" has more than one stress mark; keep one.`,
          at,
        );
      }
    }

    const groupMarks = countMarks(group.text);
    const unmarkedParts = group.parts.filter((part) => {
      const isParticle = PARTICLES.has(part.toLowerCase());
      return !isParticle && countMarks(part) === 0 && syllables(part) >= 2;
    });
    if (groupMarks === 0 && syllables(group.text) >= 2) {
      report.add('error', 'stress.missing', `"${group.text}" has no stress mark.`, at);
    } else if (unmarkedParts.length) {
      const listed = unmarkedParts.map((part) => `"${part}"`).join(', ');
      report.add('error', 'stress.missing', `"${group.text}": ${listed} has no stress mark.`, at);
    }

    if (group.parts.length === 1 && groupMarks === 1 && syllables(group.text) === 1) {
      report.add(
        'review',
        'stress.monosyllable',
        `"${group.text}" is one syllable but has a stress mark; remove it unless the stress moves onto this word, as in "за́ город".`,
        at,
      );
    }
  }
}

/** Checks that stress is marked with U+0301 on every word that needs it, once, after a vowel. */
function checkHygiene(notes: readonly CheckedNote[], report: Report): void {
  for (const { noteId, fields } of notes) {
    for (const [field, value] of Object.entries(fields)) {
      const at = { noteId, field };
      const text = checkLookalikes(value, report, at);
      checkPlacement(text, report, at);
      checkWords(text, report, at);
    }
  }
}

/** A stress-marked word found in a note. */
interface StressedWord {
  noteId: string;
  field: string;
  written: string;
  stressed: string;
  unstressed: string;
}

/**
 * Words without a mark have nothing to check, and ё already shows the stress. Words with several
 * or misplaced marks are left to the hygiene rules.
 */
function findStressedWords(noteId: string, field: string, text: string): StressedWord[] {
  const words = text.normalize('NFC').match(RUSSIAN_WORD) ?? [];
  const checkable = words.filter((word) => {
    const marks = word.match(/.\u0301/gu) ?? [];
    return marks.length === 1 && STRESSABLE_VOWEL.test(marks[0][0]) && !/[ёЁ]/.test(word);
  });

  return checkable.map((written) => {
    const stressed = written.toLowerCase();
    return { noteId, field, written, stressed, unstressed: stressed.replaceAll(STRESS_MARK, '') };
  });
}

/** Compares stress marks with the dictionary; words it lacks are only listed. */
function checkDictionary(
  notes: readonly CheckedNote[],
  dictionary: StressDictionary,
  report: Report,
): void {
  const words = notes.flatMap(({ noteId, fields }) =>
    Object.entries(fields).flatMap(([field, text]) => findStressedWords(noteId, field, text)),
  );
  const acceptedForms = new Map<string, string[]>();
  for (const unstressed of new Set(words.map((word) => word.unstressed))) {
    const forms = dictionary.stressesOf(unstressed);
    if (forms.length) acceptedForms.set(unstressed, forms);
  }

  const uncheckedWords = new Set<string>();
  for (const word of words) {
    const accepted = acceptedForms.get(word.unstressed);
    if (!accepted) {
      uncheckedWords.add(word.stressed);
    } else if (!accepted.includes(word.stressed)) {
      const listed = accepted.map((form) => `"${form}"`).join(' or ');
      report.add(
        'review',
        'stress.dictionary',
        `"${word.written}" has unexpected stress; the dictionary has ${listed}.`,
        { noteId: word.noteId, field: word.field },
      );
    }
  }

  if (uncheckedWords.size) {
    report.add(
      'notice',
      'stress.unknown',
      `Stress not checked (not in the dictionary): ${[...uncheckedWords].join(', ')}.`,
    );
  }
}

/** Checks Russian stress marks in the declared fields. */
export const ruStress: Validator<'stress'> = {
  assets: ['stress'],
  check(notes, { stress }, report) {
    checkHygiene(notes, report);
    checkDictionary(notes, stress, report);
  },
};
