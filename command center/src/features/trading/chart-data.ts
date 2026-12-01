import { useMemo } from "react";
import type { Candle, MarketData } from "@/lib/cc-api";
import { cc } from "@/lib/cc-api";
import { cmd, isTauri } from "@/lib/platform";
import { barsRefreshMs, engineRApi, intelApi, tradingApi, type AuditRow, type IbkrBars, type IbkrStatus, type IntelView } from "./ibkr";
import type { RulesView } from "./EngineRPanel.contract";
import { useSharedPoll } from "./shared-poll";
import { engineRMarkers, type ChartView, type EngineRMarker } from "./workspace";

/**
 * Chart data for the Section 32 workspace. READ-ONLY: every call here is a GET.
 * Bars come from IBKR (paper TWS via the gateway's /api/trading/bars); Yahoo Finance is only the
 * labelled fallback when IBKR has no bars (bridge down, TWS closed, a ticker IBKR can't resolve).
 */
export type BarsSource = "ibkr" | "yahoo";

export interface ChartBars {
  candles: Candle[];
  source: BarsSource;
  /** Why IBKR wasn't used (set only on the Yahoo fallback). */
  fallbackReason: string | null;
  fetchedAt: number;
  barSize: string | null;
}

/** The status-line label: IBKR first, Yahoo always marked as the unofficial fallback. */
export function sourceLabel(b: Pick<ChartBars, "source" | "fallbackReason"> | null): string {
  if (!b) return "";
  return b.source === "ibkr" ? "IBKR paper (TWS)" : `Yahoo fallback (unofficial, may be delayed)${b.fallbackReason ? ` · IBKR: ${b.fallbackReason}` : ""}`;
}

const ibkrError = (e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.startsWith("404") ? "the running gateway predates the IBKR bars route" : msg;
};

/** IBKR first; Yahoo (desktop: direct, else the gateway) only when IBKR returns nothing. */
export async function fetchChartBars(v: ChartView, deps: { ibkr: (s: string, i: string, r: string) => Promise<IbkrBars>; yahoo: (s: string, i: string, r: string) => Promise<MarketData> } = { ibkr: tradingApi.bars, yahoo: yahooCandles }): Promise<ChartBars> {
  let why: string;
  try {
    const r = await deps.ibkr(v.symbol, v.interval, v.range);
    if (r.ok && r.candles.length) return { candles: r.candles, source: "ibkr", fallbackReason: null, fetchedAt: r.fetchedAt ?? Date.now() / 1000, barSize: r.barSize ?? null };
    why = r.error ?? "no bars";
  } catch (e) {
    why = ibkrError(e);
  }
  const y = await deps.yahoo(v.symbol, v.interval, v.range);
  return { candles: y.candles ?? [], source: "yahoo", fallbackReason: why, fetchedAt: y.fetchedAt, barSize: null };
}

function yahooCandles(symbol: string, interval: string, range: string): Promise<MarketData> {
  return isTauri() ? cmd("market_candles",{ symbol, interval, range }).catch(() => cc.candles(symbol, interval, range)) : cc.candles(symbol, interval, range);
}

/** Shared bars for a chart view (one request per refresh however many charts show it). */
export function useChartBars(v: ChartView) {
  const key = `bars|${v.symbol}|${v.interval}|${v.range}`;
  return useSharedPoll<ChartBars>(v.symbol ? key : null, () => fetchChartBars(v), barsRefreshMs(v.interval));
}

/** The read-only IBKR state (positions, open orders) for click-to-load rows and the instrument table. */
export function useIbkrStatus() {
  return useSharedPoll<IbkrStatus>("ibkr-status", tradingApi.status, 5_000);
}

const NO_MARKERS: EngineRMarker[] = [];

/** Engine R overlay sources, polled only while some chart has the overlay on. All GETs. */
export function useEngineRMarkers(symbol: string, on: boolean): { markers: EngineRMarker[]; error: string | null } {
  const rules = useSharedPoll<RulesView>(on ? "er-rules" : null, engineRApi.view, 60_000);
  const log = useSharedPoll<{ rows: AuditRow[] }>(on ? "er-log" : null, () => engineRApi.log(300), 60_000);
  const intel = useSharedPoll<IntelView>(on ? "er-intel" : null, intelApi.view, 120_000);
  const scan = rules.data?.lastScan ?? null, rows = log.data?.rows ?? null, journal = intel.data?.journal?.recent ?? null;
  const markers = useMemo(() => (on ? engineRMarkers(symbol, { lastScan: scan, log: rows, journal }) : NO_MARKERS), [on, symbol, scan, rows, journal]);
  return { markers, error: on ? engineRError({ rules: rules.error, log: log.error, journal: intel.error }) : null };
}

/** One line for the chart status: which Engine R sources failed (any of them), or null. */
export function engineRError(errs: { rules: string | null; log: string | null; journal: string | null }): string | null {
  const bad = Object.entries(errs).filter(([, e]) => e);
  if (!bad.length) return null;
  const first = bad[0][1]!;
  return bad.length === 3 ? `couldn't load (${first})` : `${bad.map(([k]) => k).join(" and ")} unavailable (${first})`;
}
