/**
 * Trading watch, app side wiring: feed lines → the "Trading watch" notification category on the
 * desktop and the phone; on the phone, optionally Tony says the line when he is idle (the existing
 * `announce` path, gated by the narrator's own "room is quiet" check and the mic lock).
 */
import { smartNotify } from "@/features/notify/smart-notify";
import { SPEAK_TTL_MS, startTradingWatchFeed, watchCategory, watchKey, type WatchItem } from "./trading-watch";

export function startTradingWatch(opts: { phone: boolean }): () => void {
  const queue: { item: WatchItem; at: number }[] = [];
  let drainTimer: ReturnType<typeof setInterval> | undefined;
  let draining = false;

  const drain = async () => {
    if (draining) return;
    draining = true;
    try {
      const now = Date.now();
      while (queue.length && now - queue[0].at > SPEAK_TTL_MS) queue.shift(); // stale: stays a notification only
      if (!queue.length) return;
      const [{ narratorSnapshot, announce }, { canSpeak }] = await Promise.all([import("@/features/voice/voice-controller"), import("@/features/voice/narrator")]);
      if (!canSpeak(narratorSnapshot(), Date.now())) return; // never over Nic, a turn, a card or a hold
      const next = queue.shift();
      if (next) await announce(next.item.body); // announce() itself stays silent while the mic is locked off
    } catch {
      /* voice not available: the notification is enough */
    } finally {
      draining = false;
      if (!queue.length && drainTimer) {
        clearInterval(drainTimer);
        drainTimer = undefined;
      }
    }
  };

  const stopFeed = startTradingWatchFeed({
    // The heartbeat's health alert ("no fresh market data") rides the same feed in its own category.
    notify: (i) => smartNotify(watchCategory(i), { key: watchKey(i), title: i.title, body: i.body }),
    speak: opts.phone
      ? (i) => {
          if (i.kind === "health") return; // a notification only: Tony doesn't read health alerts out
          queue.push({ item: i, at: Date.now() });
          drainTimer ??= setInterval(() => void drain(), 2000);
        }
      : undefined,
  });
  return () => {
    stopFeed();
    if (drainTimer) clearInterval(drainTimer);
  };
}
