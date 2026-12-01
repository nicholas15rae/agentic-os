import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BUILTIN_PHRASES, isForbiddenCueTarget, isWatchHandler, matchFastPath, normalizeFastPhrase } from "@/features/voice/fast-path";
import { parseReflex } from "@/features/voice/reflex-parse";
import { parseModeSwitch } from "@/features/modes/mode-intent";
import { parseOsIntent } from "@/features/os/os-intent-parse";
import { categoryOfAlert, CATEGORIES } from "@/features/notify/smart";

const gw = vi.hoisted(() => ({ calls: [] as { path: string; init?: RequestInit }[], reply: null as unknown, fail: false }));
vi.mock("@/lib/gateway", () => ({
  gateway: vi.fn(async (path: string, init?: RequestInit) => {
    gw.calls.push({ path, init });
    if (gw.fail) throw new Error("gateway unreachable");
    return typeof gw.reply === "function" ? (gw.reply as (p: string, i?: RequestInit) => unknown)(path, init) : gw.reply;
  }),
}));

import { DEFAULT_WATCH, answerWatch, freshItems, startTradingWatchFeed, useTradingWatch, watchKey, watchReply, type WatchItem } from "./trading-watch";

const on = { builtins: true, userCuesOn: false, userCues: [], names: ["tony"] };
const item = (id: string, ts: number, extra: Partial<WatchItem> = {}): WatchItem => ({ id, key: `k${id}`, ts, kind: "fill", title: "Trading watch: SPY", body: `line ${id}`, silent: false, ...extra });

describe("trade watch voice toggle (fast path)", () => {
  it.each([
    ["Watch the trades", "watch.on"],
    ["hey Tony, watch my trades", "watch.on"],
    ["Keep an eye on the trades please", "watch.on"],
    ["turn on watch mode", "watch.on"],
    ["watch mode off", "watch.off"],
    ["Tony, quit watching the trades", "watch.off"],
    ["no more trade updates", "watch.off"],
  ])("%s → %s", (line, handler) => {
    expect(matchFastPath(line, on)).toMatchObject({ handler, source: "builtin" });
  });

  it.each(["watch the trades and buy SPY", "should I watch the trades", "watch the game", "trade SPY"])("falls through: %s", (line) => {
    expect(matchFastPath(line, on)).toBeNull();
  });

  it("no toggle phrase starts with stop (Tony's hard stop keeps winning) or is a hard stop", () => {
    for (const p of [...BUILTIN_PHRASES["watch.on"], ...BUILTIN_PHRASES["watch.off"]]) {
      expect(p.startsWith("stop")).toBe(false);
      expect(normalizeFastPhrase(p, ["tony"])).toBe(p);
      expect(parseReflex(p, { busy: false, holding: false })).toBeNull();
    }
    // "stop watching" stays Tony's stop.
    expect(parseReflex("stop watching", { busy: false, holding: false })?.kind).toBe("cut");
  });

  it("review: no toggle phrase is an OS-control intent (an OS intent would skip the fast path)", () => {
    for (const p of [...BUILTIN_PHRASES["watch.on"], ...BUILTIN_PHRASES["watch.off"]]) {
      for (const cue of [false, true]) expect(parseOsIntent(p, { osName: "Tony", cueActive: cue, cuePlaying: cue }), p).toBeNull();
    }
  });

  it("never collides with a work-mode switch, and is not a forbidden (trading) cue target", () => {
    for (const p of [...BUILTIN_PHRASES["watch.on"], ...BUILTIN_PHRASES["watch.off"]]) expect(parseModeSwitch(p, "Tony")).toBeNull();
    expect(isForbiddenCueTarget("watch.on")).toBe(false);
    expect(isWatchHandler("watch.off")).toBe(true);
    expect(isWatchHandler("time")).toBe(false);
  });
});

