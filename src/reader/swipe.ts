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

/** Calls `onSwipe` for swipes anywhere on the page until the returned function is called. */
export function listenForSwipes(
  onSwipe: (swipe: Swipe) => void,
  ignore: (target: EventTarget | null) => boolean,
): () => void {
  let start: { x: number; y: number } | undefined;

  const onStart = (event: TouchEvent) => {
    // pinch zoom and touches on sliders or the settings are not swipes
    start =
      event.touches.length === 1 && !ignore(event.target)
        ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
        : undefined;
  };
  const onEnd = (event: TouchEvent) => {
    if (!start || event.changedTouches.length !== 1) return;
    const touch = event.changedTouches[0];
    const swipe = classifySwipe(touch.clientX - start.x, touch.clientY - start.y);
    start = undefined;
    if (swipe) onSwipe(swipe);
  };
  const onCancel = () => (start = undefined);

  window.addEventListener('touchstart', onStart, { passive: true });
  window.addEventListener('touchend', onEnd, { passive: true });
  window.addEventListener('touchcancel', onCancel, { passive: true });
  return () => {
    window.removeEventListener('touchstart', onStart);
    window.removeEventListener('touchend', onEnd);
    window.removeEventListener('touchcancel', onCancel);
  };
}
