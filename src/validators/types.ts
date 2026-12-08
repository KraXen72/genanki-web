import type { AspectDictionary } from './ru-aspect/dictionary';
import type { Lexicon } from './ru-lexicon/lexicon';
import type { StressDictionary } from './ru-stress/dictionary';
import type { Report } from './report';

/** `error` blocks export, `review` needs confirmation before export, `notice` only informs. */
export type Severity = 'error' | 'review' | 'notice';

/** Raw input values of the fields a pack declared for this validator. */
export interface CheckedNote {
  noteId: string;
  fields: Record<string, string>;
}

/** Separates blocking content errors, review warnings, and informational notices. */
export interface ValidatorResult {
  errors: string[];
  /** Possible problems the user must confirm before exporting. */
  reviewWarnings: string[];
  /** Information that does not need a decision, such as what could not be checked. */
  notices: string[];
}

/** Downloaded data that validators share; each asset is loaded once per session. */
export interface Assets {
  stress: StressDictionary;
  aspect: AspectDictionary;
  lexicon: Lexicon;
}
export type AssetName = keyof Assets;

export interface Validator<A extends AssetName = AssetName> {
  /** Data the validator needs; loaded once per session and shared between validators. */
  readonly assets: readonly A[];
  /** Synchronous: assets are ready before it runs. May report batch-level findings. */
  check(notes: readonly CheckedNote[], assets: Pick<Assets, A>, report: Report): void;
}
