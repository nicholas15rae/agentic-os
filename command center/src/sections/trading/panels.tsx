import { lazy } from "react";
import { Activity, Bot, CandlestickChart, Cpu, HeartPulse, Layers, LineChart, ListFilter, Newspaper, OctagonX, PenLine, Radar, SlidersHorizontal, Table2, Wallet, Zap } from "lucide-react";
import { registerWidget } from "@/core/widgets/registry";
import { surfaceStore } from "@/core/widgets/layout-store";
import { findSlot, fits, sanitizePages, type PagesState } from "@/core/widgets/pages";
import type { WidgetDefinition, WidgetInstance, WidgetProps } from "@/core/widgets/types";

/**
 * Trading on the shared layout system (AGENTS.md, "Everything Is Customizable"): every block of
 * the page is a panel on the same 12x8 grid as the home page (move, resize, hide, add back, icon,
 * window, per mode, Reset to default). The execution desk holds the trading kill switch / E-stop,
 * so it is `locked`: it can move and resize but is never hidden, removed, made an icon, moved to
 * another page or made click-through, and it is in the default. Ctrl+Shift+X stays App-level.
 */
export const TRADING_SURFACE = "trading";

type Body = React.ComponentType<WidgetProps>;

const panel = (id: string, title: string, description: string, icon: WidgetDefinition["icon"], load: () => Promise<Body>, size: { w: number; h: number }, compactOrder: number, extra: Partial<WidgetDefinition> = {}): WidgetDefinition => ({
  id,
  title,
  description,
  icon,
  defaultSize: size,
  minSize: { w: 2, h: 1 },
  defaultConfig: {},
  surfaces: [TRADING_SURFACE],
  panel: true,
  compactOrder,
  ...extra,
  component: lazy(async () => ({ default: await load() })),
});

const page = () => import("@/sections/TradingSection");

export const TRADING_PANELS: WidgetDefinition[] = [
  panel("tr-toolbar", "Ticker and timeframe", "Saved workspaces per strategy, Read-Only banner, ticker, TradingView symbol, interval and range.", SlidersHorizontal, async () => (await page()).TradingToolbar, { w: 6, h: 1 }, 1),
  panel("tr-health", "Trading health", "The live bridge state and a read-only health check (synthetic intent, kill-switch dry run, scan with submit off).", HeartPulse, async () => (await import("@/features/trading/HealthCard")).HealthCard, { w: 3, h: 1 }, 3),
  // 12-01: the read-only heartbeat (one line every 5 min in market hours, last data time, calm stale notice).
  panel("tr-heartbeat", "Heartbeat", "Every 5 minutes in market hours: symbols checked, data fresh or not, signals, and why no trade. Read-only.", Activity, async () => (await import("@/features/trading/HeartbeatCard")).HeartbeatCard, { w: 4, h: 1 }, 3),
  panel("tr-watchlist", "Watchlist playlists", "Named, reorderable ticker playlists, each with its own chart and table preset; a click loads the ticker into every linked chart.", ListFilter, async () => (await page()).TradingWatchlist, { w: 3, h: 2 }, 4),
  // Section 32: the three linked charts (one time axis, synced scroll / zoom, ticker picker + Link in each corner).
  panel("tr-price", "Price chart", "Clean IBKR price chart, linked to the zones and Drawing charts.", LineChart, async () => (await page()).TradingPriceChart, { w: 4, h: 3 }, 5, { minSize: { w: 3, h: 2 } }),
  panel("tr-zones", "Supply / demand & POC", "Auto supply / demand zones, POC and value area on IBKR bars (Yahoo only as a labelled fallback), linked to the price chart.", Layers, async () => (await page()).TradingZones, { w: 4, h: 3 }, 6, { minSize: { w: 3, h: 2 } }),
  panel("tr-drawing", "Drawing chart", "Your own levels and trend lines, saved per ticker; never drawn on the auto charts.", PenLine, async () => (await page()).TradingDrawingChart, { w: 4, h: 2 }, 7, { minSize: { w: 3, h: 2 } }),
  panel("tr-table", "Instrument table", "Custom field presets per instrument (stocks / ETFs, options underlying, futures...), remembered per ticker.", Table2, async () => (await import("@/features/trading/InstrumentTable")).InstrumentTable, { w: 4, h: 2 }, 8),
  panel("tr-chart", "TradingView chart", "TradingView chart, or IBKR bars.", CandlestickChart, async () => (await page()).TradingChart, { w: 8, h: 3 }, 9, { minSize: { w: 3, h: 2 } }),
  panel("tr-news", "Market news", "TradingView's news timeline for the chart symbol.", Newspaper, async () => (await page()).TradingNews, { w: 4, h: 3 }, 10, { minSize: { w: 2, h: 2 } }),
  panel("tr-hud", "IBKR account", "The IBKR paper-account HUD: balances, positions, orders (read-only telemetry).", Wallet, async () => (await import("@/features/trading/IbkrHud")).IbkrHud, { w: 4, h: 2 }, 11),
  panel(
    "tr-desk",
    "Execution desk",
    "Kill switch / E-stop, ADVISORY / SEMI_AUTO / FULL_AUTO and trade cards. A safety control: it can move and resize, never hide.",
    OctagonX,
    async () => (await import("@/features/trading/TradingDesk")).TradingDesk,
    { w: 4, h: 4 },
    2,
    { locked: true, minSize: { w: 3, h: 2 } },
  ),
  panel("tr-engine-r", "Engine R", "Engine R rules: the daily scan, evaluate and the 70/30 report.", Zap, async () => {
    const { EngineRPanel } = await import("@/features/trading/EngineRPanel");
    return function EngineRBody() {
      return <EngineRPanel />;
    };
  }, { w: 2, h: 2 }, 12),
  panel("tr-engines", "Engines", "Engine A (ETFs and commodities) and Engine B (defined-risk options): scan and propose.", Cpu, async () => (await import("@/features/trading/EnginesPanel")).EnginesPanel, { w: 2, h: 2 }, 13),
  panel("tr-agent", "Trading agent", "The retired local-model trading agent: run and decision history.", Bot, async () => {
    const { AgentPanel } = await import("@/features/trading/AgentPanel");
    return function AgentBody() {
      return <AgentPanel />;
    };
  }, { w: 2, h: 2 }, 14),
  panel("tr-intel", "Intel", "Discord hypotheses, their track record and the trade journal.", Radar, async () => (await import("@/features/trading/IntelPanel")).IntelPanel, { w: 2, h: 2 }, 15),
];
for (const p of TRADING_PANELS) registerWidget(p);

