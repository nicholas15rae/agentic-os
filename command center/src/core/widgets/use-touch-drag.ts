import { useEffect, useMemo } from "react";
import { flushSync } from "react-dom";
import { frameLoop, motionLevel, type FrameLoop } from "@/lib/motion";
import { isLockedWidget } from "./registry";
import { neighbourPage } from "./subpages";
import type { LayoutStore } from "./layout-store";
import {
  IDLE,
  RELEASE_CLICK_MS,
  autoScrollSpeed,
  dragStep,
  isReleaseClick,
  liftOffset,
  moveId,
  nextDeadline,
  previewShifts,
  sameOrder,
  targetIndex,
  visibleBottom,
  type Box,
  type DragCtx,
  type DragEvent,
  type DragState,
  type ReleaseClick,
  type SlotKind,
} from "./touch-drag";

/**
 * Mobile pass item 2: the DOM side of the touch drag (the rules live in touch-drag.ts, pure and
 * tested). One controller per surface, owned by WidgetGrid, so a drag survives the page turning
 * under it: the board is not remounted while a widget is lifted, and the lifted widget's own node
 * (the touch's target) stays in the document the whole time.
 *
 * Everything per frame is imperative (style.transform on the cells, one drop-slot element), so the
 * widget follows the finger 1:1 without a React render per move. The store changes only on a page
 * turn (the widget goes with it) and on the drop (the phone column's order on this device).
 */

/** Presses that belong to a control (as WidgetGrid's HOLD_IGNORE, minus the safety panel itself). */
const CONTROLS = "button,a,input,textarea,select,label,[role=slider],[role=button],[role=switch],[contenteditable],[data-no-hold]";
/** Outside Edit layout a safety panel never starts a hold (its stop / kill controls stay one-tap). */
const SAFETY = "[data-safety]";

export interface TouchDrag {
  /** The board on screen (PageBoard's root) and whether it is the phone column. */
  setBoard: (el: HTMLElement | null, compact: boolean) => void;
  /** PageBoard's onPointerDown. */
  onPointerDown: (e: React.PointerEvent) => void;
  /** A widget is lifted right now (the board must not remount). */
  lifted: () => boolean;
  /** After a render while lifted (edit toolbars appeared, a page turned): put everything back under the finger. */
  relayout: () => void;
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const vibrate = (p: number | number[]) => {
  try {
    navigator.vibrate?.(p);
  } catch {
    /* not allowed here */
  }
};
const boxOf = (el: HTMLElement): Box => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });

