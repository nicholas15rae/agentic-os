import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/platform", () => ({ cmd: vi.fn(), isTauri: () => false }));
vi.mock("@/lib/cc-api", () => ({ cc: { candles: vi.fn() } }));

import { engineRError, fetchChartBars, sourceLabel } from "./chart-data";

const candle = { t: 1, o: 1, h: 2, l: 0.5, c: 1.5, v: 10 };
const view = { symbol: "SPY", interval: "5m", range: "5d" };
const yahoo = vi.fn(async () => ({ symbol: "SPY", currency: "USD", exchange: null, price: 1, candles: [candle, candle], fetchedAt: 42, source: "yahoo" }));

describe("chart bars: IBKR first, Yahoo only as the labelled fallback", () => {
  it("uses IBKR bars when it has them and never asks Yahoo", async () => {
    yahoo.mockClear();
    const r = await fetchChartBars(view, { ibkr: async () => ({ ok: true, symbol: "SPY", interval: "5m", range: "5d", barSize: "5 mins", candles: [candle], fetchedAt: 7 }), yahoo });
    expect(r).toMatchObject({ source: "ibkr", fallbackReason: null, barSize: "5 mins", fetchedAt: 7 });
    expect(yahoo).not.toHaveBeenCalled();
    expect(sourceLabel(r)).toBe("IBKR paper (TWS)");
  });

  it("falls back to Yahoo with the reason when IBKR returns no bars or fails", async () => {
    const a = await fetchChartBars(view, { ibkr: async () => ({ ok: false, error: "bridge offline", symbol: "SPY", interval: "5m", range: "5d", candles: [] }), yahoo });
    expect(a).toMatchObject({ source: "yahoo", fallbackReason: "bridge offline" });
    expect(a.candles).toHaveLength(2);
    expect(sourceLabel(a)).toMatch(/^Yahoo fallback \(unofficial, may be delayed\) · IBKR: bridge offline$/);
    const b = await fetchChartBars(view, { ibkr: async () => Promise.reject(new Error("404 Not Found")), yahoo });
    expect(b.fallbackReason).toBe("the running gateway predates the IBKR bars route");
  });
});

describe("Engine R overlay errors", () => {
  it("reports any failed source, not only when all fail", () => {
    expect(engineRError({ rules: null, log: null, journal: null })).toBeNull();
    expect(engineRError({ rules: "gateway down", log: null, journal: null })).toBe("rules unavailable (gateway down)");
    expect(engineRError({ rules: null, log: "500", journal: "502" })).toBe("log and journal unavailable (500)");
    expect(engineRError({ rules: "x", log: "y", journal: "z" })).toBe("couldn't load (x)");
  });
});
