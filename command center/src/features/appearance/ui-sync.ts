import { allSurfaceStores, onSurfaceCreated } from "@/core/widgets/layout-store";
import { widgetPlatforms } from "@/core/widgets/registry";
import { cc } from "@/lib/cc-api";
import { uiPlatform, type UiPlatform } from "@/lib/platform-detect";
import { useAppearance } from "./appearance-store";
import { applyUiFile, buildUiFile, parseUiFile, readBackup, restoreBackup, type ImportChoice, type UiFile } from "./ui-file";

/**
 * Layout step 6, phone sync (AGENTS.md: layouts "sync to the phone where the screen allows"):
 * the desktop app pushes its layouts (every page, every mode) and themes to the gateway as one
 * `agentic-os-ui` file under the kv key `ui.shared`. Panels the phone can't show are dropped;
 * the phone shows them in its own column order (it ignores grid positions it can't use).
 *
 * Core rule (UI redesign): desktop and phone keep SEPARATE layouts and themes; changing one never
 * changes the other. So the phone does nothing with the desktop's copy unless asked:
 * - "Copy desktop layout" / "Copy desktop theme" (one-shot, `copyDesktopUi`), each with a backup
 *   so "Restore previous" puts the phone's own back (`restorePhoneBackup`).
 * - "Follow the desktop" (continuous: on open, back in front, every minute) is OFF by default.
 *   Turning it on backs the phone's own setup up first.
 * Phones that followed by default before this change get a one-time "Keep this phone's layout"
 * notice (`followNoticeDue`).
 */
export const UI_SYNC_KEY = "ui.shared";
const FOLLOW_KEY = "cc.ui.follow";
const LAST_KEY = "cc.ui.sync.rev";
const PUSHED_KEY = "cc.ui.sync.pushed";
const ERROR_KEY = "cc.ui.sync.error";
/** The phone's own layouts and themes from before the last desktop copy (UI prefs only). */
export const PHONE_BACKUP_KEY = "cc.ui.phone.backup";
/** What the last desktop copy replaced ("layouts" / "themes" / both), so Restore puts back only that. */
const PHONE_BACKUP_WHAT = "cc.ui.phone.backup.what";
/** The one-time "Keep this phone's layout" notice was answered. */
const NOTICE_KEY = "cc.ui.follow.notice";
/** The gateway refuses a kv body over 256 KB, measured as Python's json.dumps (spaces, \u escapes). */
export const UI_SYNC_MAX = 256 * 1024;

export interface SyncedUi {
  /** A hash of the content: the phone applies a copy whose revision differs (no clocks compared). */
  rev: string;
  /** When the desktop pushed it (shown only). */
  at: number;
  file: UiFile;
}

/** A short, stable hash of a string (FNV-1a, 52 bits). Pure. */
export function revOf(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `${h1.toString(36)}${(h2 & 0xfffff).toString(36)}`;
}

/** The content a revision covers: the file without its export time. Pure. */
export const contentOf = (file: UiFile) => JSON.stringify({ ...file, exportedAt: "" });

/** Apply only a copy whose revision differs from the last one applied. Pure. */
export function isNewer(remoteRev: unknown, lastRev: string): remoteRev is string {
  return typeof remoteRev === "string" && remoteRev.length > 0 && remoteRev !== lastRev;
}

/** The size the gateway measures: Python json.dumps adds ", " / ": " and escapes non-ASCII as \uXXXX. Pure. */
export function gatewaySize(value: unknown): number {
  const s = JSON.stringify({ value });
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    n += c > 0x7e ? 6 : c === 0x2c || c === 0x3a ? 2 : 1;
  }
  return n;
}

/** A layout without the panels this platform can't show (a desktop-only staging hub on the phone). Pure. */
export function forPlatform(layout: unknown, on: UiPlatform, platformsOf: (widgetId: string) => readonly string[] | undefined = widgetPlatforms): unknown {
  const keep = (items: unknown) =>
    Array.isArray(items)
      ? items.filter((i) => {
          const id = (i as { widgetId?: unknown })?.widgetId;
          const p = typeof id === "string" ? platformsOf(id) : undefined;
          return !p || p.includes(on);
        })
      : items;
  const strip = (s: unknown) => {
    const st = s as { pages?: { items?: unknown }[] } | null;
    if (!st || !Array.isArray(st.pages)) return s;
    return { ...st, pages: st.pages.map((p) => ({ ...p, items: keep(p?.items) })) };
  };
  const top = strip(layout) as { variants?: Record<string, unknown> } | null;
  if (top && top.variants && typeof top.variants === "object") return { ...top, variants: Object.fromEntries(Object.entries(top.variants).map(([k, v]) => [k, strip(v)])) };
  return top;
}

