/**
 * Phone page switching (pure): swipe left / right on the Command page to change page, swipe in
 * from the right edge to slide out the page list.
 */

/** Minimum horizontal travel (px) for a page swipe. */
export const SWIPE_MIN_PX = 60;
/** It must be mostly sideways: |dx| at least this many times |dy|. */
export const SWIPE_RATIO = 1.6;
/** Slower than this (ms) is a drag, not a swipe. */
export const SWIPE_MAX_MS = 700;
/** A touch starting this close to the right edge (px) is an edge swipe (opens the page list). */
export const EDGE_PX = 24;
/** The slide-out hides itself after this long untouched. */
export const AUTO_HIDE_MS = 4000;

export type Swipe = "next" | "prev" | "edge" | null;

export function classifySwipe(start: { x: number; y: number; t: number }, end: { x: number; y: number; t: number }, width: number): Swipe {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (end.t - start.t > SWIPE_MAX_MS) return null;
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * SWIPE_RATIO) return null;
  if (start.x >= width - EDGE_PX && dx < 0) return "edge";
  // Finger moves left → the next page comes in from the right.
  return dx < 0 ? "next" : "prev";
}

/** The page `dir` steps from `active` (no wrap-around), or null at the ends. */
export function stepPage<P extends { id: string }>(pages: readonly P[], active: string, dir: "next" | "prev"): P | null {
  const i = pages.findIndex((p) => p.id === active);
  if (i < 0) return null;
  return pages[i + (dir === "next" ? 1 : -1)] ?? null;
}

/** Whether a touch that starts on `el` may be a page swipe (not inside something that pans or edits). */
export function swipeAllowedFrom(el: Element | null): boolean {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const tag = n.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (n as HTMLElement).isContentEditable) return false;
    // Tony's floating bubble too: dragging it to an edge never turns the page.
    if (n.hasAttribute?.("data-no-swipe") || n.hasAttribute?.("data-voice-bubble") || n.getAttribute?.("role") === "dialog" || n.hasAttribute?.("data-widget-window")) return false;
    if (n.tagName === "CANVAS") return false;
  }
  return true;
}
