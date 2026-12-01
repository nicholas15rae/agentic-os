import { describe, expect, it } from "vitest";
import type { Candle } from "@/lib/cc-api";
import type { AuditRow, JournalRecord } from "./ibkr";
import type { RuleScan } from "./EngineRPanel.contract";
import {
  DEFAULT_PLAYLISTS,
  DEFAULT_TABLE_PRESETS,
  MIN_VISIBLE_BARS,
  TABLE_FIELDS,
  addDrawing,
  addTicker,
  barDateToEpoch,
  drawingsFor,
  engineRMarkers,
  linkPatch,
  loadTickerPatch,
  markerIndex,
  moveItem,
  movePlaylist,
  moveTicker,
  panViewport,
  playlistPatch,
  presetFor,
  removeDrawing,
  resolveView,
  saveWorkspace,
  timeToIndex,
  toggleField,
  viewPatch,
  visibleRange,
  windowed,
  workspaceChart,
  zoomViewport,
  type WorkspaceSettings,
} from "./workspace";

const tv = (s: string) => `TV:${s}`;
const bars = (n: number, step = 60): Candle[] => Array.from({ length: n }, (_, i) => ({ t: 1_000 + i * step, o: 10 + i, h: 11 + i, l: 9 + i, c: 10.5 + i, v: 100 + i }));

const base = (): WorkspaceSettings => ({
  symbol: "SPY",
  tvSymbol: "AMEX:SPY",
  interval: "5m",
  range: "5d",
  linked: true,
  slots: { price: { symbol: "SPY", interval: "5m", range: "5d" }, zones: { symbol: "SPY", interval: "5m", range: "5d" }, drawing: { symbol: "SPY", interval: "5m", range: "5d" } },
  drawings: {},
  showEngineR: false,
  tablePresets: DEFAULT_TABLE_PRESETS,
  tablePresetByTicker: {},
  activeTablePreset: "etf",
  playlists: DEFAULT_PLAYLISTS,
  activePlaylist: "core",
  workspaces: [],
  activeWorkspace: null,
});

describe("linked charts", () => {
  it("linked charts all show the page's view; unlinked ones their own", () => {
    const t = base();
    expect(resolveView(t, "zones")).toEqual({ symbol: "SPY", interval: "5m", range: "5d" });
    const u = { ...t, linked: false, slots: { ...t.slots, zones: { symbol: "GLD", interval: "1d", range: "1y" } } };
    expect(resolveView(u, "zones").symbol).toBe("GLD");
    expect(resolveView(u, "price").symbol).toBe("SPY");
  });

  it("a ticker pick changes the whole linked group, or only that chart when unlinked", () => {
    const t = base();
    expect(viewPatch(t, "drawing", { symbol: " qqq " }, tv)).toEqual({ symbol: "QQQ", tvSymbol: "TV:QQQ" });
    const u = { ...t, linked: false };
    const p = viewPatch(u, "drawing", { symbol: "qqq" }, tv);
    expect(p.symbol).toBeUndefined();
    expect(p.slots!.drawing.symbol).toBe("QQQ");
    expect(p.slots!.price.symbol).toBe("SPY");
  });

  it("Link on an unlinked chart makes everything follow that chart; unlink keeps what each shows", () => {
    const u = { ...base(), linked: false, slots: { ...base().slots, zones: { symbol: "SLV", interval: "1d", range: "6mo" } } };
    expect(linkPatch(u, "zones", tv)).toEqual({ linked: true, symbol: "SLV", interval: "1d", range: "6mo", tvSymbol: "TV:SLV" });
    const off = linkPatch(base(), "price", tv);
    expect(off.linked).toBe(false);
    expect(Object.values(off.slots!).every((v) => v.symbol === "SPY" && v.interval === "5m")).toBe(true);
  });

  it("a position / order / watchlist click loads the ticker into all three charts, linked or not", () => {
    expect(loadTickerPatch(base(), "iwm", tv)).toEqual({ symbol: "IWM", tvSymbol: "TV:IWM" });
    const u = loadTickerPatch({ ...base(), linked: false }, "iwm", tv);
    expect(Object.values(u.slots!).map((v) => v.symbol)).toEqual(["IWM", "IWM", "IWM"]);
    expect(loadTickerPatch(base(), "  ", tv)).toEqual({});
  });
});

