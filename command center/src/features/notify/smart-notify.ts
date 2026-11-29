/**
 * Section 27.2, smart notifications (runtime). Phone: Android channels per category (so each can
 * also be silenced in Android's own settings), quick-action buttons, snooze, and watchers for money
 * owed, unpaid commissions and new bookings. Desktop: forwards agent reports and urgent trading
 * alerts into the gateway's phone inbox (the one CompanionAlerts already polls).
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { isTauri } from "@/lib/platform";
import { gateway } from "@/lib/gateway";
import { cc } from "@/lib/cc-api";
import { useNav } from "@/stores/nav";
import { systemNotify, useToasts } from "@/features/reminders/notify";
import { useAgentInbox } from "@/features/comms/agent-inbox";
import {
  ACTION_TITLE,
  CATEGORIES,
  SNOOZE_MS,
  actionTypeId,
  bookingReminders,
  channelId,
  commissionReminder,
  dayOf,
  paymentReminders,
  prune,
  reportAlert,
  shouldShow,
  type NotifyCategory,
  type Prefs,
} from "./smart";

interface NotifyPrefsStore extends Prefs {
  /** Desktop: send agent reports and urgent trading alerts to the phone. */
  forward: boolean;
  setOn: (c: NotifyCategory, on: boolean) => void;
  setForward: (on: boolean) => void;
  snooze: (key: string, until: number) => void;
  markShown: (key: string, day: string) => void;
  tidy: () => void;
}

export const useNotifyPrefs = create<NotifyPrefsStore>()(
  persist(
    (set) => ({
      off: [],
      snoozed: {},
      shown: {},
      forward: true,
      setOn: (c, on) => set((s) => ({ off: on ? s.off.filter((x) => x !== c) : [...new Set([...s.off, c])] })),
      setForward: (forward) => set({ forward }),
      // A snoozed daily reminder comes back after the snooze, even the same day.
      snooze: (key, until) => set((s) => ({ snoozed: { ...s.snoozed, [key]: until }, shown: Object.fromEntries(Object.entries(s.shown).filter(([k]) => k !== key)) })),
      markShown: (key, day) => set((s) => ({ shown: { ...s.shown, [key]: day } })),
      tidy: () => set((s) => prune(s, Date.now())),
    }),
    { name: "cc.notify-prefs", partialize: ({ off, snoozed, shown, forward }) => ({ off, snoozed, shown, forward }) },
  ),
);

export interface SmartNote {
  key: string;
  title: string;
  body: string;
  /** Repeat at most once a day (reminders), instead of once ever per key (alerts). */
  daily?: boolean;
}

/** Notifications on hold for a snooze while the app stays alive (one-shot alerts). */
const held = new Map<string, number>();
const sent = new Set<string>();

const numId = (key: string) => {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h) % 2_000_000_000;
};

let setup: Promise<typeof import("@tauri-apps/plugin-notification") | null> | null = null;

function plugin() {
  if (!isTauri()) return Promise.resolve(null);
  setup ??= (async () => {
    try {
      const n = await import("@tauri-apps/plugin-notification");
      let ok = await n.isPermissionGranted();
      if (!ok) ok = (await n.requestPermission()) === "granted";
      if (!ok) return null;
      const mobile = /android/i.test(navigator.userAgent);
      if (mobile) {
        for (const [id, info] of Object.entries(CATEGORIES) as [NotifyCategory, (typeof CATEGORIES)[NotifyCategory]][]) {
          await n.createChannel({ id: channelId(id), name: info.label, importance: info.importance as never, vibration: true }).catch(() => undefined);
        }
        await n
          .registerActionTypes(
            (Object.keys(CATEGORIES) as NotifyCategory[]).map((c) => ({
              id: actionTypeId(c),
              actions: CATEGORIES[c].actions.map((a) => ({
                id: a,
                title: ACTION_TITLE[a],
                // Every action opens the app: approving still needs the fingerprint card there.
                foreground: a !== "snooze",
                input: a === "reply",
                inputButtonTitle: a === "reply" ? "Write" : undefined,
                inputPlaceholder: a === "reply" ? "Your reply (you'll confirm before it sends)" : undefined,
              })),
            })),
          )
          .catch(() => undefined);
        await n.onAction(onAction).catch(() => undefined);
      }
      return n;
    } catch {
      return null;
    }
  })();
  return setup;
}

