import { describe, expect, it } from "vitest";
import {
  MAPS_WIDGET_ID,
  TRAVEL_SLOT,
  activeItems,
  activeLook,
  addTravelPage,
  duplicatePage,
  findSlot,
  lookTokens,
  migrateLayout,
  moveToPage,
  nextPageName,
  placePushing,
  placeWidget,
  removePage,
  sanitizePageLook,
  sanitizePages,
  setPageLook,
  shownPageLook,
  ultraGlassVars,
  withUniqueIds,
  type PagesState,
} from "./pages";
import type { WidgetInstance } from "./types";

const inst = (instanceId: string, col: number, row: number, w: number, h: number, widgetId = "x"): WidgetInstance => ({ instanceId, widgetId, col, row, w, h, config: {} });
/** A full 12×8 board in four 6×4 blocks. */
const full = (prefix: string) => [inst(`${prefix}a`, 1, 1, 6, 4), inst(`${prefix}b`, 7, 1, 6, 4), inst(`${prefix}c`, 1, 5, 6, 4), inst(`${prefix}d`, 7, 5, 6, 4)];
const ids = () => {
  let n = 0;
  return () => String(++n).padStart(6, "0");
};
const DEFAULTS = [inst("mantra", 4, 1, 6, 3, "mantra"), inst("voice", 4, 6, 6, 3, "voice-console")];
const PIPES = inst("n8n", 4, 4, 6, 2, "n8n-pipelines");

describe("placeWidget", () => {
  it("lands on the active page when there is room", () => {
    const s: PagesState = { pages: [{ id: "p1", name: "Page 1", items: [] }], activePage: "p1" };
    const r = placeWidget(s, { widgetId: "spotify", sizes: [{ w: 3, h: 3 }], config: {} }, ids());
    expect(r.ok && r.created).toBe(false);
    if (!r.ok) throw new Error();
    expect(r.pageId).toBe("p1");
    expect(activeItems(r.state)).toMatchObject([{ widgetId: "spotify", col: 1, row: 1, w: 3, h: 3 }]);
  });

  it("falls back to the min size before leaving the page", () => {
    const s: PagesState = { pages: [{ id: "p1", name: "Page 1", items: [inst("big", 1, 1, 12, 6)] }], activePage: "p1" };
    const r = placeWidget(s, { widgetId: "w", sizes: [{ w: 3, h: 3 }, { w: 3, h: 2 }], config: {} }, ids());
    expect(r.ok && r.pageId).toBe("p1");
    expect(r.ok && activeItems(r.state).at(-1)).toMatchObject({ row: 7, h: 2 });
  });

  it("overflows to a later page, then to a new page, and switches to it", () => {
    const s: PagesState = {
      pages: [
        { id: "p1", name: "Page 1", items: full("a") },
        { id: "p2", name: "Page 2", items: [] },
      ],
      activePage: "p1",
    };
    const r = placeWidget(s, { widgetId: "w", sizes: [{ w: 3, h: 3 }], config: {} }, ids());
    expect(r.ok && [r.pageId, r.created, r.state.activePage]).toEqual(["p2", false, "p2"]);

    const both: PagesState = { pages: [s.pages[0], { id: "p2", name: "Page 2", items: full("b") }], activePage: "p1" };
    const r2 = placeWidget(both, { widgetId: "w", sizes: [{ w: 3, h: 3 }], config: { a: 1 } }, ids());
    if (!r2.ok) throw new Error();
    expect(r2.created).toBe(true);
    expect(r2.state.pages).toHaveLength(3);
    expect(r2.state.pages[2]).toMatchObject({ name: "Page 3", items: [{ col: 1, row: 1, w: 3, h: 3, config: { a: 1 } }] });
    expect(r2.state.activePage).toBe(r2.pageId);
  });

  it("does not try pages before the start page", () => {
    const s: PagesState = {
      pages: [
        { id: "p1", name: "Page 1", items: [] },
        { id: "p2", name: "Page 2", items: full("b") },
      ],
      activePage: "p2",
    };
    const r = placeWidget(s, { widgetId: "w", sizes: [{ w: 3, h: 3 }], config: {} }, ids());
    expect(r.ok && r.created).toBe(true);
  });

  it("only refuses a widget larger than the whole board", () => {
    const s: PagesState = { pages: [{ id: "p1", name: "Page 1", items: [] }], activePage: "p1" };
    expect(placeWidget(s, { widgetId: "w", sizes: [{ w: 13, h: 2 }], config: {} }, ids()).ok).toBe(false);
  });

  it("keeps instance ids unique across pages", () => {
    const s: PagesState = {
      pages: [
        { id: "p1", name: "Page 1", items: [inst("w-000001", 1, 1, 2, 2)] },
        { id: "p2", name: "Page 2", items: [inst("w-000002", 1, 1, 2, 2)] },
      ],
      activePage: "p1",
    };
    const r = placeWidget(s, { widgetId: "w", sizes: [{ w: 2, h: 2 }], config: {} }, ids());
    expect(r.ok && r.instanceId).toBe("w-000003");
  });
});

