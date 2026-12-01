/**
 * Which app this is, with no imports, so any module (stores/settings.ts included) can ask at load
 * time. `lib/platform.ts` and `stores/settings.ts` both re-export these; feature code imports them
 * from `@/lib/platform`.
 *
 * - Desktop app: Tauri on the PC. Its Rust side runs on the PC, so it can reach 127.0.0.1 services.
 * - Android app: Tauri too, but its Rust side runs on the phone. 127.0.0.1 is the phone itself;
 *   everything PC-side goes through the gateway.
 * - Browser (PWA): no Tauri at all; everything goes through the gateway.
 */

/** Any Tauri shell (the desktop app or the Android app). Not a "PC-only" test: use `isDesktopApp()`. */
export const isTauri = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The Android (Tauri) app. */
export function isAndroidApp(): boolean {
  return isTauri() && typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

/**
 * The desktop app: Tauri on the PC. Use this (never `isTauri()`) for every "PC-only" decision:
 * Rust commands that probe local services, start processes or read the PC's files.
 */
export function isDesktopApp(): boolean {
  return isTauri() && !isAndroidApp();
}

/**
 * The UI platform for layouts, themes and the widget registry. "desktop" is the desktop app;
 * "mobile" is everything else (the Android app and the browser PWA), which has no desktop engine
 * of its own. The two keep separate layout and appearance settings (core rule).
 */
export type UiPlatform = "desktop" | "mobile";

export const UI_PLATFORMS: readonly UiPlatform[] = ["desktop", "mobile"];

export function uiPlatform(): UiPlatform {
  return isDesktopApp() ? "desktop" : "mobile";
}