/** Show a notification in `cat` (if that category is on, not snoozed, not shown already). */
export async function smartNotify(cat: NotifyCategory, note: SmartNote): Promise<boolean> {
  const p = useNotifyPrefs.getState();
  const now = Date.now();
  if (!note.daily && sent.has(note.key)) return false;
  if (!shouldShow(p, cat, note.key, now, note.daily)) {
    // Snoozed one-shot alert: hold it for when the snooze ends.
    if (!note.daily && (p.snoozed[note.key] ?? 0) > now) hold(cat, note, p.snoozed[note.key] - now);
    return false;
  }
  sent.add(note.key);
  if (note.daily) p.markShown(note.key, dayOf(now));
  const n = await plugin();
  if (!n) {
    await systemNotify(note.title, note.body);
    return true;
  }
  n.sendNotification({
    id: numId(note.key),
    title: note.title,
    body: note.body,
    channelId: /android/i.test(navigator.userAgent) ? channelId(cat) : undefined,
    actionTypeId: actionTypeId(cat),
    group: cat,
    autoCancel: true,
    extra: { key: note.key, cat },
  });
  return true;
}

function hold(cat: NotifyCategory, note: SmartNote, ms: number) {
  if (held.has(note.key)) return;
  held.set(
    note.key,
    window.setTimeout(() => {
      held.delete(note.key);
      sent.delete(note.key);
      void smartNotify(cat, note);
    }, Math.min(ms + 1000, 2 ** 31 - 1)),
  );
}

type ActionEvent = { actionId: string; inputValue: string | null; notification: { extra?: Record<string, unknown> } | null };

function onAction(ev: ActionEvent) {
  const extra = ev.notification?.extra ?? {};
  const key = typeof extra.key === "string" ? extra.key : "";
  const cat = (typeof extra.cat === "string" && extra.cat in CATEGORIES ? extra.cat : "agents") as NotifyCategory;
  const go = () => useNav.getState().go(CATEGORIES[cat].section);
  switch (ev.actionId) {
    case "snooze":
      if (key) useNotifyPrefs.getState().snooze(key, Date.now() + SNOOZE_MS);
      return;
    case "reply": {
      go();
      const text = (ev.inputValue ?? "").trim();
      if (text) {
        // Never sent from the shade: it waits here; sending still goes through the confirm card.
        useToasts.getState().push({
          tone: "alarm",
          title: "Your reply is ready",
          body: text,
          actions: [{ label: "Copy", run: () => void navigator.clipboard?.writeText(text).catch(() => undefined) }],
        });
      }
      return;
    }
    case "approve":
      // The approval card (SecurityGate) is on screen app-wide; it asks for the fingerprint.
      useNav.getState().go("command");
      return;
    default:
      go();
  }
}

// --- Phone watchers ------------------------------------------------------------------------------

const WATCH_MS = 15 * 60_000;
const BOOKING_SINCE_KEY = "cc.notify.bookingsSince";

async function checkMoney() {
  const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local
  try {
    const pend = await cc.list<Record<string, unknown>>("pending");
    for (const r of paymentReminders(pend.items as never, today)) await smartNotify(r.category, { ...r, daily: true });
  } catch {
    /* gateway away */
  }
  try {
    const com = await cc.list<Record<string, unknown>>("commissions");
    const r = commissionReminder(com.items as never, today);
    if (r) await smartNotify(r.category, { ...r, daily: true });
  } catch {
    /* gateway away */
  }
}

async function checkBookings() {
  let since = Number(safeGet(BOOKING_SINCE_KEY) ?? 0);
  if (!since) {
    // First run: only bookings from now on (no flood of old ones).
    safeSet(BOOKING_SINCE_KEY, String(Date.now()));
    return;
  }
  try {
    const r = await cc.list<Record<string, unknown>>("pipeline");
    const fresh = bookingReminders(r.items as never, since);
    for (const b of fresh) await smartNotify(b.category, b);
    since = Date.now();
    safeSet(BOOKING_SINCE_KEY, String(since));
  } catch {
    /* gateway away */
  }
}

/** Phone: money owed, unpaid commissions and bookings, every 15 min and when the app comes back. */
export function startPhoneWatchers(): () => void {
  useNotifyPrefs.getState().tidy();
  void plugin();
  const run = () => {
    if (document.hidden) return;
    void checkMoney();
    void checkBookings();
  };
  run();
  const t = window.setInterval(run, WATCH_MS);
  document.addEventListener("visibilitychange", run);
  return () => {
    window.clearInterval(t);
    document.removeEventListener("visibilitychange", run);
  };
}

/** Desktop: forward new agent reports (and urgent trading alerts) to the phone's inbox. */
export function startReportForwarder(): () => void {
  const seen = new Set(useAgentInbox.getState().messages.map((m) => m.id));
  return useAgentInbox.subscribe((s) => {
    for (const m of s.messages) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      if (!useNotifyPrefs.getState().forward) continue;
      void gateway("/api/security/companion/alert", { method: "POST", body: JSON.stringify(reportAlert(m)), timeoutMs: 5000 }).catch(() => undefined);
    }
  });
}

function safeGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function safeSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
}
