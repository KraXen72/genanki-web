/**
 * Calibration against the user's vetted Anki deck, exported by `scripts/export-vetted-notes.py`.
 *
 * The notes are personal, so the fixture is gitignored and these tests are skipped without it.
 * Set `CALIBRATE=1` to write per-rule counts to /tmp/genanki-validator-calibration.json.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { normalizeNotes } from '../src/core/normalize';
import { bundledPacks } from '../src/core/packs';
import { validateNotes } from '../src/validators';
import type { Finding } from '../src/validators/report';

const VETTED_NOTES = new URL('./fixtures/private/vetted-notes.json', import.meta.url);
/** Notes from the `Mix` note with `лапша́` onward, written after stress marks became consistent. */
const CLEAN_TAIL_START_ID = 'ru:лапша:general';
const BATCH_SIZE = 30;
/** A review rule that fires on more notes than this share is too noisy and becomes a notice. */
const MAX_REVIEW_SHARE = 0.02;
/**
 * Notes with stray stress marks on one-syllable verbs and partners that list the verb itself.
 * The validator plan fixes these by hand in Anki; until then they would count as false alarms.
 */
const NOTES_FIXED_BY_HAND = new Set([
  'ru:скрыть:general',
  'ru:врать:general',
  'ru:ржать:general',
  'ru:грызть:general',
]);

const russian = bundledPacks().find((pack) => pack.manifest.key === 'russian-vocabulary')!;

interface BatchFinding extends Finding {
  batch: number;
}

/** Normalizes the notes as the compiler does and validates them in batches of 30. */
async function validateInBatches(notes: Record<string, unknown>[]): Promise<BatchFinding[]> {
  const findings: BatchFinding[] = [];
  for (let start = 0; start < notes.length; start += BATCH_SIZE) {
    const document = { notes: structuredClone(notes.slice(start, start + BATCH_SIZE)) };
    normalizeNotes(document, russian);
    const report = await validateNotes(russian, document.notes);
    findings.push(...report.findings.map((finding) => ({ ...finding, batch: start / BATCH_SIZE })));
  }
  return findings;
}

/** Counts the notes (or batches, for batch-level findings) each rule fired on. */
function countByRule(findings: BatchFinding[], severity: Finding['severity']) {
  const subjects = new Map<string, Set<string>>();
  for (const finding of findings) {
    if (finding.severity !== severity) continue;
    const subject = finding.noteId ?? `batch ${finding.batch}`;
    subjects.set(finding.rule, (subjects.get(finding.rule) ?? new Set()).add(subject));
  }
  return Object.fromEntries([...subjects].map(([rule, set]) => [rule, set.size]));
}

describe.skipIf(!existsSync(VETTED_NOTES))('validators on the vetted deck', () => {
  let notes: Record<string, unknown>[];
  let findings: BatchFinding[];
  let cleanTail: Set<string>;

  beforeAll(async () => {
    notes = JSON.parse(readFileSync(VETTED_NOTES, 'utf8'));
    findings = await validateInBatches(notes);
    const tailStart = notes.findIndex((note) => note.id === CLEAN_TAIL_START_ID);
    cleanTail = new Set(notes.slice(tailStart).map((note) => note.id as string));

    if (process.env.CALIBRATE) {
      const tailFindings = findings.filter((finding) => cleanTail.has(finding.noteId ?? ''));
      const counts = {
        notes: notes.length,
        cleanTail: cleanTail.size,
        errors: countByRule(findings, 'error'),
        tailErrors: countByRule(tailFindings, 'error'),
        reviews: countByRule(findings, 'review'),
        notices: countByRule(findings, 'notice'),
        tailErrorLines: tailFindings.filter((f) => f.severity === 'error').map((f) => f.text),
        reviewLines: findings.filter((f) => f.severity === 'review').map((f) => f.text),
        noticeLines: findings.filter((f) => f.severity === 'notice').map((f) => f.text),
      };
      writeFileSync('/tmp/genanki-validator-calibration.json', JSON.stringify(counts, null, 1));
    }
  }, 60_000);

  it('finds no errors in the clean tail', () => {
    const tailErrors = findings.filter(
      (finding) => finding.severity === 'error' && cleanTail.has(finding.noteId ?? ''),
    );

    expect(cleanTail.size).toBeGreaterThan(80);
    expect(tailErrors.map((finding) => finding.text)).toEqual([]);
  });

  it('keeps every review rule at or below 2% of notes', () => {
    const limit = Math.floor(notes.length * MAX_REVIEW_SHARE);
    const counted = findings.filter((finding) => !NOTES_FIXED_BY_HAND.has(finding.noteId ?? ''));

    const noisy = Object.entries(countByRule(counted, 'review')).filter(([, n]) => n > limit);

    expect(noisy).toEqual([]);
  });
});
