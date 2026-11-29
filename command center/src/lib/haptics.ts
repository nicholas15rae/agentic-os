/**
 * Hold-to-switch haptics. Android: the system's own haptic feedback through Rust (HapticsPlugin.kt),
 * so the phone's touch-feedback setting applies. Elsewhere: navigator.vibrate where it exists.
 * Settings → Appearance → Navigation can turn them off.
 */
import { native } from "./platform";
import { isAndroidApp } from "@/stores/settings";
import { useNavPrefs } from "@/stores/nav-prefs";

export type HapticKind = "tick" | "land" | "open";

/** Fallback vibration lengths (ms): a tick is barely there, landing is firmer. */
export const VIBRATE_MS: Record<HapticKind, number> = { tick: 6, open: 14, land: 22 };

export function haptic(kind: HapticKind): void {
  if (!useNavPrefs.getState().haptics) return;
  const fallback = () => {
    try {
      navigator.vibrate?.(VIBRATE_MS[kind]);
    } catch {
      /* no vibration here */
    }
  };
  if (isAndroidApp()) {
    void native<boolean>("haptic", { kind })
      .then((done) => done || fallback())
      .catch(fallback);
  } else fallback();
}
