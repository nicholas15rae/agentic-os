/**
 * Trading watch (fix pass 12-01, item 4): fills, stop-outs and the day's P&L on the phone (and the
 * desktop) WITHOUT the trading bot being loaded onto Tony. The gateway's `trading_watch.py` reads
 * the bridge (GETs only) and writes short lines in Tony's voice into a feed; this file polls that
 * feed and raises each line in its own notification category ("Trading watch", mutable per device
 * and, on Android, as its own channel). Nothing here can trade: the only writes are the watch's own
 * settings (PUT /api/trading/watch) and "send today's P&L now" (POST /api/trading/watch/summary).
 *
 * Tony's voice toggle ("watch the trades" / "watch mode off") is a built-in fast cue
 * (`watch.on` / `watch.off`): it flips `enabled` and says a fixed line. No tool, no prompt text,
 * no model call: Tony's system message and toolset are untouched.
 */
import { create } from "zustand";
import { gateway } from "@/lib/gateway";

export type WatchEvent = "fills" | "stops" | "summary";

export interface WatchConfig {
  enabled: boolean;
  events: Record<WatchEvent, boolean>;
  quietHours: { enabled: boolean; start: string; end: string };
  /** Phone: Tony says each line out loud when he is idle. */
  speak: boolean;
}

export interface WatchView extends WatchConfig {
  lastPoll: number | null;
  lastError: string | null;
  running: boolean;
}

export interface WatchItem {
  id: string;
  key: string;
  ts: number;
  /** "health": the trading heartbeat's "no fresh market data" alert (sent even with the watch off). */
  kind: "fill" | "stop" | "summary" | "health";
  title: string;
  body: string;
  /** Arrived in quiet hours: listed, never buzzed or spoken. */
  silent: boolean;
}

export const DEFAULT_WATCH: WatchConfig = {
  enabled: false,
  events: { fills: true, stops: true, summary: true },
  quietHours: { enabled: false, start: "22:00", end: "07:00" },
  speak: false,
};

export const WATCH_EVENT_LABEL: Record<WatchEvent, string> = {
  fills: "Each fill (symbol, side, quantity, price)",
  stops: "Each stop-out (and what it lost)",
  summary: "The day's P&L after the close",
};

// ── pure ────────────────────────────────────────────────────────────────────────

/** New feed items since `since` (unix s), not shown before, oldest first. */
export function freshItems(items: readonly WatchItem[], since: number, seen: ReadonlySet<string>): WatchItem[] {
  return items.filter((i) => i && typeof i.id === "string" && i.ts > since && !seen.has(i.id)).sort((a, b) => a.ts - b.ts);
}

/** What Tony says after the voice toggle (fixed lines, no model). */
export function watchReply(on: boolean, ok: boolean, cfg?: Pick<WatchConfig, "events"> | null): string {
  if (!ok) return `I couldn't reach the gateway to ${on ? "start" : "stop"} the trade watch. Try again in a moment.`;
  if (!on) return "Trade watch is off. No more trade updates.";
  const ev = cfg?.events ?? DEFAULT_WATCH.events;
  const what = [ev.fills && "fills", ev.stops && "stop-outs", ev.summary && "the day's P&L after the close"].filter(Boolean) as string[];
  if (!what.length) return "Trade watch is on, but every update type is switched off in Settings.";
  const list = what.length === 1 ? what[0] : `${what.slice(0, -1).join(", ")} and ${what.at(-1)}`;
  return `Watching the trades. I'll send you ${list}.`;
}

/** Notification key for a feed item (one notification per item per device). */
export const watchKey = (i: Pick<WatchItem, "id">) => `tw:${i.id}`;

/** Which notification category a feed item goes to: health alerts have their own (mutable on its own). */
export const watchCategory = (i: Pick<WatchItem, "kind">): "tradingWatch" | "tradingHealth" => (i.kind === "health" ? "tradingHealth" : "tradingWatch");

