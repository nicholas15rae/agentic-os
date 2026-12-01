import { lazy } from "react";
import { Shield, Square } from "lucide-react";
import { beforeEach, describe, expect, it } from "vitest";
import { createLayoutStore } from "./layout-store";
import { registerWidget } from "./registry";
import type { PagesState } from "./pages";
import type { WidgetDefinition, WidgetInstance } from "./types";
import {
  EDGE_DWELL_MS,
  EDGE_PX,
  IDLE,
  LIFT_HOLD_MS,
  LONG_PRESS_MS,
  SLOP_PX,
  autoScrollSpeed,
  carryToPage,
  columnOrder,
  dragStep,
  edgeAt,
  liftOffset,
  moveId,
  nextDeadline,
  previewShifts,
  targetIndex,
  withOrder,
  type Box,
  type DragCtx,
  type DragEffect,
  type DragEvent,
  type DragState,
  RELEASE_CLICK_MS,
  RELEASE_CLICK_PX,
  isReleaseClick,
  sameOrder,
  visibleBottom,
} from "./touch-drag";

const CTX: DragCtx = { width: 360, hasPrev: true, hasNext: true, canLeavePage: true };

/** Run events through the machine; collect every effect. */
function drive(events: DragEvent[], ctx: DragCtx = CTX, from: DragState = IDLE) {
  let s = from;
  const fx: DragEffect[] = [];
  for (const e of events) {
    const r = dragStep(s, e, ctx);
    s = r.state;
    fx.push(...r.effects);
  }
  return { s, fx, types: fx.map((f) => f.type) };
}

describe("touch drag: the hold", () => {
  it("holding a widget outside Edit layout turns it on and lifts that widget", () => {
    const { s, fx } = drive([{ type: "down", x: 100, y: 200, t: 0, id: "maps", editing: false }, { type: "tick", t: LONG_PRESS_MS }]);
    expect(fx).toEqual([{ type: "edit" }, { type: "lift", id: "maps", x: 100, y: 200 }]);
    expect(s.phase).toBe("lifted");
  });

  it("nothing fires before the hold is up", () => {
    const { s, fx } = drive([{ type: "down", x: 100, y: 200, t: 0, id: "maps", editing: false }, { type: "tick", t: LONG_PRESS_MS - 1 }]);
    expect(fx).toEqual([]);
    expect(s.phase).toBe("pressing");
  });

  it("holding an empty spot only turns Edit layout on", () => {
    const { s, types } = drive([{ type: "down", x: 100, y: 200, t: 0, id: null, editing: false }, { type: "tick", t: LONG_PRESS_MS }]);
    expect(types).toEqual(["edit"]);
    expect(s).toEqual(IDLE);
  });

  it("a finger that moves past the slop first is a scroll, never a hold", () => {
    const { s, types } = drive([
      { type: "down", x: 100, y: 200, t: 0, id: "maps", editing: false },
      { type: "move", x: 100, y: 200 + SLOP_PX + 1, t: 50 },
      { type: "tick", t: LONG_PRESS_MS },
    ]);
    expect(types).toEqual(["release"]);
    expect(s).toEqual(IDLE);
  });

  it("a small wobble inside the slop still holds", () => {
    const { types } = drive([
      { type: "down", x: 100, y: 200, t: 0, id: "maps", editing: false },
      { type: "move", x: 104, y: 205, t: 100 },
      { type: "tick", t: LONG_PRESS_MS },
    ]);
    expect(types).toEqual(["edit", "lift"]);
  });

  it("a tap (released before the hold) does nothing", () => {
    const { s, types } = drive([{ type: "down", x: 1, y: 1, t: 0, id: "maps", editing: false }, { type: "up", t: 100 }]);
    expect(types).toEqual(["release"]);
    expect(s).toEqual(IDLE);
  });

  it("in Edit layout a shorter hold lifts, without turning edit on again", () => {
    const pressed = drive([{ type: "down", x: 1, y: 1, t: 0, id: "a", editing: true }]);
    expect(nextDeadline(pressed.s)).toBe(LIFT_HOLD_MS);
    const { types } = drive([{ type: "tick", t: LIFT_HOLD_MS }], CTX, pressed.s);
    expect(types).toEqual(["lift"]);
  });

  it("in Edit layout the title handle lifts at once; an empty spot does nothing", () => {
    expect(drive([{ type: "down", x: 1, y: 1, t: 0, id: "a", editing: true, handle: true }]).types).toEqual(["lift"]);
    expect(drive([{ type: "down", x: 1, y: 1, t: 0, id: null, editing: true }]).s).toEqual(IDLE);
  });

  it("the deadline follows the phase", () => {
    expect(nextDeadline(IDLE)).toBeNull();
    expect(nextDeadline(drive([{ type: "down", x: 1, y: 1, t: 10, id: "a", editing: false }]).s)).toBe(10 + LONG_PRESS_MS);
  });
});

