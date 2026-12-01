/**
 * The status pill's tap sequencer (mobile UI pass, item 1), apart from React so tests can drive it.
 * It takes the pill's presses (pointer down) and the long-press detector's results, and decides
 * between one tap and a double-tap:
 *
 *   Busy tap     Tony is busy (listening / thinking / a card waiting / speaking / holding): the
 *                tap is the stop and runs AT ONCE. It is never held back for double-tap detection.
 *   Resting tap  Tony rests (idle / error), the mic locked or not: the tap waits `windowMs`
 *                (~250 ms) for a second press. None: `onSingle` (unlock a locked mic, or talk).
 *   Double-tap   A second press starting within `windowMs` of a tap, released as a tap: `onDouble`
 *                (lock the mic), from any state; the waiting single never runs. After a busy tap
 *                the stop has already run; the second tap adds the lock.
 *
 * The window runs from the first tap's release to the second press's start (the usual double-tap
 * rule): a second press that began in time holds the single back until it ends. Released as a tap
 * (or "late"): the double. A long-press: nothing more (Settings opened). Moved away: the held
 * single runs after all, since the first tap meant it.
 *
 * Pure apart from the timer (setTimeout, so fake timers drive it). `now` is injectable.
 *
 * Each tap may carry its gesture (the pill passes the DOM event of the release): the single runs
 * with the gesture of the tap it belongs to, so the voice side can check it was a real, trusted
 * press on the pill itself (the closed-orb restore-and-arm needs that).
 */

export const DOUBLE_TAP_MS = 250;

export interface PillTapHooks<G = unknown> {
  /** Is a tap right now a stop (Tony busy)? Read at each tap. */
  isBusy: () => boolean;
  /** A busy tap: stop Tony now. */
  onStop: () => void;
  /** A resting tap with no second press in the window, with that tap's gesture (if it carried one). */
  onSingle: (gesture: G | undefined) => void;
  /** A double-tap. */
  onDouble: () => void;
  windowMs?: number;
  now?: () => number;
}

export interface PillTaps<G = unknown> {
  /** A press started (pointer down). */
  press: () => void;
  /** The press ended as a tap (the detector's "tap"), with the gesture that ended it. */
  tap: (gesture?: G) => void;
  /** A stop press released after Tony went to rest ("late"): never a single tap of its own, but
   * it still completes a double-tap begun by the tap before it. */
  lateTap: () => void;
  /** The press ended as nothing (moved off): a single it was holding back runs now. */
  drop: () => void;
  /** Drop any pending single and forget the last tap (a long-press fired, the pill unmounted). */
  cancel: () => void;
  /** A resting single tap is waiting (tests / debugging). */
  pending: () => boolean;
}

export function createPillTaps<G = unknown>({ isBusy, onStop, onSingle, onDouble, windowMs = DOUBLE_TAP_MS, now = Date.now }: PillTapHooks<G>): PillTaps<G> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastTap: number | null = null;
  // The current press began inside the window: its tap release is the double.
  let second = false;
  // ... and it is holding back a resting single that was still waiting.
  let held = false;
  // The gesture of the tap whose single is waiting.
  let gesture: G | undefined;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const reset = () => {
    clear();
    lastTap = null;
    second = false;
    held = false;
    gesture = undefined;
  };
  const double = () => {
    reset();
    onDouble();
  };
  return {
    press() {
      if (lastTap !== null && now() - lastTap <= windowMs) {
        second = true;
        held = timer !== null;
        clear();
      } else {
        second = false;
        held = false;
      }
    },
    tap(g) {
      if (second) return double();
      reset();
      if (isBusy()) {
        lastTap = now();
        return onStop();
      }
      lastTap = now();
      gesture = g;
      timer = setTimeout(() => {
        const mine = gesture;
        timer = null;
        lastTap = null;
        gesture = undefined;
        onSingle(mine);
      }, windowMs);
    },
    lateTap() {
      if (second) double();
      else reset();
    },
    drop() {
      const run = second && held;
      const mine = gesture;
      reset();
      if (run) onSingle(mine);
    },
    cancel: reset,
    pending: () => timer !== null || held,
  };
}
