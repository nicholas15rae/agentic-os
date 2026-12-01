/**
 * Section 32, the bird's-eye chart workspace: pure rules (no I/O, no React), unit-tested in
 * workspace.test.ts. READ-ONLY CHARTING: nothing here can place, modify or cancel an order.
 *
 * - Three linked charts (clean price, auto zones / POC / value area, Drawing) with a ticker picker
 *   each and a Link toggle: linked charts follow the page's ticker / interval / range (the
 *   `trading.symbol` / `interval` / `range` settings every other panel already uses) and share one
 *   time window (scroll and zoom together); unlinked charts keep their own.
 * - Macro → micro range presets.
 * - Nic's own drawings, saved per ticker (Drawing chart only, never on the auto charts).
 * - Instrument tables: field presets, remembered per ticker.
 * - Watchlist playlists: named, reorderable, each with its own chart and table preset.
 * - Saved workspaces per strategy (the shared layout + the chart state).
 * - Engine R overlay: signals / entries / stops / fills from the read-only GET endpoints.
 */
import type { Candle } from "@/lib/cc-api";
import type { AuditRow, IbkrOrder, IbkrPosition, JournalRecord } from "./ibkr";
import type { RuleScan } from "./EngineRPanel.contract";
import type { Profile, Zone } from "./analysis";

// ── charts, link and ranges ─────────────────────────────────────────────────

export type ChartSlotId = "price" | "zones" | "drawing";
export const CHART_SLOTS: ChartSlotId[] = ["price", "zones", "drawing"];

export interface ChartView {
  symbol: string;
  interval: string;
  range: string;
}

/** The trading settings this module reads and patches (a structural slice of SettingsState["trading"]). */
export interface WorkspaceSettings extends ChartView {
  tvSymbol: string;
  linked: boolean;
  slots: Record<ChartSlotId, ChartView>;
  drawings: Record<string, Drawing[]>;
  showEngineR: boolean;
  tablePresets: TablePreset[];
  tablePresetByTicker: Record<string, string>;
  activeTablePreset: string;
  playlists: Playlist[];
  activePlaylist: string;
  workspaces: SavedWorkspace[];
  activeWorkspace: string | null;
}

/** What a chart shows: the page's view while linked, its own while not. */
export function resolveView(t: Pick<WorkspaceSettings, "linked" | "slots" | "symbol" | "interval" | "range">, slot: ChartSlotId): ChartView {
  if (t.linked) return { symbol: t.symbol, interval: t.interval, range: t.range };
  return t.slots?.[slot] ?? { symbol: t.symbol, interval: t.interval, range: t.range };
}

/** TradingView symbol for a Yahoo-style ticker (kept here so this module has no React / store imports). */
export type TvMapper = (symbol: string) => string;

/** A ticker / interval / range change from a chart's corner: the whole linked group, or just that chart. */
export function viewPatch(t: Pick<WorkspaceSettings, "linked" | "slots" | "symbol" | "interval" | "range">, slot: ChartSlotId, patch: Partial<ChartView>, tv: TvMapper): Partial<WorkspaceSettings> {
  const clean: Partial<ChartView> = { ...patch };
  if (clean.symbol !== undefined) clean.symbol = clean.symbol.trim().toUpperCase();
  if (clean.symbol === "") delete clean.symbol;
  if (t.linked) return { ...clean, ...(clean.symbol ? { tvSymbol: tv(clean.symbol) } : {}) };
  const cur = resolveView(t, slot);
  return { slots: { ...fullSlots(t), [slot]: { ...cur, ...clean } } };
}

/**
 * The Link button on `slot`. Unlinked → linked: all three follow this chart's ticker, timeframe and
 * zoom (its view becomes the page's). Linked → unlinked: every chart keeps what it shows now and
 * goes independent from there.
 */
export function linkPatch(t: Pick<WorkspaceSettings, "linked" | "slots" | "symbol" | "interval" | "range">, slot: ChartSlotId, tv: TvMapper): Partial<WorkspaceSettings> {
  if (t.linked) {
    const here: ChartView = { symbol: t.symbol, interval: t.interval, range: t.range };
    return { linked: false, slots: { price: { ...here }, zones: { ...here }, drawing: { ...here } } };
  }
  const v = resolveView(t, slot);
  return { linked: true, symbol: v.symbol, interval: v.interval, range: v.range, tvSymbol: tv(v.symbol) };
}

