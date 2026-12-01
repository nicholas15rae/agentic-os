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

/** A deep link's event detail: the tab id alone (old callers) or the tab and a sub-tab id. */
export type SettingsTabDetail = string | { tab: string; sub: string };

export function requestSettingsTab(tab: string, sub?: string): void {
  try {
    sessionStorage.setItem(SETTINGS_TAB_KEY, tab);
  } catch {
    /* private mode */
  }
  const detail: SettingsTabDetail = sub ? { tab, sub } : tab;
  try {
    window.dispatchEvent(new CustomEvent(SETTINGS_TAB_EVENT, { detail }));
  } catch {
    /* no window (tests / SSR) */
  }
}