describe("pages", () => {
  const three: PagesState = {
    pages: [
      { id: "a", name: "Page 1", items: [] },
      { id: "b", name: "Page 2", items: [] },
      { id: "c", name: "Page 3", items: [] },
    ],
    activePage: "b",
  };

  it("removePage never removes the last page and falls back to a neighbour", () => {
    expect(removePage(three, "b")).toMatchObject({ activePage: "c" });
    expect(removePage({ ...three, activePage: "c" }, "c").activePage).toBe("b");
    expect(removePage(three, "a").activePage).toBe("b");
    const one: PagesState = { pages: [three.pages[0]], activePage: "a" };
    expect(removePage(one, "a")).toBe(one);
  });

  it("nextPageName stays unique after a removal", () => {
    expect(nextPageName(three.pages)).toBe("Page 4");
    expect(nextPageName([three.pages[0], three.pages[2]])).toBe("Page 4");
    expect(nextPageName([three.pages[0]])).toBe("Page 2");
  });

  it("moveToPage keeps the id and size, or uses the fallback size, or refuses", () => {
    const s: PagesState = {
      pages: [
        { id: "a", name: "Page 1", items: [inst("m", 5, 5, 4, 3)] },
        { id: "b", name: "Page 2", items: [inst("big", 1, 1, 12, 6)] },
      ],
      activePage: "a",
    };
    expect(moveToPage(s, "m", "b")).toBeNull();
    const moved = moveToPage(s, "m", "b", { w: 3, h: 2 })!;
    expect(moved.pages[0].items).toEqual([]);
    expect(moved.pages[1].items.at(-1)).toMatchObject({ instanceId: "m", row: 7, w: 3, h: 2 });
    expect(moveToPage(s, "m", "a")).toBeNull();
  });

  it("findSlot scans row-major", () => {
    expect(findSlot([inst("a", 1, 1, 3, 2)], 3, 2)).toEqual({ col: 4, row: 1 });
    expect(findSlot(full("z"), 1, 1)).toBeNull();
  });

  it("withUniqueIds re-mints only colliding ids", () => {
    const out = withUniqueIds(DEFAULTS, new Set(["voice"]), ids());
    expect(out.map((i) => i.instanceId)).toEqual(["mantra", "voice-console-000001"]);
  });
});