describe("touch drag: lifted", () => {
  const lifted = (x = 180, ctx = CTX) => drive([{ type: "down", x, y: 300, t: 0, id: "maps", editing: true, handle: true }], ctx).s;

  it("follows the finger 1:1 and drops on release", () => {
    const { fx, s } = drive([{ type: "move", x: 190, y: 320, t: 10 }, { type: "move", x: 200, y: 340, t: 20 }, { type: "up", t: 30 }], CTX, lifted());
    expect(fx).toEqual([{ type: "move", x: 190, y: 320 }, { type: "move", x: 200, y: 340 }, { type: "drop", id: "maps" }]);
    expect(s).toEqual(IDLE);
  });

  it("a cancelled touch drops it where it is (as Android does)", () => {
    expect(drive([{ type: "cancel", t: 5 }], CTX, lifted()).types).toEqual(["drop"]);
  });

  it("a second finger never starts another gesture", () => {
    const s = lifted();
    expect(drive([{ type: "down", x: 5, y: 5, t: 5, id: "other", editing: true, handle: true }], CTX, s).s).toBe(s);
  });

  it("dwelling at the left edge turns to the previous page after the dwell, and keeps turning", () => {
    const s0 = lifted();
    const at = drive([{ type: "move", x: EDGE_PX - 2, y: 300, t: 100 }], CTX, s0);
    expect(at.types).toEqual(["move"]);
    expect(nextDeadline(at.s)).toBe(100 + EDGE_DWELL_MS);
    const early = drive([{ type: "tick", t: 100 + EDGE_DWELL_MS - 1 }], CTX, at.s);
    expect(early.types).toEqual([]);
    const turned = drive([{ type: "tick", t: 100 + EDGE_DWELL_MS }], CTX, at.s);
    expect(turned.fx).toEqual([{ type: "page", dir: -1 }]);
    // Held on: one more page per dwell.
    expect(drive([{ type: "tick", t: 100 + 2 * EDGE_DWELL_MS }], CTX, turned.s).fx).toEqual([{ type: "page", dir: -1 }]);
  });

  it("a widget lifted at the edge doesn't turn the page by itself: the finger has to come back and travel there", () => {
    const atEdge = lifted(EDGE_PX - 4);
    expect(drive([{ type: "move", x: 6, y: 310, t: 50 }, { type: "tick", t: EDGE_DWELL_MS * 3 }], CTX, atEdge).types).not.toContain("page");
    const back = drive([{ type: "move", x: 120, y: 310, t: 50 }, { type: "move", x: 4, y: 310, t: 100 }, { type: "tick", t: 100 + EDGE_DWELL_MS }], CTX, atEdge);
    expect(back.fx.filter((f) => f.type === "page")).toEqual([{ type: "page", dir: -1 }]);
  });

  it("the right edge turns to the next page", () => {
    const at = drive([{ type: "move", x: 360 - EDGE_PX + 2, y: 300, t: 0 }, { type: "tick", t: EDGE_DWELL_MS }], CTX, lifted());
    expect(at.fx.filter((f) => f.type === "page")).toEqual([{ type: "page", dir: 1 }]);
  });

  it("leaving the edge before the dwell cancels the turn; jiggling along the edge does not restart it", () => {
    const left = drive([{ type: "move", x: 5, y: 300, t: 0 }, { type: "move", x: 100, y: 300, t: 300 }, { type: "tick", t: EDGE_DWELL_MS }], CTX, lifted());
    expect(left.types).not.toContain("page");
    const jiggle = drive([{ type: "move", x: 5, y: 300, t: 0 }, { type: "move", x: 8, y: 320, t: 300 }, { type: "move", x: 6, y: 340, t: EDGE_DWELL_MS }], CTX, lifted());
    expect(jiggle.fx.filter((f) => f.type === "page")).toEqual([{ type: "page", dir: -1 }]);
  });

  it("no page that way, or a safety control: the edge never turns the page", () => {
    const first = { ...CTX, hasPrev: false };
    expect(drive([{ type: "move", x: 2, y: 300, t: 0 }, { type: "tick", t: EDGE_DWELL_MS * 3 }], first, lifted(180, first)).types).not.toContain("page");
    const safety = { ...CTX, canLeavePage: false };
    expect(drive([{ type: "move", x: 2, y: 300, t: 0 }, { type: "tick", t: EDGE_DWELL_MS * 3 }], safety, lifted(180, safety)).types).not.toContain("page");
    expect(edgeAt(2, safety)).toBe(0);
    expect(edgeAt(358, CTX)).toBe(1);
    expect(edgeAt(180, CTX)).toBe(0);
  });
});

