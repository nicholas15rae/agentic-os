import { TvChart } from "@/features/trading/TvChart";
import { useEffect, useState } from "react";
import { Card, Chip, Input, Select, Stat } from "@/components/ui";
import type { Candle } from "@/lib/cc-api";
import { useSettings } from "@/stores/settings";
import type { Profile, Zone } from "@/features/trading/analysis";
import { IbkrBarsChart } from "@/features/trading/IbkrBarsChart";
import { LinkedChart } from "@/features/trading/LinkedChart";
import { Playlists } from "@/features/trading/Playlists";
import { Workspaces } from "@/features/trading/Workspaces";
import { loadTicker, upTrading } from "@/features/trading/trading-settings";
import { ReadOnlyBanner } from "@/features/security/ReadOnlyBanner";
import { LayoutSurface } from "@/core/widgets/LayoutSurface";
import { useTradingLayout } from "./trading/panels";
import { FillBox } from "@/components/FillBox";

const INTERVALS: [string, string, string][] = [
  // [yahoo, label, tradingview]
  ["1m", "1m", "1"],
  ["5m", "5m", "5"],
  ["15m", "15m", "15"],
  ["30m", "30m", "30"],
  ["60m", "1h", "60"],
  ["1d", "1D", "D"],
];
const RANGES = ["1d", "5d", "1mo", "3mo", "6mo", "1y"];

/** The toolbar's Load: the ticker into every chart (linked or not), like a watchlist / position click. */
const pickSymbol = (s: string) => loadTicker(s);

/**
 * Day Trading on the shared layout system (AGENTS.md, "Everything Is Customizable"). TradingView
 * widgets + news, the IBKR paper-account HUD (read-only telemetry from trading/ibkr_bridge.py via
 * /api/trading/*), a companion chart fed by candles from the local gateway with S/D zones and POC,
 * and the execution desk: kill switch, ADVISORY / SEMI_AUTO / FULL_AUTO and trade cards — every
 * OrderIntent passes the deterministic Security Detail first. Each block is a panel (move, resize,
 * hide, add back, per mode, Reset); the desk is a locked safety panel that can never be hidden.
 */
export function TradingSection() {
  return <LayoutSurface store={useTradingLayout} label="Trading" />;
}

/** The Read-Only banner, ticker, TradingView symbol, interval and range. */
export function TradingToolbar() {
  const symbol = useSettings((s) => s.trading.symbol);
  const tvSymbol = useSettings((s) => s.trading.tvSymbol);
  const interval = useSettings((s) => s.trading.interval);
  const range = useSettings((s) => s.trading.range);
  const [symbolInput, setSymbolInput] = useState(symbol);
  // A watchlist pick (its own panel) shows up in the ticker box, as it did on the old page.
  useEffect(() => setSymbolInput(symbol), [symbol]);
  const [tvInput, setTvInput] = useState(tvSymbol);
  useEffect(() => setTvInput(tvSymbol), [tvSymbol]);
  // Commit the TradingView override on Enter / blur only — every keystroke would rebuild the widget.
  const commitTv = () => {
    const v = tvInput.trim().toUpperCase();
    if (v && v !== tvSymbol) upTrading({ tvSymbol: v });
    else setTvInput(tvSymbol);
  };
  return (
    <div className="space-y-2">
      {/* Read-Only by default: positions, balances and telemetry are safe to view; orders, mode and engine changes need a step-up PIN. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Section 32: saved workspaces per strategy (the shared layout + the chart state). */}
        <Workspaces />
        <ReadOnlyBanner module="trading" />
      </div>
      <div className="glass flex flex-wrap items-center gap-2 r-18 p-2.5">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const s = symbolInput.trim().toUpperCase();
            if (s) {
              setSymbolInput(s);
              pickSymbol(s);
            }
          }}
        >
          <Input value={symbolInput} onChange={(e) => setSymbolInput(e.target.value)} className="!h-9 !w-36 !py-1 font-mono fs-13 uppercase" aria-label="Ticker" placeholder="SPY, ES=F, BTC-USD" />
          <button className="pill-primary !h-9 text-xs">Load</button>
        </form>
        <Input
          value={tvInput}
          onChange={(e) => setTvInput(e.target.value.toUpperCase())}
          onBlur={commitTv}
          onKeyDown={(e) => e.key === "Enter" && commitTv()}
          className="!h-9 !w-40 !py-1 font-mono fs-12"
          aria-label="TradingView symbol"
          title="TradingView symbol (auto-mapped; override if needed)"
        />
        <div className="flex gap-1">
          {INTERVALS.map(([v, label]) => (
            <Chip key={v} active={interval === v} onClick={() => upTrading({ interval: v, range: v === "1m" ? "1d" : v === "1d" ? "6mo" : range === "1d" && v !== "1m" ? "5d" : range })}>
              {label}
            </Chip>
          ))}
        </div>
        <Select value={range} onChange={(e) => upTrading({ range: e.target.value })} className="!h-9 !w-auto !py-1 fs-13" aria-label="Range">
          {RANGES.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </Select>
        <span className="ml-auto fs-11 text-ink-3">IBKR paper only · every order passes the Security Detail.</span>
      </div>
    </div>
  );
}

