import { findSlot, type PagesState, type Size } from "./pages";
import { gridItems } from "./floating";
import type { WidgetInstance } from "./types";

/**
 * Mobile pass item 2: Android-home-screen drag and drop for the phone column (pure, no DOM, no
 * React), so every rule can be driven in tests.
 *
 * - Outside Edit layout, press and hold a widget (LONG_PRESS_MS, finger still): Edit layout turns
 *   on AND that widget lifts under the finger, ready to drag. Holding an empty spot only turns
 *   Edit layout on. A finger that moves past SLOP_PX first is a scroll, never a hold.
 * - In Edit layout, a shorter hold (LIFT_HOLD_MS) on a widget lifts it; its title handle lifts at
 *   once (the handle is `touch-action: none`, so there is no scroll to tell apart).
 * - Lifted: the widget follows the finger 1:1; the other widgets make room (drop slots) and the
 *   release drops it there. A cancelled touch drops it where it is too, as Android does.
 * - Held at the left / right screen edge for EDGE_DWELL_MS, the page turns (previous / next) and
 *   the widget goes with it; held longer, it keeps turning one page per dwell. A safety control
 *   never leaves its page (`canLeavePage` false), so its edges never turn the page.
 */

/** Hold this long outside Edit layout (touch) to edit the layout. */
export const LONG_PRESS_MS = 500;
/** In Edit layout, hold a widget this long to lift it (shorter: you are already arranging). */
export const LIFT_HOLD_MS = 250;
/** A finger that moves further than this before the hold fires is scrolling. */
export const SLOP_PX = 10;
/** The left / right strip of the screen that turns the page while a widget is held there. */
export const EDGE_PX = 28;
/** How long a lifted widget dwells at an edge before the page turns. */
export const EDGE_DWELL_MS = 600;

export type Edge = -1 | 0 | 1;

export type DragState =
  | { phase: "idle" }
  /** A finger is down, waiting for the hold. `id`: the widget under it (null: an empty spot). */
  | { phase: "pressing"; id: string | null; x: number; y: number; t: number; hold: number; editing: boolean }
  /**
   * A widget is lifted and follows the finger. `edgeSince`: when it reached a usable edge.
   * `armed`: the finger has been away from both edges since the lift, so a widget held near an
   * edge when it lifted doesn't turn the page by itself (the finger has to travel to the edge).
   */
  | { phase: "lifted"; id: string; x: number; y: number; edge: Edge; edgeSince: number | null; armed: boolean };

export type DragEvent =
  | { type: "down"; x: number; y: number; t: number; id: string | null; editing: boolean; handle?: boolean }
  | { type: "move"; x: number; y: number; t: number }
  | { type: "tick"; t: number }
  | { type: "up"; t: number }
  | { type: "cancel"; t: number };

export type DragEffect =
  | { type: "edit" }
  | { type: "lift"; id: string; x: number; y: number }
  | { type: "move"; x: number; y: number }
  | { type: "page"; dir: -1 | 1 }
  | { type: "drop"; id: string }
  /** The press ended without a hold or a lift (a tap or a scroll): nothing happens. */
  | { type: "release" };

/** What the board knows right now (read live on every event). */
export interface DragCtx {
  /** Viewport width (CSS px). */
  width: number;
  hasPrev: boolean;
  hasNext: boolean;
  /** False for a safety control: it stays on its page. */
  canLeavePage: boolean;
}

export const IDLE: DragState = { phase: "idle" };

/** The edge a finger at `x` is dwelling on, only where a page exists that way. Pure. */
export function edgeAt(x: number, ctx: DragCtx): Edge {
  if (!ctx.canLeavePage) return 0;
  if (x <= EDGE_PX && ctx.hasPrev) return -1;
  if (x >= ctx.width - EDGE_PX && ctx.hasNext) return 1;
  return 0;
}

/** When the board should send the next `tick` (null: nothing pending). Pure. */
export function nextDeadline(s: DragState): number | null {
  if (s.phase === "pressing") return s.t + s.hold;
  if (s.phase === "lifted" && s.edge && s.edgeSince !== null) return s.edgeSince + EDGE_DWELL_MS;
  return null;
}

