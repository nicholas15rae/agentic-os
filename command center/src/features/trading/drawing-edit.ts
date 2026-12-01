/**
 * Selecting and deleting Nic's drawings on the Drawing chart (fix pass 12-01, item 2).
 * Pure logic only, so it can be tested without a canvas:
 *   - hitTestDrawing: which drawing sits under a tap / click (nearest one within a tolerance)
 *   - clearDrawings / restoreDrawings: "Clear all" per ticker, with an Undo that puts them back
 *   - isDeleteKey: Delete / Backspace on desktop
 * Display only: drawings are Nic's own marks, nothing here touches orders.
 */
import { MAX_DRAWINGS_PER_TICKER, type Drawing } from "./workspace";

/** Where a drawing lands on screen: the chart's projection for the visible window. */
export interface DrawingProjection {
  /** Bar time (epoch s) to x pixels. */
  x: (t: number) => number;
  /** Price to y pixels. */
  y: (p: number) => number;
  /** Plot area (drawings are clipped to it). */
  plotW: number;
  top: number;
  bottom: number;
}

/** Hit tolerance in pixels: a finger needs more room than a mouse. */
export const HIT_TOLERANCE = { mouse: 6, touch: 14 } as const;

export const hitTolerance = (pointerType: string | undefined): number => (pointerType === "touch" || pointerType === "pen" ? HIT_TOLERANCE.touch : HIT_TOLERANCE.mouse);

/** Distance from point (px, py) to the segment (x1, y1)-(x2, y2). */
export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const k = len2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2)) : 0;
  return Math.hypot(px - (x1 + k * dx), py - (y1 + k * dy));
}

/** Screen distance from a point to one drawing (Infinity when it can't be on screen). */
export function drawingDistance(d: Drawing, px: number, py: number, proj: DrawingProjection): number {
  if (d.kind === "level") {
    const y = proj.y(d.price);
    if (!Number.isFinite(y)) return Infinity;
    return Math.abs(py - y);
  }
  const x1 = proj.x(d.t1), y1 = proj.y(d.p1), x2 = proj.x(d.t2), y2 = proj.y(d.p2);
  if (![x1, y1, x2, y2].every(Number.isFinite)) return Infinity;
  return distToSegment(px, py, x1, y1, x2, y2);
}

/**
 * The drawing under (px, py), or null. Nearest wins; on a tie the newest (drawn on top) wins.
 * Points outside the plot area (price axis, profile, margins) never hit.
 */
export function hitTestDrawing(drawings: readonly Drawing[], px: number, py: number, proj: DrawingProjection, tol: number = HIT_TOLERANCE.mouse): string | null {
  if (px < 0 || px > proj.plotW || py < proj.top - tol || py > proj.bottom + tol) return null;
  let best: string | null = null;
  let bestD = Infinity;
  for (const d of drawings) {
    const dist = drawingDistance(d, px, py, proj);
    if (dist <= tol && dist <= bestD) {
      best = d.id;
      bestD = dist;
    }
  }
  return best;
}

/** Desktop keys that delete the selected drawing. */
export const isDeleteKey = (key: string): boolean => key === "Delete" || key === "Backspace";

/** Keep a selection only while that drawing still exists on the current ticker. */
export const liveSelection = (drawings: readonly Drawing[], id: string | null): string | null => (id && drawings.some((d) => d.id === id) ? id : null);

/** Short label for a drawing (chips, the selection bar). */
export const drawingLabel = (d: Drawing): string => (d.kind === "level" ? `Level ${d.price}` : `Trend ${d.p1} → ${d.p2}`);

const keyOf = (ticker: string) => ticker.trim().toUpperCase();

/** Remove one drawing; also returns what was removed (for Undo). */
export function deleteDrawing(all: Record<string, Drawing[]>, ticker: string, id: string): { next: Record<string, Drawing[]>; removed: Drawing[] } {
  const key = keyOf(ticker);
  const list = all[key] ?? [];
  const removed = list.filter((d) => d.id === id);
  if (!removed.length) return { next: all, removed };
  const keep = list.filter((d) => d.id !== id);
  const next = { ...all };
  if (keep.length) next[key] = keep;
  else delete next[key];
  return { next, removed };
}

/** "Clear all drawings" for one ticker; other tickers are untouched. Returns what was removed (for Undo). */
export function clearDrawings(all: Record<string, Drawing[]>, ticker: string): { next: Record<string, Drawing[]>; removed: Drawing[] } {
  const key = keyOf(ticker);
  const removed = all[key] ?? [];
  if (!removed.length) return { next: all, removed: [] };
  const next = { ...all };
  delete next[key];
  return { next, removed };
}

/**
 * Undo: put removed drawings back on their ticker, in front of anything drawn since,
 * skipping ids that are already there, capped like addDrawing (newest kept).
 */
export function restoreDrawings(all: Record<string, Drawing[]>, ticker: string, items: readonly Drawing[]): Record<string, Drawing[]> {
  if (!items.length) return all;
  const key = keyOf(ticker);
  const cur = all[key] ?? [];
  const have = new Set(cur.map((d) => d.id));
  const back = items.filter((d) => !have.has(d.id));
  if (!back.length) return all;
  return { ...all, [key]: [...back, ...cur].slice(-MAX_DRAWINGS_PER_TICKER) };
}
