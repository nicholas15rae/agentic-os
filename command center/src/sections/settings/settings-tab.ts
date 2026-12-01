/**
 * Deep links into a Settings tab (and, since UI redesign Phase 1, one of its sub-tabs). The tab is
 * remembered in sessionStorage (read when Settings mounts) AND announced with a window event, so a
 * Settings view that is already mounted on another tab switches too (it only reads storage in its
 * initial state). Pure of React: safe to import from small widgets without pulling in the Settings
 * section.
 *
 *   requestSettingsTab("voice");               // as before: the event's detail is the tab id
 *   requestSettingsTab("business", "ids");     // Business → Signatures and IDs: detail { tab, sub }
 */
export const SETTINGS_TAB_KEY = "cc.settings.tab";
export const SETTINGS_TAB_EVENT = "cc-settings-tab";
/** Each tab's chosen sub-tab, as JSON { [tab]: sub } (the store validates the ids on read). */
export const SETTINGS_SUB_KEY = "cc.settings.sub";

/** A deep link's event detail: the tab id alone (old callers) or the tab and a sub-tab id. */
export type SettingsTabDetail = string | { tab: string; sub: string };

export function requestSettingsTab(tab: string, sub?: string): void {
  try {
    sessionStorage.setItem(SETTINGS_TAB_KEY, tab);
  } catch {
    /* private mode */
  }
  // The sub-tab is remembered too: a Settings view that mounts after the event (it was not open,
  // or its chunk was still loading) reads it from storage on mount instead of losing it.
  if (sub) {
    try {
      let subs: Record<string, unknown> = {};
      try {
        const raw = JSON.parse(sessionStorage.getItem(SETTINGS_SUB_KEY) ?? "{}") as unknown;
        if (raw && typeof raw === "object" && !Array.isArray(raw)) subs = raw as Record<string, unknown>;
      } catch {
        /* corrupt: start over */
      }
      sessionStorage.setItem(SETTINGS_SUB_KEY, JSON.stringify({ ...subs, [tab]: sub }));
    } catch {
      /* private mode */
    }
  }
  const detail: SettingsTabDetail = sub ? { tab, sub } : tab;
  try {
    window.dispatchEvent(new CustomEvent(SETTINGS_TAB_EVENT, { detail }));
  } catch {
    /* no window (tests / SSR) */
  }
}
