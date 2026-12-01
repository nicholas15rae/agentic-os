import { describe, expect, it } from "vitest";
import {
  HIT_TOLERANCE,
  clearDrawings,
  deleteDrawing,
  distToSegment,
  drawingLabel,
  hitTestDrawing,
  hitTolerance,
  isDeleteKey,
  liveSelection,
  restoreDrawings,
  type DrawingProjection,
} from "./drawing-edit";
import { MAX_DRAWINGS_PER_TICKER, type Drawing } from "./workspace";

// 1 px per second of time, price 0..100 maps to y 100..0 (top 0, bottom 100), plot 200 px wide.
const proj: DrawingProjection = { x: (t) => t, y: (p) => 100 - p, plotW: 200, top: 0, bottom: 100 };
const level = (id: string, price: number): Drawing => ({ id, kind: "level", price });
const trend = (id: string, t1: number, p1: number, t2: number, p2: number): Drawing => ({ id, kind: "trend", t1, p1, t2, p2 });

describe("distToSegment", () => {
  it("measures to the nearest point, clamped to the ends", () => {
    expect(distToSegment(5, 3, 0, 0, 10, 0)).toBe(3);
    expect(distToSegment(-4, 3, 0, 0, 10, 0)).toBe(5); // past the start: distance to the end point
    expect(distToSegment(1, 1, 0, 0, 0, 0)).toBeCloseTo(Math.SQRT2); // zero-length segment
  });
});

describe("hitTestDrawing", () => {
  const ds = [level("lv", 50), trend("tr", 20, 80, 120, 80)]; // level at y=50, trend flat at y=20 from x=20..120
  it("hits a level anywhere along its line", () => {
    expect(hitTestDrawing(ds, 5, 52, proj)).toBe("lv");
    expect(hitTestDrawing(ds, 190, 47, proj)).toBe("lv");
  });
  it("hits a trend line only near the segment", () => {
    expect(hitTestDrawing(ds, 70, 23, proj)).toBe("tr");
    expect(hitTestDrawing(ds, 160, 20, proj)).toBeNull(); // beyond the second point
  });
  it("misses empty space and anything off the plot", () => {
    expect(hitTestDrawing(ds, 70, 35, proj)).toBeNull();
    expect(hitTestDrawing(ds, 210, 50, proj)).toBeNull(); // price axis
    expect(hitTestDrawing(ds, -1, 50, proj)).toBeNull();
    expect(hitTestDrawing([], 5, 50, proj)).toBeNull();
  });
  it("picks the nearest, and the newest on a tie", () => {
    expect(hitTestDrawing([level("a", 50), level("b", 52)], 5, 49, proj)).toBe("b"); // y=48 is 1 px away, y=50 is 1 px away -> tie -> newest
    expect(hitTestDrawing([level("a", 50), level("b", 54)], 5, 49, proj)).toBe("a");
  });
  it("gives a finger more room than a mouse", () => {
    expect(hitTolerance("touch")).toBe(HIT_TOLERANCE.touch);
    expect(hitTolerance("mouse")).toBe(HIT_TOLERANCE.mouse);
    expect(hitTestDrawing(ds, 5, 60, proj, hitTolerance("mouse"))).toBeNull();
    expect(hitTestDrawing(ds, 5, 60, proj, hitTolerance("touch"))).toBe("lv");
  });
  it("ignores drawings that can't be projected", () => {
    expect(hitTestDrawing([level("nan", Number.NaN)], 5, 50, proj)).toBeNull();
  });
});

describe("selection and keys", () => {
  it("Delete and Backspace delete; other keys don't", () => {
    expect(isDeleteKey("Delete")).toBe(true);
    expect(isDeleteKey("Backspace")).toBe(true);
    expect(isDeleteKey("d")).toBe(false);
  });
  it("drops a selection whose drawing is gone", () => {
    const ds = [level("a", 1)];
    expect(liveSelection(ds, "a")).toBe("a");
    expect(liveSelection(ds, "b")).toBeNull();
    expect(liveSelection(ds, null)).toBeNull();
  });
  it("labels drawings", () => {
    expect(drawingLabel(level("a", 512.5))).toBe("Level 512.5");
    expect(drawingLabel(trend("t", 1, 2, 3, 4))).toBe("Trend 2 → 4");
  });
});

describe("delete, clear all and undo", () => {
  const all = { SPY: [level("a", 1), level("b", 2), trend("c", 1, 2, 3, 4)], QQQ: [level("q", 9)] };
  it("deletes one drawing and returns it for Undo", () => {
    const { next, removed } = deleteDrawing(all, "spy", "b");
    expect(next.SPY.map((d) => d.id)).toEqual(["a", "c"]);
    expect(removed.map((d) => d.id)).toEqual(["b"]);
    expect(next.QQQ).toBe(all.QQQ);
    expect(all.SPY).toHaveLength(3); // input untouched
  });
  it("deleting the last one drops the ticker key; an unknown id changes nothing", () => {
    expect(deleteDrawing(all, "QQQ", "q").next.QQQ).toBeUndefined();
    const same = deleteDrawing(all, "SPY", "zzz");
    expect(same.next).toBe(all);
    expect(same.removed).toEqual([]);
  });
  it("clears one ticker only", () => {
    const { next, removed } = clearDrawings(all, " spy ");
    expect(next.SPY).toBeUndefined();
    expect(next.QQQ).toEqual(all.QQQ);
    expect(removed).toHaveLength(3);
    expect(clearDrawings(all, "IWM")).toEqual({ next: all, removed: [] });
  });
  it("undo restores in front of anything drawn since, without duplicates", () => {
    const { next, removed } = clearDrawings(all, "SPY");
    const drawnSince = { ...next, SPY: [level("new", 5)] };
    const back = restoreDrawings(drawnSince, "SPY", removed);
    expect(back.SPY.map((d) => d.id)).toEqual(["a", "b", "c", "new"]);
    expect(restoreDrawings(back, "SPY", removed)).toBe(back); // second undo is a no-op
    expect(restoreDrawings(all, "SPY", [])).toBe(all);
  });
  it("undo respects the per-ticker cap", () => {
    const many = Array.from({ length: MAX_DRAWINGS_PER_TICKER }, (_, i) => level(`m${i}`, i));
    const back = restoreDrawings({ SPY: many }, "SPY", [level("old", 0)]);
    expect(back.SPY).toHaveLength(MAX_DRAWINGS_PER_TICKER);
    expect(back.SPY.at(-1)!.id).toBe(`m${MAX_DRAWINGS_PER_TICKER - 1}`);
  });
});