describe("persisted layout", () => {
  it("v4 instances become Page 1", () => {
    const items = [inst("k", 1, 1, 3, 3)];
    expect(migrateLayout({ instances: items }, 4, DEFAULTS, PIPES)).toEqual({ pages: [{ id: "p1", name: "Page 1", items }], activePage: "p1" });
  });

  it("v3 adds the n8n slot when free (desktop), then wraps", () => {
    const out = migrateLayout({ instances: [inst("k", 1, 1, 3, 3)] }, 3, DEFAULTS, PIPES);
    expect(out.pages[0].items.map((i) => i.instanceId)).toEqual(["k", "n8n"]);
    expect(migrateLayout({ instances: [inst("k", 1, 1, 3, 3)] }, 3, DEFAULTS, null).pages[0].items).toHaveLength(1);
  });

  it("v<3 rebuilds from the defaults keeping custom widgets that fit", () => {
    const out = migrateLayout({ instances: [inst("c1", 1, 1, 2, 2, "custom"), inst("c2", 4, 1, 2, 2, "custom"), inst("old", 1, 4, 2, 2, "weather")] }, 2, DEFAULTS, PIPES);
    expect(out.pages[0].items.map((i) => i.instanceId)).toEqual(["mantra", "voice", "c1"]);
    expect(out.activePage).toBe("p1");
  });

  it("v5 and garbage go through the sanitizer", () => {
    const good = { pages: [{ id: "p1", name: "Page 1", items: [] }, { id: "px", name: "Mine", items: [inst("a", 1, 1, 2, 2)] }], activePage: "px" };
    expect(migrateLayout(good, 5, DEFAULTS, PIPES)).toEqual(good);
    expect(sanitizePages({ pages: [] }, DEFAULTS)).toEqual({ pages: [{ id: "p1", name: "Page 1", items: DEFAULTS }], activePage: "p1" });
    expect(sanitizePages(undefined, DEFAULTS).pages[0].items).toBe(DEFAULTS);
    expect(sanitizePages({ pages: [{ id: "", items: [] }, { nope: 1 }] }, DEFAULTS).pages[0].items).toBe(DEFAULTS);
    const fixed = sanitizePages({ pages: [{ id: "q", name: "", items: [inst("a", 1, 1, 2, 2), { bad: true }] }], activePage: "gone" }, DEFAULTS);
    expect(fixed).toEqual({ pages: [{ id: "q", name: "Page", items: [inst("a", 1, 1, 2, 2)] }], activePage: "q" });
  });

  it("activeItems is a stable reference", () => {
    const s: PagesState = { pages: [{ id: "p1", name: "Page 1", items: DEFAULTS }], activePage: "p1" };
    expect(activeItems(s)).toBe(DEFAULTS);
    expect(activeItems({ ...s, activePage: "nope" })).toBe(activeItems({ pages: [], activePage: "x" }));
  });
});

describe("placePushing (section pass: resizing pushes neighbours aside)", () => {
  const w = (instanceId: string, col: number, row: number, ww: number, h: number) => ({ instanceId, widgetId: "x", col, row, w: ww, h, config: {} });
  const noOverlap = (items: ReturnType<typeof w>[]) =>
    items.every((a, i) => items.every((b, j) => i === j || !(a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h)));

  it("growing a widget into its neighbour moves the neighbour, never overlaps", () => {
    const items = [w("mantra", 4, 1, 6, 3), w("n8n", 4, 4, 6, 2)];
    const next = placePushing(items, "mantra", { col: 4, row: 1, w: 6, h: 4 })!;
    expect(next).not.toBeNull();
    expect(next.find((i) => i.instanceId === "mantra")!.h).toBe(4);
    expect(noOverlap(next)).toBe(true);
    const n8n = next.find((i) => i.instanceId === "n8n")!;
    expect(n8n.row).toBeGreaterThanOrEqual(5);
  });

  it("free space: nothing else moves", () => {
    const items = [w("a", 1, 1, 2, 2), w("b", 6, 6, 2, 2)];
    const next = placePushing(items, "a", { col: 1, row: 1, w: 3, h: 2 })!;
    expect(next.find((i) => i.instanceId === "b")).toEqual(items[1]);
  });

  it("no room for everyone, or off the board: refused", () => {
    const full = [w("a", 1, 1, 12, 4), w("b", 1, 5, 12, 4)];
    expect(placePushing(full, "a", { col: 1, row: 1, w: 12, h: 5 })).toBeNull();
    expect(placePushing(full, "a", { col: 10, row: 1, w: 6, h: 2 })).toBeNull();
  });
});

