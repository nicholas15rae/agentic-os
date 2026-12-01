import type { UiPlatform } from "@/lib/platform-detect";
import type { VoiceState } from "./voice-store";

/**
 * The floating Tony bubble (UI Phase 1 item 4), pure helpers. The bubble is the minimised voice
 * orb: it can be dragged, snaps to the nearest side edge clear of the safety controls, the
 * navigation, the dock and the top bar, pinches between 0.6x and 1.25x, and closes (swipe it off
 * an edge, or its X) only while Tony is at rest. Its tap target never drops under 44 px.
 *
 * Positions are kept as fractions of the viewport so a rotation or another screen size keeps it
 * on its edge; `clampBubble` keeps it wholly on screen inside the safe area on every read.
 */

export type BubbleSide = "center" | "left" | "right";

export interface BubblePrefs {
  /** Top-left corner as fractions of the viewport (ignored while `side` is "center"). */
  x: number;
  y: number;
  /** "center" is the default spot, bottom-centre over the nav, exactly where the orb sat before. */
  side: BubbleSide;
  /** Pinch scale, BUBBLE_MIN_SCALE..BUBBLE_MAX_SCALE. */
  scale: number;
  /** Closed by the user. Only honoured while the status pill is mounted (the pill is then the stop). */
  hidden: boolean;
  /** "Keep floating over other apps" (phone). Read by the native overlay; until that ships it does nothing. */
  overApps: boolean;
}

export interface Pt {
  x: number;
  y: number;
}
export interface Size {
  w: number;
  h: number;
}
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The orb's drawn size at scale 1 (px). */
export const BUBBLE_BASE = 64;
export const BUBBLE_MIN_SCALE = 0.6;
export const BUBBLE_MAX_SCALE = 1.25;
/** Tony's stop never gets a smaller tap target than this, however small the bubble is pinched. */
export const MIN_TARGET = 44;
/** A pointer that moved at least this far is a drag, never a tap. */
export const DRAG_THRESHOLD = 8;
/** Gap kept from the screen edge when snapped (px). */
export const EDGE_MARGIN = 12;

export const DEFAULT_BUBBLE: BubblePrefs = { x: 0, y: 0, side: "center", scale: 1, hidden: false, overApps: true };

const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
const finite = (v: unknown, d: number): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Each UI platform keeps its own bubble (core rule: desktop and phone settings never mix). */
export const bubbleStorageKey = (p: UiPlatform): string => `cc.voice.bubble.${p}`;

export const clampScale = (s: unknown): number => clamp(finite(s, 1), BUBBLE_MIN_SCALE, BUBBLE_MAX_SCALE);

/** Drawn orb size (px) at a scale. */
export const orbSize = (scale: number): number => Math.round(BUBBLE_BASE * clampScale(scale));

/** The bubble's box (px): the drawn orb, but never under the 44 px stop target. */
export const bubbleBox = (scale: number): number => Math.max(MIN_TARGET, orbSize(scale));

/** Two-finger pinch: the scale at `dist` for a pinch that started at `startDist` with `startScale`. */
export function pinchScale(startScale: number, startDist: number, dist: number): number {
  if (!(startDist > 0) || !(dist > 0)) return clampScale(startScale);
  return clampScale(startScale * (dist / startDist));
}

export const isDragNotTap = (dx: number, dy: number, threshold = DRAG_THRESHOLD): boolean => Math.hypot(dx, dy) >= threshold;

/** The bubble may close only while Tony is at rest: never while he listens, thinks, waits on a card or speaks. */
export const canCloseBubble = (state: VoiceState): boolean => state === "idle" || state === "error";

/**
 * May a press on the bubble start a drag or a pinch? Only while Tony is at rest. While he is busy
 * the press is always a stop: a shaky finger must never turn it into a move that swallows the tap.
 */
export const canMoveBubble = (state: VoiceState): boolean => state === "idle" || state === "error";

/** Closed AND the pill is there to stop Tony: only then is the bubble unmounted (never CSS-hidden). */
export const bubbleUnmounted = (hidden: boolean, pillMounted: boolean): boolean => hidden && pillMounted;

/** Keep the bubble wholly on screen, inside the safe area (a locked float: no part may leave it). */
export function clampBubble(p: Pt, box: number, vp: Size, safe: Insets = NO_INSETS): Pt {
  const minX = safe.left;
  const minY = safe.top;
  return {
    x: clamp(finite(p.x, minX), minX, vp.w - safe.right - box),
    y: clamp(finite(p.y, minY), minY, vp.h - safe.bottom - box),
  };
}

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Snap to the nearer side edge, at the nearest height that touches no obstacle (safety controls,
 * navigation, the dock, the top bar), else the other edge, else the least-covered spot on the
 * nearer edge. `pad` keeps a gap around obstacles. Pattern from `characters/logic.ts`.
 */
