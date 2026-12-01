import type { Section } from "@/stores/nav";
import type { BackExit } from "@/stores/nav-prefs";

/**
 * UI redesign Phase 1, item 7: the Android back button stays in the app.
 *
 * `decideBack` is the whole ladder, pure:
 *   0. Quick launch over the lock screen: not ours (pass).
 *   1. A confirmation card is pending: nothing. Back never approves and never cancels a card.
 *   2. An overlay is open: close the topmost one (then Edit layout: leave it).
 *   3. A sub-page is open: back to the section's startup page (the home page too).
 *   4. Any section but Command: the previous place, or Command.
 *   5. Command: "Press back again to exit" (2 s), then leave; or nothing when backExit is "never".
 *
 * Leaving = Android's own back (the task goes to the background, so the voice service keeps
 * running): during the 2 s window the JS listener is let go, so the second press reaches Android.
 * There is no native piece yet (a BackPlugin with moveTaskToBack is parked for the native pass),
 * and no `exit()`: that needs a capability this phase doesn't add and would kill the voice service.
 */

/** The second press must come within this long of the first. */
export const EXIT_WINDOW_MS = 2000;

export interface BackState {
  /** The quick screen over the lock screen is up (it handles its own keys). */
  overLock: boolean;
  /** A confirmation card is waiting (useVoice.pending). */
  pendingConfirm: boolean;
  /** Registered overlays (stores/overlays.ts). */
  overlays: number;
  /** The page on screen is in Edit layout. */
  editing: boolean;
  section: Section;
  /** Where the sub-page rung goes (subpages.backPage of the page's layout), or null. */
  subPage: string | null;
  /** Places on the nav back stack. */
  stackDepth: number;
  backExit: BackExit;
  /** When the exit toast was armed (ms), or null. */
  exitArmedAt: number | null;
  now: number;
}

export type BackAction =
  | { kind: "pass" }
  | { kind: "noop"; why: "confirm" | "home-never" | "exit-unavailable" }
  | { kind: "close-overlay" }
  | { kind: "stop-editing" }
  | { kind: "sub-page"; page: string }
  | { kind: "pop" }
  | { kind: "home" }
  | { kind: "arm-exit" }
  | { kind: "exit" };

export const exitArmed = (armedAt: number | null, now: number): boolean => armedAt !== null && now - armedAt >= 0 && now - armedAt <= EXIT_WINDOW_MS;

/** The back ladder (see the file comment). Pure. */
export function decideBack(s: BackState): BackAction {
  if (s.overLock) return { kind: "pass" };
  if (s.pendingConfirm) return { kind: "noop", why: "confirm" };
  if (s.overlays > 0) return { kind: "close-overlay" };
  if (s.editing) return { kind: "stop-editing" };
  if (s.subPage) return { kind: "sub-page", page: s.subPage };
  if (s.section !== "command") return s.stackDepth > 0 ? { kind: "pop" } : { kind: "home" };
  if (s.backExit === "never") return { kind: "noop", why: "home-never" };
  return exitArmed(s.exitArmedAt, s.now) ? { kind: "exit" } : { kind: "arm-exit" };
}

/** What the installer needs from the app; injected so the wiring is testable without Tauri. */
export interface BackDeps {
  isAndroid: () => boolean;
  overLock: () => boolean;
  /** Start listening for back presses; resolves to the stop function, or null when unavailable. */
  listen: (handler: () => void) => Promise<(() => void) | null>;
  /** The live state, minus the exit timer (the installer owns that). */
  read: () => Omit<BackState, "exitArmedAt" | "now">;
  /** Carry out an action (never called for pass / noop / arm-exit / exit). */
  apply: (a: BackAction) => void;
  /** Show "Press back again to exit" for `ms`. */
  armToast: (ms: number) => void;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (t: unknown) => void;
}

/**
 * Listen for the Android back button and run the ladder. A no-op outside the Android app and
 * while the quick screen is over the lock screen. Returns the uninstall. The app's wiring
 * (Tauri's onBackButtonPress, the stores) is lib/android-back-live.ts.
 */
export function installAndroidBack(deps: BackDeps): () => void {
  if (!deps.isAndroid() || deps.overLock()) return () => undefined;
  let stop: (() => void) | null = null;
  let disposed = false;
  let armedAt: number | null = null;
  let rearm: unknown = null;

  const attach = () => {
    void deps
      .listen(onBack)
      .then((s) => {
        if (disposed || stop) s?.();
        else stop = s;
      })
      .catch(() => undefined);
  };
  const detach = () => {
    const s = stop;
    stop = null;
    try {
      s?.();
    } catch {
      /* already gone */
    }
  };

  function onBack() {
    // The lock screen's quick launch: never act behind it.
    if (deps.overLock()) return;
    const a = decideBack({ ...deps.read(), exitArmedAt: armedAt, now: deps.now() });
    if (a.kind === "pass" || a.kind === "noop") return;
    if (a.kind === "arm-exit") {
      armedAt = deps.now();
      deps.armToast(EXIT_WINDOW_MS);
      // Let go for the window: a second press reaches Android, which sends the app to the background.
      detach();
      rearm = deps.setTimer(() => {
        rearm = null;
        armedAt = null;
        if (!disposed && !stop) attach();
      }, EXIT_WINDOW_MS);
      return;
    }
    if (a.kind === "exit") return; // only reached when letting go failed; nothing else is safe to do
    armedAt = null;
    deps.apply(a);
  }

  attach();
  return () => {
    disposed = true;
    if (rearm !== null) deps.clearTimer(rearm);
    detach();
  };
}
