import { create } from "zustand";
import { isAndroidApp } from "@/stores/settings";
import type { QuickAction } from "./config";

/**
 * Lock-screen quick launch, live state. The Android side (QuickLaunch.kt) says whether a quick
 * launch is live, which action, and whether the phone is still locked; `security_quick_state`
 * also hands over the lock-screen gateway token, only while it is live over the lock screen.
 *
 * Over the lock screen (`overLock`): App.tsx shows only the quick screen, every gateway call uses
 * the lock-screen token (lib/gateway.ts), lib/platform.ts runs no app commands, and Tony's turns
 * go out marked `lockscreen` with the private-ask check (features/dispatcher/dispatch.ts).
 */
export interface QuickView {
  active: boolean;
  action: QuickAction | "";
  keyguardLocked: boolean;
  token?: string;
}

interface QuickState {
  view: QuickView | null;
  /** A private ask waiting for the fingerprint; the unlocked app sends it to Tony. */
  pendingAsk: string | null;
  set: (v: QuickView) => void;
  setPending: (t: string | null) => void;
}

export const useQuick = create<QuickState>((set) => ({
  view: null,
  pendingAsk: null,
  set: (view) => set({ view }),
  setPending: (pendingAsk) => set({ pendingAsk }),
}));

/** A quick launch live over the locked phone. Pure. */
export const isOverLock = (v: QuickView | null | undefined): boolean => !!v?.active && v.keyguardLocked;

/** Live over the lock screen right now. */
export const quickOverLock = (): boolean => isOverLock(useQuick.getState().view);

/** The lock-screen token while live over the lock screen, else null. */
export const quickToken = (): string | null => (quickOverLock() ? (useQuick.getState().view?.token ?? null) : null);

async function invoke<T>(cmd: string): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd);
}

export async function refreshQuick(): Promise<QuickView | null> {
  if (!isAndroidApp()) return null;
  try {
    const v = await invoke<QuickView>("security_quick_state");
    useQuick.getState().set(v);
    return v;
  } catch {
    // An app without the plugin (an older Rust side): never quick mode, never a blank app.
    if (!useQuick.getState().view) useQuick.getState().set({ active: false, action: "", keyguardLocked: false });
    return null;
  }
}

const QUICK_POLL_MS = 2000;
let started = false;
/** Android: read the state now and on every quick launch / unlock / screen-off. */
export function startQuickWatch(): void {
  if (started || !isAndroidApp()) return;
  started = true;
  void refreshQuick();
  void import("@tauri-apps/api/core")
    .then(({ addPluginListener }) => addPluginListener("quick-launch", "quick", () => void refreshQuick()))
    .catch(() => undefined);
  // Backstop: a missed event never leaves the quick screen up after an unlock (a cheap local call,
  // only while the app is on screen).
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void refreshQuick());
  window.setInterval(() => document.visibilityState === "visible" && void refreshQuick(), QUICK_POLL_MS);
}

/** Ask for the phone's own unlock (fingerprint first). `ask` is sent to Tony once unlocked. */
export async function requestUnlock(ask?: string): Promise<boolean> {
  if (ask) useQuick.getState().setPending(ask);
  try {
    const ok = await invoke<boolean>("security_quick_unlock");
    if (!ok) useQuick.getState().setPending(null);
    await refreshQuick();
    return ok;
  } catch {
    useQuick.getState().setPending(null);
    return false;
  }
}

/** Done: quick mode ends and the phone goes back to its lock screen. */
export async function exitQuick(): Promise<void> {
  try {
    await invoke("security_quick_exit");
  } finally {
    useQuick.getState().set({ active: false, action: "", keyguardLocked: useQuick.getState().view?.keyguardLocked ?? false });
  }
}

/** The private ask that waited for the fingerprint (taken once). */
export function takePendingAsk(): string | null {
  const t = useQuick.getState().pendingAsk;
  if (t) useQuick.getState().setPending(null);
  return t;
}
