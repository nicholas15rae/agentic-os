import { create } from "zustand";
import { SETTINGS_TAB_EVENT, SETTINGS_TAB_KEY } from "./settings-tab";

/**
 * The open Settings tab (and each tab's open sub-tab), shared by the tab bar and the content
 * panels. Remembered for the session (sessionStorage; only id strings), and a deep link
 * (`requestSettingsTab`) switches it even while Settings is open.
 */
const TAB_IDS = ["services", "engine", "voice", "modes", "comms", "integrations", "business", "appearance", "security"];

/**
 * UI redesign Phase 1 (nothing buried): the long tabs split into sub-tabs. The confirmation gate
 * (Services) and the Security card are not in this map: they are always shown in their tabs.
 */
export const SUBTABS: Record<string, readonly { id: string; label: string }[]> = {
  business: [
    { id: "profiles", label: "Profiles" },
    { id: "coins", label: "Coins" },
    { id: "ids", label: "Signatures and IDs" },
  ],
  integrations: [
    { id: "os", label: "OS & privacy" },
    { id: "ai", label: "AI & models" },
    { id: "accounts", label: "Accounts" },
    { id: "pipelines", label: "Pipelines" },
  ],
  appearance: [
    { id: "look", label: "Look" },
    { id: "nav", label: "Navigation" },
    { id: "ambient", label: "Ambient" },
    { id: "identity", label: "Identity" },
  ],
};

export const SETTINGS_SUB_KEY = "cc.settings.sub";

/** True when `sub` is one of `tab`'s sub-tabs. Pure. */
export const isSubOf = (tab: string, sub: unknown): sub is string => typeof sub === "string" && !!SUBTABS[tab]?.some((s) => s.id === sub);

/** The sub-tab shown for `tab`: the remembered one if valid, else its first (null for a tab without sub-tabs). Pure. */
export function subOf(subs: Readonly<Record<string, string>>, tab: string): string | null {
  const list = SUBTABS[tab];
  if (!list?.length) return null;
  return isSubOf(tab, subs[tab]) ? subs[tab] : list[0].id;
}

function stored(): string {
  try {
    const t = sessionStorage.getItem(SETTINGS_TAB_KEY);
    return t && TAB_IDS.includes(t) ? t : "services";
  } catch {
    return "services";
  }
}

function storedSubs(): Record<string, string> {
  try {
    const raw = JSON.parse(sessionStorage.getItem(SETTINGS_SUB_KEY) ?? "{}") as unknown;
    const out: Record<string, string> = {};
    if (raw && typeof raw === "object") for (const [k, v] of Object.entries(raw)) if (isSubOf(k, v)) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

interface SettingsTabState {
  tab: string;
  /** Each tab's chosen sub-tab id (only valid ids are ever stored). */
  sub: Record<string, string>;
  /** Open `tab` (and its sub-tab `sub` when given and valid). An unknown tab changes nothing. */
  set: (tab: string, sub?: string) => void;
  /** Choose a tab's sub-tab without opening the tab. Unknown ids change nothing. */
  setSub: (tab: string, sub: string) => void;
}

export const useSettingsTab = create<SettingsTabState>((set, get) => {
  const saveSubs = (sub: Record<string, string>) => {
    try {
      sessionStorage.setItem(SETTINGS_SUB_KEY, JSON.stringify(sub));
    } catch {
      /* private mode */
    }
  };
  return {
    tab: stored(),
    sub: storedSubs(),
    set: (tab, sub) => {
      if (!TAB_IDS.includes(tab)) return;
      if (sub !== undefined && isSubOf(tab, sub)) {
        const next = { ...get().sub, [tab]: sub };
        set({ tab, sub: next });
        saveSubs(next);
      } else set({ tab });
      try {
        sessionStorage.setItem(SETTINGS_TAB_KEY, tab);
      } catch {
        /* private mode */
      }
    },
    setSub: (tab, sub) => {
      if (!isSubOf(tab, sub)) return;
      const next = { ...get().sub, [tab]: sub };
      set({ sub: next });
      saveSubs(next);
    },
  };
});

/** A deep link's detail (a tab id, or `{ tab, sub }`) applied to the store. Unknown shapes are ignored. */
export function applySettingsTabDetail(detail: unknown): void {
  if (typeof detail === "string") useSettingsTab.getState().set(detail);
  else if (detail && typeof detail === "object") {
    const d = detail as { tab?: unknown; sub?: unknown };
    if (typeof d.tab === "string") useSettingsTab.getState().set(d.tab, typeof d.sub === "string" ? d.sub : undefined);
  }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function")
  window.addEventListener(SETTINGS_TAB_EVENT, (e) => applySettingsTabDetail((e as CustomEvent<unknown>).detail));