/**
 * The finished template (what Reset restores), desktop and browser alike (no block is
 * desktop-only). Section 32's bird's-eye workspace: controls and playlists across the top, the
 * price chart and the zones / POC chart side by side under them, the Drawing chart and the
 * instrument table below, the locked execution desk (kill switch) always on the right, and the rest
 * as app icons on the bottom row that open in properly sized windows.
 */
/** A panel that starts as an app icon on row 8 (a tap opens it in a window at `full` size). */
const icon = (instanceId: string, widgetId: string, col: number, full: { w: number; h: number }): WidgetInstance => ({ instanceId, widgetId, col, row: 8, w: 1, h: 1, config: {}, display: "icon", fullSize: full });

export const TRADING_DEFAULT: WidgetInstance[] = [
  // Two rows for the controls: workspaces + Read-Only banner, then ticker + interval chips + range.
  { instanceId: "toolbar", widgetId: "tr-toolbar", col: 1, row: 1, w: 5, h: 2, config: {} },
  { instanceId: "watchlist", widgetId: "tr-watchlist", col: 6, row: 1, w: 3, h: 2, config: {} },
  // The execution desk (kill switch / E-stop) is locked and always on the page.
  { instanceId: "desk", widgetId: "tr-desk", col: 9, row: 1, w: 4, h: 4, config: {} },
  { instanceId: "price", widgetId: "tr-price", col: 1, row: 3, w: 4, h: 3, config: {} },
  { instanceId: "zones", widgetId: "tr-zones", col: 5, row: 3, w: 4, h: 3, config: {} },
  { instanceId: "drawing", widgetId: "tr-drawing", col: 1, row: 6, w: 4, h: 2, config: {} },
  { instanceId: "table", widgetId: "tr-table", col: 5, row: 6, w: 4, h: 2, config: {} },
  // The heartbeat strip sits under the desk, above the account HUD.
  { instanceId: "heartbeat", widgetId: "tr-heartbeat", col: 9, row: 5, w: 4, h: 1, config: {} },
  { instanceId: "hud", widgetId: "tr-hud", col: 9, row: 6, w: 4, h: 2, config: {} },
  icon("chart", "tr-chart", 1, { w: 8, h: 5 }),
  icon("news", "tr-news", 2, { w: 5, h: 5 }),
  icon("health", "tr-health", 3, { w: 4, h: 3 }),
  icon("engine-r", "tr-engine-r", 4, { w: 6, h: 5 }),
  icon("engines", "tr-engines", 5, { w: 6, h: 5 }),
  icon("agent", "tr-agent", 6, { w: 6, h: 5 }),
  icon("intel", "tr-intel", 7, { w: 6, h: 5 }),
];

