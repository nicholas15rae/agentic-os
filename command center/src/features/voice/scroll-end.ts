/**
 * Scrolling a chat log to its newest message without moving the page (mobile pass 12-01, item 3).
 *
 * `scrollIntoView` scrolls every scrollable ancestor, the window included: on the phone a new turn
 * could jump the whole Agents page so the top of the conversation card slid under the controls
 * bar. Here only one scroll viewport around the log moves. Pure helpers plus one DOM wrapper.
 *
 * A log's own viewport can be marked with `data-log-viewport` (the Agents chat's ScrollZone). The
 * walk never goes past that mark: while the log still fits, nothing scrolls, so the phone's page
 * scroller (LayoutSurface) is never pushed to its bottom by a new turn.
 */

/** What the walk needs from an element (an HTMLElement fits; tests pass plain objects). */
export interface ScrollBox {
  parentElement: ScrollBox | null;
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
}

/** Overflow values a user-scrollable box has. */
const SCROLLS = new Set(["auto", "scroll", "overlay"]);

/**
 * True when `box` is a viewport with something to scroll. `hidden` counts only for a marked log
 * viewport (an idle phone ScrollZone is `overflow: hidden` but code may still scroll it); an
 * unmarked `overflow: hidden` box is a clip (a rounded card), never scrolled. Pure.
 */
export const isScrollViewport = (box: ScrollBox, overflowY: string, marked = false): boolean =>
  (SCROLLS.has(overflowY) || (marked && overflowY === "hidden")) && box.scrollHeight > box.clientHeight + 1;

/** Where the walk ended. `box` null with `bounded` true: the log fits its marked viewport, scroll nothing. */
export interface ViewportHit {
  box: ScrollBox | null;
  /** The marked viewport that bounds this log (scroll it to the very bottom). */
  bounded: boolean;
}

/**
 * The nearest ancestor of `from` (itself included, `stopAt` excluded) that is a scroll viewport.
 * Stops at the first marked log viewport. Pure given `overflowOf` and `isMarked`.
 */
export function findLogViewport(
  from: ScrollBox | null,
  overflowOf: (b: ScrollBox) => string,
  isMarked: (b: ScrollBox) => boolean = () => false,
  stopAt?: ScrollBox | null,
): ViewportHit {
  for (let b = from; b && b !== stopAt; b = b.parentElement) {
    const marked = isMarked(b);
    if (isScrollViewport(b, overflowOf(b), marked)) return { box: b, bounded: marked };
    if (marked) return { box: null, bounded: true };
  }
  return { box: null, bounded: false };
}

/** Kept for callers of the first version: the nearest viewport, or null. Pure. */
export const scrollViewportOf = (from: ScrollBox | null, overflowOf: (b: ScrollBox) => string, stopAt?: ScrollBox | null): ScrollBox | null =>
  findLogViewport(from, overflowOf, () => false, stopAt).box;

/** The scrollTop that brings an element's bottom edge to the viewport's bottom edge (like block: "end"). Pure. */
export const alignEndScrollTop = (scrollTop: number, endBottom: number, boxBottom: number): number => Math.max(0, scrollTop + (endBottom - boxBottom));

/**
 * Show the end of the log by scrolling one viewport only. A marked log viewport goes to its very
 * bottom; an unmarked one (the voice HUD's log, MobileHud's page) moves just enough to show the
 * end, as `scrollIntoView({ block: "end" })` did, but without moving any other box or the window.
 * With no viewport at all it falls back to the old `scrollIntoView`.
 */
export function scrollLogToEnd(end: HTMLElement | null): void {
  const doc = end?.ownerDocument;
  const view = doc?.defaultView;
  if (!end || !doc || !view) return;
  const hit = findLogViewport(
    end as unknown as ScrollBox,
    (b) => view.getComputedStyle(b as unknown as Element).overflowY,
    (b) => (b as unknown as Element).hasAttribute?.("data-log-viewport") ?? false,
    doc.body as unknown as ScrollBox,
  );
  const box = hit.box as unknown as HTMLElement | null;
  if (box) {
    box.scrollTop = hit.bounded ? box.scrollHeight : alignEndScrollTop(box.scrollTop, end.getBoundingClientRect().bottom, box.getBoundingClientRect().bottom);
  } else if (!hit.bounded) {
    // Braces matter: newer Chromium returns a Promise from scrollIntoView.
    end.scrollIntoView({ block: "end" });
  }
}
