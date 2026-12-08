import type { Pack } from '../core/packs';
import { getPath } from '../core/paths';
import { Report } from './report';
import { ruAspect } from './ru-aspect';
import { loadAspectDictionary } from './ru-aspect/dictionary';
import { ruLexicon } from './ru-lexicon';
import { loadLexicon } from './ru-lexicon/lexicon';
import { ruStress } from './ru-stress';
import { ruStyle } from './ru-style';
import { ruText } from './ru-text';
import { loadStressDictionary } from './ru-stress/dictionary';
import type { AssetName, Assets, CheckedNote, Validator, ValidatorResult } from './types';

export type { CheckedNote, ValidatorResult } from './types';

type ValidatorName = NonNullable<Pack['manifest']['validators']>[number]['name'];

// packs select validators by name because imported packs cannot run their own code
const validators: Record<ValidatorName, Validator> = {
  'ru-stress': ruStress,
  'ru-aspect': ruAspect,
  'ru-lexicon': ruLexicon,
  'ru-text': ruText,
  'ru-style': ruStyle,
};

// each loader is memoized and retries after a failed download
const assetLoaders: { [Name in AssetName]: () => Promise<Assets[Name]> } = {
  stress: loadStressDictionary,
  aspect: loadAspectDictionary,
  lexicon: loadLexicon,
};

async function loadAssets(names: readonly AssetName[]): Promise<Partial<Assets>> {
  const loaded = await Promise.all(names.map((name) => assetLoaders[name]()));
  return Object.fromEntries(names.map((name, index) => [name, loaded[index]]));
}

function collectNotes(
  notes: Record<string, unknown>[],
  pack: Pack,
  fieldNames: string[],
): CheckedNote[] {
  const mappings = pack.manifest.fields.filter((field) => fieldNames.includes(field.name));

  return notes.map((note) => {
    const fields: Record<string, string> = {};
    for (const field of mappings) {
      const value = getPath(note, field.path);
      if (typeof value === 'string') fields[field.name] = value;
    }
    return { noteId: note.id as string, fields };
  });
}

/** Runs the validators a pack opted into, one after another, and returns every finding. */
export async function validateNotes(pack: Pack, notes: Record<string, unknown>[]): Promise<Report> {
  const report = new Report(notes.map((note) => note.id as string));

  for (const { name, fields } of pack.manifest.validators ?? []) {
    const validator = validators[name];
    const assets = await loadAssets(validator.assets);
    validator.check(collectNotes(notes, pack, fields), assets as Assets, report);
  }

  return report;
}

/** Runs the validators a pack opted into. Packs that declare none get an empty result. */
export async function runValidators(
  pack: Pack,
  notes: Record<string, unknown>[],
): Promise<ValidatorResult> {
  return (await validateNotes(pack, notes)).result();
}

/** Starts downloading only the assets this pack's validators use, so the first validation is not slowed. */
export function preloadValidators(pack: Pack): void {
  const names = new Set(
    (pack.manifest.validators ?? []).flatMap(({ name }) => validators[name].assets),
  );
  // a failed download is retried and reported by the validation that needs it
  loadAssets([...names]).catch(() => {});
}
