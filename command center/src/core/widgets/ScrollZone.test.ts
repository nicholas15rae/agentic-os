import { describe, expect, it, vi } from "vitest";

// stores/nav reads the hash at load (node test env: no window).
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.location ??= { hash: "" };
  g.window ??= { addEventListener: () => undefined };
});

import { SCROLL_GATE_QUERY, TAP_SLOP_PX, inNestedZone, isSafetyTarget, isTap, nextArmed, zoneStyle } from "./ScrollZone";

/** A minimal element: `closest` walks a parent chain by attribute name. */
type FakeEl = { attrs: Record<string, string>; parent: FakeEl | null; closest: (sel: string) => FakeEl | null };
const el = (attrs: Record<string, string> = {}, parent: FakeEl | null = null): FakeEl => {
  const self: FakeEl = {
    attrs,
    parent,
    closest: (sel: string) => {
      const name = sel.replace(/^\[|\]$/g, "");
      for (let n: FakeEl | null = self; n; n = n.parent) if (name in n.attrs) return n;
      return null;
    },
  };
  return self;
};
const E = (x: FakeEl) => x as unknown as Element;

describe("ScrollZone: arm and disarm", () => {
  it("a tap inside arms it; a second tap keeps it armed", () => {
    expect(nextArmed(false, { type: "tap-inside", safety: false, nested: false })).toBe(true);
    expect(nextArmed(true, { type: "tap-inside", safety: false, nested: false })).toBe(true);
  });

  it("a tap outside, a page scroll, Escape or a section change disarms", () => {
    expect(nextArmed(true, { type: "press-outside", safety: false })).toBe(false);
    expect(nextArmed(true, { type: "page-scroll" })).toBe(false);
    expect(nextArmed(true, { type: "escape" })).toBe(false);
    expect(nextArmed(true, { type: "section-change" })).toBe(false);
  });

  it("a tap on a safety control neither arms nor disarms", () => {
    expect(nextArmed(true, { type: "press-outside", safety: true })).toBe(true);
    expect(nextArmed(false, { type: "tap-inside", safety: true, nested: false })).toBe(false);
    expect(nextArmed(true, { type: "tap-inside", safety: true, nested: false })).toBe(true);
  });

  it("a tap that belongs to a zone nested inside does not arm the outer one", () => {
    expect(nextArmed(false, { type: "tap-inside", safety: false, nested: true })).toBe(false);
  });

  it("finds safety controls and nested zones by attribute", () => {
    const stop = el({ "data-safety": "tony-stop" });
    expect(isSafetyTarget(E(el({}, stop)))).toBe(true);
    expect(isSafetyTarget(E(el()))).toBe(false);
    expect(isSafetyTarget(null)).toBe(false);
    const outer = el({ "data-scroll-zone": "idle" });
    const inner = el({ "data-scroll-zone": "idle" }, outer);
    expect(inNestedZone(E(el({}, inner)), E(outer))).toBe(true);
    expect(inNestedZone(E(el({}, outer)), E(outer))).toBe(false);
  });

  it("a press that moves past the slop is a drag (the page scrolls), not a tap", () => {
    expect(isTap(0, 0)).toBe(true);
    expect(isTap(TAP_SLOP_PX, 0)).toBe(true);
    expect(isTap(8, 8)).toBe(false);
    expect(isTap(0, 40)).toBe(false);
  });

  it("idle zones hand vertical drags to the page; armed ones scroll and contain overscroll; desktop is plain auto", () => {
    expect(zoneStyle(true, false)).toEqual({ overflowY: "hidden", touchAction: "pan-y" });
    expect(zoneStyle(true, true)).toEqual({ overflowY: "auto", overscrollBehavior: "contain", touchAction: "pan-y" });
    expect(zoneStyle(false, true)).toEqual({ overflowY: "auto" });
    expect(zoneStyle(false, false)).toEqual({ overflowY: "auto" });
  });

  it("gates on touch screens and narrow windows", () => {
    expect(SCROLL_GATE_QUERY).toContain("(pointer: coarse)");
    expect(SCROLL_GATE_QUERY).toContain("(max-width: 767px)");
  });
});
