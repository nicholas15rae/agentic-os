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

/** The status pill's tap: bring the bubble back if it was closed, then exactly an orb tap. */
export function pillTap(): void {
  useBubble.getState().show();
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

/** Lock the mic off from the pill (a double-tap). Applied at once: every capture stops first. */
export function lockMicFromPill(): void {
  void setMicEnabled(false);
}

/**
 * The pill's resting single tap (it waited out the double-tap window): a locked mic unlocks (and
 * does not listen yet); an unlocked one is an orb tap (talk). If Tony got busy during the window,
 * the tap is dropped: it was meant as a talk, and must not turn into a stop he never saw coming.
 */
export function pillSingleTap(): void {
  if (!micEnabled()) {
    useBubble.getState().show();
    void unlockMicFromPill();
    return;
  }
  if (pressIsStop(useVoice.getState().state)) return;
  pillTap();
}
