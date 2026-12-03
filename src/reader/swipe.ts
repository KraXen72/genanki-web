export type Swipe = 'up' | 'left' | 'right';

/** Minimum travel, in CSS pixels, for a touch to count as a swipe. */
const MIN_DISTANCE = 60;
/** The main direction must be this many times longer than the other one. */
const DOMINANCE = 1.5;

/** Classifies a finished touch by how far it moved; short or diagonal moves are not swipes. */
export function classifySwipe(dx: number, dy: number): Swipe | undefined {
  const horizontal = Math.abs(dx);
  const vertical = Math.abs(dy);

  if (horizontal >= MIN_DISTANCE && horizontal >= vertical * DOMINANCE) {
    return dx < 0 ? 'left' : 'right';
  }
  if (-dy >= MIN_DISTANCE && vertical >= horizontal * DOMINANCE) return 'up';
  return undefined;
}

/** A finger that rests this long before moving is selecting text, not swiping. */
const LONG_PRESS_MS = 350;

function hasTextSelection(): boolean {
  const selection = globalThis.getSelection?.();
  return !!selection && !selection.isCollapsed && selection.toString().trim() !== '';
}

/** Calls `onSwipe` for swipes anywhere on the page until the returned function is called. */
export function listenForSwipes(
  onSwipe: (swipe: Swipe) => void,
  ignore: (target: EventTarget | null) => boolean,
  scrollPosition: () => number = () => 0,
): () => void {
  let start: { x: number; y: number; time: number; moved: boolean; scroll: number } | undefined;

  const onStart = (event: TouchEvent) => {
    // pinch zoom and touches on sliders or the settings are not swipes
    start =
      event.touches.length === 1 && !ignore(event.target)
        ? {
            x: event.touches[0].clientX,
            y: event.touches[0].clientY,
            time: event.timeStamp,
            moved: false,
            scroll: scrollPosition(),
          }
        : undefined;
  };
  const onMove = (event: TouchEvent) => {
    if (!start || start.moved || event.touches.length !== 1) {
      if (event.touches.length > 1) start = undefined;
      return;
    }
    const touch = event.touches[0];
    if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) < 10) return;
    start.moved = true;
    // a long press before moving starts or extends a text selection
    if (event.timeStamp - start.time > LONG_PRESS_MS) start = undefined;
  };
  const onEnd = (event: TouchEvent) => {
    if (!start || event.changedTouches.length !== 1) return;
    const touch = event.changedTouches[0];
    const swipe = classifySwipe(touch.clientX - start.x, touch.clientY - start.y);
    // a vertical drag that scrolled an overflowing card was reading, not answering; a sideways
    // swipe still answers even if the card moved a little on the way
    const scrolled = scrollPosition() !== start.scroll;
    start = undefined;
    if (!swipe || hasTextSelection()) return;
    if (swipe === 'up' && scrolled) return;
    onSwipe(swipe);
  };
  const onCancel = () => (start = undefined);

  window.addEventListener('touchstart', onStart, { passive: true });
  window.addEventListener('touchmove', onMove, { passive: true });
  window.addEventListener('touchend', onEnd, { passive: true });
  window.addEventListener('touchcancel', onCancel, { passive: true });
  return () => {
    window.removeEventListener('touchstart', onStart);
    window.removeEventListener('touchmove', onMove);
    window.removeEventListener('touchend', onEnd);
    window.removeEventListener('touchcancel', onCancel);
  };
}