describe("one time axis: zoom and scroll", () => {
  const c = bars(100);
  it("null window = every bar", () => expect(visibleRange(c, null)).toEqual({ from: 0, to: 100 }));

  it("zooms in around the anchor and back out to everything", () => {
    const vp = zoomViewport(c, null, 0.5, 1)!;
    const r = visibleRange(c, vp);
    expect(r.to).toBe(100);
    expect(r.to - r.from).toBe(50);
    expect(zoomViewport(c, vp, 4)).toBeNull();
  });

  it("never shows fewer than the minimum bars", () => {
    let vp = zoomViewport(c, null, 0.01, 0.5);
    vp = zoomViewport(c, vp, 0.01, 0.5);
    const r = visibleRange(c, vp);
    expect(r.to - r.from).toBe(MIN_VISIBLE_BARS);
  });

  it("pans within the data and keeps the width", () => {
    const vp = zoomViewport(c, null, 0.2, 1)!;
    const left = panViewport(c, vp, -30)!;
    const r = visibleRange(c, left);
    expect(r.to - r.from).toBe(20);
    expect(r.from).toBe(50);
    expect(visibleRange(c, panViewport(c, left, -1_000)).from).toBe(0);
  });

  it("windows zones onto the visible bars", () => {
    const vp = zoomViewport(c, null, 0.5, 1);
    const w = windowed(c, [{ kind: "demand", low: 1, high: 2, from: 60, strength: 2, tests: 0 } as never], vp);
    expect(w.candles).toHaveLength(50);
    expect(w.zones[0].from).toBe(10);
  });

  it("maps times to fractional bar positions, extrapolating outside", () => {
    expect(timeToIndex(c, 1_000)).toBe(0);
    expect(timeToIndex(c, 1_030)).toBeCloseTo(0.5);
    expect(timeToIndex(c, 1_000 + 99 * 60 + 120)).toBeCloseTo(101);
    expect(timeToIndex(c, 940)).toBeCloseTo(-1);
  });

  it("Engine R markers outside a zoomed window are hidden, not piled at the edge", () => {
    const w = windowed(c, [], { start: c[20].t, end: c[49].t }).candles; // zoomed into the past
    expect(markerIndex(w, c[30].t)).toBe(10);
    expect(markerIndex(w, c[49].t + 30)).toBeCloseTo(29.5); // within the last bar
    expect(markerIndex(w, c[80].t)).toBeNull(); // later than the window
    expect(markerIndex(w, c[5].t)).toBeNull(); // earlier than the window
  });
});

describe("drawings per ticker", () => {
  it("adds, keeps per ticker and removes", () => {
    let all = addDrawing({}, "spy", { id: "a", kind: "level", price: 500 });
    all = addDrawing(all, "QQQ", { id: "b", kind: "trend", t1: 1, p1: 2, t2: 3, p2: 4 });
    expect(drawingsFor(all, "SPY")).toHaveLength(1);
    expect(drawingsFor(all, "qqq")[0].kind).toBe("trend");
    all = removeDrawing(all, "SPY", "a");
    expect(all.SPY).toBeUndefined();
    expect(drawingsFor(all, "SPY")).toEqual([]);
  });
});

describe("instrument tables", () => {
  it("every preset field exists", () => {
    const ids = new Set(TABLE_FIELDS.map((f) => f.id));
    for (const p of DEFAULT_TABLE_PRESETS) for (const f of p.fields) expect(ids.has(f)).toBe(true);
  });

  it("a ticker remembers its preset; others use the active one", () => {
    const t = { ...base(), tablePresetByTicker: { GLD: "futures" } };
    expect(presetFor(t, "gld").id).toBe("futures");
    expect(presetFor(t, "SPY").id).toBe("etf");
    expect(presetFor({ ...t, activeTablePreset: "gone" }, "SPY").id).toBe(DEFAULT_TABLE_PRESETS[0].id);
  });

  it("toggles fields and ignores unknown ones", () => {
    const p = DEFAULT_TABLE_PRESETS[0];
    expect(toggleField(p, "last").fields).not.toContain("last");
    expect(toggleField(p, "stops").fields).toContain("stops");
    expect(toggleField(p, "nope")).toBe(p);
  });

  it("computes values from bars and the read-only position", () => {
    const c = bars(30);
    const ctx = { symbol: "SPY", candles: c, profile: null, zones: [], position: { position: 10, avgCost: 1, marketValue: 5, unrealizedPnl: -2 } as never, orders: [] };
    const v = (id: string) => TABLE_FIELDS.find((f) => f.id === id)!.value(ctx);
    expect(v("last")).toBe("39.50");
    expect(v("pos")).toBe("10");
    expect(v("unrl")).toBe("-2.00");
    expect(v("poc")).toBe("—");
  });
});