describe("page presets (section pass)", () => {
  let n = 0;
  const id = () => `n${++n}`;
  const base = (): PagesState => ({ pages: [{ id: "a", name: "Business", items: [inst("w1", 1, 1, 2, 2)] }, { id: "b", name: "Acting", items: [] }], activePage: "a" });

  it("reorders, duplicates with fresh ids, and keeps one page per mode", async () => {
    const { movePage, duplicatePage, linkMode, pageForMode, startupOf, addHomeView } = await import("./pages");
    expect(movePage(base(), "a", 1).pages.map((p) => p.id)).toEqual(["b", "a"]);
    expect(movePage(base(), "a", -1).pages.map((p) => p.id)).toEqual(["a", "b"]);
    const d = duplicatePage(base(), "a", id);
    expect(d.pages.map((p) => p.name)).toEqual(["Business", "Business copy", "Acting"]);
    expect(d.pages[1].items[0].instanceId).not.toBe("w1");
    let s = linkMode(base(), "a", "builder");
    s = linkMode(s, "b", "builder");
    expect(s.pages.map((p) => p.mode)).toEqual([null, "builder"]);
    expect(pageForMode(s.pages, "builder")?.id).toBe("b");
    expect(startupOf(base())).toBe("a");
    expect(startupOf({ ...base(), startupPage: "b" })).toBe("b");
    expect(startupOf({ ...base(), startupPage: "gone" })).toBe("a");
    const h = addHomeView(base(), id);
    expect(h.pages[0].name).toBe("Home");
    expect(h.startupPage).toBe(h.pages[0].id);
    expect(h.pages[0].items.map((i) => i.widgetId).sort()).toEqual(["agent-nodes", "mantra", "system-stats", "weather"]);
  });

  it("keeps a page's wallpaper, mode and the startup page across a reload", () => {
    const s = sanitizePages({ pages: [{ id: "a", name: "A", items: [], wallpaper: "wp1", mode: "builder" }], activePage: "a", startupPage: "a" }, []);
    expect(s.pages[0]).toMatchObject({ wallpaper: "wp1", mode: "builder" });
    expect(s.startupPage).toBe("a");
  });
});

describe("Section 23.4: per-page looks", () => {
  const two: PagesState = { pages: [{ id: "a", name: "A", items: [] }, { id: "b", name: "B", items: [] }], activePage: "a" };

  it("a page carries its own accent and glass opacity; fields merge and clear one at a time", () => {
    let s = setPageLook(two, "a", { accent: "#22C55E" });
    s = setPageLook(s, "a", { glassOpacity: 40 });
    expect(s.pages[0].look).toEqual({ accent: "#22c55e", glassOpacity: 40 });
    expect(s.pages[1].look).toBeUndefined();
    expect(activeLook(s)).toEqual({ accent: "#22c55e", glassOpacity: 40 });
    s = setPageLook(s, "a", { accent: undefined });
    expect(s.pages[0].look).toEqual({ glassOpacity: 40 });
  });

  it("Reset to default drops the look; bad values never stick", () => {
    const s = setPageLook(setPageLook(two, "a", { accent: "#123456", glassOpacity: 10 }), "a", null);
    expect("look" in s.pages[0]).toBe(false);
    expect(setPageLook(two, "a", { accent: "red", glassOpacity: 250 }).pages[0].look).toEqual({ glassOpacity: 100 });
    expect(sanitizePageLook({ accent: "#zzzzzz", glassOpacity: Number.NaN })).toBeNull();
  });

  it("is saved with the page preset (reload, duplicate)", () => {
    const s = sanitizePages({ pages: [{ id: "a", name: "A", items: [], look: { accent: "#abcdef", glassOpacity: 55, evil: 1 } }], activePage: "a" }, []);
    expect(s.pages[0].look).toEqual({ accent: "#abcdef", glassOpacity: 55 });
    const d = duplicatePage(s, "a", ids());
    expect(d.pages[1].look).toEqual({ accent: "#abcdef", glassOpacity: 55 });
  });

  it("applies only while the named pages' section is on screen; accent and card glass are tokens", () => {
    const look = { accent: "#abcdef", glassOpacity: 55 };
    expect(shownPageLook("command", look)).toBe(look);
    expect(shownPageLook("trading", look)).toBeNull();
    expect(lookTokens(look)).toEqual({ accent: "#abcdef" });
    expect(lookTokens({ glassOpacity: 3 })).toBeUndefined();
    expect(lookTokens({ cardGlass: 30, glassOpacity: 3 })).toEqual({ glassAlpha: 0.3 });
  });

  it("card glass is kept and clamped like the ultra glass", () => {
    expect(sanitizePageLook({ cardGlass: 140 })).toEqual({ cardGlass: 100 });
    expect(setPageLook(two, "a", { cardGlass: 12.4 }).pages[0].look).toEqual({ cardGlass: 12 });
  });

  it("a page accent the cards can't show is left out of the token layer", () => {
    expect(lookTokens({ accent: "#111111", cardGlass: 50 }, (hex) => hex !== "#111111")).toEqual({ glassAlpha: 0.5 });
    expect(lookTokens({ accent: "#111111" }, () => false)).toBeUndefined();
  });

  it("ultra-glass variables are exactly the ones Settings → Ultra glass always wrote", () => {
    expect(ultraGlassVars(8)).toEqual({ "--ultra-alpha": "0.080", "--ultra-border": "0.051", "--ultra-blur": "1.4px" });
    expect(ultraGlassVars(150)["--ultra-alpha"]).toBe("1.000");
  });
});

