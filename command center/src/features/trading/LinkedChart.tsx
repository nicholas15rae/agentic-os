import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link2, Loader2, Minus, PenLine, RefreshCw, Trash2, Undo2, Unlink2, ZoomIn, ZoomOut } from "lucide-react";
import { Card, Chip, Input, Select } from "@/components/ui";
import { FillBox } from "@/components/FillBox";
import { useSettings } from "@/stores/settings";
import { CompanionChart, type ChartGeometry } from "./CompanionChart";
import { supplyDemandZones, toTradingView, volumeProfile, type Profile, type Zone } from "./analysis";
import { sourceLabel, useChartBars, useEngineRMarkers } from "./chart-data";
import { upTrading } from "./trading-settings";
import { pickViewport, useViewports } from "./viewport-store";
import {
  RANGE_PRESETS,
  activePlaylistOf,
  addDrawing,
  drawingsFor,
  linkPatch,
  markerIndex,
  panViewport,
  presetOf,
  removeDrawing,
  resolveView,
  timeToIndex,
  viewPatch,
  windowed,
  zoomViewport,
  type ChartSlotId,
  type Drawing,
  type EngineRMarker,
} from "./workspace";
import type { Candle } from "@/lib/cc-api";

/**
 * Section 32: one of the three linked workspace charts, all drawn by the existing CompanionChart.
 *   price   — clean candles, no overlays (Engine R markers only when toggled on)
 *   zones   — supply / demand zones, POC and value area, drawn automatically
 *   drawing — Nic's own levels and trend lines, saved per ticker; never on the auto charts
 * Each has a ticker picker and a Link toggle in its corner. Linked charts share the page's
 * ticker / timeframe and one time window (wheel = zoom, drag = scroll, double-click = all).
 * READ-ONLY CHARTING: no order path anywhere in here.
 */
const TITLES: Record<ChartSlotId, string> = { price: "Price", zones: "Zones · POC · value area", drawing: "Drawing" };

type Tool = "pan" | "level" | "trend";

