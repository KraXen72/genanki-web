import { decompress } from 'fzstd';
import { fetchDictionaryAsset } from '../asset-cache';
import { FrontCodedList } from '../front-coded';

const STRESS_MARK = '\u0301';
const VOWELS = new Set('аеиоуыэюя');

/**
 * The sorted list of stressed word forms built by `scripts/build-ru-stress.mjs`.
 *
 * A spelling can have several accepted stresses, such as "за́мок" and "замо́к", so a lookup tries
 * a mark after each vowel and keeps the forms the list contains.
 */
export class StressDictionary {
  private readonly forms: FrontCodedList;

  constructor(text: string) {
    this.forms = new FrontCodedList(text);
  }

  /** Returns every listed stress of a lowercase word without stress marks, in sorted order. */
  stressesOf(unstressed: string): string[] {
    const forms: string[] = [];

    for (let i = 0; i < unstressed.length; i++) {
      if (!VOWELS.has(unstressed[i])) continue;

      const candidate = unstressed.slice(0, i + 1) + STRESS_MARK + unstressed.slice(i + 1);
      if (this.forms.has(candidate)) forms.push(candidate);
    }

    return forms;
  }
}

let dictionary: Promise<StressDictionary> | undefined;

/** Downloads and prepares the stress dictionary once; later calls reuse the result. */
export function loadStressDictionary(): Promise<StressDictionary> {
  dictionary ??= downloadDictionary().catch((error: unknown) => {
    // let the next validation try again instead of keeping the failure
    dictionary = undefined;
    throw error;
  });

  return dictionary;
}

async function downloadDictionary(): Promise<StressDictionary> {
  const response = await fetchDictionaryAsset(new URL('./dictionary.txt.zst', import.meta.url));
  if (!response.ok) {
    throw new Error(`Could not load the Russian stress dictionary: ${response.status}`);
  }

  const compressed = new Uint8Array(await response.arrayBuffer());
  return new StressDictionary(new TextDecoder().decode(decompress(compressed)));
}
