import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HeartbeatBody } from "./HeartbeatCard";
import { idleText, lastDataText, nyTime, relTime, staleNotice, type HeartbeatRecord, type HeartbeatView } from "./heartbeat";
import { watchCategory } from "./trading-watch";
import { CATEGORIES, categoryOfAlert } from "@/features/notify/smart";

// 2026-12-01 (EST, UTC-5): 13:24 ET = 18:24 UTC.
const et = (h: number, m: number, s = 0) => Date.UTC(2026, 11, 1, h + 5, m, s) / 1000;

const LINE = "13:25 ET · 7 symbols · data fresh · 0 signals · no trade: no setup (SPY trend/breakout/volume; QQQ trend/breakout/volume; IWM trend/breakout/volume +4 more); next scan 15:45 ET";
const record: HeartbeatRecord = {
  at: et(13, 25), atNy: "13:25", symbols: ["SPY"], symbolsChecked: 7, fresh: true, lastDataAt: et(13, 24), signals: [],
  perSymbol: [], blockers: ["outside the scan window: next scan 15:45 ET"], reason: "no setup", line: LINE,
};
const view = (over: Partial<HeartbeatView> = {}): HeartbeatView => ({
  latest: record, line: LINE, lastDataAt: et(13, 24), lastDataNy: "13:24", stale: false, staleSince: null, lagMin: 0, delayMin: 0,
  staleAfterMin: 10, marketOpen: true, nextCheckAt: et(13, 30), now: et(13, 25), history: [record], running: true, ...over,
});

describe("heartbeat text", () => {
  it("New York time whatever the device zone, and relative time", () => {
    expect(nyTime(et(13, 24))).toBe("13:24 ET");
    expect(nyTime(Date.UTC(2026, 6, 1, 17, 5) / 1000)).toBe("13:05 ET"); // EDT in July
    const now = et(13, 25, 10) * 1000;
    expect(relTime(et(13, 25), now)).toBe("just now");
    expect(relTime(et(13, 24), now)).toBe("1 min ago");
    expect(relTime(et(12, 43), now)).toBe("42 min ago");
    expect(relTime(et(10, 0), now)).toBe("3 h ago");
    expect(relTime(et(13, 25) - 2 * 86400, now)).toBe("2 days ago");
    expect(relTime(et(13, 26), now)).toBe("just now"); // a clock a little ahead never reads negative
  });

  it("last data, with the delay said out loud on a delayed feed", () => {
    expect(lastDataText(view(), et(13, 25) * 1000)).toBe("Last data: 13:24 ET (1 min ago)");
    expect(lastDataText(view({ lastDataAt: et(13, 11), delayMin: 15 }), et(13, 26) * 1000)).toBe("Last data: 13:11 ET (15 min ago · 15-min delayed feed)");
    expect(lastDataText(view({ lastDataAt: null }), 0)).toBe("Last data: none yet");
  });

  it("the stale notice is calm and only when stale", () => {
    expect(staleNotice(view())).toBeNull();
    expect(staleNotice(view({ stale: true, lastDataAt: et(13, 10) }))).toBe("No fresh market data since 13:10 ET. Trading is paused until data returns.");
    expect(staleNotice(view({ stale: true, lastDataAt: null }))).toMatch(/^No market data has arrived yet/);
  });

  it("before the first check it says when the next one is", () => {
    expect(idleText(view())).toBeNull();
    expect(idleText(view({ latest: null, marketOpen: false, nextCheckAt: Date.UTC(2026, 11, 7, 14, 30) / 1000 }))).toBe("No check yet. First check Mon 09:30 ET.");
  });
});

describe("HeartbeatBody (the Trading page card)", () => {
  const html = (v: HeartbeatView | null, nowS: number, error: string | null = null) => renderToStaticMarkup(<HeartbeatBody view={v} error={error} nowMs={nowS * 1000} />);

  it("fresh: the latest line and 'Last data: 13:24 ET (1 min ago)', no notice", () => {
    const out = html(view(), et(13, 25));
    expect(out).toContain(LINE.replace(/&/g, "&amp;"));
    expect(out).toContain("Last data: 13:24 ET (1 min ago)");
    expect(out).not.toContain("No fresh market data");
    expect(out).not.toContain('role="status"');
  });

  it("stale 10+ min: a calm amber notice (theme tokens, never the alert red)", () => {
    const out = html(view({ stale: true, lastDataAt: et(13, 10), lagMin: 12 }), et(13, 22));
    expect(out).toContain('role="status"');
    expect(out).toContain("No fresh market data since 13:10 ET. Trading is paused until data returns.");
    expect(out).toContain("Last data: 13:10 ET (12 min ago)");
    expect(out).toMatch(/border-amber\/40 bg-amber\/10[^"]*text-amber-light/);
    expect(out).not.toMatch(/alert|red-/);
  });

  it("market closed, loading and gateway away", () => {
    expect(html(view({ marketOpen: false }), et(17, 0))).toContain("market closed, checks paused");
    expect(html(null, et(13, 0))).toContain("Loading the heartbeat");
    expect(html(null, et(13, 0), "Network error")).toContain("Heartbeat not available");
  });
});

describe("the health alert has its own notification category", () => {
  it("routes heartbeat feed items to Trading health, the rest to Trading watch", () => {
    expect(watchCategory({ kind: "health" })).toBe("tradingHealth");
    expect(watchCategory({ kind: "fill" })).toBe("tradingWatch");
    expect(CATEGORIES.tradingHealth.locked).toBeUndefined(); // the user can mute it
    expect(CATEGORIES.tradingHealth.section).toBe("trading");
    expect(categoryOfAlert({ event: "trading_health", title: "", severity: "warn" })).toBe("tradingHealth");
  });
});
