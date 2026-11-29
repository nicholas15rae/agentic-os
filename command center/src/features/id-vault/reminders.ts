/**
 * Section 29: ID expiry reminders, from the plain category + expiry list (no unlock needed, nothing
 * else known). At start and every few hours; each one at most once a day.
 */
import { daysLeft, vaultApi } from "./api";

export interface ExpiryItem {
  category: string;
  expiry: string | null;
  remindDays: number;
}

export interface DueReminder {
  key: string;
  title: string;
  body: string;
}

/** The documents to remind about today (pure). */
export function dueReminders(items: readonly ExpiryItem[], today: string): DueReminder[] {
  const out: DueReminder[] = [];
  for (const i of items) {
    const d = daysLeft(i.expiry, today);
    if (d == null || d > i.remindDays) continue;
    out.push({
      key: `idexp:${i.category}:${i.expiry}`,
      title: d < 0 ? `Your ${i.category} has expired` : d === 0 ? `Your ${i.category} expires today` : `Your ${i.category} expires in ${d} day${d === 1 ? "" : "s"}`,
      body: d < 0 ? `It expired on ${i.expiry}. Time to renew it.` : `Expiry date ${i.expiry}. Time to start the renewal.`,
    });
  }
  return out;
}

const EVERY_MS = 6 * 3600_000;

/** Desktop: check now and every 6 hours. */
export function startIdExpiryReminders(today: () => string): () => void {
  const run = async () => {
    try {
      const items = await vaultApi.expiries();
      const { smartNotify } = await import("@/features/notify/smart-notify");
      for (const r of dueReminders(items, today())) await smartNotify("documents", { key: r.key, title: r.title, body: r.body, daily: true });
    } catch {
      /* no vault here */
    }
  };
  void run();
  const t = window.setInterval(() => void run(), EVERY_MS);
  return () => window.clearInterval(t);
}
