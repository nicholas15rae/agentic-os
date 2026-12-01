import { describe, expect, it } from "vitest";
import { classifySwipe, stepPage, swipeAllowedFrom } from "./page-swipe";

const at = (x: number, y = 400, t = 0) => ({ x, y, t });

describe("phone page swipes", () => {
  it("left = next page, right = previous", () => {
    expect(classifySwipe(at(300), at(150, 410, 200), 375)).toBe("next");
    expect(classifySwipe(at(100), at(260, 390, 200), 375)).toBe("prev");
  });

  it("ignores short, slow or mostly vertical moves (scrolling)", () => {
    expect(classifySwipe(at(200), at(160, 400, 100), 375)).toBeNull();
    expect(classifySwipe(at(300), at(100, 400, 900), 375)).toBeNull();
    expect(classifySwipe(at(300), at(200, 600, 200), 375)).toBeNull();
  });

  it("a swipe in from the right edge opens the page list", () => {
    expect(classifySwipe(at(370), at(250, 400, 150), 375)).toBe("edge");
  });

  it("a touch on Tony's bubble (or inside it) is never a page swipe", () => {
    const el = (attrs: Record<string, string>, parent: Element | null = null) =>
      ({ tagName: "DIV", isContentEditable: false, parentElement: parent, hasAttribute: (a: string) => a in attrs, getAttribute: (a: string) => attrs[a] ?? null }) as unknown as Element;
    const bubble = el({ "data-voice-bubble": "" });
    expect(swipeAllowedFrom(bubble)).toBe(false);
    expect(swipeAllowedFrom(el({}, bubble))).toBe(false);
    expect(swipeAllowedFrom(el({}))).toBe(true);
  });

  it("steps without wrapping", () => {
    const pages = [{ id: "a" }, { id: "b" }];
    expect(stepPage(pages, "a", "next")?.id).toBe("b");
    expect(stepPage(pages, "b", "next")).toBeNull();
    expect(stepPage(pages, "a", "prev")).toBeNull();
  });
});
