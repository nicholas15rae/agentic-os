/**
 * Section 27.2, smart notifications (pure). Agent reports, urgent trading alerts, approvals,
 * money owed to Nic, unpaid commissions and booking emails arrive on the phone as notifications
 * with quick actions. Each category can be turned off. Nothing is approved, sent or paid from the
 * notification shade itself: "Approve" opens the app's fingerprint card, "Reply" opens the composer
 * with the text filled in (the send confirmation card still applies).
 */
import type { FixedSection } from "@/stores/nav";

export type NotifyCategory = "approvals" | "trading" | "tradingWatch" | "tradingHealth" | "agents" | "payments" | "commissions" | "bookings" | "places" | "documents" | "security";
export type NotifyAction = "open" | "snooze" | "reply" | "approve";

export interface CategoryInfo {
  label: string;
  /** Android channel importance: 5 high (heads-up), 4 default... (plugin's Importance enum). */
  importance: 3 | 4 | 5;
  actions: NotifyAction[];
  /** Where "open" goes. */
  section: FixedSection;
  /** Can't be turned off (security alerts: the failsafe and unknown devices). */
  locked?: boolean;
}

export const CATEGORIES: Record<NotifyCategory, CategoryInfo> = {
  approvals: { label: "Approvals", importance: 5, actions: ["approve", "open"], section: "command" },
  trading: { label: "Trading urgent alerts", importance: 5, actions: ["open", "snooze"], section: "trading" },
  // Fix pass 12-01: Tony's trading watch (fills, stop-outs, day P&L). Its own channel, so it can be muted alone.
  tradingWatch: { label: "Trading watch (fills, stops, day P&L)", importance: 4, actions: ["open", "snooze"], section: "trading" },
  // 12-01: the trading heartbeat's health alert (no fresh market data for 10+ min in market hours), once per spell.
  tradingHealth: { label: "Trading health (no fresh market data)", importance: 4, actions: ["open", "snooze"], section: "trading" },
  agents: { label: "Agent reports", importance: 3, actions: ["open", "snooze"], section: "comms" },
  payments: { label: "Payments owed to you", importance: 4, actions: ["open", "snooze"], section: "finance" },
  commissions: { label: "Unpaid commissions", importance: 3, actions: ["open", "snooze"], section: "finance" },
  bookings: { label: "Booking emails", importance: 4, actions: ["open", "reply", "snooze"], section: "comms" },
  places: { label: "Location reminders (job sites, auditions)", importance: 4, actions: ["open", "snooze"], section: "command" },
  documents: { label: "ID expiry reminders", importance: 3, actions: ["open", "snooze"], section: "settings" },
  security: { label: "Security alerts", importance: 5, actions: ["open"], section: "settings", locked: true },
};

export const ACTION_TITLE: Record<NotifyAction, string> = { open: "Open", snooze: "Snooze 1 h", reply: "Reply", approve: "Approve" };
export const SNOOZE_MS = 60 * 60_000;

/** The Android action-type id for a category (its buttons). */
export const actionTypeId = (c: NotifyCategory) => `gaba-${c}`;
export const channelId = (c: NotifyCategory) => `gaba-${c}`;

/** A desktop alert from the gateway inbox → its category (by event name, then wording). */
export function categoryOfAlert(a: { event: string; title: string; severity: string }): NotifyCategory {
  const e = a.event.toLowerCase();
  if (e === "agent_report") return "agents";
  if (e === "trading_watch") return "tradingWatch";
  if (e === "trading_health") return "tradingHealth";
  if (e === "trading_urgent" || e.startsWith("trading")) return "trading";
  if (e === "booking_email") return "bookings";
  if (e.includes("approval") || e.startsWith("companion_request")) return "approvals";
  return "security";
}

export interface Prefs {
  off: NotifyCategory[];
  /** key → unix ms until which it's snoozed. */
  snoozed: Record<string, number>;
  /** key → the day (YYYY-MM-DD) it was last shown, so a reminder repeats at most daily. */
  shown: Record<string, string>;
}

export const isOn = (p: Pick<Prefs, "off">, c: NotifyCategory) => CATEGORIES[c].locked || !p.off.includes(c);

