import { describe, expect, it } from "vitest";
import { buttonZoom, createFlowGesture, FIT, PAN_SLOP, panFrom, pinchFrom, TAP_SLOP_PX, tapSlop, wheelZoom, zoomAt, type Pt, type View } from "./flow-zoom";
import { FLOW_H, FLOW_W } from "./model";
import { useDiag } from "./diagnostics-store";

/** Where content point c lands on screen under view v. */
const screen = (v: View, c: Pt): Pt => ({ x: c.x * v.k + v.x, y: c.y * v.k + v.y });
/** The content point under screen point p. */
const content = (v: View, p: Pt): Pt => ({ x: (p.x - v.x) / v.k, y: (p.y - v.y) / v.k });
const near = (a: Pt, b: Pt) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};

describe("zoomAt", () => {
  it("keeps the anchor point fixed on screen", () => {
    const v: View = { x: 30, y: -20, k: 1.2 };
    const p = { x: 400, y: 300 };
    const c = content(v, p);
    const z = zoomAt(v, p, 2);
    expect(z.k).toBe(2);
    near(screen(z, c), p);
  });

  it("clamps the zoom to 0.3 .. 3", () => {
    expect(zoomAt(FIT, { x: 0, y: 0 }, 50).k).toBe(3);
    expect(zoomAt(FIT, { x: 0, y: 0 }, 0.001).k).toBe(0.3);
  });

  it("at the clamp the anchor still holds (no drift when pinching past the limit)", () => {
    const v: View = { x: 0, y: 0, k: 3 };
    const p = { x: 500, y: 400 };
    const z = zoomAt(v, p, 9);
    expect(z).toEqual(v);
  });
});

describe("wheel and buttons", () => {
  it("wheel down zooms out, wheel up zooms in, about the cursor", () => {
    const p = { x: 200, y: 150 };
    const out = wheelZoom(FIT, p, 100);
    const inn = wheelZoom(FIT, p, -100);
    expect(out.k).toBeLessThan(1);
    expect(inn.k).toBeGreaterThan(1);
    near(screen(inn, content(FIT, p)), p);
  });

  it("+ / − zoom about the schematic centre and undo each other", () => {
    const c = { x: FLOW_W / 2, y: FLOW_H / 2 };
    const a = buttonZoom(FIT, 1.25);
    expect(a.k).toBeCloseTo(1.25);
    near(screen(a, c), c);
    const b = buttonZoom(a, 0.8);
    expect(b.k).toBeCloseTo(1);
    near(b, FIT);
  });

  it("buttons continue from a pinched view (one shared state)", () => {
    const pinched = pinchFrom(FIT, { x: 100, y: 100 }, { x: 200, y: 100 }, { x: 50, y: 100 }, { x: 250, y: 100 });
    expect(pinched.k).toBeCloseTo(2);
    expect(buttonZoom(pinched, 1.25).k).toBeCloseTo(2.5);
  });
});

describe("pan and pinch", () => {
  it("pans by the delta, clamped so the map can't be flung away", () => {
    expect(panFrom(FIT, 10, -5)).toEqual({ x: 10, y: -5, k: 1 });
    expect(panFrom(FIT, 1e9, 0).x).toBeLessThan(FLOW_W);
  });

  it("pinch scales by the finger spread, centred on the midpoint", () => {
    const base: View = { x: 20, y: 10, k: 1 };
    const a0 = { x: 300, y: 300 };
    const b0 = { x: 500, y: 300 };
    const m0 = { x: 400, y: 300 };
    const c = content(base, m0);
    const v = pinchFrom(base, a0, b0, { x: 250, y: 300 }, { x: 550, y: 300 });
    expect(v.k).toBeCloseTo(1.5);
    near(screen(v, c), m0);
  });

  it("two-finger drag moves the content with the midpoint", () => {
    const a0 = { x: 300, y: 300 };
    const b0 = { x: 400, y: 300 };
    const v = pinchFrom(FIT, a0, b0, { x: 330, y: 340 }, { x: 430, y: 340 });
    expect(v).toEqual({ x: 30, y: 40, k: 1 });
  });

  it("ignores a degenerate pinch (fingers on one spot)", () => {
    expect(pinchFrom(FIT, { x: 1, y: 1 }, { x: 1, y: 1 }, { x: 0, y: 0 }, { x: 99, y: 0 })).toBe(FIT);
  });
});

