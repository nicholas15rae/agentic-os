import { clampView, FLOW_H, FLOW_W } from "./model";

/**
 * Schematic Flowchart pan / zoom (mobile pass item 9), kept apart from React so the math and the
 * gesture can be driven in tests. Every point here is in schematic units (the SVG viewBox), so
 * the caller converts client pixels once (`toLocal`) and the same view state serves the wheel,
 * the + / − / Fit buttons, one-finger pan and two-finger pinch.
 *
 * The view draws content point c at `c * k + (x, y)`.
 */
export interface View {
  x: number;
  y: number;
  k: number;
}

export interface Pt {
  x: number;
  y: number;
}

/** The fitted view (Fit button). */
export const FIT: View = { x: 0, y: 0, k: 1 };

/** Default tap slop (schematic units) when the caller passes none. */
export const PAN_SLOP = 4;

/**
 * Below this travel (CSS px on screen) a press is still a tap, not a pan. A finger jitters more
 * than a mouse. The slop is in screen pixels because on a 360 px phone the fitted schematic is
 * drawn at ~0.2 px per unit: a slop in schematic units would be under one pixel, turning most
 * taps into pans and swallowing the card's click (no Deep Inspector).
 */
export const TAP_SLOP_PX = { mouse: 4, touch: 10 } as const;

/** The tap slop in schematic units for a pointer type drawn at `scale` CSS px per unit. Pure. */
export function tapSlop(pointerType: string, scale: number): number {
  const px = pointerType === "mouse" ? TAP_SLOP_PX.mouse : TAP_SLOP_PX.touch;
  return scale > 0 && Number.isFinite(scale) ? px / scale : PAN_SLOP;
}

/** Zoom to `k` (clamped) keeping the local point `p` fixed on screen. Pure. */
export function zoomAt(v: View, p: Pt, k: number): View {
  const nk = clampView({ ...v, k }).k;
  return clampView({ k: nk, x: p.x - ((p.x - v.x) * nk) / v.k, y: p.y - ((p.y - v.y) * nk) / v.k });
}

/** Wheel / trackpad: exponential in deltaY, about the cursor. Pure. */
export function wheelZoom(v: View, p: Pt, deltaY: number): View {
  return zoomAt(v, p, v.k * Math.exp(-deltaY * 0.0012));
}

/** + / − buttons: zoom by `f` about the schematic's centre. Pure. */
export function buttonZoom(v: View, f: number): View {
  return zoomAt(v, { x: FLOW_W / 2, y: FLOW_H / 2 }, v.k * f);
}

/** Pan by a local delta from a base view. Pure. */
export function panFrom(base: View, dx: number, dy: number): View {
  return clampView({ ...base, x: base.x + dx, y: base.y + dy });
}

const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Pinch from a base view: the content under the starting midpoint `(a0, b0)` follows the live
 * midpoint `(a1, b1)` and the scale follows the finger spread (zoom centred on the pinch, with
 * the two-finger drag panning at the same time). Pure.
 */
export function pinchFrom(base: View, a0: Pt, b0: Pt, a1: Pt, b1: Pt): View {
  const d0 = dist(a0, b0);
  if (d0 < 1) return base;
  const k = clampView({ ...base, k: (base.k * dist(a1, b1)) / d0 }).k;
  const m0 = mid(a0, b0);
  const m1 = mid(a1, b1);
  // Content point under the starting midpoint.
  const cx = (m0.x - base.x) / base.k;
  const cy = (m0.y - base.y) / base.k;
  return clampView({ k, x: m1.x - cx * k, y: m1.y - cy * k });
}

/**
 * The viewport's pointer gesture. One pointer pans (after `PAN_SLOP`), two pinch; a third is
 * ignored. Whenever the pointer count changes the gesture re-bases on the current view, so lifting
 * one finger of a pinch carries on as a pan without a jump.
 */
export interface FlowGesture {
  /** A pointer went down. `slop`: this touch's tap slop in schematic units (see `tapSlop`). */
  down: (id: number, p: Pt, slop?: number) => void;
  /** A pointer moved: the new view, or null (not tracked / still inside the tap slop). */
  move: (id: number, p: Pt) => View | null;
  /** A pointer lifted or was cancelled. `moved`: this touch panned or pinched (swallow the click). */
  up: (id: number) => { moved: boolean; last: boolean };
  /** Pointers held now. */
  count: () => number;
  /** Has the current touch panned or pinched? */
  moved: () => boolean;
}

export function createFlowGesture(view: () => View): FlowGesture {
  const pts = new Map<number, Pt>();
  let start = new Map<number, Pt>();
  let base: View = view();
  let moved = false;
  let slop = PAN_SLOP;

  const rebase = () => {
    start = new Map(pts);
    base = view();
  };

  return {
    down(id, p, s = PAN_SLOP) {
      if (pts.size >= 2) return;
      if (pts.size === 0) {
        moved = false;
        slop = s;
      }
      pts.set(id, p);
      rebase();
    },
    move(id, p) {
      if (!pts.has(id)) return null;
      pts.set(id, p);
      const ids = [...pts.keys()];
      if (ids.length === 1) {
        const s = start.get(id)!;
        const dx = p.x - s.x;
        const dy = p.y - s.y;
        if (!moved && Math.hypot(dx, dy) < slop) return null;
        moved = true;
        return panFrom(base, dx, dy);
      }
      const [i, j] = ids;
      moved = true;
      return pinchFrom(base, start.get(i)!, start.get(j)!, pts.get(i)!, pts.get(j)!);
    },
    up(id) {
      if (!pts.delete(id)) return { moved: false, last: pts.size === 0 };
      rebase();
      return { moved, last: pts.size === 0 };
    },
    count: () => pts.size,
    moved: () => moved,
  };
}