/** Should notification `key` in `c` show now? (category on, not snoozed, not already shown today when daily). */
export function shouldShow(p: Prefs, c: NotifyCategory, key: string, now: number, daily = false): boolean {
  if (!isOn(p, c)) return false;
  if ((p.snoozed[key] ?? 0) > now) return false;
  if (daily && p.shown[key] === dayOf(now)) return false;
  return true;
}

export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Drop snoozes and "shown" marks older than a week (keeps the saved prefs small). */
export function prune(p: Prefs, now: number): Prefs {
  const weekAgo = dayOf(now - 7 * 86_400_000);
  return {
    off: p.off,
    snoozed: Object.fromEntries(Object.entries(p.snoozed).filter(([, t]) => t > now)),
    shown: Object.fromEntries(Object.entries(p.shown).filter(([, d]) => d >= weekAgo)),
  };
}

export interface Reminder {
  category: NotifyCategory;
  key: string;
  title: string;
  body: string;
}

const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;

/** Money owed to Nic that's due today or overdue (unpaid `pending` rows). */
export function paymentReminders(rows: readonly { id: string; amount?: number; date?: string; who?: string; what?: string; paid?: boolean; _deleted?: boolean }[], today: string): Reminder[] {
  return rows
    .filter((r) => !r._deleted && !r.paid && r.date && r.date <= today)
    .map((r) => {
      const late = r.date! < today;
      return {
        category: "payments" as const,
        key: `pending:${r.id}`,
        title: `${late ? "Overdue" : "Due today"}: ${money(r.amount ?? 0)} from ${r.who || "someone"}`,
        body: [r.what, late ? `Expected ${r.date}` : null].filter(Boolean).join(" · "),
      };
    });
}

/** Commissions still unpaid after `days` (one summary, not one per row). */
export function commissionReminder(rows: readonly { id: string; amount?: number; date?: string; paid?: boolean; agentName?: string; _deleted?: boolean }[], today: string, days = 14): Reminder | null {
  const cutoff = dayOf(Date.parse(`${today}T12:00:00Z`) - days * 86_400_000);
  const due = rows.filter((r) => !r._deleted && !r.paid && r.date && r.date <= cutoff);
  if (!due.length) return null;
  const total = due.reduce((s, r) => s + (r.amount ?? 0), 0);
  const agents = [...new Set(due.map((r) => r.agentName).filter(Boolean))];
  return {
    category: "commissions",
    key: "commissions:unpaid",
    title: `${due.length} unpaid commission${due.length > 1 ? "s" : ""} (${money(total)})`,
    body: agents.length ? `Owed to ${agents.slice(0, 3).join(", ")}${agents.length > 3 ? "…" : ""}` : `Older than ${days} days`,
  };
}

/** New bookings in the pipeline (from the booking-mail scan) since `since` (unix ms). */
export function bookingReminders(rows: readonly { id: string; _created: number; _deleted?: boolean; kind?: string; status?: string; title?: string; casting?: string }[], since: number): Reminder[] {
  return rows
    .filter((r) => !r._deleted && toMs(r._created) > since)
    .filter((r) => /book/i.test(`${r.kind ?? ""} ${r.status ?? ""}`))
    .map((r) => ({ category: "bookings" as const, key: `booking:${r.id}`, title: `Booking: ${r.title || "new booking"}`, body: r.casting ? `From ${r.casting}` : "From your booking emails" }));
}

/** Gateway timestamps are unix seconds; ms values pass through. */
export const toMs = (t: number) => (t < 1e12 ? t * 1000 : t);

/** A gateway inbox alert id: 8–64 letters / digits (security_api.py checks it). */
export function alertId(raw: string): string {
  const s = raw.replace(/[^A-Za-z0-9]/g, "").slice(0, 64);
  return s.length >= 8 ? s : `${s}${"0".repeat(8 - s.length)}`;
}

/** Desktop → phone: an agent report as a gateway inbox alert (unsigned: "via gateway" on the phone). */
export function reportAlert(r: { id: string; agent: string; text: string; at: number; urgent: boolean }) {
  const who = r.agent.charAt(0).toUpperCase() + r.agent.slice(1);
  return {
    id: alertId(`r${r.id}`),
    ts: Math.floor(r.at / 1000),
    event: r.urgent ? "trading_urgent" : "agent_report",
    severity: r.urgent ? "critical" : "info",
    title: r.urgent ? `Trading: urgent` : `${who} report`,
    body: r.text.slice(0, 400),
    device: "desktop",
    sig: "",
  };
}