/** "Follow the desktop": off unless this device turned it on (core rule: separate settings). */
export function followDesktop(): boolean {
  try {
    return localStorage.getItem(FOLLOW_KEY) === "on";
  } catch {
    return false;
  }
}
export function setFollowDesktop(on: boolean): void {
  try {
    localStorage.setItem(FOLLOW_KEY, on ? "on" : "off");
    localStorage.setItem(NOTICE_KEY, "1");
    // Turning it on takes the desktop's current copy at the next pull (backing the phone's own up first).
    if (on) localStorage.removeItem(LAST_KEY);
  } catch {
    /* storage blocked */
  }
}

/**
 * The one-time "Keep this phone's layout" notice: this phone followed the desktop by default
 * before (it has applied a desktop copy and never chose), and it hasn't answered yet.
 */
export function followNoticeDue(on: UiPlatform = uiPlatform()): boolean {
  if (on !== "mobile") return false;
  try {
    return localStorage.getItem(FOLLOW_KEY) === null && !!localStorage.getItem(LAST_KEY) && !localStorage.getItem(NOTICE_KEY);
  } catch {
    return false;
  }
}

/** Answer the notice: keep this phone's own layout (follow stays off) or follow the desktop. */
export function answerFollowNotice(keepPhone: boolean): void {
  setFollowDesktop(!keepPhone);
}
const read =(k: string) => {
  try {
    return localStorage.getItem(k) ?? "";
  } catch {
    return "";
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* storage blocked */
  }
};

/** Desktop: why the last push was refused ("" when it went through). Shown in Settings → Appearance. */
export const lastPushError = () => read(ERROR_KEY);

