/**
 * Collects the ru-lexicon data from Wiktionary entries: parts of speech, noun genders,
 * imperative forms, and spellings with е that should be written with ё.
 *
 * Each output line is `key<TAB>codes`. The key is lowercase without stress marks; ё stays. Codes
 * are single ASCII letters, plus `E<k>` for a missing ё at the base-36 position k.
 */

const ACUTE = '\u0301';
const GRAVE = '\u0300';

/** One code per Wiktionary part of speech; adjectival participles are adjectives there too. */
const POS_CODES = {
  noun: 'N',
  adj: 'A',
  verb: 'V',
  adv: 'D',
  particle: 'P',
  intj: 'J',
  pron: 'R',
  det: 'R',
  num: 'U',
  conj: 'C',
  prep: 'S',
};
/** Order of codes in a line, so that equal data always gives equal text. */
const CODE_ORDER = 'NAVDPJRUCSmfncpiI';
/** `E<k>` stores the position in one base-36 digit. */
const MAX_YO_POSITION = 35;

/** Lowercase spelling without stress marks; ё stays. */
export function lexiconKey(word) {
  return String(word ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replaceAll(ACUTE, '')
    .replaceAll(GRAVE, '')
    .trim();
}

function isRussianKey(key) {
  return /^[а-яё]+(?:[- ][а-яё]+)*$/u.test(key);
}

/** True when every sense is tagged with one of `tags` or points to another entry. */
function hasOnlyTaggedSenses(entry, tags, links) {
  const senses = entry.senses ?? [];
  return (
    senses.length > 0 &&
    senses.every((sense) => {
      const senseTags = sense.tags ?? [];
      return tags.some((tag) => senseTags.includes(tag)) || links.some((link) => sense[link]);
    })
  );
}

/**
 * Reads noun genders from the head line, such as "кни́га • (kníga) f inan (genitive …)".
 * "m anim or f anim by sense" is a common-gender noun such as сирота́.
 */
export function nounGenders(entry) {
  const codes = new Set();
  for (const template of entry.head_templates ?? []) {
    const expansion = template.expansion ?? '';
    const head = expansion.match(/•\s*\([^)]*\)\s*([^(]*)/u)?.[1] ?? '';
    for (const [, gender] of head.matchAll(/\b([mfn])\b/gu)) codes.add(gender);
    if (/\bby sense\b/u.test(head) || (codes.has('m') && codes.has('f'))) codes.add('c');
    if (/\bpl\b/u.test(head) || /plural only/u.test(expansion)) codes.add('p');
    if (/indeclinable/u.test(expansion)) codes.add('i');
  }
  for (const tag of entry.tags ?? []) {
    if (tag === 'plural-only') codes.add('p');
    if (tag === 'indeclinable') codes.add('i');
  }
  return codes;
}

/**
 * Tags of a grammatical form of another word. Wiktionary also marks derived words such as
 * актри́са (feminine of актёр) or немно́жко (diminutive) as forms; those are words of their own.
 */
const INFLECTION_TAGS = new Set([
  'nominative',
  'genitive',
  'dative',
  'accusative',
  'instrumental',
  'prepositional',
  'locative',
  'vocative',
  'singular',
  'plural',
  'first-person',
  'second-person',
  'third-person',
  'past',
  'present',
  'future',
  'imperative',
  'participle',
  'short-form',
  'adverbial',
]);

/** True when every sense is an inflected form or an alternative spelling of another entry. */
function isInflectedForm(entry) {
  const senses = entry.senses ?? [];
  return (
    senses.length > 0 &&
    senses.every((sense) => {
      const tags = sense.tags ?? [];
      if (tags.includes('alt-of') || sense.alt_of) return true;
      const isFormOf = tags.includes('form-of') || sense.form_of;
      return isFormOf && tags.some((tag) => INFLECTION_TAGS.has(tag));
    })
  );
}

/** The neuter short form of an adjective doubles as an adverb: прико́льно, нече́стно. */
function isAdverbialShortForm(entry) {
  return (
    entry.pos === 'adj' &&
    (entry.senses ?? []).some((sense) => {
      const tags = sense.tags ?? [];
      return tags.includes('short-form') && tags.includes('neuter') && tags.includes('singular');
    })
  );
}

function partOfSpeech(entry) {
  // Wiktionary lists predicatives such as на́до as adjectives
  const senses = entry.senses ?? [];
  const isPredicative = senses.length > 0 && senses.every((s) => s.tags?.includes('predicative'));
  if (entry.pos === 'adj' && isPredicative) return 'D';
  // proper nouns such as Кита́й are nouns for the kind check
  return entry.pos === 'name' ? 'N' : POS_CODES[entry.pos];
}

function sortCodes(codes) {
  const rank = (code) => (code.startsWith('E') ? CODE_ORDER.length : CODE_ORDER.indexOf(code));
  const sorted = [...codes].sort(
    (left, right) => rank(left) - rank(right) || (left < right ? -1 : 1),
  );
  return sorted.join('');
}

/** Splits `NmE3` into `N`, `m`, `E3`. */
export function splitCodes(codes) {
  return codes.match(/E[0-9a-z]|[A-Za-z]/gu) ?? [];
}

/** Collects lexicon facts while the shared Wiktionary pass visits each entry. */
export class LexiconCollector {
  codes = new Map();
  /** The ё-spelling of each е-spelling, or null when several ё-spellings fold to it. */
  yoSpellings = new Map();
  /** Spellings that exist as written, so their ё-spelling is not the only reading. */
  knownSpellings = new Set();
  counts = { lemmas: 0, imperatives: 0, yoLines: 0 };

  addCodes(key, codes) {
    if (!isRussianKey(key)) return;
    const known = this.codes.get(key) ?? new Set();
    for (const code of codes) known.add(code);
    this.codes.set(key, known);
  }

  addSpelling(word, isAlternative) {
    const key = lexiconKey(word);
    if (!isRussianKey(key)) return;
    if (!key.includes('ё')) {
      if (!isAlternative) this.knownSpellings.add(key);
      return;
    }
    // two ё-spellings of the same е-spelling leave no single correction
    const plain = key.replaceAll('ё', 'е');
    const earlier = this.yoSpellings.get(plain);
    this.yoSpellings.set(plain, earlier === undefined || earlier === key ? key : null);
  }

  visit(entry) {
    // е-spellings such as "еще" are alternative entries pointing to the ё-spelling
    const isAlternative = hasOnlyTaggedSenses(entry, ['alt-of', 'alternative'], ['alt_of']);
    const key = lexiconKey(entry.word);
    if (isAdverbialShortForm(entry)) this.addCodes(key, ['D']);

    this.addSpelling(entry.word, isAlternative);
    for (const { form, tags = [] } of entry.forms ?? []) {
      if (typeof form !== 'string' || tags.includes('romanization')) continue;
      this.addSpelling(form, isAlternative || tags.includes('alternative'));
      if (entry.pos === 'verb' && tags.includes('imperative')) {
        this.addCodes(lexiconKey(form), ['I']);
        this.counts.imperatives++;
      }
    }

    const pos = partOfSpeech(entry);
    if (!pos || isInflectedForm(entry)) return;
    this.addCodes(key, [pos, ...(pos === 'N' ? nounGenders(entry) : [])]);
    this.counts.lemmas++;
  }

  /**
   * Returns the lines. An е-spelling gets an `E<k>` code only when it is not a word as written,
   * so ambiguous pairs such as все and всё are left alone.
   *
   * @param supplement manual `key → codes` rows that replace the collected codes
   */
  lines(supplement = new Map()) {
    for (const [plain, withYo] of this.yoSpellings) {
      if (withYo === null || this.knownSpellings.has(plain) || this.codes.has(plain)) continue;
      const positions = [...withYo].flatMap((letter, index) => (letter === 'ё' ? [index] : []));
      if (positions.some((index) => index > MAX_YO_POSITION)) continue;
      this.addCodes(
        plain,
        positions.map((index) => `E${index.toString(36)}`),
      );
      this.counts.yoLines++;
    }

    for (const [key, codes] of supplement) {
      if (codes) this.codes.set(key, new Set(splitCodes(codes)));
      else this.codes.delete(key);
    }

    return [...this.codes].map(([key, codes]) => `${key}\t${sortCodes(codes)}`);
  }
}

/** Reads `key<TAB>codes` rows; `#` starts a comment, and empty codes remove a key. */
export function parseLexiconSupplement(text) {
  const rows = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [key, codes = '', extra] = line.split('\t');
    if (extra !== undefined || key !== lexiconKey(key) || !isRussianKey(key)) {
      throw new Error(`Invalid lexicon supplement row: ${line}`);
    }
    rows.set(key, codes);
  }
  return rows;
}
