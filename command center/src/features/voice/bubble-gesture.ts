import { isDragNotTap, pinchScale, type Pt } from "./bubble";

/**
 * The floating bubble's pointer gesture (UI Phase 1 item 4), kept apart from React so it can be
 * driven in tests. A drag moves the bubble, a pinch sizes it, and a press on the orb while Tony
 * is busy is always a stop.
 *
 * The busy stop is handled on pointerup, the way the status pill does it. A touch that wanders
 * past the browser's tap slop, or a two-finger press, never sends a click, so a stop that waited
 * for the click would be lost. The click that may still follow is swallowed (counted once). A
 * keyboard activation (click detail 0) is never swallowed: it goes to the orb's onClick as today.
 */
export interface BubbleGestureHooks {
  /** Is Tony busy right now (a press is a stop, never a drag or a pinch)? Read live. */
  isBusy: () => boolean;
  /** The bubble's on-screen position when a press starts. */
  origin: () => Pt;
  /** The saved scale when a pinch starts. */
  scale: () => number;
  /** A drag moved: the bubble's unclamped new top-left. */
  onDrag: (at: Pt) => void;
  /** A pinch began (any drag in progress is dropped). */
  onPinchStart: () => void;
  /** A pinch moved: the new live scale. */
  onPinch: (scale: number) => void;
  /** A drag or a pinch ended (commit it). */
  onFinish: (kind: "drag" | "pinch") => void;
  /** The busy press on the orb ended: stop Tony (launchToggle). */
  onStop: () => void;
}

export interface BubbleGesture {
  /** A pointer went down on the bubble. True for the first pointer: attach the window listeners. */
  down: (id: number, p: Pt, onOrb: boolean) => boolean;
  move: (id: number, p: Pt) => void;
  /** A pointer lifted (or was cancelled). True once the last one is up: detach the listeners. */
  up: (id: number, cancelled?: boolean) => boolean;
  /** A click reached the bubble. True: swallow it (it ended a drag / pinch, or a stop already ran). */
  click: (detail: number) => boolean;
}

export function createBubbleGesture(h: BubbleGestureHooks): BubbleGesture {
  const pointers = new Map<number, Pt>();
  let start: Pt = { x: 0, y: 0 };
  let origin: Pt = { x: 0, y: 0 };
  let dragging = false;
  let pinch: { dist: number; scale: number } | null = null;
  let suppressClick = false;
  // This press began (or gained a finger) while Tony was busy, on the orb: it is a stop.
  let stopPress = false;

  return {
    down(id, p, onOrb) {
      if (pointers.size === 0) {
        suppressClick = false;
        stopPress = false;
        dragging = false;
        pinch = null;
      }
      pointers.set(id, p);
      const busy = h.isBusy();
      if (busy && onOrb && !dragging && !pinch) stopPress = true;
      if (pointers.size === 2) {
        // While Tony is busy the press is a stop: no pinch may start.
        if (busy) return false;
        const [a, b] = [...pointers.values()];
        pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: h.scale() };
        dragging = false;
        stopPress = false;
        h.onPinchStart();
        return false;
      }
      if (pointers.size > 2) return false;
      start = p;
      origin = h.origin();
      dragging = false;
      return true;
    },
    move(id, p) {
      if (!pointers.has(id)) return;
      pointers.set(id, p);
      if (pinch && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        h.onPinch(pinchScale(pinch.scale, pinch.dist, Math.hypot(a.x - b.x, a.y - b.y)));
        return;
      }
      if (pointers.size !== 1) return;
      const dx = p.x - start.x;
      const dy = p.y - start.y;
      if (!dragging && !isDragNotTap(dx, dy)) return;
      // Never start a drag while Tony is busy, or on a press that began as a stop (however shaky).
      if (!dragging && (stopPress || h.isBusy())) return;
      dragging = true;
      h.onDrag({ x: origin.x + dx, y: origin.y + dy });
    },
    up(id, cancelled = false) {
      if (!pointers.delete(id)) return pointers.size === 0;
      if (pointers.size > 0) return false;
      if (pinch) {
        pinch = null;
        suppressClick = true;
        h.onFinish("pinch");
      } else if (dragging) {
        dragging = false;
        suppressClick = true;
        h.onFinish("drag");
      } else if (stopPress) {
        // The stop runs here, not on the click (which a shaky or two-finger touch never sends).
        // Tony went to rest during the press: there is nothing left to stop, so nothing happens
        // (a press meant as a stop never opens the mic).
        suppressClick = true;
        if (!cancelled && h.isBusy()) h.onStop();
      }
      stopPress = false;
      return true;
    },
    click(detail) {
      // A keyboard (or programmatic) activation has detail 0: never swallowed, whatever came before.
      if (detail === 0) return false;
      if (!suppressClick) return false;
      suppressClick = false;
      return true;
    },
  };
}
