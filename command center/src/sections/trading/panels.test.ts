import { describe, expect, it, vi } from "vitest";

vi.mock("@/sections/TradingSection", () => ({ TradingToolbar: () => null, TradingWatchlist: () => null, TradingChart: () => null, TradingNews: () => null, TradingZones: () => null, TradingPriceChart: () => null, TradingDrawingChart: () => null }));

import { TRADING_DEFAULT, TRADING_PANELS, TRADING_SURFACE, migrateTradingLayout, useTradingLayout } from "./panels";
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

  it("a v1 save migrates to the bird's-eye board: price + zones side by side, desk kept, other pages kept", () => {
    const icon = (instanceId: string, widgetId: string, col: number) => ({ instanceId, widgetId, col, row: 8, w: 1, h: 1, config: {}, display: "icon" as const, fullSize: { w: 6, h: 5 } });
    const v1 = {
      pages: [
        {
          id: "p1",
          name: "Page 1",
          items: [
            { instanceId: "toolbar", widgetId: "tr-toolbar", col: 1, row: 1, w: 6, h: 2, config: {} },
            { instanceId: "chart", widgetId: "tr-chart", col: 1, row: 3, w: 8, h: 5, config: {} },
            { instanceId: "desk", widgetId: "tr-desk", col: 9, row: 3, w: 4, h: 6, config: {} },
            icon("zones", "tr-zones", 2),
          ],
        },
        { id: "p2", name: "Mine", items: [{ instanceId: "news2", widgetId: "tr-news", col: 1, row: 1, w: 4, h: 3, config: {} }] },
      ],
      activePage: "p1",
    };
    const out = migrateTradingLayout(v1, 1);
    const items = out.pages[0].items;
    const find = (w: string) => items.find((i) => i.widgetId === w)!;
    const price = find("tr-price"), zones = find("tr-zones");
    expect(zones.display).toBeUndefined();
    expect(zones.row).toBe(price.row);
    expect(zones.col).toBe(price.col + price.w);
    expect(find("tr-drawing")).toBeDefined();
    expect(find("tr-table")).toBeDefined();
    expect(find("tr-desk").display).toBeUndefined();
    expect(out.pages[1]).toEqual(v1.pages[1]);
    expect(find("tr-heartbeat")).toBeDefined();
    // A v3 save is left as it is.
    expect(migrateTradingLayout(v1, 3).pages[0].items).toEqual(v1.pages[0].items);
  });

  it("12-01: the heartbeat strip sits under the desk by default and joins a v2 board without moving anything", () => {
    const hbItem = at("tr-heartbeat");
    expect({ col: hbItem.col, row: hbItem.row, w: hbItem.w, h: hbItem.h }).toEqual({ col: at("tr-desk").col, row: at("tr-desk").row + at("tr-desk").h, w: 4, h: 1 });
    expect(hbItem.display).toBeUndefined();
    // A v2 board (desk at 9,1 4x4, HUD under it): the strip goes under the desk if free, else the first free slot.
    const v2 = (hud: { row: number; h: number }) => ({
      pages: [{ id: "p1", name: "Page 1", items: [
        { instanceId: "desk", widgetId: "tr-desk", col: 9, row: 1, w: 4, h: 4, config: {} },
        { instanceId: "hud", widgetId: "tr-hud", col: 9, row: hud.row, w: 4, h: hud.h, config: {} },
      ] }],
      activePage: "p1",
    });
    const under = migrateTradingLayout(v2({ row: 6, h: 2 }), 2).pages[0].items;
    expect(under.find((i) => i.widgetId === "tr-heartbeat")).toMatchObject({ col: 9, row: 5, w: 4, h: 1 });
    const taken = migrateTradingLayout(v2({ row: 5, h: 3 }), 2).pages[0].items;
    const placed = taken.find((i) => i.widgetId === "tr-heartbeat")!;
    expect(placed).toMatchObject({ w: 4, h: 1 });
    for (const i of taken) expect(fits(taken, i)).toBe(true);
    expect(taken.find((i) => i.widgetId === "tr-hud")).toMatchObject({ row: 5, h: 3 }); // Nic's HUD untouched
    // Already there (any page): nothing added twice.
    const again = migrateTradingLayout({ ...v2({ row: 6, h: 2 }), pages: [{ ...v2({ row: 6, h: 2 }).pages[0], items: under }] }, 2).pages[0].items;
    expect(again.filter((i) => i.widgetId === "tr-heartbeat")).toHaveLength(1);
  });

  it("Reset brings the charts back", () => {
    useTradingLayout.getState().remove("price");
    expect(useTradingLayout.getState().pages[0].items.some((i) => i.widgetId === "tr-price")).toBe(false);
    useTradingLayout.getState().reset();
    expect(useTradingLayout.getState().pages[0].items.some((i) => i.widgetId === "tr-price")).toBe(true);
  });
});