export function snapToEdge(p: Pt, box: number, vp: Size, safe: Insets = NO_INSETS, obstacles: readonly Rect[] = [], margin = EDGE_MARGIN, pad = 8): Pt & { side: Exclude<BubbleSide, "center"> } {
  const grown = obstacles.map((o) => ({ x: o.x - pad, y: o.y - pad, w: o.w + 2 * pad, h: o.h + 2 * pad }));
  const first = p.x + box / 2 < vp.w / 2 ? "left" : "right";
  const minY = safe.top + margin;
  const maxY = Math.max(minY, vp.h - safe.bottom - margin - box);
  const y0 = clamp(finite(p.y, minY), minY, maxY);
  const xOf = (side: "left" | "right") => clamp(side === "left" ? safe.left + margin : vp.w - safe.right - margin - box, safe.left, vp.w - safe.right - box);
  const cover = (x: number, y: number) => grown.reduce((n, o) => n + overlap({ x, y, w: box, h: box }, o), 0);

  let best: (Pt & { side: "left" | "right" }) | null = null;
  let bestArea = Infinity;
  for (const side of [first, first === "left" ? "right" : "left"] as const) {
    const x = xOf(side);
    // Nearest free height first: y0, then 4 px steps up and down.
    for (let d = 0; d <= maxY - minY; d += 4)
      for (const y of d === 0 ? [y0] : [y0 - d, y0 + d]) {
        if (y < minY || y > maxY) continue;
        const area = cover(x, y);
        if (area === 0) return { x, y, side };
        if (side === first && area < bestArea) {
          best = { x, y, side };
          bestArea = area;
        }
      }
  }
  return best ?? { x: xOf(first), y: y0, side: first };
}

/** How close to a side edge the bubble's centre must be dragged to count as a swipe off it (px).
 * A finger can't leave the screen, so "off the edge" means its centre reached the edge band. */
export const SWIPE_OFF_BAND = 12;

/** Dragged to the very side edge (about half the bubble past it): a swipe to close. */
export const isSwipeOff = (p: Pt, box: number, vp: Size): boolean => p.x + box / 2 <= SWIPE_OFF_BAND || p.x + box / 2 >= vp.w - SWIPE_OFF_BAND;

/** The default spot: bottom-centre, above the bottom nav (phone) or the dock (desktop Command board). */
export function defaultSpot(box: number, vp: Size, safe: Insets, bottomGap: number): Pt {
  return clampBubble({ x: (vp.w - box) / 2, y: vp.h - safe.bottom - bottomGap - box }, box, vp, safe);
}

/** How far above the screen's bottom edge (inside the safe area) a bar may end and still count as a bottom bar (px). */
export const BOTTOM_BAR_SLACK = 24;

/**
 * The default spot's bottom gap, measured: clear the highest bar that sits in the bottom part of the
 * screen under the bubble's centre column and reaches the bottom edge (the phone's bottom nav, the
 * desktop Command board's dock), with EDGE_MARGIN to spare. `fallback` when nothing is there (or
 * nothing is measured yet). Pure.
 */
export function measuredBottomGap(bars: readonly Rect[], box: number, vp: Size, safe: Insets, fallback: number): number {
  const left = (vp.w - box) / 2;
  const right = left + box;
  let top = Infinity;
  for (const r of bars) {
    if (r.w <= 0 || r.h <= 0) continue;
    if (r.x >= right || r.x + r.w <= left) continue; // not under the centre column
    if (r.y < vp.h * 0.6 || r.y >= vp.h) continue; // not in the bottom part of the screen
    // Not anchored to the bottom edge: a widget header, an inline tab row or card scrolled low.
    if (r.y + r.h < vp.h - safe.bottom - BOTTOM_BAR_SLACK) continue;
    top = Math.min(top, r.y);
  }
  if (!Number.isFinite(top)) return fallback;
  return Math.max(0, Math.round(vp.h - safe.bottom - top + EDGE_MARGIN));
}

/** Saved prefs to an on-screen position (px). Snapped bubbles stay on their edge after a resize. */
export function bubbleToPx(prefs: Pick<BubblePrefs, "x" | "y" | "side">, box: number, vp: Size, safe: Insets, bottomGap: number): Pt {
  if (prefs.side === "center") return defaultSpot(box, vp, safe, bottomGap);
  const p = clampBubble({ x: prefs.x * vp.w, y: prefs.y * vp.h }, box, vp, safe);
  if (prefs.side === "left") return clampBubble({ x: safe.left + EDGE_MARGIN, y: p.y }, box, vp, safe);
  return clampBubble({ x: vp.w - safe.right - EDGE_MARGIN - box, y: p.y }, box, vp, safe);
}

/** An on-screen position back to fractions for storage. */
export const pxToBubble = (p: Pt, vp: Size): Pt => ({ x: vp.w > 0 ? p.x / vp.w : 0, y: vp.h > 0 ? p.y / vp.h : 0 });

/** Rehydration / import guard: any stored shape becomes valid prefs (fractions on screen, a sane scale). */
export function sanitizeBubble(raw: unknown): BubblePrefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof BubblePrefs, unknown>>;
  const side: BubbleSide = r.side === "left" || r.side === "right" ? r.side : "center";
  return {
    x: clamp(finite(r.x, 0), 0, 1),
    y: clamp(finite(r.y, 0), 0, 1),
    side,
    scale: clampScale(r.scale),
    hidden: r.hidden === true,
    overApps: r.overApps !== false,
  };
}

export type CaptionAlign = "start" | "center" | "end";

/** Where the caption sits around the orb: above it (below when near the top), flipped inward near a side edge. */
export function captionPlacement(p: Pt, box: number, vp: Size, captionW = 260, captionH = 40): { align: CaptionAlign; below: boolean } {
  const cx = p.x + box / 2;
  const half = captionW / 2;
  const align: CaptionAlign = cx - half < 8 ? "start" : cx + half > vp.w - 8 ? "end" : "center";
  return { align, below: p.y - captionH - 8 < 0 };
}