describe("playlists", () => {
  it("reorders playlists and tickers, and ignores out-of-range moves", () => {
    expect(movePlaylist(DEFAULT_PLAYLISTS, "bull", -1)[0].id).toBe("bull");
    expect(movePlaylist(DEFAULT_PLAYLISTS, "core", -1)).toBe(DEFAULT_PLAYLISTS);
    expect(moveTicker(DEFAULT_PLAYLISTS, "core", "QQQ", -1)[0].tickers.slice(0, 2)).toEqual(["QQQ", "SPY"]);
    expect(moveItem([1, 2], 5, 1)).toEqual([1, 2]);
  });

  it("adds valid tickers once", () => {
    let l = addTicker(DEFAULT_PLAYLISTS, "choppy", "es=f");
    l = addTicker(l, "choppy", "ES=F");
    l = addTicker(l, "choppy", "bad ticker!");
    expect(l.find((p) => p.id === "choppy")!.tickers.filter((t) => t === "ES=F")).toHaveLength(1);
    expect(l.find((p) => p.id === "choppy")!.tickers).not.toContain("BAD TICKER!");
  });

  it("switching a playlist swaps the list, loads its first ticker and applies its presets", () => {
    const p = playlistPatch(base(), "commodities", tv);
    expect(p).toMatchObject({ activePlaylist: "commodities", symbol: "GLD", interval: "60m", range: "3mo", activeTablePreset: "futures" });
    // The current ticker stays when it is on the new list.
    expect(playlistPatch(base(), "etfs", tv).symbol).toBeUndefined();
  });

  it("a playlist's table preset wins over a ticker's remembered preset", () => {
    const t = { ...base(), tablePresetByTicker: { SPY: "position", GLD: "options" } };
    const p = playlistPatch(t, "choppy", tv); // SPY, IWM, DIA with table preset "etf"
    expect(p.tablePresetByTicker).toEqual({ GLD: "options" });
    expect(presetFor({ ...t, ...p }, "SPY").id).toBe("etf");
    expect(presetFor({ ...t, ...p }, "GLD").id).toBe("options");
    // Nothing to clear: the memory is left alone.
    expect(playlistPatch(base(), "choppy", tv).tablePresetByTicker).toBeUndefined();
  });

  it("a playlist's chart preset reaches unlinked charts too", () => {
    const u = { ...base(), linked: false, slots: { ...base().slots, zones: { symbol: "SPY", interval: "1d", range: "1y" } } };
    const p = playlistPatch(u, "commodities", tv);
    expect(Object.values(p.slots!).map((v) => `${v.symbol}|${v.interval}|${v.range}`)).toEqual(["GLD|60m|3mo", "GLD|60m|3mo", "GLD|60m|3mo"]);
  });
});

describe("saved workspaces", () => {
  it("saves the layout and chart state by name, overwriting the same name", () => {
    const chart = workspaceChart(base());
    expect(Object.keys(chart).sort()).toEqual(["activePlaylist", "activeTablePreset", "interval", "linked", "range", "showEngineR", "slots", "symbol", "tvSymbol"]);
    let r = saveWorkspace([], "Breakout", { pages: [] }, chart, 1);
    expect(r.list).toHaveLength(1);
    r = saveWorkspace(r.list, "breakout", { pages: [1] }, { ...chart, symbol: "QQQ" }, 2);
    expect(r.list).toHaveLength(1);
    expect(r.list[0]).toMatchObject({ name: "breakout", savedAt: 2, chart: { symbol: "QQQ" } });
    expect(saveWorkspace(r.list, "  ", {}, chart).id).toBe("");
  });
});

describe("Engine R overlay (read-only sources)", () => {
  const scan: RuleScan = {
    scanId: "s1", kind: "manual", at: 5_000, version: 3, submit: false, status: "dry_run", detail: "", finished: 5_001,
    rows: [
      { symbol: "SPY", action: "would_submit", signal: true, close: 600, date: "2026-11-24" },
      { symbol: "SPY", action: "no_signal", signal: false, close: 599 },
      { symbol: "QQQ", action: "would_submit", signal: true, close: 500, date: "2026-11-24" },
    ],
  };
  const log: AuditRow[] = [
    { id: 1, ts: 6_000, kind: "rule_trade", ref: "i1", verdict: "SUBMITTED", actor: "rule_engine", payload: { symbol: "SPY", limit: 601, stop: 590, target: 620 } },
    { id: 2, ts: 6_100, kind: "rule_scan", ref: "", verdict: "", actor: "rule_engine", payload: { symbol: "SPY" } },
  ];
  const journal = [
    { intentId: "i1", symbol: "SPY", source: "rule_engine", action: "BUY", entryPrice: 601.2, exitPrice: 619, closedAt: 90_000, holdHours: 10, exitReason: "target" },
    { intentId: "i2", symbol: "SPY", source: "manual", action: "BUY", entryPrice: 1, exitPrice: 2, closedAt: 1, holdHours: 0, exitReason: "x" },
  ] as unknown as JournalRecord[];

  it("collects signals, entries, stops, targets and fills for the ticker only", () => {
    const m = engineRMarkers("spy", { lastScan: scan, log, journal });
    expect(m.map((x) => x.kind).sort()).toEqual(["entry", "fill-in", "fill-out", "signal", "stop", "target"]);
    expect(m.find((x) => x.kind === "signal")!.t).toBe(barDateToEpoch("2026-11-24"));
    expect(m.find((x) => x.kind === "fill-in")!.t).toBe(90_000 - 36_000);
    expect(m.every((x, i) => i === 0 || m[i - 1].t <= x.t)).toBe(true);
  });

  it("is empty with no data", () => {
    expect(engineRMarkers("SPY", {})).toEqual([]);
    expect(barDateToEpoch("nope")).toBeNull();
  });
});
