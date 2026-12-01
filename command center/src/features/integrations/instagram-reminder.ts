/**
 * 21.2: a reminder before the Instagram token lapses (desktop). Reads only the token's status and
 * expiry date from `instagram_status` (the token itself never leaves Rust), a few minutes after
 * start and every 6 hours; each reminder shows at most once a day.
 */
import { cmd } from "@/lib/platform";
import { useSettings } from "@/stores/settings";
import { instagramTokenReminder } from "./live-status";

const EVERY_MS = 6 * 3600_000;
/** After Rust's own renewal loop has had its first go (it starts at 90 s). */
const FIRST_MS = 3 * 60_000;

/** One check; true when a reminder was shown. Never throws. */
export async function checkInstagramToken(): Promise<boolean> {
  try {
    const s = await cmd("instagram_status", { force: false });
    const r = instagramTokenReminder(s, useSettings.getState().integrations.instagramRemindDays);
    if (!r) return false;
    const { smartNotify } = await import("@/features/notify/smart-notify");
    return await smartNotify("documents", { ...r, daily: true });
  } catch {
    return false; // Instagram isn't set up here
  }
}

export function startInstagramTokenReminder(): () => void {
  const first = window.setTimeout(() => void checkInstagramToken(), FIRST_MS);
  const t = window.setInterval(() => void checkInstagramToken(), EVERY_MS);
  return () => {
    window.clearTimeout(first);
    window.clearInterval(t);
  };
}
