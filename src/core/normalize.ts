import type { Pack } from './packs';

/** Zero-width space, word joiner, byte order mark and soft hyphen. ZWJ/ZWNJ stay for emoji. */
const INVISIBLE = /[\u200B\u2060\uFEFF\u00AD]/g;
// the note GUID derives from the ID, and the compiler normalizes the source itself
const SKIPPED_KEYS = new Set(['id', 'source']);

/**
 * Makes identical-looking text identical: NFC, no invisible characters, no repeated ASCII spaces.
 *
 * Keyboard and ASCII text come through unchanged. Newlines and non-breaking spaces are kept.
 */
export function normalizeText(text: string): string {
  const composed = text.normalize('NFC');
  return composed
    .replace(INVISIBLE, '')
    .replace(/ {2,}/g, ' ')
    .replace(/^ +| +$/g, '');
}

/** Normalizes every string inside a value in place, recording the paths that changed. */
function normalizeValue(value: unknown, path: string, changed: string[]): unknown {
  if (typeof value === 'string') {
    const normalized = normalizeText(value);
    if (normalized !== value) changed.push(path);
    return normalized;
  }
  if (value && typeof value === 'object') {
    const container = value as Record<string, unknown>;
    for (const key of Object.keys(container)) {
      if (!path && SKIPPED_KEYS.has(key)) continue;
      const childPath = path ? `${path}.${key}` : key;
      container[key] = normalizeValue(container[key], childPath, changed);
    }
  }
  return value;
}

/**
 * Normalizes the strings of every note before validation and describes the changes in one notice.
 *
 * Changed values are named by their Anki field, or by their input path when no field maps them.
 */
export function normalizeNotes(document: Record<string, unknown>, pack: Pack): string | undefined {
  if (!Array.isArray(document.notes)) return undefined;
  const fieldByPath = new Map(pack.manifest.fields.map((field) => [field.path, field.name]));

  const changes: string[] = [];
  let changedCount = 0;
  for (const note of document.notes) {
    if (!note || typeof note !== 'object') continue;
    const changedPaths: string[] = [];
    normalizeValue(note, '', changedPaths);
    if (!changedPaths.length) continue;

    const noteId = 'id' in note ? String(note.id) : '';
    const fields = changedPaths.map((path) => fieldByPath.get(path) ?? path);
    changes.push(`note "${noteId}", ${fields.join(', ')}`);
    changedCount += fields.length;
  }

  if (!changes.length) return undefined;
  const noun = changedCount === 1 ? 'field' : 'fields';
  return `Normalized ${changedCount} ${noun}: ${changes.join('; ')}.`;
}