/** Theme tokens for the canvas marks (CSS variables, with the stock values as fallbacks). */
function themeColor(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export function LinkedChart({ slot, footer }: { slot: ChartSlotId; footer?: (d: { candles: Candle[]; profile: Profile | null; zones: Zone[] }) => React.ReactNode }) {
  const t = useSettings((s) => s.trading);
  const view = resolveView(t, slot);
  const key = `${view.symbol}|${view.interval}|${view.range}`;
  const bars = useChartBars(view);
  const candles = useMemo(() => bars.data?.candles ?? [], [bars.data]);
  const allZones = useMemo(() => (slot === "zones" ? supplyDemandZones(candles) : []), [candles, slot]);

  const vp = useViewports((s) => pickViewport(s, slot, t.linked, key));
  const setVp = useViewports((s) => s.set);
  const scope: "linked" | ChartSlotId = t.linked ? "linked" : slot;
  const win = useMemo(() => windowed(candles, allZones, vp), [candles, allZones, vp]);
  const [bins, setBins] = useState(48);
  const profile = useMemo(() => (slot === "zones" ? volumeProfile(win.candles, bins) : null), [slot, win.candles, bins]);

  const engineOn = t.showEngineR && slot !== "drawing";
  const { markers, error: engineErr } = useEngineRMarkers(view.symbol, engineOn);
  const drawings = slot === "drawing" ? drawingsFor(t.drawings, view.symbol) : NO_DRAWINGS;
  const [tool, setTool] = useState<Tool>("pan");
  const [pending, setPending] = useState<{ t: number; p: number } | null>(null);
  useEffect(() => setPending(null), [key, tool]);

  const geo = useRef<ChartGeometry | null>(null);
  const onGeometry = useCallback((g: ChartGeometry) => void (geo.current = g), []);
  const overlay = useMemo(() => {
    if (!markers.length && !drawings.length && !pending) return undefined;
    return (ctx: CanvasRenderingContext2D, g: ChartGeometry) => {
      if (markers.length) drawMarkers(ctx, g, win.candles, markers);
      if (drawings.length || pending) drawDrawings(ctx, g, win.candles, drawings, pending);
    };
  }, [markers, drawings, pending, win.candles]);

  // Wheel zoom (native listener: React's wheel handler is passive, so it can't stop the page scrolling).
  const box = useRef<HTMLDivElement>(null);
  const state = useRef({ candles, vp, scope, key });
  state.current = { candles, vp, scope, key };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const g = geo.current;
      const s = state.current;
      if (!s.candles.length) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const anchor = g ? (e.clientX - rect.left) / Math.max(1, g.plotW) : 1;
      setVp(s.scope, s.key, zoomViewport(s.candles, s.vp, e.deltaY > 0 ? 1.2 : 1 / 1.2, anchor));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [setVp]);

  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const pointAt = (e: React.PointerEvent): { t: number; p: number } | null => {
    const g = geo.current;
    if (!g || !win.candles.length) return null;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    if (x > g.plotW) return null;
    return { t: win.candles[g.index(x)].t, p: g.price(y) };
  };
  const addDraw = (d: Drawing) => upTrading({ drawings: addDrawing(useSettings.getState().trading.drawings ?? {}, view.symbol, d) });
  const newId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const g = geo.current;
    if (!d || !g || tool !== "pan" || !(e.buttons & 1)) return;
    const bars = (d.x - e.clientX) / Math.max(1, g.cw);
    if (Math.abs(bars) >= 1) {
      d.moved = true;
      d.x = e.clientX;
      setVp(scope, key, panViewport(candles, vp, bars));
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved || slot !== "drawing" || tool === "pan") return;
    const pt = pointAt(e);
    if (!pt) return;
    if (tool === "level") addDraw({ id: newId(), kind: "level", price: round(pt.p) });
    else if (!pending) setPending(pt);
    else {
      addDraw({ id: newId(), kind: "trend", t1: pending.t, p1: round(pending.p), t2: pt.t, p2: round(pt.p) });
      setPending(null);
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!candles.length) return;
    const act: Record<string, () => void> = {
      "+": () => setVp(scope, key, zoomViewport(candles, vp, 1 / 1.25)),
      "=": () => setVp(scope, key, zoomViewport(candles, vp, 1 / 1.25)),
      "-": () => setVp(scope, key, zoomViewport(candles, vp, 1.25)),
      ArrowLeft: () => setVp(scope, key, panViewport(candles, vp, -Math.max(1, (win.candles.length / 10) | 0))),
      ArrowRight: () => setVp(scope, key, panViewport(candles, vp, Math.max(1, (win.candles.length / 10) | 0))),
      "0": () => setVp(scope, key, null),
    };
    const f = act[e.key];
    if (f) {
      e.preventDefault();
      f();
    }
  };

  const onLink = () => {
    const cur = useSettings.getState().trading;
    if (!cur.linked) {
      // Everything follows this chart: its ticker, timeframe and zoom.
      const v = resolveView(cur, slot);
      setVp("linked", `${v.symbol}|${v.interval}|${v.range}`, pickViewport(useViewports.getState(), slot, false, `${v.symbol}|${v.interval}|${v.range}`));
    } else {
      const shared = useViewports.getState().linked;
      for (const s of ["price", "zones", "drawing"] as ChartSlotId[]) setVp(s, shared.key, shared.vp);
    }
    upTrading(linkPatch(cur, slot, toTradingView));
  };
  const setView = (patch: Parameters<typeof viewPatch>[2]) => upTrading(viewPatch(useSettings.getState().trading, slot, patch, toTradingView));

  const preset = presetOf(view);
  const shown = win.candles.length;
  const zoomed = !!vp;

  return (
    <Card
      fill
      className="!p-3"
      title={`${TITLES[slot]} · ${view.symbol}`}
      action={
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <TickerPicker symbol={view.symbol} options={activePlaylistOf(t)?.tickers ?? []} onPick={(s) => setView({ symbol: s })} label={`${TITLES[slot]} chart ticker`} />
          <Select
            value={preset?.id ?? ""}
            onChange={(e) => {
              const p = RANGE_PRESETS.find((r) => r.id === e.target.value);
              if (p) setView({ interval: p.interval, range: p.range });
            }}
            className="!h-8 !w-auto !py-0 fs-12"
            aria-label="Data range, macro to micro"
            title="Data range: bird's-eye (Year) down to execution (Minutes)"
          >
            {!preset && <option value="">{`${view.interval} · ${view.range}`}</option>}
            {RANGE_PRESETS.map((r) => (
              <option key={r.id} value={r.id} title={r.hint}>
                {r.label}
              </option>
            ))}
          </Select>
          <button
            type="button"
            onClick={onLink}
            aria-pressed={t.linked}
            className={`pill-glass !h-8 gap-1 !px-2 fs-11 ${t.linked ? "!border-teal/60 text-teal-soft" : ""}`}
            title={t.linked ? "Linked: all three charts share ticker, timeframe and zoom. Click to unlink." : "Link: make all three charts follow this one"}
          >
            {t.linked ? <Link2 size={13} /> : <Unlink2 size={13} />}
            {t.linked ? "Linked" : "Link"}
          </button>
          {slot !== "drawing" && (
            <Chip active={t.showEngineR} onClick={() => upTrading({ showEngineR: !t.showEngineR })} tone="teal">
              Engine R
            </Chip>
          )}
          {slot === "zones" && (
            <>
              <Chip active={t.showPoc} onClick={() => upTrading({ showPoc: !t.showPoc })}>
                POC
              </Chip>
              <Chip active={t.showValueArea} onClick={() => upTrading({ showValueArea: !t.showValueArea })}>
                VA
              </Chip>
              <Chip active={t.showZones} onClick={() => upTrading({ showZones: !t.showZones })} tone="teal">
                Zones
              </Chip>
              <Select value={bins} onChange={(e) => setBins(Number(e.target.value))} className="!h-8 !w-auto !py-0 fs-12" aria-label="Profile resolution">
                {[24, 48, 72, 96].map((b) => (
                  <option key={b} value={b}>
                    {b} bins
                  </option>
                ))}
              </Select>
            </>
          )}
          {slot === "drawing" && (
            <div className="flex items-center gap-1" role="group" aria-label="Drawing tools">
              <ToolButton on={tool === "pan"} onClick={() => setTool("pan")} label="Scroll / zoom">
                ⇔
              </ToolButton>
              <ToolButton on={tool === "level"} onClick={() => setTool("level")} label="Level: click a price">
                <Minus size={13} />
              </ToolButton>
              <ToolButton on={tool === "trend"} onClick={() => setTool("trend")} label="Trend line: click two points">
                <PenLine size={13} />
              </ToolButton>
              <ToolButton on={false} onClick={() => drawings.length && upTrading({ drawings: removeDrawing(useSettings.getState().trading.drawings ?? {}, view.symbol, drawings[drawings.length - 1].id) })} label="Undo last drawing">
                <Undo2 size={13} />
              </ToolButton>
            </div>
          )}
          <ToolButton on={false} onClick={() => setVp(scope, key, zoomViewport(candles, vp, 1 / 1.25))} label="Zoom in">
            <ZoomIn size={13} />
          </ToolButton>
          <ToolButton on={false} onClick={() => setVp(scope, key, zoomViewport(candles, vp, 1.25))} label="Zoom out">
            <ZoomOut size={13} />
          </ToolButton>
          <ToolButton on={false} onClick={bars.refresh} label="Refresh bars">
            {bars.loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          </ToolButton>
        </div>
      }
    >
      <p className={`mb-1 truncate fs-11 ${bars.data?.source === "yahoo" ? "text-amber-light" : "text-ink-3"}`} data-testid={`chart-source-${slot}`}>
        {bars.data
          ? `${shown}${zoomed ? ` of ${candles.length}` : ""} bars · ${bars.data.barSize ?? view.interval} over ${view.range} · ${sourceLabel(bars.data)}${zoomed ? " · double-click for all" : ""}`
          : bars.error
            ? `No bars: ${bars.error}`
            : "Requesting bars from IBKR…"}
        {slot === "drawing" && tool === "trend" && (pending ? " · click the second point" : " · click the first point")}
        {engineOn && engineErr && <span className="text-amber-light">{` · Engine R: ${engineErr}`}</span>}
      </p>
      <FillBox min={160}>
        {(h) => (
          <div
            ref={box}
            tabIndex={0}
            className={`relative h-full outline-none ${tool === "pan" ? "cursor-grab" : "cursor-crosshair"}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={() => setVp(scope, key, null)}
            onKeyDown={onKey}
            aria-label={`${TITLES[slot]} chart for ${view.symbol}. Plus and minus zoom, arrows scroll, 0 shows everything.`}
          >
            {win.candles.length ? (
              <CompanionChart
                candles={win.candles}
                profile={profile}
                zones={win.zones}
                showPoc={slot === "zones" && t.showPoc}
                showZones={slot === "zones" && t.showZones}
                showValueArea={slot === "zones" && t.showValueArea}
                height={h}
                overlay={overlay}
                onGeometry={onGeometry}
                ariaLabel={`${TITLES[slot]} chart: ${view.symbol}`}
              />
            ) : (
              <div className="grid h-full place-items-center px-6 text-center text-sm text-ink-3" role="status">
                {bars.loading ? "Loading bars…" : bars.error ? `Bars unavailable: ${bars.error}` : `No bars for ${view.symbol}.`}
              </div>
            )}
          </div>
        )}
      </FillBox>
      {slot === "drawing" && drawings.length > 0 && (
        <ul className="mt-1.5 flex max-h-16 flex-wrap gap-1 overflow-y-auto" aria-label={`Drawings for ${view.symbol}`}>
          {drawings.map((d) => (
            <li key={d.id} className="flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 font-mono fs-10 text-ink-2">
              {d.kind === "level" ? `Level ${d.price}` : `Trend ${d.p1} → ${d.p2}`}
              <button type="button" aria-label="Remove this drawing" className="text-ink-3 hover:text-alert" onClick={() => upTrading({ drawings: removeDrawing(useSettings.getState().trading.drawings ?? {}, view.symbol, d.id) })}>
                <Trash2 size={10} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {footer?.({ candles: win.candles, profile, zones: win.zones })}
    </Card>
  );
}

const NO_DRAWINGS: Drawing[] = [];
const round = (p: number) => Number(p >= 10 ? p.toFixed(2) : p.toFixed(4));

function ToolButton({ on, onClick, label, children }: { on: boolean; onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} aria-pressed={on} className={`pill-glass !h-8 !w-8 !p-0 fs-12 ${on ? "!border-amber/60 text-amber-light" : ""}`}>
      {children}
    </button>
  );
}

/** The ticker picker in a chart's corner (type and Enter, or pick from the active playlist). */
export function TickerPicker({ symbol, options, onPick, label }: { symbol: string; options: string[]; onPick: (s: string) => void; label: string }) {
  const [v, setV] = useState(symbol);
  useEffect(() => setV(symbol), [symbol]);
  const listId = `tickers-${label.replace(/\W+/g, "-")}`;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const s = v.trim().toUpperCase();
        if (s) onPick(s);
      }}
    >
      <Input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() && v.trim().toUpperCase() !== symbol && onPick(v.trim().toUpperCase())} list={listId} className="!h-8 !w-24 !py-0 font-mono fs-12 uppercase" aria-label={label} />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </form>
  );
}

const xOf = (g: ChartGeometry, candles: Candle[], t: number) => g.x(timeToIndex(candles, t));

function drawMarkers(ctx: CanvasRenderingContext2D, g: ChartGeometry, candles: Candle[], markers: EngineRMarker[]) {
  const teal = themeColor("--color-teal", "#00e5c3");
  const alert = themeColor("--color-alert", "#ff5a5f");
  const amber = themeColor("--color-amber-light", "#ffb36b");
  ctx.font = "10px 'JetBrains Mono Variable', monospace";
  ctx.textBaseline = "middle";
  for (const m of markers) {
    const at = markerIndex(candles, m.t);
    if (at === null) continue; // outside the visible window (before it, or after it when zoomed into the past)
    const x = Math.min(g.plotW - 4, g.x(at));
    const y = g.y(m.price);
    if (y < g.top || y > g.bottom) continue;
    const color = m.kind === "stop" ? alert : m.kind === "signal" || m.kind === "fill-out" ? amber : teal;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    if (m.kind === "stop" || m.kind === "target" || m.kind === "entry") {
      ctx.setLineDash(m.kind === "entry" ? [] : [4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(g.plotW, y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.beginPath();
    if (m.kind === "signal") {
      ctx.moveTo(x, y - 6);
      ctx.lineTo(x + 5, y);
      ctx.lineTo(x, y + 6);
      ctx.lineTo(x - 5, y);
    } else if (m.kind === "fill-in" || m.kind === "fill-out") {
      ctx.arc(x, y, 4, 0, Math.PI * 2);
    } else {
      ctx.rect(x - 3, y - 3, 6, 6);
    }
    ctx.fill();
    ctx.fillText(`R ${m.label}`, Math.min(x + 7, g.plotW - 90), y - 9);
  }
}

function drawDrawings(ctx: CanvasRenderingContext2D, g: ChartGeometry, candles: Candle[], drawings: Drawing[], pending: { t: number; p: number } | null) {
  const ink = themeColor("--color-amber-soft", "#ffb693");
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.font = "10px 'JetBrains Mono Variable', monospace";
  ctx.textBaseline = "middle";
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, g.top, g.plotW, g.bottom - g.top);
  ctx.clip();
  for (const d of drawings) {
    ctx.beginPath();
    if (d.kind === "level") {
      const y = g.y(d.price);
      ctx.moveTo(0, y);
      ctx.lineTo(g.plotW, y);
      ctx.stroke();
      ctx.fillText(String(d.price), 4, y - 7);
    } else {
      // Extend the segment's line across the plot so a trend line stays visible at any zoom.
      const x1 = xOf(g, candles, d.t1), x2 = xOf(g, candles, d.t2);
      const y1 = g.y(d.p1), y2 = g.y(d.p2);
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x1, y1, 2.5, 0, Math.PI * 2);
      ctx.arc(x2, y2, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (pending) {
    ctx.beginPath();
    ctx.arc(xOf(g, candles, pending.t), g.y(pending.p), 4, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