// ── gateway ─────────────────────────────────────────────────────────────────────

export const watchApi = {
  get: () => gateway<WatchView>("/api/trading/watch", { timeoutMs: 6000 }),
  put: (patch: Partial<WatchConfig>) => gateway<WatchView>("/api/trading/watch", { method: "PUT", body: JSON.stringify(patch), timeoutMs: 6000 }),
  feed: (since: number) => gateway<{ items: WatchItem[]; now: number; enabled: boolean; speak?: boolean }>(`/api/trading/watch/feed?since=${since}`, { timeoutMs: 6000 }),
  summaryNow: () => gateway<WatchItem>("/api/trading/watch/summary", { method: "POST", body: "{}", timeoutMs: 15000 }),
};

interface WatchStore {
  view: WatchView | null;
  error: string | null;
  load: () => Promise<void>;
  set: (patch: Partial<WatchConfig>) => Promise<WatchView | null>;
}

export const useTradingWatch = create<WatchStore>((set) => ({
  view: null,
  error: null,
  load: async () => {
    try {
      set({ view: await watchApi.get(), error: null });
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
    }
  },
  set: async (patch) => {
    try {
      const view = await watchApi.put(patch);
      set({ view, error: null });
      return view;
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
      return null;
    }
  },
}));

/** The voice toggle: flips the watcher (only), returns Tony's fixed line. Never throws. */
export async function answerWatch(handler: "watch.on" | "watch.off"): Promise<string> {
  const on = handler === "watch.on";
  const view = await useTradingWatch.getState().set({ enabled: on });
  return watchReply(on, !!view && view.enabled === on, view);
}

// ── runtime: poll the feed, notify, optionally speak (phone) ─────────────────────

const SINCE_KEY = "cc.tradingWatch.since";
const POLL_ON_MS = 30_000;
const POLL_OFF_MS = 120_000;
/** A spoken line waits this long at most for Tony to be idle, then it stays a notification only. */
export const SPEAK_TTL_MS = 2 * 60_000;

export interface FeedDeps {
  notify: (item: WatchItem) => Promise<unknown> | unknown;
  /** Phone only: say the line when Tony is idle (the caller checks idle + mic). */
  speak?: (item: WatchItem) => void;
  now?: () => number;
}

/** Poll the gateway's watch feed. First run starts from now (no flood of old lines). */
export function startTradingWatchFeed(deps: FeedDeps): () => void {
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const seen = new Set<string>();
  const now = deps.now ?? (() => Date.now());
  // No saved position yet: start from the GATEWAY's clock on the first poll (the feed's `ts` is the
  // PC's time; a phone clock that runs ahead would otherwise skip the first lines).
  let since: number | null = Number(safeGet(SINCE_KEY) ?? 0) || null;
  const poll = async () => {
    let next = POLL_OFF_MS;
    try {
      const r = await watchApi.feed(since ?? 0);
      if (!alive) return;
      if (r.enabled) next = POLL_ON_MS;
      if (since === null) {
        since = typeof r.now === "number" && r.now > 0 ? r.now : now() / 1000; // first run: old lines are history
      }
      const items = freshItems(r.items ?? [], since, seen);
      const speakOn = typeof r.speak === "boolean" ? r.speak : useTradingWatch.getState().view?.speak === true;
      for (const i of items) {
        seen.add(i.id);
        since = Math.max(since, i.ts);
        if (i.silent) continue;
        const shown = await deps.notify(i);
        // Muted (category off on this device) or already shown: Tony doesn't say it either.
        if (shown !== false && deps.speak && speakOn) deps.speak(i);
      }
      safeSet(SINCE_KEY, String(since));
    } catch {
      /* gateway away: try again */
    }
    if (alive) timer = setTimeout(() => void poll(), next);
  };
  // The speak switch lives on the gateway: read it once so `speak` knows.
  void useTradingWatch.getState().load();
  void poll();
  return () => {
    alive = false;
    clearTimeout(timer);
  };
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
