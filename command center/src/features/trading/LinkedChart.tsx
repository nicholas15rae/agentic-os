import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eraser, Link2, Loader2, Minus, PenLine, RefreshCw, Trash2, Undo2, Unlink2, X, ZoomIn, ZoomOut } from "lucide-react";
import { Card, Chip, Input, Select } from "@/components/ui";
import { FillBox } from "@/components/FillBox";
import { useSettings } from "@/stores/settings";
import { CompanionChart, type ChartGeometry } from "./CompanionChart";
import { supplyDemandZones, toTradingView, volumeProfile, type Profile, type Zone } from "./analysis";
import { sourceLabel, useChartBars, useEngineRMarkers } from "./chart-data";
import { clearDrawings, deleteDrawing, drawingLabel, hitTestDrawing, hitTolerance, isDeleteKey, liveSelection, restoreDrawings } from "./drawing-edit";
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

  // Select / delete (fix pass 12-01 item 2): tap or click a drawing to select it, long-press on the
  // phone; Delete / Backspace or the Delete button removes it; "Clear all" per ticker with Undo.
  const [selected, setSelected] = useState<string | null>(null);
  const sel = liveSelection(drawings, selected);
  const selDrawing = sel ? drawings.find((d) => d.id === sel) ?? null : null;
  const [confirmClear, setConfirmClear] = useState(false);
  const [undo, setUndo] = useState<{ ticker: string; items: Drawing[]; label: string } | null>(null);
  useEffect(() => {
    setSelected(null);
    setConfirmClear(false);
  }, [view.symbol]);
  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo(null), 10_000);
    return () => window.clearTimeout(id);
  }, [undo]);
  const allDrawings = () => useSettings.getState().trading.drawings ?? {};
  const removeOne = (id: string) => {
    const { next, removed } = deleteDrawing(allDrawings(), view.symbol, id);
    if (!removed.length) return;
    upTrading({ drawings: next });
    setSelected(null);
    setUndo({ ticker: view.symbol, items: removed, label: `Deleted ${drawingLabel(removed[0])}` });
  };
  const clearAll = () => {
    const { next, removed } = clearDrawings(allDrawings(), view.symbol);
    setConfirmClear(false);
    if (!removed.length) return;
    upTrading({ drawings: next });
    setSelected(null);
    setUndo({ ticker: view.symbol, items: removed, label: `Cleared ${removed.length} drawing${removed.length === 1 ? "" : "s"} on ${view.symbol}` });
  };
  const doUndo = () => {
    if (!undo) return;
    upTrading({ drawings: restoreDrawings(allDrawings(), undo.ticker, undo.items) });
    setUndo(null);
  };

  const geo = useRef<ChartGeometry | null>(null);
  const onGeometry = useCallback((g: ChartGeometry) => void (geo.current = g), []);
  const overlay = useMemo(() => {
    if (!markers.length && !drawings.length && !pending) return undefined;
    return (ctx: CanvasRenderingContext2D, g: ChartGeometry) => {
      if (markers.length) drawMarkers(ctx, g, win.candles, markers);
      if (drawings.length || pending) drawDrawings(ctx, g, win.candles, drawings, pending, sel);
    };
  }, [markers, drawings, pending, win.candles, sel]);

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

  const drag = useRef<{ x: number; x0: number; y0: number; moved: boolean; longPressed: boolean; timer?: number } | null>(null);
  const pointAt = (e: React.PointerEvent): { t: number; p: number } | null => {
    const g = geo.current;
    if (!g || !win.candles.length) return null;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    if (x > g.plotW) return null;
    return { t: win.candles[g.index(x)].t, p: g.price(y) };
  };
  /** The drawing under a point (client coordinates), or null. */
  const hitAt = (clientX: number, clientY: number, rect: DOMRect, pointerType: string): string | null => {
    const g = geo.current;
    if (slot !== "drawing" || !g || !win.candles.length || !drawings.length) return null;
    const c = win.candles;
    return hitTestDrawing(drawings, clientX - rect.left, clientY - rect.top, { x: (t) => xOf(g, c, t), y: g.y, plotW: g.plotW, top: g.top, bottom: g.bottom }, hitTolerance(pointerType));
  };
  const addDraw = (d: Drawing) => upTrading({ drawings: addDrawing(useSettings.getState().trading.drawings ?? {}, view.symbol, d) });
  const newId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  const endPress = () => {
    const d = drag.current;
    if (d?.timer) window.clearTimeout(d.timer);
    drag.current = null;
    return d;
  };
  useEffect(() => () => void endPress(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const onPointerDown = (e: React.PointerEvent) => {
    endPress();
    const d: NonNullable<typeof drag.current> = { x: e.clientX, x0: e.clientX, y0: e.clientY, moved: false, longPressed: false };
    drag.current = d;
    if (slot === "drawing" && e.pointerType !== "mouse") {
      // Phone: long-press a drawing to select it (the Delete button shows up), whatever the tool.
      const { clientX, clientY, pointerType } = e;
      const rect = e.currentTarget.getBoundingClientRect();
      d.timer = window.setTimeout(() => {
        if (drag.current !== d || d.moved) return;
        const hit = hitAt(clientX, clientY, rect, pointerType);
        if (!hit) return;
        d.longPressed = true;
        setPending(null);
        setSelected(hit);
      }, LONG_PRESS_MS);
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const g = geo.current;
    if (d?.timer && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 8) {
      window.clearTimeout(d.timer);
      d.timer = undefined;
    }
    if (!d || !g || tool !== "pan" || !(e.buttons & 1)) return;
    const bars = (d.x - e.clientX) / Math.max(1, g.cw);
    if (Math.abs(bars) >= 1) {
      d.moved = true;
      d.x = e.clientX;
      setVp(scope, key, panViewport(candles, vp, bars));
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = endPress();
    if (!d || d.moved || d.longPressed || slot !== "drawing") return;
    // Only the primary mouse button selects / draws (the context menu is suppressed on this chart,
    // so a right-click would otherwise silently add a level).
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // Tap / click on a drawing selects it (any tool, unless a trend line's second point is due).
    if (!pending) {
      const hit = hitAt(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), e.pointerType);
      if (hit) {
        setSelected(hit);
        return;
      }
    }
    setSelected(null);
    if (tool === "pan") return;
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
    if (slot === "drawing") {
      if (sel && isDeleteKey(e.key)) {
        e.preventDefault();
        removeOne(sel);
        return;
      }
      if (e.key === "Escape" && (sel || confirmClear || pending)) {
        e.preventDefault();
        setSelected(null);
        setConfirmClear(false);
        setPending(null);
        return;
      }
    }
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
              <ToolButton on={false} disabled={!drawings.length} onClick={() => drawings.length && removeOne(drawings[drawings.length - 1].id)} label="Undo last drawing">
                <Undo2 size={13} />
              </ToolButton>
              <ToolButton on={confirmClear} disabled={!drawings.length} onClick={() => setConfirmClear((v) => !v)} label={`Clear all drawings on ${view.symbol}`}>
                <Eraser size={13} />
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
        {slot === "drawing" && drawings.length > 0 && !sel && !pending && " · tap a drawing to select it"}
        {engineOn && engineErr && <span className="text-amber-light">{` · Engine R: ${engineErr}`}</span>}
      </p>
      <FillBox min={160}>
        {(h) => (
          <div
            ref={box}
            tabIndex={0}
            // A long-press here selects a drawing; it must not also start the widget's own 500 ms
            // hold (Edit layout / lift on the phone). The title bar still holds the widget.
            data-no-hold={slot === "drawing" ? "" : undefined}
            className={`relative h-full outline-none ${tool === "pan" ? "cursor-grab" : "cursor-crosshair"}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => void endPress()}
            onContextMenu={slot === "drawing" ? (e) => e.preventDefault() : undefined}
            onDoubleClick={() => setVp(scope, key, null)}
            onKeyDown={onKey}
            aria-label={`${TITLES[slot]} chart for ${view.symbol}. Plus and minus zoom, arrows scroll, 0 shows everything.${slot === "drawing" ? " Click a drawing to select it; Delete removes it, Escape deselects." : ""}`}
          >
            {slot === "drawing" && selDrawing && (
              <div
                className="absolute left-2 top-2 z-10 flex items-center gap-1.5 rounded-full border border-teal/60 bg-well/90 py-1 pl-3 pr-1 font-mono fs-11 text-ink shadow-lg"
                role="group"
                aria-label="Selected drawing"
                data-testid="drawing-selection"
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <span className="truncate">{drawingLabel(selDrawing)}</span>
                <button type="button" onClick={() => removeOne(selDrawing.id)} className="flex h-8 items-center gap-1 rounded-full border border-alert/50 bg-alert/10 px-2.5 text-alert" aria-label={`Delete ${drawingLabel(selDrawing)}`} title="Delete (Delete / Backspace)">
                  <Trash2 size={12} />
                  Delete
                </button>
                <button type="button" onClick={() => setSelected(null)} className="grid h-8 w-8 place-items-center rounded-full text-ink-3 hover:text-ink" aria-label="Deselect drawing" title="Deselect (Esc)">
                  <X size={13} />
                </button>
              </div>
            )}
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
      {slot === "drawing" && confirmClear && drawings.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-xl border border-alert/50 bg-alert/10 px-3 py-1.5 fs-12 text-ink" role="group" aria-label="Confirm clear all drawings" data-testid="drawing-clear-confirm">
          <span className="min-w-0 flex-1">{`Clear all ${drawings.length} drawing${drawings.length === 1 ? "" : "s"} on ${view.symbol}? Other tickers keep theirs.`}</span>
          <button type="button" onClick={clearAll} className="h-8 rounded-full border border-alert/50 px-3 font-semibold text-alert">
            Clear all
          </button>
          <button type="button" onClick={() => setConfirmClear(false)} className="h-8 rounded-full border border-white/10 px-3 text-ink-2">
            Cancel
          </button>
        </div>
      )}
      {slot === "drawing" && undo && (
        <div className="mt-1.5 flex items-center gap-2 fs-11 text-ink-2" role="status" data-testid="drawing-undo">
          <span className="min-w-0 truncate">{undo.label}</span>
          <button type="button" onClick={doUndo} className="flex h-7 items-center gap-1 rounded-full border border-teal/40 px-2.5 text-teal-soft">
            <Undo2 size={11} />
            Undo
          </button>
        </div>
      )}
      {slot === "drawing" && drawings.length > 0 && (
        <ul className="mt-1.5 flex max-h-16 flex-wrap gap-1 overflow-y-auto" aria-label={`Drawings for ${view.symbol}`}>
          {drawings.map((d) => (
            <li key={d.id} className={`flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono fs-10 ${d.id === sel ? "border-teal/60 text-teal-soft" : "border-white/10 text-ink-2"}`}>
              <button type="button" aria-pressed={d.id === sel} title="Select on the chart" onClick={() => {
                  setSelected(d.id === sel ? null : d.id);
                  // Focus the chart so Delete / Backspace / Esc act on the selection right away.
                  box.current?.focus({ preventScroll: true });
                }}>
                {drawingLabel(d)}
              </button>
              <button type="button" aria-label={`Remove ${drawingLabel(d)}`} className="text-ink-3 hover:text-alert" onClick={() => removeOne(d.id)}>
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
const LONG_PRESS_MS = 500;
const round = (p: number) => Number(p >= 10 ? p.toFixed(2) : p.toFixed(4));

function ToolButton({ on, onClick, label, disabled, children }: { on: boolean; onClick: () => void; label: string; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label} aria-pressed={on} className={`pill-glass !h-8 !w-8 !p-0 fs-12 disabled:opacity-40 ${on ? "!border-amber/60 text-amber-light" : ""}`}>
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

function drawDrawings(ctx: CanvasRenderingContext2D, g: ChartGeometry, candles: Candle[], drawings: Drawing[], pending: { t: number; p: number } | null, selected: string | null = null) {
  const ink = themeColor("--color-amber-soft", "#ffb693");
  const hi = themeColor("--color-teal", "#00e5c3");
  ctx.font = "10px 'JetBrains Mono Variable', monospace";
  ctx.textBaseline = "middle";
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, g.top, g.plotW, g.bottom - g.top);
  ctx.clip();
  const handle = (x: number, y: number) => {
    ctx.beginPath();
    ctx.rect(x - 4, y - 4, 8, 8);
    ctx.fill();
    ctx.stroke();
  };
  // Selected one last, so it sits on top with its handles.
  const ordered = selected ? [...drawings.filter((d) => d.id !== selected), ...drawings.filter((d) => d.id === selected)] : drawings;
  for (const d of ordered) {
    const on = d.id === selected;
    ctx.strokeStyle = on ? hi : ink;
    ctx.fillStyle = on ? hi : ink;
    ctx.lineWidth = on ? 2.5 : 1.5;
    ctx.beginPath();
    if (d.kind === "level") {
      const y = g.y(d.price);
      ctx.moveTo(0, y);
      ctx.lineTo(g.plotW, y);
      ctx.stroke();
      ctx.fillText(String(d.price), on ? 12 : 4, y - 9);
      if (on) {
        ctx.lineWidth = 1.5;
        handle(4, y);
        handle(g.plotW - 5, y);
      }
    } else {
      const x1 = xOf(g, candles, d.t1), x2 = xOf(g, candles, d.t2);
      const y1 = g.y(d.p1), y2 = g.y(d.p2);
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (on) {
        ctx.lineWidth = 1.5;
        handle(x1, y1);
        handle(x2, y2);
      } else {
        ctx.beginPath();
        ctx.arc(x1, y1, 2.5, 0, Math.PI * 2);
        ctx.arc(x2, y2, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  if (pending) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(xOf(g, candles, pending.t), g.y(pending.p), 4, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
