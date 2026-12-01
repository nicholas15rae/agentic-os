// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createBubbleGesture, type BubbleGestureHooks } from "./bubble-gesture";

let busy = false;
let hooks: { [K in keyof BubbleGestureHooks]: ReturnType<typeof vi.fn> };
const make = () => {
  hooks = {
    isBusy: vi.fn(() => busy),
    origin: vi.fn(() => ({ x: 100, y: 500 })),
    scale: vi.fn(() => 1),
    onDrag: vi.fn(),
    onPinchStart: vi.fn(),
    onPinch: vi.fn(),
    onFinish: vi.fn(),
    onStop: vi.fn(),
  };
  return createBubbleGesture(hooks as unknown as BubbleGestureHooks);
};

beforeEach(() => {
  busy = false;
});

describe("a busy press on the orb is a stop on pointerup (no click needed)", () => {
  it("speaking: down, a 30 px wander, up with no click stops Tony once", () => {
    busy = true;
    const g = make();
    expect(g.down(1, { x: 10, y: 10 }, true)).toBe(true);
    g.move(1, { x: 40, y: 10 });
    expect(g.up(1)).toBe(true);
    expect(hooks.onStop).toHaveBeenCalledTimes(1);
    expect(hooks.onDrag).not.toHaveBeenCalled();
    expect(hooks.onFinish).not.toHaveBeenCalled();
  });

  it("a click that does arrive after the stop is swallowed (counted once)", () => {
    busy = true;
    const g = make();
    g.down(1, { x: 10, y: 10 }, true);
    g.up(1);
    expect(g.click(1)).toBe(true);
    expect(g.click(1)).toBe(false);
    expect(hooks.onStop).toHaveBeenCalledTimes(1);
  });

  it("a two-finger press while busy stops Tony once and never pinches", () => {
    busy = true;
    const g = make();
    expect(g.down(1, { x: 10, y: 10 }, true)).toBe(true);
    expect(g.down(2, { x: 60, y: 10 }, true)).toBe(false);
    g.move(2, { x: 120, y: 10 });
    expect(g.up(2)).toBe(false);
    expect(hooks.onStop).not.toHaveBeenCalled();
    expect(g.up(1)).toBe(true);
    expect(hooks.onStop).toHaveBeenCalledTimes(1);
    expect(hooks.onPinchStart).not.toHaveBeenCalled();
    expect(hooks.onPinch).not.toHaveBeenCalled();
  });

  it("a press off the orb (the panel chevron, the close X) never stops Tony", () => {
    busy = true;
    const g = make();
    g.down(1, { x: 10, y: 10 }, false);
    g.up(1);
    expect(hooks.onStop).not.toHaveBeenCalled();
    expect(g.click(1)).toBe(false);
  });

  it("Tony went to rest during the press: nothing happens (the mic never opens), the click is swallowed", () => {
    busy = true;
    const g = make();
    g.down(1, { x: 10, y: 10 }, true);
    busy = false;
    g.move(1, { x: 40, y: 10 });
    g.up(1);
    expect(hooks.onStop).not.toHaveBeenCalled();
    expect(hooks.onDrag).not.toHaveBeenCalled();
    expect(g.click(1)).toBe(true);
  });

  it("a cancelled pointer runs no stop", () => {
    busy = true;
    const g = make();
    g.down(1, { x: 10, y: 10 }, true);
    g.up(1, true);
    expect(hooks.onStop).not.toHaveBeenCalled();
  });
});

describe("at rest the bubble moves and sizes", () => {
  it("a drag past the slop moves it and swallows the click that ends it", () => {
    const g = make();
    g.down(1, { x: 10, y: 10 }, true);
    g.move(1, { x: 13, y: 10 });
    expect(hooks.onDrag).not.toHaveBeenCalled();
    g.move(1, { x: 40, y: 30 });
    expect(hooks.onDrag).toHaveBeenLastCalledWith({ x: 130, y: 520 });
    g.up(1);
    expect(hooks.onFinish).toHaveBeenCalledWith("drag");
    expect(hooks.onStop).not.toHaveBeenCalled();
    expect(g.click(1)).toBe(true);
  });

  it("a quick tap at rest is left to the orb's click (talk)", () => {
    const g = make();
    g.down(1, { x: 10, y: 10 }, true);
    g.up(1);
    expect(hooks.onStop).not.toHaveBeenCalled();
    expect(g.click(1)).toBe(false);
  });

  it("two fingers at rest pinch", () => {
    const g = make();
    g.down(1, { x: 0, y: 0 }, true);
    g.down(2, { x: 100, y: 0 }, true);
    expect(hooks.onPinchStart).toHaveBeenCalled();
    g.move(2, { x: 110, y: 0 });
    expect(hooks.onPinch).toHaveBeenLastCalledWith(1.1);
    g.up(1);
    g.up(2);
    expect(hooks.onFinish).toHaveBeenCalledWith("pinch");
    expect(g.click(1)).toBe(true);
  });

  it("a drag that ends with no click never swallows the next keyboard activation", () => {
    const g = make();
    g.down(1, { x: 10, y: 10 }, true);
    g.move(1, { x: 60, y: 10 });
    g.up(1);
    // No pointer click arrived (touch slop / released off the orb). Enter / Space: detail 0.
    expect(g.click(0)).toBe(false);
  });

  it("a stop that ran on pointerup never swallows a keyboard stop", () => {
    busy = true;
    const g = make();
    g.down(1, { x: 10, y: 10 }, true);
    g.up(1);
    expect(g.click(0)).toBe(false);
  });
});
