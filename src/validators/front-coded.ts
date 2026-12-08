/** Lines between the points where a lookup can start decoding. */
const BLOCK_SIZE = 64;
const KEY_END = '\t';

/**
 * A sorted list of lines, each stored as the length of the prefix it shares with the previous
 * line (one base-36 character) plus the rest of the line. `scripts/lib/front-code.mjs` writes it.
 *
 * Loading walks the list once in a reused character buffer, checks the order, and keeps every
 * 64th line and where it starts. Only those lines become strings, which keeps loading fast. A
 * lookup binary-searches their keys and decodes at most 64 lines.
 *
 * A line is `key` or `key<TAB>payload`. The tab sorts before every letter, so the lines are in
 * key order.
 */
export class FrontCodedList {
  private readonly blockLines: string[] = [];
  private readonly blockKeys: string[] = [];
  private readonly blockOffsets: number[] = [];

  constructor(private readonly text: string) {
    let line: Uint16Array = new Uint16Array(256);
    let length = 0;
    let offset = 0;

    for (let index = 0; offset < text.length; index++) {
      const shared = Number.parseInt(text[offset], 36);
      const end = text.indexOf('\n', offset);
      if (end < 0) throw new Error(`Front-coded list: line ${index + 1} has no line break.`);
      if (!this.followsInOrder(line, length, shared, offset + 1, end)) {
        throw new Error(`Front-coded list is not sorted at line ${index + 1}.`);
      }

      const newLength = shared + end - offset - 1;
      if (newLength > line.length) line = growTo(line, newLength);
      for (let source = offset + 1; source < end; source++) {
        line[shared + source - offset - 1] = text.charCodeAt(source);
      }
      length = newLength;

      if (index % BLOCK_SIZE === 0) {
        const decoded = String.fromCharCode(...line.subarray(0, length));
        this.blockLines.push(decoded);
        this.blockKeys.push(keyOf(decoded));
        this.blockOffsets.push(offset);
      }
      offset = end + 1;
    }
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  /** Returns the payload of a key, `''` for a key without one, or undefined for a missing key. */
  get(key: string): string | undefined {
    const block = this.findBlock(key);
    if (block < 0) return undefined;

    let line = this.blockLines[block];
    let offset = this.blockOffsets[block];
    for (let index = 0; index < BLOCK_SIZE && offset < this.text.length; index++) {
      const end = this.text.indexOf('\n', offset);
      if (index > 0) {
        const shared = Number.parseInt(this.text[offset], 36);
        line = line.slice(0, shared) + this.text.slice(offset + 1, end);
      }

      const lineKey = keyOf(line);
      if (lineKey === key) return line.slice(key.length + 1);
      // the list is sorted, so passing the key means it is missing
      if (lineKey > key) return undefined;
      offset = end + 1;
    }

    return undefined;
  }

  /** Whether the line stored between `start` and `end` sorts after the previous (or empty) line. */
  private followsInOrder(
    previous: Uint16Array,
    previousLength: number,
    shared: number,
    start: number,
    end: number,
  ): boolean {
    if (shared > previousLength) return false;
    // the stored prefix length is capped at 35, so the lines may share more than it says
    for (let index = 0; ; index++) {
      if (start + index === end) return false;
      if (shared + index === previousLength) return true;
      const next = this.text.charCodeAt(start + index);
      if (next !== previous[shared + index]) return next > previous[shared + index];
    }
  }

  /** Finds the last block whose first key is not after `key`, or -1 if there is none. */
  private findBlock(key: string): number {
    let low = 0;
    let high = this.blockKeys.length - 1;
    if (high < 0 || key < this.blockKeys[0]) return -1;

    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.blockKeys[middle] <= key) low = middle;
      else high = middle - 1;
    }

    return low;
  }
}

function growTo(buffer: Uint16Array, length: number): Uint16Array {
  const grown = new Uint16Array(Math.max(length, buffer.length * 2));
  grown.set(buffer);
  return grown;
}

function keyOf(line: string): string {
  const end = line.indexOf(KEY_END);
  return end < 0 ? line : line.slice(0, end);
}