/** Desktop: push the current layouts and themes when they changed. "same" | "pushed" | "too-large". */
export async function pushUi(now = Date.now()): Promise<"same" | "pushed" | "too-large"> {
  const file = buildUiFile(new Date(now));
  const rev = revOf(contentOf(file));
  // Only saved content counts: a click, a window or a page switch changes nothing here.
  if (rev === read(PUSHED_KEY)) return "same";
  const value: SyncedUi = { rev, at: now, file };
  if (gatewaySize(value) > UI_SYNC_MAX) {
    write(ERROR_KEY, "Your layouts and themes are too large to share with the phone (over 256 KB). Remove unused pages or mode layouts.");
    return "too-large";
  }
  try {
    await cc.kvSet(UI_SYNC_KEY, value);
  } catch (e) {
    write(ERROR_KEY, `The gateway refused the phone copy: ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
  write(PUSHED_KEY, rev);
  write(ERROR_KEY, null);
  return "pushed";
}

/** The desktop's shared copy, with the panels this platform can't show left out (null = none shared yet). */
async function desktopCopy(on: UiPlatform): Promise<{ rev: string; file: UiFile } | null> {
  const { value } = await cc.kvGet<SyncedUi>(UI_SYNC_KEY);
  if (!value || typeof value.rev !== "string" || !value.file) return null;
  const file = parseUiFile(JSON.stringify(value.file));
  const layouts = file.layouts ? Object.fromEntries(Object.entries(file.layouts).map(([k, v]) => [k, forPlatform(v, on)])) : undefined;
  return { rev: value.rev, file: { ...file, ...(layouts ? { layouts } : {}) } };
}

const editingNow = () => allSurfaceStores().some((st) => st.getState().editing);

/** Phone, "Follow the desktop" on: pull and apply the desktop's copy if it changed. Returns what was applied. */
export async function pullUi(on: UiPlatform = uiPlatform()): Promise<string[]> {
  if (!followDesktop()) return [];
  // Never under your hands: while a page is in Edit layout, the next pull applies it.
  if (editingNow()) return [];
  const last = read(LAST_KEY);
  const copy = await desktopCopy(on);
  if (!copy || !isNewer(copy.rev, last)) return [];
  // The first copy after Follow was turned on replaces the phone's own setup: back that up. Later
  // copies replace only the desktop's previous copy (no backup, so the phone's own stays restorable).
  const backup = last ? false : PHONE_BACKUP_KEY;
  if (backup) write(PHONE_BACKUP_WHAT, "layouts,themes");
  const done = applyUiFile(copy.file, { themes: true, layouts: true }, backup, true);
  write(LAST_KEY, copy.rev);
  return done;
}

/**
 * Phone: one-shot "Copy desktop layout" / "Copy desktop theme". Backs the phone's own up first
 * (`restorePhoneBackup` undoes it); locked safety panels are kept by the import. Throws a readable
 * error when the desktop hasn't shared anything or a page is in Edit layout.
 */
export async function copyDesktopUi(choice: ImportChoice, on: UiPlatform = uiPlatform()): Promise<string[]> {
  if (!choice.layouts && !choice.themes) return [];
  if (editingNow()) throw new Error("Finish editing the layout first.");
  const copy = await desktopCopy(on);
  if (!copy) throw new Error("The desktop hasn't shared a layout or theme yet. Open the desktop app once, then try again.");
  const done = applyUiFile(copy.file, choice, PHONE_BACKUP_KEY, true);
  if (done.length) write(PHONE_BACKUP_WHAT, [choice.layouts && "layouts", choice.themes && "themes"].filter(Boolean).join(","));
  return done;
}

/** What "Restore previous" would put back (null = no backup). */
export function phoneBackupWhat(): ImportChoice | null {
  if (!readBackup(PHONE_BACKUP_KEY)) return null;
  const what = read(PHONE_BACKUP_WHAT) || "layouts,themes";
  return { layouts: what.includes("layouts"), themes: what.includes("themes") };
}

/** Phone: put back the layouts / theme from before the last desktop copy. Turns Follow off, so the next pull can't replace it again. */
export function restorePhoneBackup(): boolean {
  const what = phoneBackupWhat();
  if (!what) return false;
  if (followDesktop()) setFollowDesktop(false);
  return restoreBackup(PHONE_BACKUP_KEY, what);
}

/** Desktop: push a few seconds after any layout or theme change. Returns the uninstaller. */
export function installUiPush(delayMs = 5000): () => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(t);
    t = setTimeout(() => void pushUi().catch(() => undefined), delayMs);
  };
  const offs = [useAppearance.subscribe(schedule), ...allSurfaceStores().map((s) => s.subscribe(schedule))];
  // Pages opened later (their store is made on first visit) push too.
  offs.push(onSurfaceCreated((s) => offs.push(s.subscribe(schedule))));
  schedule();
  return () => {
    clearTimeout(t);
    offs.forEach((o) => o());
  };
}

/**
 * The one-time notice after the update (until answered; doing nothing keeps the phone's layout,
 * since Follow is now off by default). Settings → Appearance shows the same choice.
 */
async function showFollowNotice(): Promise<void> {
  const { useToasts } = await import("@/features/reminders/notify");
  const toasts = useToasts.getState();
  const id = toasts.push({
    tone: "info",
    title: "Keep this phone's layout",
    body: "The phone and the desktop now keep separate layouts and themes. This phone keeps what it has; you can still copy the desktop's in Settings, Appearance.",
    actions: [
      { label: "Keep this phone's layout", run: () => (answerFollowNotice(true), useToasts.getState().dismiss(id)) },
      { label: "Follow the desktop", run: () => (answerFollowNotice(false), useToasts.getState().dismiss(id), void pullUi().catch(() => undefined)) },
    ],
  });
}

/** Phone: pull on start, when back in front, and every minute while visible (only while Follow is on). Returns the uninstaller. */
export function installUiPull(everyMs = 60_000): () => void {
  const pull = () => void pullUi().catch(() => undefined);
  if (followNoticeDue()) void showFollowNotice();
  pull();
  const onVis = () => document.visibilityState === "visible" && pull();
  document.addEventListener("visibilitychange", onVis);
  const t = setInterval(() => document.visibilityState === "visible" && pull(), everyMs);
  return () => {
    document.removeEventListener("visibilitychange", onVis);
    clearInterval(t);
  };
}