/** One step of the gesture: the next state and what the board should do. Pure. */
export function dragStep(s: DragState, e: DragEvent, ctx: DragCtx): { state: DragState; effects: DragEffect[] } {
  switch (e.type) {
    case "down": {
      // A second finger (or a stale press) never starts another gesture over a live one.
      if (s.phase === "lifted") return { state: s, effects: [] };
      if (e.editing && e.id && e.handle) return lift(e.id, e.x, e.y, e.t, ctx, []);
      // In Edit layout an empty spot does nothing; outside it, holding one turns Edit layout on.
      if (e.editing && !e.id) return { state: IDLE, effects: [] };
      return { state: { phase: "pressing", id: e.id, x: e.x, y: e.y, t: e.t, hold: e.editing ? LIFT_HOLD_MS : LONG_PRESS_MS, editing: e.editing }, effects: [] };
    }
    case "move": {
      if (s.phase === "pressing") {
        if (Math.hypot(e.x - s.x, e.y - s.y) > SLOP_PX) return { state: IDLE, effects: [{ type: "release" }] };
        return { state: s, effects: [] };
      }
      if (s.phase !== "lifted") return { state: s, effects: [] };
      const at = edgeAt(e.x, ctx);
      const armed = s.armed || at === 0;
      const edge = armed ? at : 0;
      const edgeSince = edge === 0 ? null : edge === s.edge && s.edgeSince !== null ? s.edgeSince : e.t;
      const next: DragState = { ...s, x: e.x, y: e.y, edge, edgeSince, armed };
      return dwell(next, e.t, ctx, [{ type: "move", x: e.x, y: e.y }]);
    }
    case "tick": {
      if (s.phase === "pressing") {
        if (e.t - s.t < s.hold) return { state: s, effects: [] };
        const pre: DragEffect[] = s.editing ? [] : [{ type: "edit" }];
        if (!s.id) return { state: IDLE, effects: pre };
        return lift(s.id, s.x, s.y, e.t, ctx, pre);
      }
      if (s.phase === "lifted") return dwell(s, e.t, ctx, []);
      return { state: s, effects: [] };
    }
    case "up":
    case "cancel": {
      if (s.phase === "lifted") return { state: IDLE, effects: [{ type: "drop", id: s.id }] };
      if (s.phase === "pressing") return { state: IDLE, effects: [{ type: "release" }] };
      return { state: IDLE, effects: [] };
    }
  }
}

function lift(id: string, x: number, y: number, _t: number, ctx: DragCtx, pre: DragEffect[]) {
  const state: DragState = { phase: "lifted", id, x, y, edge: 0, edgeSince: null, armed: edgeAt(x, ctx) === 0 };
  return { state, effects: [...pre, { type: "lift", id, x, y } as DragEffect] };
}

/** At an edge long enough: turn the page, and start the next dwell from now. */
function dwell(s: Extract<DragState, { phase: "lifted" }>, t: number, ctx: DragCtx, effects: DragEffect[]) {
  if (!s.edge || s.edgeSince === null || t - s.edgeSince < EDGE_DWELL_MS) return { state: s as DragState, effects };
  // The page that way may have gone (or the widget can't leave): re-check before turning.
  if (edgeAt(s.x, ctx) !== s.edge) return { state: { ...s, edge: 0 as Edge, edgeSince: null } as DragState, effects };
  return { state: { ...s, edgeSince: t } as DragState, effects: [...effects, { type: "page", dir: s.edge } as DragEffect] };
}

// ── The phone column's order ────────────────────────────────────────────────

/**
 * The phone column, top to bottom. A page you have arranged by hand keeps your order (`order`,
 * saved on this device only); widgets added since come after, in their default order. A page never
 * arranged keeps the default (`compactOrder`, else the desktop row; then the column). Pure.
 */