describe("touch drag: the phone column's order", () => {
  const it_ = (id: string, row: number, extra: Partial<WidgetInstance> = {}): WidgetInstance => ({ instanceId: id, widgetId: id, col: 1, row, w: 3, h: 2, config: {}, ...extra });
  const ids = (xs: WidgetInstance[]) => xs.map((x) => x.instanceId);

  it("an arranged page keeps your order; widgets added since come after in the default order", () => {
    const items = [it_("a", 1, { order: 2 }), it_("b", 2, { order: 0 }), it_("new2", 7), it_("c", 3, { order: 1 }), it_("new1", 4)];
    expect(ids(columnOrder(items, (i) => i.row))).toEqual(["b", "c", "a", "new1", "new2"]);
  });

  it("a page never arranged keeps the default (key, then column)", () => {
    const items = [it_("x", 3), it_("y", 1, { col: 5 }), it_("z", 1)];
    expect(ids(columnOrder(items, (i) => i.row))).toEqual(["z", "y", "x"]);
  });

  it("a non-number order (a bad import) counts as unarranged", () => {
    const items = [it_("a", 2, { order: Number.NaN }), it_("b", 1)];
    expect(ids(columnOrder(items, (i) => i.row))).toEqual(["b", "a"]);
  });

  it("moveId moves one id, clamped; withOrder numbers the named ones", () => {
    expect(moveId(["a", "b", "c", "d"], "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveId(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveId(["a", "b"], "a", 99)).toEqual(["b", "a"]);
    expect(moveId(["a"], "zz", 0)).toEqual(["a"]);
    const out = withOrder([it_("a", 1), it_("b", 2), it_("c", 3)], ["c", "a"]);
    expect(out.map((i) => i.order)).toEqual([1, undefined, 0]);
  });
});

describe("touch drag: drop slots", () => {
  // A column: 3 cards of heights 100, 200, 100 with 12 px gaps.
  const col: Box[] = [
    { x: 16, y: 0, w: 328, h: 100 },
    { x: 16, y: 112, w: 328, h: 200 },
    { x: 16, y: 324, w: 328, h: 100 },
  ];

  it("column target: after every other card whose middle is above the finger", () => {
    expect(targetIndex("column", col, 0, { x: 50, y: 50 })).toBe(0);
    expect(targetIndex("column", col, 0, { x: 50, y: 220 })).toBe(1);
    expect(targetIndex("column", col, 0, { x: 50, y: 400 })).toBe(2);
    expect(targetIndex("column", col, 2, { x: 50, y: 10 })).toBe(0);
    expect(targetIndex("column", [], 0, { x: 0, y: 0 })).toBe(0);
  });

  it("dragging the first card down: the cards it passes move up by its height + gap, the slot sits at the end", () => {
    const { shifts, slot } = previewShifts("column", col, 0, 2, 12);
    expect(shifts).toEqual([{ dx: 0, dy: 0 }, { dx: 0, dy: -112 }, { dx: 0, dy: -112 }]);
    expect(slot).toEqual({ x: 16, y: 324, w: 328, h: 100 });
  });

  it("dragging the last card up: the cards it passes move down, the slot takes the first place", () => {
    const { shifts, slot } = previewShifts("column", col, 2, 0, 12);
    expect(shifts).toEqual([{ dx: 0, dy: 112 }, { dx: 0, dy: 112 }, { dx: 0, dy: 0 }]);
    expect(slot).toEqual({ x: 16, y: 0, w: 328, h: 100 });
  });

  it("over its own place: nothing moves", () => {
    const { shifts, slot } = previewShifts("column", col, 1, 1, 12);
    expect(shifts.every((s) => s.dx === 0 && s.dy === 0)).toBe(true);
    expect(slot).toEqual(col[1]);
  });

  it("icon tiles: the nearest tile is the target; the tiles between shift one cell along", () => {
    const g: Box[] = [0, 1, 2, 3].map((i) => ({ x: i * 80, y: 0, w: 70, h: 70 }));
    expect(targetIndex("grid", g, 0, { x: 250, y: 30 })).toBe(3);
    const { shifts, slot } = previewShifts("grid", g, 0, 2, 10);
    expect(shifts).toEqual([{ dx: 0, dy: 0 }, { dx: -80, dy: 0 }, { dx: -80, dy: 0 }, { dx: 0, dy: 0 }]);
    expect(slot).toEqual(g[2]);
  });

  it("a bad index gives no slot", () => {
    expect(previewShifts("column", col, -1, 0, 12).slot).toBeNull();
  });

  it("the lifted widget keeps its grab point under the finger, wherever its resting box moved", () => {
    expect(liftOffset({ x: 120, y: 300 }, { x: 20, y: 40 }, { x: 16, y: 112 })).toEqual({ dx: 84, dy: 148 });
    // The edit toolbar pushed its resting box down 44 px: the offset shrinks so it stays put.
    expect(liftOffset({ x: 120, y: 300 }, { x: 20, y: 40 }, { x: 16, y: 156 })).toEqual({ dx: 84, dy: 104 });
  });

  it("auto-scroll near the column's top / bottom, faster closer to the edge; none in the middle", () => {
    expect(autoScrollSpeed(400, 0, 780)).toBe(0);
    expect(autoScrollSpeed(10, 0, 780)).toBeLessThan(0);
    expect(autoScrollSpeed(775, 0, 780)).toBeGreaterThan(autoScrollSpeed(730, 0, 780));
    expect(autoScrollSpeed(10, 0, 100)).toBe(0); // too short to scroll by dwelling
  });

  it("review: the bottom zone sits above the phone's bottom bar, not under it", () => {
    // S22: the column runs to 780 under a bar whose top is at 716.
    const bottom = visibleBottom(780, 716);
    expect(bottom).toBe(716);
    expect(autoScrollSpeed(700, 0, bottom)).toBeGreaterThan(0); // just above the bar: scrolls
    expect(autoScrollSpeed(700, 0, 780)).toBe(0); // (it used to need the finger on the bar)
    expect(visibleBottom(780, null)).toBe(780); // no bar (tablet / desktop)
    expect(visibleBottom(780, 0)).toBe(780); // a hidden bar measures 0
    expect(visibleBottom(600, 716)).toBe(600); // a bar below the area changes nothing
  });

  it("review: dropping a widget back where it was is not a new order", () => {
    expect(sameOrder(["a", "b", "c"], moveId(["a", "b", "c"], "b", 1))).toBe(true);
    expect(sameOrder(["a", "b", "c"], moveId(["a", "b", "c"], "b", 0))).toBe(false);
    expect(sameOrder(["a"], ["a", "b"])).toBe(false);
  });
});

describe("touch drag: the release's own click (review)", () => {
  const press = { x: 100, y: 300 };
  const up = { x: 180, y: 520 };
  it("while the finger is down, only a click near the press is swallowed", () => {
    const r = { until: Infinity, at: [press] };
    expect(isReleaseClick(r, { x: 104, y: 305, t: 1e9 })).toBe(true);
    // Another finger tapping Tony's stop elsewhere goes through.
    expect(isReleaseClick(r, { x: 330, y: 60, t: 10 })).toBe(false);
  });
  it("after the release: a click near the press or the release point, briefly", () => {
    const r = { until: 1000 + RELEASE_CLICK_MS, at: [press, up] };
    expect(isReleaseClick(r, { ...up, t: 1100 })).toBe(true);
    expect(isReleaseClick(r, { x: press.x + RELEASE_CLICK_PX, y: press.y, t: 1100 })).toBe(true);
    expect(isReleaseClick(r, { x: press.x + RELEASE_CLICK_PX + 1, y: press.y, t: 1100 })).toBe(false);
    expect(isReleaseClick(r, { ...up, t: 1000 + RELEASE_CLICK_MS + 1 })).toBe(false); // too late: a real tap
    expect(isReleaseClick(null, { ...up, t: 1100 })).toBe(false);
  });
});

describe("touch drag: across pages", () => {
  const item = (id: string, col: number, row: number, w = 6, h = 4, extra: Partial<WidgetInstance> = {}): WidgetInstance => ({ instanceId: id, widgetId: id, col, row, w, h, config: {}, ...extra });
  const base = (): PagesState => ({
    pages: [
      { id: "p1", name: "Page 1", items: [item("a", 1, 1, 6, 4, { order: 0 }), item("b", 7, 1, 6, 4, { order: 1 })] },
      { id: "p2", name: "Page 2", items: [item("maps", 1, 1)] },
    ],
    activePage: "p2",
  });

  it("Maps from Page 2 lands on Page 1 at the end of its order, with a free grid spot", () => {
    const next = carryToPage(base(), "maps", "p1")!;
    expect(next.pages[1].items).toEqual([]);
    const maps = next.pages[0].items.find((i) => i.instanceId === "maps")!;
    expect(maps.order).toBe(2);
    expect({ col: maps.col, row: maps.row, w: maps.w, h: maps.h }).toEqual({ col: 1, row: 5, w: 6, h: 4 });
  });

  it("a page never arranged: no order is invented", () => {
    const s = base();
    s.pages[0].items = s.pages[0].items.map(({ order: _o, ...i }) => i);
    const maps = carryToPage(s, "maps", "p1")!.pages[0].items.find((i) => i.instanceId === "maps")!;
    expect(maps.order).toBeUndefined();
  });

  it("no room at its size: a smaller size, else one cell; nothing overlaps", () => {
    const s = base();
    s.pages[0].items = [item("full", 1, 1, 12, 7)];
    const maps = carryToPage(s, "maps", "p1", [{ w: 3, h: 3 }])!.pages[0].items.find((i) => i.instanceId === "maps")!;
    expect({ col: maps.col, row: maps.row, w: maps.w, h: maps.h }).toEqual({ col: 1, row: 8, w: 1, h: 1 });
  });

  it("a full page or the same page refuses", () => {
    const s = base();
    s.pages[0].items = [item("full", 1, 1, 12, 8)];
    expect(carryToPage(s, "maps", "p1")).toBeNull();
    expect(carryToPage(base(), "maps", "p2")).toBeNull();
    expect(carryToPage(base(), "nope", "p1")).toBeNull();
  });
});

describe("touch drag: the layout store", () => {
  const Noop = lazy(async () => ({ default: () => null }));
  const def = (id: string, extra: Partial<WidgetDefinition<any>> = {}): WidgetDefinition<any> => ({
    id,
    title: id,
    description: id,
    icon: Square,
    defaultSize: { w: 3, h: 2 },
    defaultConfig: {},
    component: Noop,
    surfaces: ["drag-surface"],
    ...extra,
  });
  registerWidget(def("d-panel"));
  registerWidget(def("d-maps"));
  registerWidget(def("d-stop", { locked: true, icon: Shield }));
  const inst = (instanceId: string, widgetId: string, col: number, row: number): WidgetInstance => ({ instanceId, widgetId, col, row, w: 3, h: 2, config: {} });
  const store = createLayoutStore({
    surface: "drag-surface",
    defaults: [inst("a", "d-panel", 1, 1), inst("stop", "d-stop", 10, 1)],
    storageKey: "cc.layout.drag-surface",
    initial: {
      pages: [
        { id: "p1", name: "Page 1", items: [inst("a", "d-panel", 1, 1), inst("stop", "d-stop", 10, 1)] },
        { id: "p2", name: "Page 2", items: [inst("maps", "d-maps", 1, 1)] },
      ],
      activePage: "p1",
    },
  });
  beforeEach(() => store.getState().resetAll());

  it("setColumnOrder saves the phone order on that page only", () => {
    store.getState().setColumnOrder("p1", ["stop", "a"]);
    const p1 = store.getState().pages[0].items;
    expect(p1.find((i) => i.instanceId === "stop")!.order).toBe(0);
    expect(p1.find((i) => i.instanceId === "a")!.order).toBe(1);
    expect(store.getState().pages[1].items[0].order).toBeUndefined();
  });

  it("carryToPage moves Maps to Page 1 and opens Page 1", () => {
    store.getState().setActivePage("p2");
    expect(store.getState().carryToPage("maps", "p1")).toBe(true);
    const s = store.getState();
    expect(s.activePage).toBe("p1");
    expect(s.pages[0].items.map((i) => i.instanceId)).toContain("maps");
    expect(s.pages[1].items).toEqual([]);
  });

  it("a safety control never leaves its page", () => {
    expect(store.getState().carryToPage("stop", "p2")).toBe(false);
    expect(store.getState().pages[0].items.map((i) => i.instanceId)).toContain("stop");
    // It can still be reordered on its own page.
    store.getState().setColumnOrder("p1", ["stop", "a"]);
    expect(store.getState().pages[0].items.find((i) => i.instanceId === "stop")!.order).toBe(0);
  });
});
