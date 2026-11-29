/**
 * Hold-to-switch (Section 7 follow-up), pure parts. On the phone's bottom bar: press and hold,
 * slide up through the list of sections and named pages, release to land there. Released without
 * reaching the list, it stays open as a plain tap list (the accessible way; also in More).
 *
 * Tony's button is untouched: it stays talk / stop (a safety control).
 */
import type { FixedSection } from "@/stores/nav";

/** How long a press must stay still before the switcher opens. */
export const HOLD_MS = 380;
/** Moving further than this before the hold fires makes it a normal tap / swipe. */
export const MOVE_CANCEL_PX = 10;
/** Row height bounds (px) for the list: big targets, but every item fits above the bar. */
export const ROW_MAX = 56;
export const ROW_MIN = 40;

export interface SwitchTarget {
  key: string;
  label: string;
  section: FixedSection;
  /** A named page of the home layout. */
  pageId?: string;
}

export function buildTargets(
  sections: readonly { id: FixedSection; label: string }[],
  homePages: readonly { id: string; name: string }[],
  withPages: boolean,
): SwitchTarget[] {
  const out: SwitchTarget[] = [];
  for (const s of sections) {
    out.push({ key: s.id, label: s.label, section: s.id });
    if (s.id === "command" && withPages && homePages.length > 1) {
      for (const p of homePages) out.push({ key: `command:${p.id}`, label: p.name, section: "command", pageId: p.id });
    }
  }
  return out;
}

/** The item the user is on now (a named page first, then its section). */
export function currentIndex(targets: readonly SwitchTarget[], section: string, activePage: string | null): number {
  if (section === "command" && activePage) {
    const p = targets.findIndex((t) => t.pageId === activePage);
    if (p >= 0) return p;
  }
  return targets.findIndex((t) => t.section === section && !t.pageId);
}

/** Row height so `n` rows fit in `space` px, within the bounds. */
export function rowHeight(n: number, space: number): number {
  if (n <= 0) return ROW_MAX;
  return Math.max(ROW_MIN, Math.min(ROW_MAX, Math.floor(space / n)));
}

// --- Wheel (hold mode): the list follows the thumb ---------------------------------------------
// `pos` is a fractional index. Moving the thumb moves `pos` by one item per WHEEL_ROW px, faster
// when the thumb moves fast (momentum), and the list is drawn so item `pos` sits under the thumb.
// Holding the thumb near the top or bottom keeps the list rolling (edge auto-scroll).

/** Row height in hold mode (px): big targets. */
export const WHEEL_ROW = 56;
/** Px of thumb travel per item at slow speed. */
export const SCRUB_PX = 34;

/** Speed boost for a fast thumb (px/ms): 1× when slow, up to 3.5×. Pure. */
export function scrubGain(pxPerMs: number): number {
  return 1 + Math.min(2.5, Math.max(0, (Math.abs(pxPerMs) - 0.35) * 2.2));
}

/** New `pos` after the thumb moved `dy` px (down = positive) in `dt` ms. Pure. */
export function scrubPos(pos: number, dy: number, dt: number, n: number): number {
  if (n <= 0) return 0;
  const gain = scrubGain(dt > 0 ? dy / dt : 0);
  return Math.min(n - 1, Math.max(0, pos + (dy / SCRUB_PX) * gain));
}

/** The item `pos` lands on. Pure. */
export const posIndex = (pos: number, n: number) => (n <= 0 ? null : Math.min(n - 1, Math.max(0, Math.round(pos))));

/** Top of the list (px) so item `pos` is centred on `anchorY`. Pure. */
export const wheelTop = (pos: number, anchorY: number, rowH = WHEEL_ROW) => anchorY - (pos + 0.5) * rowH;

/** Where the highlighted row sits: the thumb, kept inside [minY, maxY]. Pure. */
export const anchorFor = (thumbY: number, minY: number, maxY: number) => Math.min(maxY, Math.max(minY, thumbY));

/** Edge auto-scroll speed (items / s): negative near the top, positive near the bottom, 0 between. Pure. */
export function edgeSpeed(thumbY: number, minY: number, maxY: number, zone = 70, max = 9): number {
  if (thumbY < minY + zone) return -max * Math.min(1, (minY + zone - thumbY) / zone);
  if (thumbY > maxY - zone) return max * Math.min(1, (thumbY - (maxY - zone)) / zone);
  return 0;
}

/** Which row the finger is over (rows stacked down from `top`), or null outside the list. */
export function indexAtY(y: number, top: number, rowH: number, n: number): number | null {
  if (n <= 0 || y < top) return null;
  const i = Math.floor((y - top) / rowH);
  return i < n ? i : null;
}
