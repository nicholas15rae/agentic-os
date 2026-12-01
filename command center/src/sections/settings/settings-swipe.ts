/**
 * Settings swipe (mobile UI pass 12-01, item 8): a sideways swipe on the Settings content moves to
 * the previous / next tab, walking through a tab's sub-tabs on the way (tab list order, sub-tabs
 * inside). Kept apart from React so it can be driven in tests:
 *
 * - `createSettingsSwipe`: the touch state machine (axis lock, thresholds, multi-touch cancels).
 * - `swipeStartAllowed`: may a touch that starts on this element become a Settings swipe?
 *
 * Nothing here calls preventDefault: a vertical scroll, a slider or a text field keeps its own
 * touch. The content root carries `data-no-swipe`, so the Command page's page swipe
 * (shell/page-swipe.ts) never claims a touch that starts inside Settings: the Settings swipe wins.
 */

/** Minimum horizontal travel (px) for a Settings swipe. */
export const SETTINGS_SWIPE_MIN_PX = 60;
/** It must be mostly sideways: |dx| more than this many times |dy|. */
export const SETTINGS_SWIPE_RATIO = 1.5;
/** Movement below this (px) does not yet decide the axis. */
export const AXIS_SLOP_PX = 10;
/** Slower than this (ms) from touch to lift is a drag or a read, not a swipe. */
export const SETTINGS_SWIPE_MAX_MS = 900;

export interface SwipePt {
  x: number;
  y: number;
  /** ms (performance.now()). */
  t: number;
}

export type SwipeDir = "next" | "prev";

/**
 * The end of a swipe: "next" / "prev" when it counts, else null. The finger moving left brings the
 * next tab in from the right. Pure.
 */
export function classifySettingsSwipe(start: SwipePt, end: SwipePt): SwipeDir | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (end.t - start.t > SETTINGS_SWIPE_MAX_MS) return null;
  if (Math.abs(dx) <= SETTINGS_SWIPE_MIN_PX) return null;
  if (Math.abs(dx) <= SETTINGS_SWIPE_RATIO * Math.abs(dy)) return null;
  return dx < 0 ? "next" : "prev";
}

export interface SettingsSwipe {
  /** A touch started. `fingers`: touches now down; `allowed`: from `swipeStartAllowed`. */
  start: (p: SwipePt, fingers: number, allowed: boolean) => void;
  /** The finger moved. `fingers`: touches now down (a second finger cancels the swipe). */
  move: (p: SwipePt, fingers?: number) => void;
  /** The finger lifted: the step to take, or null. */
  end: (p: SwipePt) => SwipeDir | null;
  /** The touch was cancelled (the browser took it for a scroll, a call came in…). */
  cancel: () => void;
}

/**
 * The touch state machine. Axis lock: once the finger has moved past the slop, a mostly vertical
 * start locks the touch to "vertical" for good (a scroll that drifts sideways later never turns
 * the tab); only a sideways start can end as a swipe, and the end must still pass
 * `classifySettingsSwipe`.
 */
export function createSettingsSwipe(): SettingsSwipe {
  let origin: SwipePt | null = null;
  let axis: "x" | "y" | null = null;
  const reset = () => {
    origin = null;
    axis = null;
  };
  return {
    start(p, fingers, allowed) {
      reset();
      if (fingers !== 1 || !allowed) return;
      origin = p;
    },
    move(p, fingers = 1) {
      if (!origin) return;
      if (fingers !== 1) return reset();
      if (axis) return;
      const dx = Math.abs(p.x - origin.x);
      const dy = Math.abs(p.y - origin.y);
      if (Math.hypot(dx, dy) < AXIS_SLOP_PX) return;
      axis = dx > SETTINGS_SWIPE_RATIO * dy ? "x" : "y";
      if (axis === "y") origin = null;
    },
    end(p) {
      const o = origin;
      const a = axis;
      reset();
      if (!o) return null;
      // A swipe so quick no move event came still counts; a vertical lock never does.
      if (a === "y") return null;
      return classifySettingsSwipe(o, p);
    },
    cancel: reset,
  };
}

/** Is this element scrolled sideways (overflow-x auto / scroll with more to show)? */
function scrollsSideways(el: Element): boolean {
  const h = el as HTMLElement;
  if (!(h.scrollWidth > h.clientWidth + 1)) return false;
  const view = el.ownerDocument?.defaultView;
  const ox = view?.getComputedStyle ? view.getComputedStyle(el).overflowX : "";
  return ox === "auto" || ox === "scroll";
}

/**
 * Whether a touch that starts on `el` may become a Settings swipe. Walks up to `root` (the content
 * root, exclusive): never from a text field, a select, an editable, a range / any input, a canvas,
 * a map, a sideways scroller, a `data-no-swipe` element, a dialog or a ScrollZone inside the
 * content (the panel's own ScrollZone is outside `root` and does not count).
 */
export function swipeStartAllowed(el: Element | null, root: Element | null): boolean {
  if (!el || !root || !root.contains(el)) return false;
  for (let n: Element | null = el; n && n !== root; n = n.parentElement) {
    const tag = n.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "CANVAS" || tag === "VIDEO" || tag === "IFRAME") return false;
    if ((n as HTMLElement).isContentEditable || n.getAttribute("contenteditable") === "true") return false;
    if (n.hasAttribute("data-no-swipe") || n.hasAttribute("data-scroll-zone") || n.hasAttribute("data-map")) return false;
    const role = n.getAttribute("role");
    if (role === "slider" || role === "dialog" || role === "textbox" || role === "application") return false;
    if (n.classList?.contains("maplibregl-map") || n.classList?.contains("leaflet-container")) return false;
    if (scrollsSideways(n)) return false;
  }
  // Selecting text (a long-press drag) is not a swipe.
  const sel = root.ownerDocument?.defaultView?.getSelection?.();
  if (sel && !sel.isCollapsed && sel.toString().length > 0) return false;
  return true;
}

/** Room (px) left above the content's top when a swipe brings it back into view. */
export const REVEAL_PAD_PX = 8;

/**
 * How far (px) a scroller must move to show a target's top with `pad` to spare: negative scrolls
 * up, 0 when the top is already in view. Only ever scrolls up. Pure.
 */
export function revealTopDelta(containerTop: number, targetTop: number, pad = REVEAL_PAD_PX): number {
  const d = targetTop - pad - containerTop;
  return d < 0 ? d : 0;
}

/**
 * After a swipe changed the tab: bring the top of the Settings content (its sub-tab row) back into
 * view, so a swipe from far down a long tab never lands mid-page with the pills out of sight.
 * Scrolls each scrolled ancestor up only as far as needed (innermost first: the panel's
 * ScrollZone, then the page), instantly; never the document itself and never sideways.
 */
export function revealContentTop(root: Element | null): void {
  const doc = root?.ownerDocument;
  for (let n: Element | null = root?.parentElement ?? null; n && n !== doc?.body && n !== doc?.documentElement; n = n.parentElement) {
    const h = n as HTMLElement;
    if (!(h.scrollTop > 0)) continue;
    const d = revealTopDelta(h.getBoundingClientRect().top, (root as Element).getBoundingClientRect().top);
    if (d < 0) h.scrollTop = Math.max(0, h.scrollTop + d);
  }
}