export function createTouchDrag(store: LayoutStore): TouchDrag {
  let st: DragState = IDLE;
  let board: HTMLElement | null = null;
  let compact = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pointerId: number | null = null;
  /** Where the current finger pressed (a hold's release click lands there or where it lets go). */
  let pressAt: { x: number; y: number } | null = null;
  /** The click a hold / drag release may still send (swallowed); null: none pending. */
  let suppress: ReleaseClick | null = null;
  const holdClick = () => {
    if (pressAt && !suppress) suppress = { until: Infinity, at: [pressAt] };
  };
  let loop: FrameLoop | null = null;
  let scroller: HTMLElement | null = null;
  /** The lifted widget: where the finger holds it (board px from its corner), the finger, the last drop target. */
  let lift: { id: string; grab: { x: number; y: number }; finger: { x: number; y: number }; to: number; el: HTMLElement | null } | null = null;

  const ctx = (): DragCtx => {
    const s = store.getState();
    const i = s.pages.findIndex((p) => p.id === s.activePage);
    const item = lift ? s.pages.flatMap((p) => p.items).find((x) => x.instanceId === lift!.id) : undefined;
    return { width: window.innerWidth, hasPrev: i > 0, hasNext: i >= 0 && i < s.pages.length - 1, canLeavePage: !item || !isLockedWidget(item.widgetId) };
  };

  const toBoard = (p: { x: number; y: number }) => {
    const r = board!.getBoundingClientRect();
    return { x: p.x - r.left - board!.clientLeft, y: p.y - r.top - board!.clientTop };
  };

  const cellOf = (id: string): HTMLElement | null => (board ? board.querySelector<HTMLElement>(`[data-widget="${CSS.escape(id)}"]`) : null);
  /** The lifted cell's group (the column, or the icon tiles), in shown order. */
  const groupOf = (el: HTMLElement): { kind: SlotKind; cells: HTMLElement[] } => {
    const parent = el.parentElement!;
    const kind: SlotKind = parent.dataset.slots === "grid" ? "grid" : "column";
    const cells = [...parent.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.hasAttribute("data-widget"));
    return { kind, cells };
  };

  const slotEl = () => board?.querySelector<HTMLElement>("[data-drop-slot]") ?? null;

  /** Lifted widget under the finger, the others making room, the drop slot shown. */
  const apply = () => {
    if (!lift || !board) return;
    const el = cellOf(lift.id);
    if (!el) return;
    if (lift.el && lift.el !== el) lift.el.style.transform = "";
    lift.el = el;
    el.setAttribute("data-lifted", "");
    const { kind, cells } = groupOf(el);
    const slots = cells.map(boxOf);
    const from = cells.indexOf(el);
    const f = toBoard(lift.finger);
    const to = targetIndex(kind, slots, from, f);
    const gap = parseFloat(getComputedStyle(el.parentElement!).rowGap) || 12;
    const { shifts, slot } = previewShifts(kind, slots, from, to, gap);
    cells.forEach((c, i) => {
      if (i === from) return;
      const s = shifts[i];
      c.style.transform = s.dx || s.dy ? `translate3d(${s.dx}px, ${s.dy}px, 0)` : "";
    });
    const off = liftOffset(f, lift.grab, slots[from]);
    el.style.transform = `translate3d(${off.dx}px, ${off.dy}px, 0) scale(var(--lift-scale, 1.03))`;
    lift.to = to;
    const ph = slotEl();
    if (ph && slot) {
      ph.hidden = false;
      Object.assign(ph.style, { left: `${slot.x}px`, top: `${slot.y}px`, width: `${slot.w}px`, height: `${slot.h}px` });
    }
  };

  /** Everything back to rest (no transforms, no lifted mark, no slot). */
  const clearVisuals = () => {
    if (!board) return;
    board.removeAttribute("data-dragging");
    board.querySelectorAll<HTMLElement>("[data-widget]").forEach((c) => {
      c.style.transform = "";
      c.removeAttribute("data-lifted");
    });
    const ph = slotEl();
    if (ph) ph.hidden = true;
  };

  const scrollStep = (frames = 1) => {
    if (!lift || !scroller) return false;
    const r = scroller.getBoundingClientRect();
    // The phone column scrolls under the fixed bottom bar: auto-scroll starts above it, where you can see.
    const bar = document.querySelector<HTMLElement>("[data-bottom-bar]")?.getBoundingClientRect();
    const v = autoScrollSpeed(lift.finger.y, r.top, visibleBottom(r.bottom, bar && bar.height > 0 ? bar.top : null));
    if (!v) return false;
    const before = scroller.scrollTop;
    scroller.scrollTop += v * frames;
    if (scroller.scrollTop === before) return false;
    apply();
    return true;
  };

  const findScroller = (el: HTMLElement | null): HTMLElement | null => {
    for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
      const oy = getComputedStyle(n).overflowY;
      if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return null;
  };

  const drop = () => {
    const l = lift;
    lift = null;
    loop?.stop();
    loop = null;
    if (!l || !board || l.to < 0) return clearVisuals();
    const el = cellOf(l.id);
    if (!el) return clearVisuals();
    const before = el.getBoundingClientRect();
    // The page's new phone order: every group in shown order, the lifted one's group rearranged.
    const ids: string[] = [];
    const shown: string[] = [];
    const groups = [board, ...board.querySelectorAll<HTMLElement>("[data-slots]")].filter((g, i, a) => a.indexOf(g) === i);
    for (const g of groups) {
      const cells = [...g.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.hasAttribute("data-widget"));
      const gi = cells.map((c) => c.getAttribute("data-widget")!);
      shown.push(...gi);
      ids.push(...(cells.includes(el) ? moveId(gi, l.id, l.to) : gi));
    }
    clearVisuals();
    // Dropped back where it was: nothing to save (a page never arranged keeps its default order).
    const s = store.getState();
    if (!sameOrder(shown, ids)) flushSync(() => s.setColumnOrder(s.activePage, ids));
    // Settle into the slot from where the finger let go, scale included (skipped under reduced motion).
    const after = el.getBoundingClientRect();
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduced && motionLevel() !== "off" && typeof el.animate === "function" && after.width > 0) {
      const dx = before.left + before.width / 2 - (after.left + after.width / 2);
      const dy = before.top + before.height / 2 - (after.top + after.height / 2);
      const k = before.width / after.width || 1;
      el.animate([{ transform: `translate3d(${dx}px, ${dy}px, 0) scale(${k})` }, { transform: "none" }], { duration: 200, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
    }
  };

  const run = (effects: ReturnType<typeof dragStep>["effects"]) => {
    for (const fx of effects) {
      switch (fx.type) {
        case "edit":
          store.getState().setEditing(true);
          window.getSelection?.()?.removeAllRanges();
          vibrate(12);
          holdClick(); // the release of this hold is never a tap
          break;
        case "lift": {
          const el = cellOf(fx.id);
          if (!el || !board) {
            st = IDLE;
            break;
          }
          // A running tap animation would hold the widget's transform: the finger owns it now.
          el.getAnimations?.().forEach((a) => a.cancel());
          const f = toBoard(fx);
          const rest = boxOf(el);
          lift = { id: fx.id, grab: { x: f.x - rest.x, y: f.y - rest.y }, finger: { x: fx.x, y: fx.y }, to: -1, el };
          holdClick();
          window.getSelection?.()?.removeAllRanges();
          board.setAttribute("data-dragging", "");
          scroller = findScroller(board);
          loop = frameLoop((_ts, n) => scrollStep(n), (l) => (l === "full" ? 60 : 30));
          vibrate(8);
          apply();
          break;
        }
        case "move":
          if (lift) {
            lift.finger = { x: fx.x, y: fx.y };
            apply();
            if (motionLevel() === "off") scrollStep();
            else loop?.kick();
          }
          break;
        case "page": {
          if (!lift) break;
          const s = store.getState();
          const target = neighbourPage(s.pages, s.activePage, fx.dir);
          if (target && s.carryToPage(lift.id, target)) vibrate(10);
          else vibrate([15, 40, 15]);
          break;
        }
        case "drop":
          drop();
          break;
        case "release":
          break;
      }
    }
  };

  const dispatch = (e: DragEvent) => {
    const r = dragStep(st, e, ctx());
    st = r.state;
    run(r.effects);
    clearTimeout(timer);
    const d = nextDeadline(st);
    if (d !== null) timer = setTimeout(() => dispatch({ type: "tick", t: now() }), Math.max(0, d - now()));
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerId === pointerId) dispatch({ type: "move", x: e.clientX, y: e.clientY, t: now() });
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    dispatch({ type: e.type === "pointercancel" ? "cancel" : "up", t: now() });
    end({ x: e.clientX, y: e.clientY });
  };
  // The release of a hold or a drag is never a tap on whatever is under the finger now (the
  // GENERATE box the edit tray put there, a widget's own button). Only that click, near where the
  // finger pressed or let go: any other tap (Tony's stop, the bottom bar) always goes through.
  const onClick = (e: MouseEvent) => {
    if (!suppress) return;
    const t = now();
    if (!isReleaseClick(suppress, { x: e.clientX, y: e.clientY, t })) {
      if (t > suppress.until) suppress = null;
      return;
    }
    suppress = null;
    e.preventDefault();
    e.stopPropagation();
  };
  // No native scroll under a lifted widget (the board's listener is non-passive from the start, so
  // the browser waits for it before scrolling).
  const onTouchMove = (e: TouchEvent) => {
    if (st.phase === "lifted" && e.cancelable) e.preventDefault();
  };
  // Android's long-press menu / text selection never opens over a held widget or while arranging.
  const onContextMenu = (e: Event) => {
    // A field keeps its own long-press menu (paste) unless a widget is held.
    const field = (e.target as Element | null)?.closest?.("input,textarea,[contenteditable]");
    if (st.phase === "lifted" || (!field && (st.phase !== "idle" || (compact && store.getState().editing)))) e.preventDefault();
  };

  const listening = { on: false };
  /** The finger is up (or the touch was cancelled): stop listening until the next press. */
  const end = (release?: { x: number; y: number }) => {
    if (listening.on) {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      listening.on = false;
    }
    pointerId = null;
    board?.removeAttribute("data-touch-hold");
    pressAt = null;
    // A suppressed release clicks right after pointerup; give it a moment, then taps work again.
    if (suppress && suppress.until === Infinity) suppress = { until: now() + RELEASE_CLICK_MS, at: release ? [...suppress.at, release] : suppress.at };
  };

  return {
    setBoard(el, isCompact) {
      if (board === el) {
        compact = isCompact;
        return;
      }
      if (!el) {
        // The board went away (the grid unmounted, or the screen turned mid-drag): drop everything.
        clearTimeout(timer);
        loop?.stop();
        loop = null;
        lift = null;
        st = IDLE;
        end();
      }
      board?.removeEventListener("touchmove", onTouchMove);
      board?.removeEventListener("contextmenu", onContextMenu);
      board = el;
      compact = isCompact;
      if (el) {
        el.addEventListener("touchmove", onTouchMove, { passive: false });
        el.addEventListener("contextmenu", onContextMenu);
        window.addEventListener("click", onClick, true);
      } else window.removeEventListener("click", onClick, true);
    },
    onPointerDown(e) {
      if (e.pointerType === "mouse" || !e.isPrimary || !board || st.phase === "lifted") return;
      const t = e.target as HTMLElement | null;
      if (!t || !board.contains(t)) return;
      const editing = store.getState().editing;
      const cell = t.closest<HTMLElement>("[data-widget]");
      const handle = !!t.closest("[data-drag-handle]");
      const control = t.closest(CONTROLS);
      // A control's press is that control's (an icon tile's own button is the tile: it may be held).
      if (control && !handle && !control.hasAttribute("data-hold-ok")) return;
      if (!editing && t.closest(SAFETY)) return;
      // Desktop / tablet board: a hold only turns Edit layout on (moving is the grip, as before).
      if (!compact && editing) return;
      const id = compact && cell && board.contains(cell) ? cell.getAttribute("data-widget") : null;
      pointerId = e.pointerId;
      pressAt = { x: e.clientX, y: e.clientY };
      suppress = null;
      if (!listening.on) {
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        listening.on = true;
      }
      board.setAttribute("data-touch-hold", "");
      dispatch({ type: "down", x: e.clientX, y: e.clientY, t: now(), id, editing, handle });
    },
    lifted: () => st.phase === "lifted",
    relayout: () => {
      if (st.phase === "lifted") apply();
    },
  };
}

/** One controller per surface store, for the life of the grid. */
export function useTouchDrag(store: LayoutStore): TouchDrag {
  const ctl = useMemo(() => createTouchDrag(store), [store]);
  useEffect(() => () => ctl.setBoard(null, false), [ctl]);
  return ctl;
}
