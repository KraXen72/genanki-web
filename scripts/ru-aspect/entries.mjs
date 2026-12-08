const ACUTE = '\u0301';
export const HEADER = 'key\tstressed\taspect\tpartners\tsources';

/**
 * Normalizes a source's Cyrillic headword, retaining ё and the main stress mark.
 *
 * One-syllable words lose their mark, because their stress is not ambiguous (врать, not вра́ть).
 */
export function normalizeHeadword(value) {
  const word = String(value ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replaceAll("'", ACUTE)
    .replaceAll('\u0300', '')
    .trim();
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: the stress mark is matched on its own, after any letter
  if (!/^[а-яё\u0301]+$/u.test(word)) return '';

  const syllables = word.match(/[аеиоуыэюяё]/gu)?.length ?? 0;
  return syllables <= 1 ? keyOf(word) : word;
}

/** The lowercase spelling without stress marks, which identifies a word across sources. */
export function keyOf(word) {
  return word.replaceAll(ACUTE, '');
}

/** Keeps the first occurrence of each word, preserving the order sources list them in. */
function unique(words) {
  return [...new Set(words)];
}

function stressedForm(word) {
  return word.includes(ACUTE) ||
    word.includes('ё') ||
    (word.match(/[аеиоуыэюя]/g) ?? []).length <= 1
    ? word
    : '';
}

/** Recognizes template suffixes such as impf-intr and the public export's long aspect names. */
export function normalizeAspect(value) {
  const text = String(value ?? '')
    .toLowerCase()
    .trim();
  const aliases = { imperfective: 'impf', perfective: 'pf', biaspectual: 'both' };
  return aliases[text] ?? text.match(/^(impf|pf|both)(?:-|$)/)?.[1];
}

function countUnknown(counts, value) {
  const key = String(value || '(missing)');
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/**
 * Extracts verb headwords, aspect, and opposite-aspect partners from one modern Russian entry.
 * @returns {import('../../src/validators/ru-aspect/dictionary').AspectEntry[]}
 */
export function wiktionaryAspects(entry, unknownAspects = new Map()) {
  if (entry.pos !== 'verb') return [];
  const templates = (entry.head_templates ?? []).filter((template) => template.name === 'ru-verb');
  const templateAspects = templates
    .map((template) => normalizeAspect(template.args?.['2']))
    .filter(Boolean);
  const tags = new Set([
    ...(entry.tags ?? []),
    ...(entry.senses ?? []).flatMap((sense) => sense.tags ?? []),
  ]);
  const tagAspect =
    tags.has('imperfective') && tags.has('perfective')
      ? 'both'
      : tags.has('imperfective')
        ? 'impf'
        : tags.has('perfective')
          ? 'pf'
          : undefined;
  const aspect =
    templateAspects.includes('both') ||
    (templateAspects.includes('impf') && templateAspects.includes('pf'))
      ? 'both'
      : (templateAspects[0] ?? tagAspect);
  if (!aspect) {
    countUnknown(unknownAspects, templates.map((template) => template.args?.['2']).join(', '));
    return [];
  }

  const forms = entry.forms ?? [];
  const canonical = forms
    .filter((form) => form.tags?.includes('canonical'))
    .map((form) => form.form);
  const headwords = canonical.length
    ? canonical
    : templates.map((template) => template.args?.['1']).filter(Boolean);
  if (!headwords.length) headwords.push(entry.word);
  // Wiktionary lists the usual partner first: pf=, then pf2=, and so on
  const partners = [];
  for (const template of templates) {
    for (const [argument, value] of Object.entries(template.args ?? {})) {
      if (/^(?:pf|impf)\d*$/.test(argument)) partners.push(...String(value).split(/[,;]/));
    }
  }
  for (const form of forms) {
    const isPartner = form.tags?.some((tag) => tag === 'perfective' || tag === 'imperfective');
    if (isPartner && !form.tags.includes('canonical')) partners.push(form.form);
  }
  const normalizedPartners = unique(partners.map(normalizeHeadword).filter(Boolean));
  return unique(headwords.map(normalizeHeadword).filter(Boolean)).map((word) => ({
    key: keyOf(word),
    stressed: stressedForm(word),
    aspect,
    partners: normalizedPartners.filter((partner) => keyOf(partner) !== keyOf(word)),
    sources: 'wikt',
  }));
}

/**
 * Joins enabled verb words to the verbs table and restores partner stress from word metadata.
 * @returns {import('../../src/validators/ru-aspect/dictionary').AspectEntry[]}
 */
export function openRussianAspects(data, unknownAspects = new Map()) {
  const words = data.words.filter(
    (word) => !['1', 'true'].includes(String(word.disabled).toLowerCase()),
  );
  const wordsById = new Map(words.map((word) => [word.id, word]));
  const stressedByKey = new Map();
  for (const word of words) {
    const accented = normalizeHeadword(word.accented);
    if (accented) stressedByKey.set(keyOf(accented), accented);
  }
  const entries = [];
  for (const verb of data.verbs) {
    const word = wordsById.get(verb.word_id);
    if (word?.type !== 'verb') continue;
    const aspect = normalizeAspect(verb.aspect);
    if (!aspect) {
      countUnknown(unknownAspects, verb.aspect);
      continue;
    }
    const headword = normalizeHeadword(word.accented);
    if (!headword) continue;
    const partners = String(verb.partner ?? '')
      .split(/[,;/\s]+/)
      .map((value) => {
        const reference = wordsById.get(value.trim());
        const form = normalizeHeadword(reference?.accented ?? value);
        return form.includes(ACUTE) || form.includes('ё')
          ? form
          : (stressedByKey.get(keyOf(form)) ?? form);
      })
      .filter(Boolean);
    entries.push({
      key: keyOf(headword),
      stressed: stressedForm(headword),
      aspect,
      partners: unique(partners).filter((partner) => keyOf(partner) !== keyOf(headword)),
      sources: 'or',
    });
  }
  return entries;
}

function headwordId(entry) {
  return `${entry.key}\t${entry.stressed}`;
}

/** Keeps Wiktionary's facts per stressed headword and applies manual overrides last. */
export function mergeAspects(wiktionary, openRussian, supplement = []) {
  const primary = new Map();
  for (const entry of wiktionary) {
    const id = headwordId(entry);
    const entries = primary.get(id) ?? [];
    const sameAspect = entries.find((candidate) => candidate.aspect === entry.aspect);
    if (sameAspect) sameAspect.partners = unique([...sameAspect.partners, ...entry.partners]);
    else entries.push({ ...entry, partners: [...entry.partners] });
    primary.set(id, entries);
  }
  const conflicts = [];
  const fallback = new Map();
  for (const entry of openRussian) {
    const id = headwordId(entry);
    const known = primary.get(id);
    if (known) {
      if (!known.some((candidate) => candidate.aspect === entry.aspect))
        conflicts.push({
          word: entry.stressed || entry.key,
          wiktionary: known.map((candidate) => candidate.aspect).join('/'),
          openRussian: entry.aspect,
        });
      for (const candidate of known) candidate.sources = 'wikt,or';
    } else {
      const identity = `${id}\t${entry.aspect}`;
      const previous = fallback.get(identity);
      fallback.set(identity, {
        ...entry,
        partners: unique([...(previous?.partners ?? []), ...entry.partners]),
      });
    }
  }
  const overridden = new Set(supplement.map(headwordId));
  const entries = [...[...primary.values()].flat(), ...fallback.values()].filter(
    (entry) => !overridden.has(headwordId(entry)),
  );
  entries.push(...supplement);
  entries.sort((left, right) => {
    const a = `${headwordId(left)}\t${left.aspect}`;
    const b = `${headwordId(right)}\t${right.aspect}`;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  return { entries, conflicts };
}

/** Reads manual rows in the same format as the generated dictionary, allowing comments. */
export function parseSupplement(text) {
  const lines = text.split('\n').filter((line) => line && !line.startsWith('#'));
  if (lines.shift() !== HEADER) throw new Error('Invalid aspect supplement header.');
  return lines.map((line) => {
    const [key, stressed, aspect, partners, sources, extra] = line.split('\t');
    if (
      extra !== undefined ||
      !key ||
      key !== keyOf(normalizeHeadword(key)) ||
      !['impf', 'pf', 'both'].includes(aspect) ||
      !/^(wikt|or|wikt,or)$/.test(sources ?? '')
    ) {
      throw new Error(`Invalid aspect supplement row: ${line}`);
    }
    return {
      key,
      stressed,
      aspect,
      partners: partners ? partners.split(',').map((partner) => partner.trim()) : [],
      sources,
    };
  });
}

/** Serializes deterministically so the compressed and Python-facing files contain identical rows. */
export function serializeAspects(entries) {
  return `${HEADER}\n${entries.map((entry) => [entry.key, entry.stressed, entry.aspect, entry.partners.join(','), entry.sources].join('\t')).join('\n')}\n`;
}

/** Marks a partner in the partners column that learners rarely need, as in `~упо́мнить`. */
export const RARE = '~';
/**
 * A partner that OpenRussian ranks this many times less frequent than its headword is rare,
 * as упо́мнить (rank 22,859) is for по́мнить (rank 226).
 */
const RARE_RANK_RATIO = 10;
/** Partners ranked among the most frequent words are never rare by rank. */
const RARE_RANK_FLOOR = 10_000;

/**
 * Collects what OpenRussian says about common verbs: the frequency rank of every enabled verb
 * (undefined when unranked), and the partners its verb table lists for each headword.
 */
export function openRussianUsage(data, openRussianEntries) {
  const rankByKey = new Map();
  for (const word of data.words) {
    if (word.type !== 'verb' || ['1', 'true'].includes(String(word.disabled).toLowerCase())) {
      continue;
    }
    const key = keyOf(normalizeHeadword(word.accented));
    if (!key) continue;
    const rank = word.rank ? Number(word.rank) : undefined;
    const known = rankByKey.get(key);
    rankByKey.set(key, known === undefined || (rank !== undefined && rank < known) ? rank : known);
  }

  const listedPartners = new Map();
  for (const entry of openRussianEntries) {
    const partners = listedPartners.get(entry.key) ?? new Set();
    for (const partner of entry.partners) partners.add(keyOf(partner));
    listedPartners.set(entry.key, partners);
  }

  return { rankByKey, listedPartners };
}

function isRarePartner(headwordKey, partnerKey, { rankByKey, listedPartners }) {
  if (listedPartners.get(headwordKey)?.has(partnerKey)) return false;
  if (!rankByKey.has(partnerKey)) return true;

  const partnerRank = rankByKey.get(partnerKey);
  const headwordRank = rankByKey.get(headwordKey);
  if (partnerRank === undefined || headwordRank === undefined) return false;
  return partnerRank > RARE_RANK_FLOOR && partnerRank > RARE_RANK_RATIO * headwordRank;
}

/**
 * Prefixes rare partners with `~`: those OpenRussian neither lists as an enabled verb nor as this
 * headword's partner, and those it ranks far below the headword. Manual rows stay as written.
 *
 * @returns the number of partners marked rare
 */
export function markRarePartners(entries, usage, supplement = []) {
  const manual = new Set(supplement.map(headwordId));
  let marked = 0;

  for (const entry of entries) {
    if (manual.has(headwordId(entry))) continue;
    entry.partners = entry.partners.map((partner) => {
      if (!isRarePartner(entry.key, keyOf(partner), usage)) return partner;
      marked++;
      return `${RARE}${partner}`;
    });
  }

  return marked;
}

const INFINITIVE = /(?:ть|ти|чь|ться|тись|чься)$/u;

/** The validator only looks up infinitives, so the web asset leaves out every other row. */
export function infinitiveEntries(entries) {
  return entries.filter((entry) => INFINITIVE.test(entry.key));
}

export const REVIEW_HEADER = 'reason\tkey\tstressed\taspect\tpartners\tsources\tdetail';

/**
 * Lists rows for a person to check: aspect conflicts between the sources, and OpenRussian verbs
 * with three or more common partners or with only rare ones.
 */
export function serializeReviewRows(entries, conflicts, usage) {
  const rows = [];
  const row = (reason, entry, detail = '') =>
    [
      reason,
      entry.key,
      entry.stressed,
      entry.aspect,
      entry.partners.join(','),
      entry.sources,
      detail,
    ].join('\t');
  const entriesByStressed = new Map(entries.map((entry) => [entry.stressed || entry.key, entry]));

  for (const conflict of conflicts) {
    const entry = entriesByStressed.get(conflict.word);
    const detail = `wikt=${conflict.wiktionary}, or=${conflict.openRussian}`;
    if (entry) rows.push(row('conflict', entry, detail));
  }
  for (const entry of entries) {
    if (!usage.rankByKey.has(entry.key) || !entry.partners.length) continue;
    const common = entry.partners.filter((partner) => !partner.startsWith(RARE));
    if (common.length >= 3) rows.push(row('many-partners', entry));
    else if (!common.length) rows.push(row('only-rare', entry));
  }

  return `${REVIEW_HEADER}\n${rows.join('\n')}\n`;
}