describe("v6 Travel page", () => {
  const v5: PagesState = {
    pages: [
      { id: "p1", name: "Page 1", items: [inst("mantra", 4, 1, 6, 3, "mantra"), inst("k", 1, 1, 3, 3)] },
      { id: "px", name: "Mine", items: [inst("a", 1, 1, 2, 2)] },
    ],
    activePage: "px",
  };
  const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

  it("v5 → v6 appends Travel with Maps, keeping every page, item and the active page", () => {
    const before = clone(v5);
    const out = migrateLayout(clone(v5), 5, DEFAULTS, PIPES, true);
    expect(out.pages.slice(0, 2)).toEqual(before.pages);
    expect(out.activePage).toBe("px");
    expect(out.pages).toHaveLength(3);
    expect(out.pages[2]).toEqual({ id: "travel", name: "Travel", items: [{ instanceId: "route-map-travel", widgetId: MAPS_WIDGET_ID, ...TRAVEL_SLOT, config: {} }] });
  });

  it("is idempotent: re-running never adds a second Travel page", () => {
    const once = migrateLayout(clone(v5), 5, DEFAULTS, PIPES, true);
    const twice = migrateLayout(clone(once), 5, DEFAULTS, PIPES, true);
    expect(twice).toEqual(once);
    expect(addTravelPage(once)).toBe(once);
    // Stored at v6 already: nothing to do, even if the user deleted the Travel page.
    expect(migrateLayout(clone(v5), 6, DEFAULTS, PIPES, true)).toEqual(v5);
  });

  it("skips when Maps is already on a page or a page is already called Travel", () => {
    const has: PagesState = { pages: [{ id: "p1", name: "Page 1", items: [inst("m", 7, 1, 4, 3, MAPS_WIDGET_ID)] }], activePage: "p1" };
    expect(addTravelPage(has)).toBe(has);
    const named: PagesState = { pages: [{ id: "p1", name: "Page 1", items: [] }, { id: "q", name: " travel ", items: [] }], activePage: "p1" };
    expect(addTravelPage(named)).toBe(named);
  });

  it("never reuses a taken page id or instance id", () => {
    const s: PagesState = { pages: [{ id: "travel", name: "Trips", items: [inst("route-map-travel", 1, 1, 2, 2, "custom")] }], activePage: "travel" };
    const out = addTravelPage(s);
    expect(out.pages[0]).toBe(s.pages[0]);
    expect(out.pages[1]).toMatchObject({ id: "travel-2", name: "Travel", items: [{ instanceId: "route-map-travel-2" }] });
    expect(out.activePage).toBe("travel");
  });

  it("older versions migrate to v5 first, then gain Travel", () => {
    const out = migrateLayout({ instances: [inst("k", 1, 1, 3, 3)] }, 4, DEFAULTS, PIPES, true);
    expect(out.pages.map((p) => p.name)).toEqual(["Page 1", "Travel"]);
    expect(out.pages[0].items.map((i) => i.instanceId)).toEqual(["k"]);
    expect(out.activePage).toBe("p1");
  });

  it("off (the PWA): no Travel page", () => {
    expect(migrateLayout(clone(v5), 5, DEFAULTS, PIPES, false)).toEqual(v5);
    expect(migrateLayout(clone(v5), 5, DEFAULTS, PIPES)).toEqual(v5);
  });
});
