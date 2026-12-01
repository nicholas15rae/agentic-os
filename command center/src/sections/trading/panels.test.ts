import { describe, expect, it, vi } from "vitest";

vi.mock("@/sections/TradingSection", () => ({ TradingToolbar: () => null, TradingWatchlist: () => null, TradingChart: () => null, TradingNews: () => null, TradingZones: () => null, TradingPriceChart: () => null, TradingDrawingChart: () => null }));

import { TRADING_DEFAULT, TRADING_PANELS, TRADING_SURFACE, useTradingLayout } from "./panels";
import { getWidget, isLockedWidget } from "@/core/widgets/registry";
import { fits } from "@/core/widgets/pages";

const at = (widgetId: string) => TRADING_DEFAULT.find((i) => i.widgetId === widgetId)!;

describe("Trading on the shared layout", () => {
  it("every panel is a Trading page panel", () => {
    for (const p of TRADING_PANELS) expect(getWidget(p.id)).toMatchObject({ surfaces: [TRADING_SURFACE], panel: true });
  });

  it("the execution desk (kill switch / E-stop) is the one locked panel", () => {
    expect(isLockedWidget("tr-desk")).toBe(true);
    expect(TRADING_PANELS.filter((p) => p.locked).map((p) => p.id)).toEqual(["tr-desk"]);
    expect(TRADING_DEFAULT.some((i) => i.widgetId === "tr-desk")).toBe(true);
  });

  it("the default fills rows 1-7 with no overlaps, icons on row 8, and holds every panel", () => {
    for (const i of TRADING_DEFAULT) expect(fits(TRADING_DEFAULT, i)).toBe(true);
    const grid = TRADING_DEFAULT.filter((i) => i.display !== "icon");
    expect(grid.reduce((a, i) => a + i.w * i.h, 0)).toBe(12 * 7);
    expect(TRADING_DEFAULT.filter((i) => i.display === "icon").every((i) => i.row === 8)).toBe(true);
    expect(new Set(TRADING_DEFAULT.map((i) => i.widgetId))).toEqual(new Set(TRADING_PANELS.map((p) => p.id)));
  });

  it("Section 32: the zones / POC chart sits at the top beside the price chart, drawing chart below", () => {
    const price = at("tr-price"), zones = at("tr-zones"), drawing = at("tr-drawing");
    expect(zones.display).toBeUndefined();
    expect(zones.row).toBe(price.row);
    expect(zones.col).toBe(price.col + price.w);
    expect(drawing.col).toBe(price.col);
    expect(drawing.row).toBe(price.row + price.h);
    // The kill switch is on the board (not an icon) beside the charts.
    expect(at("tr-desk").display).toBeUndefined();
  });

  it("the desk can't be removed or turned into an icon", () => {
    const desk = () => useTradingLayout.getState().pages.flatMap((p) => p.items).find((i) => i.widgetId === "tr-desk");
    useTradingLayout.getState().remove(desk()!.instanceId);
    expect(desk()).toBeDefined();
  });

  it("a saved workspace can't drop the kill switch: importLayout puts the desk back", () => {
    const saved = useTradingLayout.getState().exportLayout();
    const noDesk = { ...saved, pages: saved.pages.map((p) => ({ ...p, items: p.items.filter((i) => i.widgetId !== "tr-desk") })) };
    useTradingLayout.getState().importLayout(noDesk);
    expect(useTradingLayout.getState().pages.flatMap((p) => p.items).some((i) => i.widgetId === "tr-desk")).toBe(true);
  });

  it("Reset brings the charts back", () => {
    useTradingLayout.getState().remove("price");
    expect(useTradingLayout.getState().pages[0].items.some((i) => i.widgetId === "tr-price")).toBe(false);
    useTradingLayout.getState().reset();
    expect(useTradingLayout.getState().pages[0].items.some((i) => i.widgetId === "tr-price")).toBe(true);
  });
});
