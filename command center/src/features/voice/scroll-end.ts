/**
 * Scrolling a chat log to its newest message without moving the page (mobile pass 12-01, item 3).
 *
 * `scrollIntoView` scrolls every scrollable ancestor, the window included: on the phone a new turn
 * could jump the whole Agents page so the top of the conversation card slid under the controls
 * bar. Here only the nearest scroll viewport around the log moves. Pure helpers plus one DOM wrapper.
 */

/** What the walk needs from an element (an HTMLElement fits; tests pass plain objects). */
export interface ScrollBox {
  parentElement: ScrollBox | null;
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
}

/** Overflow values a log can be scrolled in by code (an idle phone ScrollZone is `hidden`). */
const SCROLLS = new Set(["auto", "scroll", "hidden", "overlay"]);

/** True when `box` is a viewport with something to scroll. Pure. */
export const isScrollViewport = (box: ScrollBox, overflowY: string): boolean => SCROLLS.has(overflowY) && box.scrollHeight > box.clientHeight + 1;

/** The nearest ancestor of `from` (itself included, `stopAt` excluded) that is a scroll viewport, or null. Pure given `overflowOf`. */
export function scrollViewportOf(from: ScrollBox | null, overflowOf: (b: ScrollBox) => string, stopAt?: ScrollBox | null): ScrollBox | null {
  for (let b = from; b && b !== stopAt; b = b.parentElement) if (isScrollViewport(b, overflowOf(b))) return b;
  return null;
}

/**
 * Show the end of the log: scroll its own viewport to the bottom. Stops at <body>, so the page
 * itself never jumps; with no inner viewport (the log is the page) it falls back to the old
 * `scrollIntoView`.
 */
export function scrollLogToEnd(end: HTMLElement | null): void {
  const doc = end?.ownerDocument;
  const view = doc?.defaultView;
  if (!end || !doc || !view) return;
  const box = scrollViewportOf(end as unknown as ScrollBox, (b) => view.getComputedStyle(b as unknown as Element).overflowY, doc.body as unknown as ScrollBox);
  if (box) {
    box.scrollTop = box.scrollHeight;
  } else {
    // Braces matter: newer Chromium returns a Promise from scrollIntoView.
    end.scrollIntoView({ block: "end" });
  }
}