export function columnOrder(items: readonly WidgetInstance[], defaultKey: (i: WidgetInstance) => number): WidgetInstance[] {
  const key = (i: WidgetInstance) => defaultKey(i);
  return [...items].sort((a, b) => {
    const ao = typeof a.order === "number" && Number.isFinite(a.order);
    const bo = typeof b.order === "number" && Number.isFinite(b.order);
    if (ao && bo) return a.order! - b.order!;
    if (ao !== bo) return ao ? -1 : 1;
    return key(a) - key(b) || a.col - b.col;
  });
}

/** `ids` with `id` moved to position `to` (clamped). Pure. */
export function moveId(ids: readonly string[], id: string, to: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return [...ids];
  const out = ids.filter((x) => x !== id);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, id);
  return out;
}

/** A page's items with their phone order set from `ids` (items not named keep theirs). Pure. */
export function withOrder(items: readonly WidgetInstance[], ids: readonly string[]): WidgetInstance[] {
  const at = new Map(ids.map((id, n) => [id, n]));
  return items.map((i) => (at.has(i.instanceId) ? { ...i, order: at.get(i.instanceId)! } : i));
}

// ── Drop slots ─────────────────────────────────────────────────────────────

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** "column": one card per row (heights differ). "grid": the icon tiles (equal cells, row-major). */
export type SlotKind = "column" | "grid";

const cx = (b: Box) => b.x + b.w / 2;
const cy = (b: Box) => b.y + b.h / 2;

/**
 * Where the lifted widget (at `from` among `slots`, the group's resting boxes in order) would land
 * for a finger at `p`. Column: after every other card whose middle is above the finger. Grid: the
 * nearest tile. Pure.
 */
export function targetIndex(kind: SlotKind, slots: readonly Box[], from: number, p: { x: number; y: number }): number {
  if (!slots.length) return 0;
  if (kind === "column") {
    let n = 0;
    slots.forEach((b, i) => {
      if (i !== from && cy(b) < p.y) n++;
    });
    return n;
  }
  let best = 0;
  let d = Infinity;
  slots.forEach((b, i) => {
    const dd = Math.hypot(cx(b) - p.x, cy(b) - p.y);
    if (dd < d) {
      d = dd;
      best = i;
    }
  });
  return best;
}

/**
 * While a widget is held over `to`: how far each other widget shifts to make room (by resting
 * index; the lifted one is left out), and the drop slot the lifted one would fill. Pure.
 */
export function previewShifts(kind: SlotKind, slots: readonly Box[], from: number, to: number, gap: number): { shifts: { dx: number; dy: number }[]; slot: Box | null } {
  const zero = slots.map(() => ({ dx: 0, dy: 0 }));
  if (from < 0 || from >= slots.length) return { shifts: zero, slot: null };
  const t = Math.max(0, Math.min(slots.length - 1, to));
  const me = slots[from];
  if (kind === "grid") {
    // Every tile between the two moves one cell along; the lifted one takes cell `t`.
    const order = moveId(slots.map((_, i) => String(i)), String(from), t).map(Number);
    const shifts = slots.map((_, i) => {
      const j = order.indexOf(i);
      return i === from ? { dx: 0, dy: 0 } : { dx: slots[j].x - slots[i].x, dy: slots[j].y - slots[i].y };
    });
    return { shifts, slot: slots[t] };
  }
  const step = me.h + gap;
  const shifts = slots.map((_, i) => {
    if (i === from) return { dx: 0, dy: 0 };
    if (from < t && i > from && i <= t) return { dx: 0, dy: -step };
    if (t < from && i >= t && i < from) return { dx: 0, dy: step };
    return { dx: 0, dy: 0 };
  });
  const top = from < t ? slots[t].y + slots[t].h - me.h : slots[t].y;
  return { shifts, slot: { x: me.x, y: top, w: me.w, h: me.h } };
}

/** The lifted widget's translation: its grab point stays under the finger, wherever its resting box now is. Pure. */
export function liftOffset(finger: { x: number; y: number }, grab: { x: number; y: number }, rest: { x: number; y: number }): { dx: number; dy: number } {
  return { dx: finger.x - grab.x - rest.x, dy: finger.y - grab.y - rest.y };
}