function fullSlots(t: Pick<WorkspaceSettings, "slots" | "symbol" | "interval" | "range">): Record<ChartSlotId, ChartView> {
  const base: ChartView = { symbol: t.symbol, interval: t.interval, range: t.range };
  return { price: t.slots?.price ?? base, zones: t.slots?.zones ?? base, drawing: t.slots?.drawing ?? base };
}

/**
 * Click a position, order or watchlist row: that ticker into all three charts at once (and the page).
 * Unlinked charts keep their own timeframe but take the ticker too.
 */
export function loadTickerPatch(t: Pick<WorkspaceSettings, "linked" | "slots" | "symbol" | "interval" | "range"> | null, symbol: string, tv: TvMapper): Partial<WorkspaceSettings> {
  const s = symbol.trim().toUpperCase();
  if (!s) return {};
  const out: Partial<WorkspaceSettings> = { symbol: s, tvSymbol: tv(s) };
  if (t && !t.linked) {
    const slots = fullSlots(t);
    out.slots = { price: { ...slots.price, symbol: s }, zones: { ...slots.zones, symbol: s }, drawing: { ...slots.drawing, symbol: s } };
  }
  return out;
}

export interface RangePreset {
  id: string;
  label: string;
  hint: string;
  interval: string;
  range: string;
}

/** Bird's-eye first, then down to execution: Months → Minutes. */
export const RANGE_PRESETS: RangePreset[] = [
  { id: "year", label: "Year", hint: "daily bars over a year", interval: "1d", range: "1y" },
  { id: "months", label: "Months", hint: "daily bars over 6 months", interval: "1d", range: "6mo" },
  { id: "weeks", label: "Weeks", hint: "hourly bars over 3 months", interval: "60m", range: "3mo" },
  { id: "days", label: "Days", hint: "15-minute bars over a month", interval: "15m", range: "1mo" },
  { id: "hours", label: "Hours", hint: "5-minute bars over 5 days", interval: "5m", range: "5d" },
  { id: "minutes", label: "Minutes", hint: "1-minute bars today", interval: "1m", range: "1d" },
];

export const presetOf = (v: Pick<ChartView, "interval" | "range">): RangePreset | null => RANGE_PRESETS.find((p) => p.interval === v.interval && p.range === v.range) ?? null;

// ── the shared time window (scroll / zoom) ──────────────────────────────────

/** A time window in epoch seconds; null = the whole loaded range. */
export interface Viewport {
  start: number;
  end: number;
}

export const MIN_VISIBLE_BARS = 10;

/** Indices [from, to) of the candles inside the window (never fewer than MIN_VISIBLE_BARS when there are that many). */
export function visibleRange(candles: Candle[], vp: Viewport | null): { from: number; to: number } {
  const n = candles.length;
  if (!vp || n === 0) return { from: 0, to: n };
  let from = candles.findIndex((c) => c.t >= vp.start);
  if (from < 0) from = Math.max(0, n - MIN_VISIBLE_BARS);
  let to = n;
  for (let i = n - 1; i >= 0; i--) {
    if (candles[i].t <= vp.end) {
      to = i + 1;
      break;
    }
    if (i === 0) to = Math.min(n, MIN_VISIBLE_BARS);
  }
  if (to - from < Math.min(MIN_VISIBLE_BARS, n)) {
    const need = Math.min(MIN_VISIBLE_BARS, n);
    to = Math.min(n, Math.max(to, from + need));
    from = Math.max(0, to - need);
  }
  return { from, to };
}

/** Zoom by `factor` (< 1 = in) around `anchor` (0 = left edge, 1 = right edge of the visible bars). */
export function zoomViewport(candles: Candle[], vp: Viewport | null, factor: number, anchor = 1): Viewport | null {
  const n = candles.length;
  if (n < 2) return null;
  const { from, to } = visibleRange(candles, vp);
  const count = to - from;
  const next = Math.round(Math.min(n, Math.max(Math.min(MIN_VISIBLE_BARS, n), count * factor)));
  if (next >= n) return null; // fully zoomed out: show everything
  const a = Math.min(1, Math.max(0, anchor));
  const pivot = from + count * a;
  let f = Math.round(pivot - next * a);
  f = Math.max(0, Math.min(n - next, f));
  return { start: candles[f].t, end: candles[f + next - 1].t };
}

