import { isAndroidApp } from "@/lib/platform";
import { installAndroidBack, type BackAction, type BackDeps, type BackState } from "@/lib/android-back";
import { useNav } from "@/stores/nav";
import { useNavPrefs } from "@/stores/nav-prefs";
import { useOverlays } from "@/stores/overlays";
import { useVoice } from "@/features/voice/voice-store";
import { useToasts } from "@/features/reminders/notify";
import { quickOverLock } from "@/features/quick/quick-store";
import { useLayout, type LayoutStore } from "@/core/widgets/layout-store";
import { useActiveSurface } from "@/core/widgets/surface-context";
import { backPage } from "@/core/widgets/subpages";

/**
 * The app's wiring for lib/android-back.ts: Tauri's own back-button listener (@tauri-apps/api/app
 * onBackButtonPress, Tauri 2.9+) and the stores the ladder reads. Nothing native is added here:
 * when the runtime has no back-button listener, `listen` resolves to null and Android's default
 * back stays as it is today.
 */

/** The layout whose pages and Edit layout back acts on: the home page on Command, else a page that claimed the top bar. */
function pageStore(): LayoutStore | null {
  if (useNav.getState().section === "command") return useLayout;
  const s = useActiveSurface.getState().store;
  return s === useLayout ? null : s;
}

function read(): Omit<BackState, "exitArmedAt" | "now"> {
  const nav = useNav.getState();
  const store = pageStore()?.getState();
  return {
    overLock: quickOverLock(),
    pendingConfirm: !!useVoice.getState().pending,
    overlays: useOverlays.getState().stack.length,
    editing: !!store?.editing,
    section: nav.section,
    subPage: store ? backPage(store) : null,
    stackDepth: nav.stack.length,
    backExit: useNavPrefs.getState().backExit,
  };
}

function apply(a: BackAction): void {
  switch (a.kind) {
    case "close-overlay":
      useOverlays.getState().closeTop();
      return;
    case "stop-editing":
      pageStore()?.getState().setEditing(false);
      return;
    case "sub-page":
      pageStore()?.getState().setActivePage(a.page);
      return;
    case "pop":
      if (!useNav.getState().goBack()) useNav.getState().go("command");
      return;
    case "home":
      useNav.getState().go("command");
      return;
    default:
      return;
  }
}

function armToast(ms: number): void {
  const t = useToasts.getState();
  const id = t.push({ title: "Press back again to exit", tone: "info" });
  setTimeout(() => useToasts.getState().dismiss(id), ms);
}

async function listen(handler: () => void): Promise<(() => void) | null> {
  try {
    const app = await import("@tauri-apps/api/app");
    if (typeof app.onBackButtonPress !== "function") return null;
    const l = await app.onBackButtonPress(() => handler());
    return () => void l.unregister().catch(() => undefined);
  } catch {
    // An older runtime without the listener: back keeps Android's default.
    return null;
  }
}

export const appBackDeps = (): BackDeps => ({
  isAndroid: isAndroidApp,
  overLock: quickOverLock,
  listen,
  read,
  apply,
  armToast,
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
});

/** MainApp mounts this once (useEffect). */
export const installAppBack = (): (() => void) => installAndroidBack(appBackDeps());