/** Quick-switch tickers: the watchlist playlists (Section 32). A ticker click loads it into every linked chart. */
export function TradingWatchlist() {
  return <Playlists />;
}

/** Section 32 chart 1: the clean price chart (IBKR bars, no overlays). */
export function TradingPriceChart() {
  return <LinkedChart slot="price" />;
}

/** Section 32 chart 3: Nic's own levels and trend lines, saved per ticker. */
export function TradingDrawingChart() {
  return <LinkedChart slot="drawing" />;
}

/** The top chart (TradingView or IBKR bars); it reads only the fields the chart uses, so other changes never rebuild it. */
export function TradingChart() {
  const symbol = useSettings((s) => s.trading.symbol);
  const tvSymbol = useSettings((s) => s.trading.tvSymbol);
  const interval = useSettings((s) => s.trading.interval);
  const range = useSettings((s) => s.trading.range);
  const chartSource = useSettings((s) => s.trading.chartSource) ?? "tradingview";
  const tvInterval = INTERVALS.find((i) => i[0] === interval)?.[2] ?? "5";
  return (
    <Card
      title={chartSource === "tradingview" ? `TradingView · ${tvSymbol}` : `IBKR · ${symbol}`}
      className="!p-3"
      fill
      action={
        <div className="flex gap-1">
          <Chip active={chartSource === "tradingview"} onClick={() => upTrading({ chartSource: "tradingview" })}>
            TradingView
          </Chip>
          <Chip active={chartSource === "ibkr"} onClick={() => upTrading({ chartSource: "ibkr" })}>
            IBKR bars
          </Chip>
        </div>
      }
    >
      {/* Fills its panel (the panel's height, never below 240 px), so nothing is cut off. */}
      <FillBox>{(h) => (chartSource === "tradingview" ? <TvChart symbol={tvSymbol} interval={tvInterval} height={h} /> : <IbkrBarsChart symbol={symbol} interval={interval} range={range} height={h} />)}</FillBox>
    </Card>
  );
}

/** TradingView's news timeline for the chart symbol (the iframe reloads only when that symbol changes). */
export function TradingNews() {
  const tvSymbol = useSettings((s) => s.trading.tvSymbol);
  const newsSrc = `https://www.tradingview-widget.com/embed-widget/timeline/?locale=en#${encodeURIComponent(
    JSON.stringify({ feedMode: "symbol", symbol: tvSymbol, colorTheme: "dark", isTransparent: true, displayMode: "regular", width: "100%", height: "100%" }),
  )}`;
  return (
    <Card title="Market news" className="!p-3" fill>
      <FillBox>{(h) => <iframe key={newsSrc} src={newsSrc} title="Market news" style={{ height: h }} className="w-full r-12 border-0" loading="lazy" />}</FillBox>
    </Card>
  );
}

/**
 * Section 32 chart 2: supply / demand zones and the volume-profile POC / value area, drawn
 * automatically by the same CompanionChart, now on IBKR bars (Yahoo only as the labelled fallback),
 * linked to the price and Drawing charts (one time axis, synced scroll / zoom).
 */
export function TradingZones() {
  return <LinkedChart slot="zones" footer={ZoneStats} />;
}

function ZoneStats({ candles, profile, zones }: { candles: Candle[]; profile: Profile | null; zones: Zone[] }) {
  const last = candles.at(-1);
  if (!profile || !last) return null;
  return (
    <>
      <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-5">
        <Stat label="Last" value={last.c.toFixed(2)} tone={last.c >= last.o ? "teal" : "alert"} />
        <Stat label="POC" value={profile.poc.toFixed(2)} sub={`${(((last.c - profile.poc) / profile.poc) * 100).toFixed(2)}% from price`} tone="amber" />
        <Stat label="Value area" value={`${profile.val.toFixed(2)} – ${profile.vah.toFixed(2)}`} sub={last.c > profile.vah ? "price above VA" : last.c < profile.val ? "price below VA" : "price inside VA"} />
        <Stat label="Demand zones" value={zones.filter((z) => z.kind === "demand").length} sub={nearest(zones, "demand", last.c)} tone="teal" />
        <Stat label="Supply zones" value={zones.filter((z) => z.kind === "supply").length} sub={nearest(zones, "supply", last.c)} tone="alert" />
      </div>
      <p className="mt-2 fs-11 text-ink-3">
        Zones: a tight base followed by a ≥1.5×ATR move; dashed = already tested, removed once price closes through. POC / value area are for the bars on screen. Educational tool, not trading advice.
      </p>
    </>
  );
}

function nearest(zones: { kind: string; low: number; high: number }[], kind: string, price: number) {
  const zs = zones.filter((z) => z.kind === kind);
  if (!zs.length) return "none active";
  const z = zs.reduce((a, b) => (Math.abs((b.low + b.high) / 2 - price) < Math.abs((a.low + a.high) / 2 - price) ? b : a));
  return `nearest ${z.low.toFixed(2)}–${z.high.toFixed(2)}`;
}
