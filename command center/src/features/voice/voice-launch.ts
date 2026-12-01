import { useBubble, useVoice } from "./voice-store";
import { lockedToggleStops } from "./voice-status";
import { toggleListening } from "./voice-controller";
import { MIC_LOCKED_MSG, micEnabled } from "./mic-gate";
import { flashMicLock } from "./MicLockBadge";
import { useToasts } from "@/features/reminders/notify";

/**
 * The voice launchers every surface shares: the floating orb (bubble), the top-left status pill,
 * the hotkeys and the native `voice-toggle` / `mic-locked` events. One path, so the mic lock and
 * the confirmation card behave the same whichever one is pressed.
 */

/** Phase 2 Part B: a launcher pressed while the mic is locked off says so instead of opening it. */
export function micLockedToast(): void {
  flashMicLock();
  useToasts.getState().push({ title: MIC_LOCKED_MSG, body: "Unlock it with the Mic switch to talk to Tony.", tone: "info" });
}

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
