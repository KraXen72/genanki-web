import { Report } from '../../src/validators/report';
import type {
  AssetName,
  Assets,
  CheckedNote,
  Severity,
  Validator,
  ValidatorResult,
} from '../../src/validators/types';

function check<A extends AssetName>(
  validator: Validator<A>,
  notes: readonly CheckedNote[],
  assets: Pick<Assets, A>,
): Report {
  const report = new Report(notes.map((note) => note.noteId));
  validator.check(notes, assets, report);
  return report;
}

/** Runs one validator with injected assets and returns the lines the UI would show. */
export function runOne<A extends AssetName>(
  validator: Validator<A>,
  notes: readonly CheckedNote[],
  assets: Pick<Assets, A>,
): ValidatorResult {
  return check(validator, notes, assets).result();
}

/** Runs one validator and returns `severity rule` for every finding, in reporting order. */
export function findRules<A extends AssetName>(
  validator: Validator<A>,
  notes: readonly CheckedNote[],
  assets: Pick<Assets, A>,
): `${Severity} ${string}`[] {
  return check(validator, notes, assets).findings.map(
    ({ severity, rule }) => `${severity} ${rule}` as const,
  );
}
