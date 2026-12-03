// Ported from az4521/zam's sheetDrag tests, with the gesture code (used with permission).
import { describe, expect, it } from 'vitest';
import {
  ENGAGE_PX,
  dragOffset,
  shouldDismissSheet,
  shouldEngageSheetDrag,
} from '../src/reader/sheetDrag';

describe('settings sheet drag', () => {
  it('tracks downward 1:1 and damps upward', () => {
    expect(dragOffset(100)).toBe(100);
    expect(dragOffset(-100)).toBeGreaterThan(-100);
    expect(dragOffset(-100)).toBeLessThan(0);
  });

  it('engages only on a mostly-vertical downward move past the threshold', () => {
    expect(shouldEngageSheetDrag(0, ENGAGE_PX)).toBe(false);
    expect(shouldEngageSheetDrag(0, ENGAGE_PX + 1)).toBe(true);
    expect(shouldEngageSheetDrag(30, 20)).toBe(false);
    expect(shouldEngageSheetDrag(0, -50)).toBe(false);
  });

  it('dismisses past 30% of height or on a fast flick', () => {
    expect(shouldDismissSheet(100, 400, 0)).toBe(false);
    expect(shouldDismissSheet(121, 400, 0)).toBe(true);
    expect(shouldDismissSheet(10, 400, 0.8)).toBe(true);
    expect(shouldDismissSheet(10, 400, -2)).toBe(false);
  });
});