/** Speed (px per frame) to scroll the column while the finger is within `zone` px of its top or bottom. Pure. */
export function autoScrollSpeed(y: number, top: number, bottom: number, zone = 64, max = 14): number {
  if (bottom - top <= zone * 2) return 0;
  if (y < top + zone) return -Math.ceil(max * Math.min(1, (top + zone - y) / zone));
  if (y > bottom - zone) return Math.ceil(max * Math.min(1, (y - (bottom - zone)) / zone));
  return 0;
}

/**
 * The bottom of the part of the scroll area you can see: on the phone the column scrolls under the
 * fixed bottom bar, so its auto-scroll zone starts above the bar (`barTop`; null / 0 when there is
 * no bar showing), not under it. Pure.
 */
export function visibleBottom(bottom: number, barTop: number | null): number {
  return barTop !== null && barTop > 0 && barTop < bottom ? barTop : bottom;
}

/** Two orders are the same (a lift dropped back where it was: nothing to save). Pure. */
export function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

// ── The click a release makes ──────────────────────────────────────────────

/** A release's own click lands within this many px of where the finger pressed or let go. */
export const RELEASE_CLICK_PX = 24;
/** After the finger is up, its click (if the browser sends one) comes within this long. */
export const RELEASE_CLICK_MS = 400;

/** The click a hold or a drag may still send: near these points, until `until` (Infinity: the finger is still down). */
export interface ReleaseClick {
  until: number;
  at: readonly { x: number; y: number }[];
}

/**
 * True when `click` is the one a hold's / drag's release makes (it is swallowed, so letting go never
 * presses whatever now sits under the finger, like the Generate box). Only a click near where that
 * finger pressed or let go, and only briefly: a tap elsewhere (Tony's stop with another finger, the
 * bottom bar right after) always goes through. Pure.
 */
export function isReleaseClick(r: ReleaseClick | null, click: { x: number; y: number; t: number }): boolean {
  if (!r || click.t > r.until) return false;
  return r.at.some((p) => Math.hypot(p.x - click.x, p.y - click.y) <= RELEASE_CLICK_PX);
}

// ── Across pages ───────────────────────────────────────────────────────────

/**
 * Carry a widget to another page mid-drag (the page turned under it). It keeps its size on that
 * page's grid where there is room, else a smaller size from `sizes`, else a single cell (the phone
 * column ignores grid sizes, and a wider screen still gets a board with nothing overlapping). It
 * goes to the end of that page's phone order. Null when there is truly no room. Pure; the caller
 * refuses safety controls before this (they never leave their page).
 */
export function carryToPage(s: PagesState, instanceId: string, targetId: string, sizes: readonly Size[] = []): PagesState | null {
  const from = s.pages.find((p) => p.items.some((i) => i.instanceId === instanceId));
  const target = s.pages.find((p) => p.id === targetId);
  if (!from || !target || from.id === target.id) return null;
  const inst = from.items.find((i) => i.instanceId === instanceId)!;
  const last = target.items.reduce((m, i) => (typeof i.order === "number" && Number.isFinite(i.order) ? Math.max(m, i.order) : m), -1);
  const order = last >= 0 ? last + 1 : undefined;
  const make = (base: WidgetInstance): WidgetInstance => {
    const out = { ...base };
    if (order === undefined) delete out.order;
    else out.order = order;
    return out;
  };
  let moved: WidgetInstance | null = null;
  if (inst.float) moved = make(inst);
  else
    for (const size of [{ w: inst.w, h: inst.h }, ...sizes, { w: 1, h: 1 }]) {
      const slot = findSlot(gridItems(target.items), size.w, size.h);
      if (!slot) continue;
      moved = make({ ...inst, ...slot, ...size });
      break;
    }
  if (!moved) return null;
  const pages = s.pages.map((p) =>
    p.id === from.id ? { ...p, items: p.items.filter((i) => i.instanceId !== instanceId) } : p.id === target.id ? { ...p, items: [...p.items, moved!] } : p,
  );
  return { ...s, pages };
}
