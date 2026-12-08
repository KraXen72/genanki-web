import { decompress } from 'fzstd';
import { fetchDictionaryAsset } from '../asset-cache';
import { FrontCodedList } from '../front-coded';

/** Part-of-speech codes, in the order the build writes them. */
export const POS_CODES = 'NAVDPJRUCS';

/** What the lexicon knows about one lowercase, unstressed spelling. */
export interface LexiconEntry {
  /** Parts of speech when the spelling is a dictionary form: N noun, A adjective, V verb, … */
  partsOfSpeech: string;
  /** Noun genders: m, f, n, c (common), p (plural only), i (indeclinable). */
  genders: string;
  /** Whether the spelling is an imperative form, such as забудь. */
  isImperative: boolean;
  /** The spelling with ё, when the е-spelling is not a word of its own (еще → ещё). */
  yoSpelling?: string;
}

/**
 * Parts of speech, noun genders, imperatives and missing ё, built by
 * `scripts/build-ru-aspect.mjs --lexicon` from Wiktionary.
 */
export class Lexicon {
  private readonly lines: FrontCodedList;

  constructor(text: string) {
    this.lines = new FrontCodedList(text);
  }

  /** Looks up a lowercase spelling without stress marks; ё stays. */
  entryFor(key: string): LexiconEntry | undefined {
    const codes = this.lines.get(key);
    if (codes === undefined) return undefined;

    const yoPositions = [...codes.matchAll(/E([0-9a-z])/gu)].map(([, digit]) =>
      parseInt(digit, 36),
    );
    const letters = codes.replace(/E[0-9a-z]/gu, '');
    return {
      partsOfSpeech: [...letters].filter((code) => POS_CODES.includes(code)).join(''),
      genders: [...letters].filter((code) => 'mfncpi'.includes(code)).join(''),
      isImperative: letters.includes('I'),
      yoSpelling: yoPositions.length
        ? [...key].map((letter, index) => (yoPositions.includes(index) ? 'ё' : letter)).join('')
        : undefined,
    };
  }
}

let lexicon: Promise<Lexicon> | undefined;

/** Downloads and prepares the lexicon once; a failed download is retried by the next call. */
export function loadLexicon(): Promise<Lexicon> {
  lexicon ??= downloadLexicon().catch((error: unknown) => {
    lexicon = undefined;
    throw error;
  });
  return lexicon;
}

async function downloadLexicon(): Promise<Lexicon> {
  const response = await fetchDictionaryAsset(new URL('./lexicon.txt.zst', import.meta.url));
  if (!response.ok) {
    throw new Error(`Could not load the Russian lexicon: ${response.status}`);
  }
  const compressed = new Uint8Array(await response.arrayBuffer());
  return new Lexicon(new TextDecoder().decode(decompress(compressed)));
}