describe("answerWatch: flips the watcher only", () => {
  beforeEach(() => {
    gw.calls = [];
    gw.fail = false;
    useTradingWatch.setState({ view: null, error: null });
  });

  it("PUTs enabled and says Tony's fixed line", async () => {
    gw.reply = (_p: string, init?: RequestInit) => ({ ...DEFAULT_WATCH, ...JSON.parse(String(init?.body)), lastPoll: null, lastError: null, running: true });
    expect(await answerWatch("watch.on")).toBe("Watching the trades. I'll send you fills, stop-outs and the day's P&L after the close.");
    expect(gw.calls).toEqual([{ path: "/api/trading/watch", init: expect.objectContaining({ method: "PUT", body: JSON.stringify({ enabled: true }) }) }]);
    expect(await answerWatch("watch.off")).toBe("Trade watch is off. No more trade updates.");
  });

  it("gateway down: says so, never throws", async () => {
    gw.fail = true;
    expect(await answerWatch("watch.on")).toMatch(/couldn't reach the gateway/);
  });

  it("only ever calls the watch's own routes (never a trading / order / kill-switch route)", () => {
    const src = readFileSync(resolve(__dirname, "trading-watch.ts"), "utf8");
    const paths = [...src.matchAll(/gateway<[^>]*>\(\s*[`"]([^`"?]+)/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(0);
    for (const p of paths) expect(p.startsWith("/api/trading/watch")).toBe(true);
  });
});

describe("watch replies and feed", () => {
  it("reply lists only the event types that are on", () => {
    expect(watchReply(true, true, { events: { fills: false, stops: true, summary: false } })).toBe("Watching the trades. I'll send you stop-outs.");
    expect(watchReply(true, true, { events: { fills: false, stops: false, summary: false } })).toMatch(/switched off/);
  });

  it("freshItems: newer than since, not seen, oldest first", () => {
    const items = [item("b", 30), item("a", 20), item("old", 5)];
    expect(freshItems(items, 10, new Set(["b"])).map((i) => i.id)).toEqual(["a"]);
  });

  it("the Trading watch category is separate from urgent trading alerts and can be muted", () => {
    expect(CATEGORIES.tradingWatch.locked).toBeUndefined();
    expect(CATEGORIES.tradingWatch.section).toBe("trading");
    expect(categoryOfAlert({ event: "trading_watch", title: "", severity: "info" })).toBe("tradingWatch");
    expect(categoryOfAlert({ event: "trading_urgent", title: "", severity: "critical" })).toBe("trading");
    expect(watchKey({ id: "tw1" })).toBe("tw:tw1");
  });
});

describe("startTradingWatchFeed", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    gw.calls = [];
    gw.fail = false;
    useTradingWatch.setState({ view: { ...DEFAULT_WATCH, speak: true, lastPoll: null, lastError: null, running: true }, error: null });
  });
  afterEach(() => vi.useRealTimers());

  it("notifies new non-silent lines once; quiet-hour lines are skipped; speaks only when speak is on", async () => {
    const now = 1_000_000;
    gw.reply = (p: string) =>
      p.startsWith("/api/trading/watch/feed")
        ? { items: [item("1", now / 1000 + 1), item("2", now / 1000 + 2, { silent: true }), item("old", now / 1000 - 50)], now: 0, enabled: true }
        : { ...DEFAULT_WATCH, speak: true, lastPoll: null, lastError: null, running: true };
    const notify = vi.fn();
    const speak = vi.fn();
    const stop = startTradingWatchFeed({ notify, speak, now: () => now });
    await vi.advanceTimersByTimeAsync(10);
    expect(notify.mock.calls.map((c) => c[0].id)).toEqual(["1"]);
    expect(speak).toHaveBeenCalledTimes(1);
    // Next poll returns the same items: nothing repeats.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(notify).toHaveBeenCalledTimes(1);
    stop();
  });

  it("review: a muted category isn't spoken, the feed's speak switch wins, first run starts at the gateway's clock", async () => {
    const gwNow = 5_000; // gateway clock (s); the phone's clock below runs 60 s ahead
    gw.reply = (p: string) =>
      p.startsWith("/api/trading/watch/feed")
        ? { items: [item("pre", gwNow - 10), item("m1", gwNow + 1), item("m2", gwNow + 2)], now: gwNow, enabled: true, speak: true }
        : { ...DEFAULT_WATCH, speak: false, lastPoll: null, lastError: null, running: true };
    const notify = vi.fn(async (i: WatchItem) => i.id !== "m1"); // m1: category muted on this device
    const speak = vi.fn();
    const stop = startTradingWatchFeed({ notify, speak, now: () => (gwNow + 60) * 1000 });
    await vi.advanceTimersByTimeAsync(10);
    expect(notify.mock.calls.map((c) => c[0].id)).toEqual(["m1", "m2"]);
    expect(speak.mock.calls.map((c) => c[0].id)).toEqual(["m2"]);
    stop();
  });
});
