import type { VoiceState } from "./voice-store";

/** Where the current voice turn came from. Follow-up and barge-in listens inherit their parent turn's origin. */
export type TurnOrigin = "tap" | "wake" | "text";

export type ToggleAction = "submit" | "hard-stop" | "stop-voice" | "start";

/**
 * What the mic button / orb / hotkey does in each state. While listening it only submits
 * once the VAD has actually heard speech — stopping before that never sends silence to
 * Whisper (which invents "Thank you." from it).
 */
export function toggleAction(state: VoiceState, heardSpeech: boolean): ToggleAction {
  switch (state) {
    case "listening":
      return heardSpeech ? "submit" : "hard-stop";
    case "transcribing":
    case "thinking":
      return "hard-stop";
    case "speaking":
    case "holding": // the HUD's Resume button resumes; the mic button / Esc end everything
      return "stop-voice";
    default:
      return "start";
  }
}

/**
 * Mic locked off: may the mic button / hotkey still act? Only to STOP something (Tony speaking or
 * holding, a turn thinking / transcribing). From rest (idle / error / a pending card) a toggle
 * would open a listen, so it only says why (the "mic locked" toast).
 */
export function lockedToggleStops(state: VoiceState): boolean {
  return toggleAction(state, false) !== "start";
}

/**
 * Is a press on a stop control (the status pill, the bubble orb) a stop right now? Anything but
 * resting (idle / error) is Tony busy: listening, thinking, a card waiting, speaking or holding.
 * While busy, no long-press or drag may swallow the press; any press acts as the tap on release.
 */
export function pressIsStop(state: VoiceState): boolean {
  return state !== "idle" && state !== "error";
}

export type PillLabel ="Mic off" | "Standby" | "Listening" | "Thinking" | "Speaking" | "Holding";

/**
 * The top-left status pill's word, shown at every width. A locked-off mic wins over everything
 * (the pill never says Listening while the line is dead). "error" is a resting state (capture has
 * already stopped), so it reads Standby; a turn being transcribed, planned or waiting on its
 * confirmation card reads Thinking.
 */
export function pillLabel(state: VoiceState, micOff: boolean): PillLabel {
  if (micOff) return "Mic off";
  switch (state) {
    case "listening":
      return "Listening";
    case "transcribing":
    case "thinking":
    case "confirming":
      return "Thinking";
    case "speaking":
      return "Speaking";
    case "holding":
      return "Holding";
    default:
      return "Standby";
  }
}

const TRAILING_ACTIVE = /\bACTIVE\s*$/i;

/** The pill's subtitle stem: a default "TONY ACTIVE" loses its live word (the pill label says it);
 * any other custom subtitle is kept verbatim. */
export const pillSubtitle = (subtitle: string): string => subtitle.replace(TRAILING_ACTIVE, "").trim();

/**
 * Header subtitle with a live status. A subtitle ending in "ACTIVE" (the default
 * "TONY ACTIVE") swaps that word for ACTIVE/STANDBY; any other custom subtitle is kept
 * verbatim and the caller shows a separate state chip instead.
 */
export function headerSubtitle(subtitle: string, live: boolean, holding = false): { text: string; chip: boolean } {
  if (!TRAILING_ACTIVE.test(subtitle)) return { text: subtitle, chip: true };
  return { text: subtitle.replace(TRAILING_ACTIVE, holding ? "HOLDING" : live ? "ACTIVE" : "STANDBY"), chip: false };
}