/** v2: Section 32's bird's-eye workspace (price + zones / POC side by side, Drawing chart, instrument table).
 *  v3: the heartbeat strip (12-01). */
export const TRADING_LAYOUT_VERSION = 3;

/**
 * Older saves → v2. The v1 board had the TradingView chart as the main chart and the zones / POC
 * chart as an icon, and none of the linked charts or the instrument table, so the page holding the
 * Trading panels (the one with the kill switch, else the first) gets the new finished template once.
 * Panels from other surfaces Nic placed there are kept when they still fit; other pages are kept.
 * The kill switch desk is in the template, and the store's merge puts it back in any case.
 */
export function migrateTradingLayout(persisted: unknown, version: number): PagesState {
  const s = sanitizePages(persisted, TRADING_DEFAULT);
  if (version >= TRADING_LAYOUT_VERSION) return s;
  if (version >= 2) return addHeartbeat(s);
  const target = s.pages.find((p) => p.items.some((i) => i.widgetId === "tr-desk")) ?? s.pages[0];
  const ours = new Set(TRADING_PANELS.map((p) => p.id));
  const taken = new Set(s.pages.filter((p) => p !== target).flatMap((p) => p.items.map((i) => i.instanceId)));
  let items = TRADING_DEFAULT.filter((i) => !taken.has(i.instanceId));
  for (const o of target.items) if (!ours.has(o.widgetId) && !items.some((i) => i.instanceId === o.instanceId) && fits(items, o)) items = [...items, o];
  return { ...s, pages: s.pages.map((p) => (p === target ? { ...p, items } : p)) };
}

/**
 * v2 → v3: Nic's board is kept as it is; the heartbeat strip joins the page holding the desk, under
 * the desk when that spot is free, else in the first free 4x1 slot, else as an app icon. Nothing is
 * added when a heartbeat panel is already on any page.
 */
function addHeartbeat(s: PagesState): PagesState {
  if (s.pages.some((p) => p.items.some((i) => i.widgetId === "tr-heartbeat"))) return s;
  const target = s.pages.find((p) => p.items.some((i) => i.widgetId === "tr-desk")) ?? s.pages[0];
  if (!target) return s;
  const taken = new Set(s.pages.flatMap((p) => p.items.map((i) => i.instanceId)));
  const instanceId = taken.has("heartbeat") ? "heartbeat-2" : "heartbeat";
  const strip = (col: number, row: number): WidgetInstance => ({ instanceId, widgetId: "tr-heartbeat", col, row, w: 4, h: 1, config: {} });
  const desk = target.items.find((i) => i.widgetId === "tr-desk");
  let item: WidgetInstance | null = desk ? strip(desk.col, desk.row + desk.h) : null;
  if (!item || !fits(target.items, item)) {
    const slot = findSlot(target.items, 4, 1);
    item = slot ? strip(slot.col, slot.row) : null;
  }
  if (!item) {
    const slot = findSlot(target.items, 1, 1);
    if (!slot) return s;
    item = { instanceId, widgetId: "tr-heartbeat", col: slot.col, row: slot.row, w: 1, h: 1, config: {}, display: "icon", fullSize: { w: 4, h: 2 } };
  }
  const added = item;
  return { ...s, pages: s.pages.map((p) => (p === target ? { ...p, items: [...p.items, added] } : p)) };
}

export const useTradingLayout = surfaceStore({ surface: TRADING_SURFACE, defaults: TRADING_DEFAULT, version: TRADING_LAYOUT_VERSION, migrate: migrateTradingLayout });
