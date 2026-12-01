import { describe, expect, it } from "vitest";
import { isScrollViewport, scrollViewportOf, type ScrollBox } from "./scroll-end";

const box = (scrollHeight: number, clientHeight: number, parentElement: ScrollBox | null = null): ScrollBox => ({ parentElement, scrollHeight, clientHeight, scrollTop: 0 });

describe("scroll the chat log, never the page", () => {
  it("a viewport needs an overflow that code can scroll and something to scroll", () => {
    expect(isScrollViewport(box(500, 200), "auto")).toBe(true);
    // An idle phone ScrollZone is overflow: hidden; code can still scroll it.
    expect(isScrollViewport(box(500, 200), "hidden")).toBe(true);
    expect(isScrollViewport(box(500, 200), "visible")).toBe(false);
    expect(isScrollViewport(box(200, 200), "auto")).toBe(false);
    expect(isScrollViewport(box(201, 200), "auto")).toBe(false); // sub-pixel rounding is not overflow
  });

  it("finds the nearest scrolling ancestor, skipping a log that merely has overflow-y-auto", () => {
    const body = box(3000, 800);
    const zone = box(900, 400, body);
    const log = box(860, 860, zone); // Transcript's own div grows with its content
    const end = box(0, 0, log);
    const overflow = new Map<ScrollBox, string>([[zone, "hidden"], [log, "auto"], [end, "visible"], [body, "auto"]]);
    expect(scrollViewportOf(end, (b) => overflow.get(b) ?? "visible", body)).toBe(zone);
  });

  it("stops before <body>: no inner viewport means null (the caller falls back)", () => {
    const body = box(3000, 800);
    const card = box(400, 400, body);
    const end = box(0, 0, card);
    expect(scrollViewportOf(end, (b) => (b === body ? "auto" : "visible"), body)).toBeNull();
    expect(scrollViewportOf(null, () => "auto")).toBeNull();
  });

  it("a log that is its own viewport (the voice HUD's max-height log) is the one that scrolls", () => {
    const log = box(600, 224);
    const end = box(0, 0, log);
    expect(scrollViewportOf(end, (b) => (b === log ? "auto" : "visible"))).toBe(log);
  });
});
