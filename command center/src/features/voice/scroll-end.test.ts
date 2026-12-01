import { describe, expect, it } from "vitest";
import { alignEndScrollTop, findLogViewport, isScrollViewport, scrollViewportOf, type ScrollBox } from "./scroll-end";

const box = (scrollHeight: number, clientHeight: number, parentElement: ScrollBox | null = null): ScrollBox => ({ parentElement, scrollHeight, clientHeight, scrollTop: 0 });

describe("scroll the chat log, never the page", () => {
  it("a viewport needs an overflow that scrolls and something to scroll", () => {
    expect(isScrollViewport(box(500, 200), "auto")).toBe(true);
    // An idle phone ScrollZone is overflow: hidden; a marked log viewport may still be scrolled by code.
    expect(isScrollViewport(box(500, 200), "hidden", true)).toBe(true);
    // An unmarked overflow: hidden box is a clip (the rounded chat card), never scrolled.
    expect(isScrollViewport(box(500, 200), "hidden")).toBe(false);
    expect(isScrollViewport(box(500, 200), "visible")).toBe(false);
    expect(isScrollViewport(box(200, 200), "auto")).toBe(false);
    expect(isScrollViewport(box(201, 200), "auto")).toBe(false); // sub-pixel rounding is not overflow
  });

  it("finds the marked zone, skipping a log that merely has overflow-y-auto and the clipping card", () => {
    const body = box(3000, 800);
    const page = box(2400, 700, body); // LayoutSurface: the phone's page scroller
    const card = box(500, 400, page); // glass-chat, overflow-hidden
    const zone = box(900, 400, card);
    const log = box(860, 860, zone); // Transcript's own div grows with its content
    const end = box(0, 0, log);
    const overflow = new Map<ScrollBox, string>([[page, "auto"], [card, "hidden"], [zone, "hidden"], [log, "auto"], [end, "visible"], [body, "auto"]]);
    const hit = findLogViewport(end, (b) => overflow.get(b) ?? "visible", (b) => b === zone, body);
    expect(hit).toEqual({ box: zone, bounded: true });
  });

  it("a log that still fits its marked zone scrolls nothing: the page scroller is never pushed to its bottom", () => {
    const body = box(3000, 800);
    const page = box(2400, 700, body);
    const zone = box(300, 400, page); // fits
    const log = box(280, 280, zone);
    const end = box(0, 0, log);
    const overflow = new Map<ScrollBox, string>([[page, "auto"], [zone, "auto"], [log, "auto"]]);
    expect(findLogViewport(end, (b) => overflow.get(b) ?? "visible", (b) => b === zone, body)).toEqual({ box: null, bounded: true });
  });

  it("stops before <body>: no inner viewport means null (the caller falls back)", () => {
    const body = box(3000, 800);
    const card = box(400, 400, body);
    const end = box(0, 0, card);
    expect(scrollViewportOf(end, (b) => (b === body ? "auto" : "visible"), body)).toBeNull();
    expect(scrollViewportOf(null, () => "auto")).toBeNull();
    expect(findLogViewport(end, (b) => (b === body ? "auto" : "visible"), () => false, body)).toEqual({ box: null, bounded: false });
  });

  it("a log that is its own viewport (the voice HUD's max-height log) is the one that scrolls", () => {
    const log = box(600, 224);
    const end = box(0, 0, log);
    expect(scrollViewportOf(end, (b) => (b === log ? "auto" : "visible"))).toBe(log);
  });

  it("an unmarked viewport moves only enough to show the end, like block: end", () => {
    expect(alignEndScrollTop(100, 900, 700)).toBe(300);
    expect(alignEndScrollTop(100, 650, 700)).toBe(50);
    expect(alignEndScrollTop(10, 0, 700)).toBe(0);
  });
});
