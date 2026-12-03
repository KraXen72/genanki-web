import { WORD } from './session';

export interface Segment {
  text: string;
  /** Index among the sentence's word tokens, or -1 for spaces and punctuation. */
  token: number;
}

/**
 * Splits a piece of a sentence into word tokens and the text between them. `first` is the index
 * of this piece's first token within the whole sentence, so pieces of one sentence line up with
 * its per-token word entries.
 */
export function segments(text: string, first = 0): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  let token = first;
  for (const match of text.matchAll(new RegExp(WORD.source, 'g'))) {
    if (match.index > last) out.push({ text: text.slice(last, match.index), token: -1 });
    out.push({ text: match[0], token: token++ });
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), token: -1 });
  return out;
}

export function tokenCount(text: string): number {
  return [...text.matchAll(new RegExp(WORD.source, 'g'))].length;
}

/** Splits a sentence into lines at sentence ends so long sentences pair with their Latin lines. */
export function lines(text: string): string[] {
  return text.split(/(?<=[.!?…])\s+(?=\S)/u);
}

/** Each line with the index of its first word token in the whole sentence. */
export function linesWithTokens(text: string): { line: string; first: number }[] {
  let first = 0;
  return lines(text).map((line) => {
    const entry = { line, first };
    first += tokenCount(line);
    return entry;
  });
}

/**
 * Where a small menu anchored at a word's bottom-left corner goes: below the word, flowing to
 * the right, moved left only as far as needed to stay inside the viewport, and above the word
 * when there is no room below it.
 */
export function menuPosition(
  word: { left: number; top: number; bottom: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8,
  gap = 4,
): { left: number; top: number } {
  const maxLeft = Math.max(margin, viewport.width - menu.width - margin);
  const left = Math.min(Math.max(margin, word.left), maxLeft);
  const below = word.bottom + gap;
  const fitsBelow = below + menu.height <= viewport.height - margin;
  const above = word.top - gap - menu.height;
  return { left, top: fitsBelow || above < margin ? below : above };
}