describe("createFlowGesture", () => {
  const rig = () => {
    let view: View = FIT;
    const g = createFlowGesture(() => view);
    const move = (id: number, p: Pt) => {
      const v = g.move(id, p);
      if (v) view = v;
      return v;
    };
    return { g, move, view: () => view };
  };

  it("a tap inside the slop never pans and is not swallowed", () => {
    const { g, move } = rig();
    g.down(1, { x: 100, y: 100 });
    expect(move(1, { x: 100 + PAN_SLOP / 2, y: 100 })).toBeNull();
    expect(g.up(1)).toEqual({ moved: false, last: true });
  });

  it("one finger pans past the slop and the click is swallowed", () => {
    const { g, move, view } = rig();
    g.down(1, { x: 100, y: 100 });
    move(1, { x: 140, y: 120 });
    expect(view()).toEqual({ x: 40, y: 20, k: 1 });
    expect(g.up(1)).toEqual({ moved: true, last: true });
  });

  it("a second finger turns the pan into a pinch, and lifting one goes back to a pan without a jump", () => {
    const { g, move, view } = rig();
    g.down(1, { x: 100, y: 100 });
    move(1, { x: 120, y: 100 }); // pan +20
    g.down(2, { x: 220, y: 100 });
    move(2, { x: 320, y: 100 }); // spread 100 → 200: k 2 about the midpoint
    expect(view().k).toBeCloseTo(2);
    const after = view();
    expect(g.up(2)).toEqual({ moved: true, last: false });
    // The remaining finger re-bases: a tiny move doesn't snap the view back.
    move(1, { x: 121, y: 100 });
    expect(view().k).toBeCloseTo(2);
    expect(view().x).toBeCloseTo(after.x + 1);
    expect(g.up(1)).toEqual({ moved: true, last: true });
  });

  it("on a 360 px phone a few px of finger jitter is still a tap (slop in screen px)", () => {
    const { g, move } = rig();
    const scale = 336 / FLOW_W; // fitted schematic on the S22: ~0.21 px per unit
    g.down(1, { x: 500, y: 500 }, tapSlop("touch", scale));
    // 6 CSS px of jitter = ~29 schematic units: the old 4-unit slop would have panned and swallowed the tap.
    expect(move(1, { x: 500 + 6 / scale, y: 500 })).toBeNull();
    expect(g.up(1)).toEqual({ moved: false, last: true });
    // A real drag (past 10 px) still pans.
    g.down(2, { x: 500, y: 500 }, tapSlop("touch", scale));
    expect(move(2, { x: 500 + 12 / scale, y: 500 })).not.toBeNull();
    expect(g.up(2).moved).toBe(true);
  });

  it("tapSlop: mouse is tighter than touch, and a broken scale falls back", () => {
    expect(tapSlop("mouse", 0.5)).toBeCloseTo(TAP_SLOP_PX.mouse / 0.5);
    expect(tapSlop("touch", 0.5)).toBeCloseTo(TAP_SLOP_PX.touch / 0.5);
    expect(tapSlop("pen", 0.5)).toBeCloseTo(TAP_SLOP_PX.touch / 0.5);
    expect(tapSlop("touch", 0)).toBe(PAN_SLOP);
  });

  it("a third finger is ignored", () => {
    const { g, move } = rig();
    g.down(1, { x: 0, y: 0 });
    g.down(2, { x: 100, y: 0 });
    g.down(3, { x: 50, y: 50 });
    expect(g.count()).toBe(2);
    expect(move(3, { x: 60, y: 60 })).toBeNull();
    expect(g.up(3)).toEqual({ moved: false, last: false });
  });

  it("a new touch starts fresh (moved resets)", () => {
    const { g, move } = rig();
    g.down(1, { x: 0, y: 0 });
    move(1, { x: 50, y: 0 });
    g.up(1);
    g.down(2, { x: 0, y: 0 });
    expect(g.moved()).toBe(false);
    expect(g.up(2).moved).toBe(false);
  });
});

describe("Diagnostics overlay", () => {
  it("starts closed; only the Diagnostics button opens it", () => {
    expect(useDiag.getState().panelOpen).toBe(false);
    useDiag.getState().togglePanel();
    expect(useDiag.getState().panelOpen).toBe(true);
    useDiag.getState().togglePanel();
  });
});