/** Pan by `bars` (positive = later). */
export function panViewport(candles: Candle[], vp: Viewport | null, bars: number): Viewport | null {
  const n = candles.length;
  if (!vp || n < 2) return vp;
  const { from, to } = visibleRange(candles, vp);
  const count = to - from;
  const f = Math.max(0, Math.min(n - count, from + Math.round(bars)));
  return { start: candles[f].t, end: candles[f + count - 1].t };
}

/** The visible candles plus zones re-indexed onto them (zones are found on the whole range, so a zoom never invents or loses one). */
export function windowed(candles: Candle[], zones: Zone[], vp: Viewport | null): { candles: Candle[]; zones: Zone[]; from: number } {
  const { from, to } = visibleRange(candles, vp);
  const shown = candles.slice(from, to);
  const z = zones.filter((zone) => zone.from < to).map((zone) => ({ ...zone, from: Math.max(0, zone.from - from) }));
  return { candles: shown, zones: z, from };
}

/** The candle index a time falls on (the last bar at or before it), or null when outside the candles. */
export function barIndexAt(candles: Candle[], t: number): number | null {
  if (!candles.length || t < candles[0].t) return null;
  const step = candles.length > 1 ? candles[candles.length - 1].t - candles[candles.length - 2].t : 86_400;
  if (t > candles[candles.length - 1].t + step) return null;
  let lo = 0, hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (candles[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A time as a fractional bar index on these candles (extrapolated by the last bar step outside them), so lines can run off-screen. */
export function timeToIndex(candles: Candle[], t: number): number {
  const n = candles.length;
  if (!n) return 0;
  const step = n > 1 ? candles[n - 1].t - candles[n - 2].t || 1 : 86_400;
  if (t <= candles[0].t) return (t - candles[0].t) / (n > 1 ? candles[1].t - candles[0].t || step : step);
  if (t >= candles[n - 1].t) return n - 1 + (t - candles[n - 1].t) / step;
  const i = barIndexAt(candles, t) ?? 0;
  const span = candles[i + 1].t - candles[i].t || 1;
  return i + (t - candles[i].t) / span;
}

/**
 * Where an Engine R marker sits on the visible candles (fractional bar index), or null when it falls
 * outside them: before the first bar, or more than one bar step after the last (zoomed or scrolled
 * into the past), so later markers are hidden rather than piled up at the right edge.
 */
export function markerIndex(candles: Candle[], t: number): number | null {
  if (barIndexAt(candles, t) === null) return null;
  return timeToIndex(candles, t);
}

// ── drawings (Drawing chart only), saved per ticker ─────────────────────────

export type Drawing =
  | { id: string; kind: "level"; price: number; note?: string }
  | { id: string; kind: "trend"; t1: number; p1: number; t2: number; p2: number; note?: string };

export const MAX_DRAWINGS_PER_TICKER = 60;

export function addDrawing(all: Record<string, Drawing[]>, ticker: string, d: Drawing): Record<string, Drawing[]> {
  const key = ticker.trim().toUpperCase();
  const list = [...(all[key] ?? []), d].slice(-MAX_DRAWINGS_PER_TICKER);
  return { ...all, [key]: list };
}

export function removeDrawing(all: Record<string, Drawing[]>, ticker: string, id: string): Record<string, Drawing[]> {
  const key = ticker.trim().toUpperCase();
  const list = (all[key] ?? []).filter((d) => d.id !== id);
  const next = { ...all };
  if (list.length) next[key] = list;
  else delete next[key];
  return next;
}

const NONE: Drawing[] = [];
export const drawingsFor = (all: Record<string, Drawing[]> | undefined, ticker: string): Drawing[] => all?.[ticker.trim().toUpperCase()] ?? NONE;

// ── instrument tables ───────────────────────────────────────────────────────

export interface TableContext {
  symbol: string;
  candles: Candle[];
  profile: Profile | null;
  zones: Zone[];
  position: IbkrPosition | null;
  orders: IbkrOrder[];
}

export interface TableField {
  id: string;
  label: string;
  group: "Price" | "Structure" | "Volume" | "Account";
  value: (c: TableContext) => string;
  tone?: (c: TableContext) => "teal" | "alert" | "amber" | null;
}

const num = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const last = (c: TableContext) => c.candles.at(-1) ?? null;
const prevClose = (c: TableContext) => (c.candles.length > 1 ? c.candles[c.candles.length - 2].c : null);
const changePct = (c: TableContext) => {
  const l = last(c), p = prevClose(c);
  return l && p ? ((l.c - p) / p) * 100 : null;
};
export function atr(candles: Candle[], period = 14): number | null {
  if (candles.length < 2) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1].c;
    trs.push(Math.max(c.h - c.l, Math.abs(c.h - p), Math.abs(c.l - p)));
  }
  const tail = trs.slice(-period);
  return tail.reduce((a, b) => a + b, 0) / tail.length;
}
const avgVol = (c: TableContext, n = 20) => {
  const tail = c.candles.slice(-n - 1, -1);
  return tail.length ? tail.reduce((a, b) => a + b.v, 0) / tail.length : null;
};
const nearestZone = (c: TableContext, kind: Zone["kind"]) => {
  const l = last(c);
  const zs = c.zones.filter((z) => z.kind === kind);
  if (!l || !zs.length) return "none active";
  const z = zs.reduce((a, b) => (Math.abs((b.low + b.high) / 2 - l.c) < Math.abs((a.low + a.high) / 2 - l.c) ? b : a));
  return `${num(z.low)}–${num(z.high)}`;
};
const compact = (v: number | null) => (v == null ? "—" : v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : v.toFixed(0));
const signTone = (v: number | null) => (v == null || v === 0 ? null : v > 0 ? "teal" : "alert");

/** Every field a table can show; all computed from the bars, the profile / zones and the read-only IBKR state. */
export const TABLE_FIELDS: TableField[] = [
  { id: "last", label: "Last", group: "Price", value: (c) => num(last(c)?.c) },
  { id: "chg", label: "Change %", group: "Price", value: (c) => (changePct(c) == null ? "—" : `${changePct(c)! >= 0 ? "+" : ""}${changePct(c)!.toFixed(2)}%`), tone: (c) => signTone(changePct(c)) },
  { id: "high", label: "Range high", group: "Price", value: (c) => num(c.candles.length ? Math.max(...c.candles.map((x) => x.h)) : null) },
  { id: "low", label: "Range low", group: "Price", value: (c) => num(c.candles.length ? Math.min(...c.candles.map((x) => x.l)) : null) },
  { id: "atr", label: "ATR (14 bars)", group: "Price", value: (c) => num(atr(c.candles)) },
  { id: "atrPct", label: "ATR % of price", group: "Price", value: (c) => { const a = atr(c.candles), l = last(c); return a != null && l ? `${((a / l.c) * 100).toFixed(2)}%` : "—"; } },
  { id: "poc", label: "POC", group: "Structure", value: (c) => num(c.profile?.poc), tone: () => "amber" },
  { id: "va", label: "Value area", group: "Structure", value: (c) => (c.profile ? `${num(c.profile.val)}–${num(c.profile.vah)}` : "—") },
  { id: "vsVa", label: "Price vs value area", group: "Structure", value: (c) => { const l = last(c); if (!l || !c.profile) return "—"; return l.c > c.profile.vah ? "above" : l.c < c.profile.val ? "below" : "inside"; } },
  { id: "pocDist", label: "Distance to POC", group: "Structure", value: (c) => { const l = last(c); return l && c.profile ? `${(((l.c - c.profile.poc) / c.profile.poc) * 100).toFixed(2)}%` : "—"; } },
  { id: "demand", label: "Nearest demand", group: "Structure", value: (c) => nearestZone(c, "demand"), tone: () => "teal" },
  { id: "supply", label: "Nearest supply", group: "Structure", value: (c) => nearestZone(c, "supply"), tone: () => "alert" },
  { id: "vol", label: "Last bar volume", group: "Volume", value: (c) => compact(last(c)?.v ?? null) },
  { id: "avgVol", label: "Avg volume (20 bars)", group: "Volume", value: (c) => compact(avgVol(c)) },
  { id: "relVol", label: "Relative volume", group: "Volume", value: (c) => { const a = avgVol(c), l = last(c); return a && l ? `${(l.v / a).toFixed(2)}×` : "—"; } },
  { id: "pos", label: "Position", group: "Account", value: (c) => (c.position?.position == null ? "flat" : String(c.position.position)) },
  { id: "avgCost", label: "Avg cost", group: "Account", value: (c) => num(c.position?.avgCost) },
  { id: "mktVal", label: "Market value", group: "Account", value: (c) => num(c.position?.marketValue) },
  { id: "unrl", label: "Unrealized P&L", group: "Account", value: (c) => num(c.position?.unrealizedPnl), tone: (c) => signTone(c.position?.unrealizedPnl ?? null) },
  { id: "orders", label: "Working orders", group: "Account", value: (c) => String(c.orders.length) },
  { id: "stops", label: "Stop orders", group: "Account", value: (c) => c.orders.filter((o) => o.stopPrice != null).map((o) => num(o.stopPrice)).join(", ") || "none" },
];

export const fieldById = (id: string) => TABLE_FIELDS.find((f) => f.id === id) ?? null;

export interface TablePreset {
  id: string;
  name: string;
  fields: string[];
}

export const DEFAULT_TABLE_PRESETS: TablePreset[] = [
  { id: "etf", name: "Stocks / ETFs", fields: ["last", "chg", "atrPct", "poc", "va", "vsVa", "demand", "supply", "relVol", "pos", "unrl"] },
  { id: "options", name: "Options underlying", fields: ["last", "chg", "atr", "atrPct", "low", "high", "va", "pocDist", "pos", "orders"] },
  { id: "futures", name: "Futures", fields: ["last", "chg", "atr", "high", "low", "poc", "va", "vol", "avgVol", "relVol"] },
  { id: "position", name: "Position check", fields: ["last", "pos", "avgCost", "mktVal", "unrl", "orders", "stops", "demand", "supply"] },
];

/** The preset a ticker shows: its remembered one, else the active one, else the first. */
export function presetFor(t: Pick<WorkspaceSettings, "tablePresets" | "tablePresetByTicker" | "activeTablePreset">, ticker: string): TablePreset {
  const list = t.tablePresets?.length ? t.tablePresets : DEFAULT_TABLE_PRESETS;
  const id = t.tablePresetByTicker?.[ticker.trim().toUpperCase()] ?? t.activeTablePreset;
  return list.find((p) => p.id === id) ?? list[0];
}

export function toggleField(p: TablePreset, fieldId: string): TablePreset {
  if (!fieldById(fieldId)) return p;
  return { ...p, fields: p.fields.includes(fieldId) ? p.fields.filter((f) => f !== fieldId) : [...p.fields, fieldId] };
}

export function moveField(p: TablePreset, fieldId: string, dir: -1 | 1): TablePreset {
  return { ...p, fields: moveItem(p.fields, p.fields.indexOf(fieldId), dir) };
}

// ── playlists ───────────────────────────────────────────────────────────────

export interface Playlist {
  id: string;
  name: string;
  tickers: string[];
  /** The chart range preset it opens on (RANGE_PRESETS id); null = leave the charts as they are. */
  chartPreset: string | null;
  /** The table preset it opens on; null = leave it. */
  tablePreset: string | null;
}

export const DEFAULT_PLAYLISTS: Playlist[] = [
  { id: "core", name: "Core", tickers: ["SPY", "QQQ", "IWM", "GLD", "SLV", "USO", "UNG", "DBC"], chartPreset: null, tablePreset: null },
  { id: "bull", name: "Bull", tickers: ["QQQ", "SPY", "XLK", "SMH", "XLY"], chartPreset: "days", tablePreset: "etf" },
  { id: "bear", name: "Bear", tickers: ["SPY", "QQQ", "XLU", "XLP", "TLT"], chartPreset: "days", tablePreset: "etf" },
  { id: "choppy", name: "Choppy", tickers: ["SPY", "IWM", "DIA"], chartPreset: "hours", tablePreset: "etf" },
  { id: "commodities", name: "Commodities", tickers: ["GLD", "SLV", "USO", "UNG", "DBC", "CPER"], chartPreset: "weeks", tablePreset: "futures" },
  { id: "etfs", name: "ETFs", tickers: ["SPY", "QQQ", "IWM", "DIA", "EFA", "EEM"], chartPreset: "months", tablePreset: "etf" },
  { id: "bonds", name: "Bonds", tickers: ["TLT", "IEF", "SHY", "LQD", "HYG"], chartPreset: "months", tablePreset: "etf" },
];

export function moveItem<T>(list: T[], index: number, dir: -1 | 1): T[] {
  const j = index + dir;
  if (index < 0 || index >= list.length || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[index], next[j]] = [next[j], next[index]];
  return next;
}

export const movePlaylist = (list: Playlist[], id: string, dir: -1 | 1) => moveItem(list, list.findIndex((p) => p.id === id), dir);

export function moveTicker(list: Playlist[], id: string, ticker: string, dir: -1 | 1): Playlist[] {
  return list.map((p) => (p.id === id ? { ...p, tickers: moveItem(p.tickers, p.tickers.indexOf(ticker), dir) } : p));
}

export function addTicker(list: Playlist[], id: string, ticker: string): Playlist[] {
  const s = ticker.trim().toUpperCase();
  if (!s || !/^[A-Z0-9.=^\-]{1,20}$/.test(s)) return list;
  return list.map((p) => (p.id === id && !p.tickers.includes(s) ? { ...p, tickers: [...p.tickers, s] } : p));
}

export const removeTicker = (list: Playlist[], id: string, ticker: string): Playlist[] => list.map((p) => (p.id === id ? { ...p, tickers: p.tickers.filter((t) => t !== ticker) } : p));

export function newPlaylistId(list: { id: string }[], name: string): string {
  const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "list";
  let id = base;
  for (let i = 2; list.some((p) => p.id === id); i++) id = `${base}-${i}`;
  return id;
}

export const activePlaylistOf = (t: Pick<WorkspaceSettings, "playlists" | "activePlaylist">): Playlist | null => t.playlists?.find((p) => p.id === t.activePlaylist) ?? t.playlists?.[0] ?? null;

/**
 * Switch playlist in one click: its tickers, the first one into the linked charts, its chart and table
 * presets. The chart preset reaches unlinked charts too, and the table preset wins over the per-ticker
 * memory for the playlist's tickers (their remembered presets are cleared, so the switch shows).
 */
export function playlistPatch(t: Pick<WorkspaceSettings, "playlists" | "symbol" | "linked" | "slots" | "interval" | "range"> & Partial<Pick<WorkspaceSettings, "tablePresetByTicker">>, id: string, tv: TvMapper): Partial<WorkspaceSettings> {
  const p = t.playlists.find((x) => x.id === id);
  if (!p) return {};
  const out: Partial<WorkspaceSettings> = { activePlaylist: id };
  const first = p.tickers.includes(t.symbol) ? null : p.tickers[0];
  if (first) Object.assign(out, loadTickerPatch(t, first, tv));
  const rp = RANGE_PRESETS.find((r) => r.id === p.chartPreset);
  if (rp) {
    Object.assign(out, { interval: rp.interval, range: rp.range });
    if (!t.linked) {
      const slots = out.slots ?? fullSlots(t);
      out.slots = { price: { ...slots.price, interval: rp.interval, range: rp.range }, zones: { ...slots.zones, interval: rp.interval, range: rp.range }, drawing: { ...slots.drawing, interval: rp.interval, range: rp.range } };
    }
  }
  if (p.tablePreset) {
    out.activeTablePreset = p.tablePreset;
    const mem = t.tablePresetByTicker ?? {};
    const mine = new Set(p.tickers.map((s) => s.toUpperCase()));
    if (Object.keys(mem).some((k) => mine.has(k))) out.tablePresetByTicker = Object.fromEntries(Object.entries(mem).filter(([k]) => !mine.has(k)));
  }
  return out;
}

// ── saved workspaces (per strategy) ─────────────────────────────────────────

/** The chart / table / playlist state a workspace carries beside its layout. */
export const WORKSPACE_KEYS = ["symbol", "tvSymbol", "interval", "range", "linked", "slots", "showEngineR", "activeTablePreset", "activePlaylist"] as const;
export type WorkspaceChart = Pick<WorkspaceSettings, (typeof WORKSPACE_KEYS)[number]>;

export interface SavedWorkspace {
  id: string;
  name: string;
  /** The Trading page's shared-layout export (LayoutState.exportLayout); loaded with importLayout, which keeps the kill switch. */
  layout: unknown;
  chart: WorkspaceChart;
  savedAt: number;
}

export function workspaceChart(t: WorkspaceSettings): WorkspaceChart {
  const out = {} as Record<string, unknown>;
  for (const k of WORKSPACE_KEYS) out[k] = structuredCloneSafe(t[k]);
  return out as WorkspaceChart;
}

/** Save (or overwrite by name) a workspace. */
export function saveWorkspace(list: SavedWorkspace[], name: string, layout: unknown, chart: WorkspaceChart, now = Date.now()): { list: SavedWorkspace[]; id: string } {
  const n = name.trim().slice(0, 40);
  if (!n) return { list, id: "" };
  const existing = list.find((w) => w.name.toLowerCase() === n.toLowerCase());
  const id = existing?.id ?? newPlaylistId(list, n);
  const ws: SavedWorkspace = { id, name: n, layout: structuredCloneSafe(layout), chart, savedAt: now };
  return { list: existing ? list.map((w) => (w.id === id ? ws : w)) : [...list, ws], id };
}

function structuredCloneSafe<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

// ── Engine R overlay (read-only) ────────────────────────────────────────────

export type MarkerKind = "signal" | "entry" | "stop" | "target" | "fill-in" | "fill-out";

export interface EngineRMarker {
  kind: MarkerKind;
  /** Epoch seconds. */
  t: number;
  price: number;
  label: string;
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** "2026-11-24" (a daily bar date) → that day's US close, in epoch seconds; anything else → null. */
export function barDateToEpoch(date: string | null | undefined): number | null {
  if (!date) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 20, 0, 0) / 1000;
}

/**
 * Engine R's signals, entries, stops / targets and fills for one ticker, from what the read-only GETs
 * already return: `/api/trading/rules` (lastScan rows), `/api/trading/rules/log` (rule_trade rows carry
 * limit / stop / target) and `/api/trading/intel` (journal: Engine R's closed trades with entry and exit fills).
 */
export function engineRMarkers(symbol: string, src: { lastScan?: RuleScan | null; log?: AuditRow[] | null; journal?: JournalRecord[] | null }): EngineRMarker[] {
  const sym = symbol.trim().toUpperCase();
  const out: EngineRMarker[] = [];
  for (const r of src.lastScan?.rows ?? []) {
    if (r.symbol?.toUpperCase() !== sym || !r.signal || !isNum(r.close)) continue;
    const t = barDateToEpoch(r.date) ?? src.lastScan!.at;
    out.push({ kind: "signal", t, price: r.close, label: `Signal${r.action === "would_submit" ? " (dry run)" : ""}` });
  }
  for (const row of src.log ?? []) {
    if (row.kind !== "rule_trade") continue;
    const p = row.payload as { symbol?: string; limit?: unknown; stop?: unknown; target?: unknown };
    if (String(p.symbol ?? "").toUpperCase() !== sym) continue;
    if (isNum(p.limit)) out.push({ kind: "entry", t: row.ts, price: p.limit, label: `Entry ${row.verdict ? row.verdict.toLowerCase() : ""}`.trim() });
    if (isNum(p.stop)) out.push({ kind: "stop", t: row.ts, price: p.stop, label: "Stop" });
    if (isNum(p.target)) out.push({ kind: "target", t: row.ts, price: p.target, label: "Target" });
  }
  for (const j of src.journal ?? []) {
    if (j.source !== "rule_engine" || j.symbol.toUpperCase() !== sym) continue;
    if (isNum(j.entryPrice)) out.push({ kind: "fill-in", t: j.closedAt - Math.max(0, j.holdHours || 0) * 3600, price: j.entryPrice, label: `Filled ${j.action}` });
    if (isNum(j.exitPrice)) out.push({ kind: "fill-out", t: j.closedAt, price: j.exitPrice, label: `Exit · ${j.exitReason}` });
  }
  return out.sort((a, b) => a.t - b.t);
}
