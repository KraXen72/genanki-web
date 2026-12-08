import type { StressDictionary } from './dictionary';
import type { CheckedNote, Validator } from '../types';
import type { Report } from '../report';

const STRESS_MARK = '\u0301';
const RUSSIAN_WORD = /[\p{Script=Cyrillic}\u0301]+/gu;

/** A stress-marked word found in a note. */
interface StressedWord {
  noteId: string;
  field: string;
  written: string;
  stressed: string;
  unstressed: string;
}

/** Words without a mark have nothing to check, and ё already shows the stress. */
function findStressedWords(noteId: string, field: string, text: string): StressedWord[] {
  const words = text.normalize('NFC').match(RUSSIAN_WORD) ?? [];
  const checkable = words.filter((word) => word.includes(STRESS_MARK) && !/[ёЁ]/.test(word));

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
    checkDictionary(notes, stress, report);
  },
};
