import { useBubble, useVoice } from "./voice-store";
import { lockedToggleStops, pressIsStop } from "./voice-status";
import { setMicEnabled, toggleListening } from "./voice-controller";
import { MIC_LOCKED_MSG, micEnabled, onMicChange } from "./mic-gate";
import { flashMicLock, useMicFlash } from "./MicLockBadge";
import { useToasts } from "@/features/reminders/notify";

/**
 * The voice launchers every surface shares: the floating orb (bubble), the top-left status pill,
 * the hotkeys and the native `voice-toggle` / `mic-locked` events. One path, so the mic lock and
 * the confirmation card behave the same whichever one is pressed.
 */

export const MIC_LOCKED_HINT = "Tap the Mic pill (top left) or the Mic switch to unlock it.";

/** Phase 2 Part B: a launcher pressed while the mic is locked off says so instead of opening it.
 * One toast at a time: while one is still showing, a further press only flashes the badges. */
export function micLockedToast(): void {
  flashMicLock();
  const toasts = useToasts.getState();
  if (toasts.toasts?.some((t) => t.title === MIC_LOCKED_MSG)) return;
  toasts.push({ title: MIC_LOCKED_MSG, body: MIC_LOCKED_HINT, tone: "info" });
}

/**
 * The mic was unlocked (from any surface): clear every trace of the locked-mic warning, the
 * toast(s), the badge flash, and the voice error a locked tap left behind.
 */
export function clearMicLockedState(): void {
  const toasts = useToasts.getState();
  for (const t of toasts.toasts ?? []) if (t.title === MIC_LOCKED_MSG) toasts.dismiss(t.id);
  if (useMicFlash.getState().at) useMicFlash.setState({ at: 0 });
  const v = useVoice.getState();
  if (v.error === MIC_LOCKED_MSG) v.setError(null);
}

onMicChange((on) => {
  if (on) clearMicLockedState();
});

/** A launcher press: while locked off, one that would OPEN the mic only toasts; stopping Tony
 * (speaking / thinking) still works, it never opens anything. */
export function launchToggle(): void {
  if (!micEnabled() && !lockedToggleStops(useVoice.getState().state)) return micLockedToast();
  toggleListening();
}

/**
 * The status pill's busy tap: the stop, at once, exactly an orb tap (it never opens a locked mic).
 * It does not bring a closed bubble back: a stop is only a stop.
 */
export function pillTap(): void {
  launchToggle();
}

let unlocking: Promise<boolean> | null = null;

/**
 * Unlock the mic from the pill: exactly the Mic switch's path (`setMicEnabled(true)`: on the
 * desktop Rust must ack first, on the phone its own capture unlocks at once). It never starts a
 * listen. A refused unlock says so (and stays locked). One request at a time.
 */
export function unlockMicFromPill(): Promise<boolean> {
  unlocking ??= setMicEnabled(true)
    .then((on) => {
      if (on) clearMicLockedState();
      else {
        flashMicLock();
        useToasts.getState().push({ title: "Couldn't unlock the mic", body: "It stays locked off. Try the Mic switch in voice controls.", tone: "warn" });
      }
      return on;
    })
    .finally(() => (unlocking = null));
  return unlocking;
}

// Bumped by every pill lock: a restore-and-arm whose unlock was still in flight must not listen
// after a double-tap muted the mic again.
let lockGen = 0;

/** Lock the mic off from the pill (a double-tap). Applied at once: every capture stops first. */
export function lockMicFromPill(): void {
  lockGen++;
  void setMicEnabled(false);
}

/** The status pill's element (StatusPillView sets `data-status-pill`). */
export const STATUS_PILL_SELECTOR = "[data-status-pill]";

/**
 * Was this a real, trusted user gesture on the status pill itself? A DOM event (instanceof Event),
 * `isTrusted` (made by the browser from real input, never `dispatchEvent` / `.click()`), and its
 * target inside the pill. Tony (intents, tools), widgets, shortcuts handled on other surfaces and
 * any programmatic caller have no such event, so they can never restore-and-arm.
 */
export function isPillGesture(g: unknown): boolean {
  if (typeof Event === "undefined" || !(g instanceof Event) || g.isTrusted !== true) return false;
  const t = g.target as { closest?: (sel: string) => unknown } | null;
  return !!t && typeof t.closest === "function" && !!t.closest(STATUS_PILL_SELECTOR);
}

/**
 * The closed orb's restore-and-arm (mobile pass, Nic's addition to item 1). Deliberately NOT
 * exported: the only way in is `pillSingleTap` with a trusted gesture on the pill.
 *
 * Brings the bubble back where it was (`show()` keeps its side and position; `bubbleToPx` clamps it
 * on screen and onto that edge on every read), then arms the mic: a locked mic unlocks through the
 * Mic switch's own path first (a refusal stays locked and says so), then the listen starts as an
 * orb tap. A lock (double-tap) while the unlock was in flight, or Tony getting busy, cancels the listen.
 */
async function restoreAndArm(): Promise<void> {
  useBubble.getState().show();
  const gen = lockGen;
  if (!micEnabled()) {
    const on = await unlockMicFromPill();
    if (!on) return;
  }
  if (gen !== lockGen || !micEnabled() || pressIsStop(useVoice.getState().state)) return;
  launchToggle();
}

/**
 * The pill's resting single tap (it waited out the double-tap window), with that tap's gesture.
 * Anything but a trusted gesture on the pill itself is refused outright (see `isPillGesture`).
 *
 *   Bubble closed  bring it back at its last edge and arm the mic (unlock if locked, then listen).
 *   Mic locked     unlock it (no listen yet).
 *   Otherwise      an orb tap (talk).
 *
 * If Tony got busy during the window, a talk (or restore-and-arm) is dropped: it must not turn into
 * a stop he never saw coming.
 */
export function pillSingleTap(gesture: unknown): void {
  if (!isPillGesture(gesture)) return;
  const busy = pressIsStop(useVoice.getState().state);
  if (useBubble.getState().hidden) {
    if (!busy) void restoreAndArm();
    return;
  }
  if (!micEnabled()) {
    void unlockMicFromPill();
    return;
  }
  if (busy) return;
  launchToggle();
}
