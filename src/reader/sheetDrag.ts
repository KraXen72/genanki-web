/**
 * Swipe-down dismissal for a bottom sheet.
 *
 * Adapted from `src/lib/actions/sheetDrag.ts` in az4521/zam (https://github.com/az4521/zam),
 * GPL-3.0, used here with the author's permission. Changes: a framework-free function instead
 * of a Svelte action, and an `enabled` check so the gesture only runs while the dialog is laid
 * out as a bottom sheet.
 *
 * Touch events (not pointer events): the move listener is non-passive so an engaged drag can
 * preventDefault the native scroll, which pointer events cannot do once the browser has claimed
 * the touch. A drag engages only for a mostly-vertical downward move that began with every
 * scrollable ancestor inside the sheet at scrollTop 0, so scrolling a long sheet is left alone.
 * Engaged drags suppress the following click so a button under the finger does not fire.
 */

/** Movement before a drag engages, so taps on buttons survive jitter. */
export const ENGAGE_PX = 8;
/** Dismiss when dragged past this fraction of the sheet height. */
export const DISMISS_FRACTION = 0.3;
/** Dismiss on a flick faster than this (px/ms, downward). */
export const DISMISS_VELOCITY = 0.5;
/** A finger that rests this long before release has stopped flicking. */
export const FLICK_PAUSE_MS = 100;
const RUBBER_BAND = 0.25;
const SETTLE_MS = 200;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** 1:1 downward, damped upward. */
export function dragOffset(dy: number): number {
	return dy >= 0 ? dy : dy * RUBBER_BAND;
}

export function shouldEngageSheetDrag(dx: number, dy: number): boolean {
	return dy > ENGAGE_PX && dy > Math.abs(dx);
}

export function shouldDismissSheet(offset: number, height: number, velocity: number): boolean {
	return offset > height * DISMISS_FRACTION || velocity > DISMISS_VELOCITY;
}

/** The drag speed at release: the last move's speed, or 0 when the finger rested since then. */
export function releaseVelocity(lastMoveVelocity: number, lastMoveTime: number, releaseTime: number): number {
	return releaseTime - lastMoveTime > FLICK_PAUSE_MS ? 0 : lastMoveVelocity;
}

/** True when `target` or any ancestor up to `root` is scrolled away from the top. */
export function scrolledBelowTop(target: Element | null, root: HTMLElement): boolean {
	for (let element = target; element; element = element.parentElement) {
		if (element.scrollTop > 0) return true;
		if (element === root) break;
	}
	return false;
}

export function motionAllowed(): boolean {
	try {
		return !matchMedia("(prefers-reduced-motion: reduce)").matches;
	} catch {
		return true;
	}
}

export interface SheetDragOptions {
	onDismiss: () => void;
	/** Drag progress 0..1 (0 = resting, 1 = fully off-screen). */
	onProgress?: (progress: number) => void;
	/** The sheet to move when the gesture is read off another element, such as the backdrop. */
	sheet?: () => HTMLElement | undefined;
	/** Whether a new drag may start, e.g. only while the dialog is laid out as a bottom sheet. */
	enabled?: () => boolean;
}

/** Makes `node` drag its sheet down on a swipe; returns a function that removes the listeners. */
export function attachSheetDrag(node: HTMLElement, options: SheetDragOptions): () => void {
	let startX = 0;
	let startY = 0;
	let lastY = 0;
	let lastTime = 0;
	let velocity = 0;
	let armed = false;
	let engaged = false;
	let suppressClick = false;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;

	const sheet = () => options.sheet?.() ?? node;
	const height = () => sheet().offsetHeight || 1;

	function setOffset(px: number) {
		sheet().style.transform = px ? `translateY(${px}px)` : "";
		options.onProgress?.(Math.max(0, Math.min(1, px / height())));
	}

	function settle(toPx: number, done?: () => void) {
		clearTimeout(settleTimer);
		const element = sheet();
		if (!motionAllowed()) {
			element.style.transition = "";
			setOffset(toPx);
			done?.();
			return;
		}
		element.style.transition = `transform ${SETTLE_MS}ms ${EASE}`;
		setOffset(toPx);
		settleTimer = setTimeout(() => {
			element.style.transition = "";
			done?.();
		}, SETTLE_MS);
	}

	function onTouchStart(event: TouchEvent) {
		engaged = false;
		armed = false;
		if (event.touches.length !== 1 || options.enabled?.() === false) return;
		// a new touch during a settle or spring-back takes over from wherever the sheet is
		clearTimeout(settleTimer);
		sheet().style.transition = "";
		const target = event.target as Element | null;
		if (scrolledBelowTop(target, node)) return;
		// text or controls that opt out keep their own drag, e.g. sliders
		if (target?.closest?.("[data-sheet-no-drag]")) return;
		const touch = event.touches[0];
		startX = touch.clientX;
		startY = lastY = touch.clientY;
		lastTime = performance.now();
		velocity = 0;
		armed = true;
	}

	function onTouchMove(event: TouchEvent) {
		if (!armed || event.touches.length !== 1) return;
		const touch = event.touches[0];
		const dx = touch.clientX - startX;
		const dy = touch.clientY - startY;
		if (!engaged) {
			if (!shouldEngageSheetDrag(dx, dy)) {
				// an upward or sideways move hands the gesture back to the browser for good
				if (dy < -ENGAGE_PX || Math.abs(dx) > ENGAGE_PX) armed = false;
				return;
			}
			engaged = true;
		}
		if (event.cancelable) event.preventDefault();
		const now = performance.now();
		if (now > lastTime) velocity = (touch.clientY - lastY) / (now - lastTime);
		lastY = touch.clientY;
		lastTime = now;
		setOffset(dragOffset(dy));
	}

	function onTouchEnd(event: TouchEvent) {
		if (!engaged) {
			armed = false;
			return;
		}
		const touch = event.changedTouches[0];
		const offset = dragOffset(touch ? touch.clientY - startY : 0);
		const speed = releaseVelocity(velocity, lastTime, performance.now());
		const dismiss = event.type === "touchend" && shouldDismissSheet(offset, height(), speed);
		armed = engaged = false;
		suppressClick = true;
		setTimeout(() => (suppressClick = false), 400);
		if (dismiss) settle(height(), options.onDismiss);
		else settle(0);
	}

	function onClickCapture(event: MouseEvent) {
		if (!suppressClick) return;
		suppressClick = false;
		event.preventDefault();
		event.stopPropagation();
	}

	node.addEventListener("touchstart", onTouchStart, { passive: true });
	node.addEventListener("touchmove", onTouchMove, { passive: false });
	node.addEventListener("touchend", onTouchEnd);
	node.addEventListener("touchcancel", onTouchEnd);
	node.addEventListener("click", onClickCapture, true);

	return () => {
		clearTimeout(settleTimer);
		node.removeEventListener("touchstart", onTouchStart);
		node.removeEventListener("touchmove", onTouchMove);
		node.removeEventListener("touchend", onTouchEnd);
		node.removeEventListener("touchcancel", onTouchEnd);
		node.removeEventListener("click", onClickCapture, true);
	};
}
