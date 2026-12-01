import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BUBBLE_MAX_SCALE,
  BUBBLE_MIN_SCALE,
  DEFAULT_BUBBLE,
  EDGE_MARGIN,
  MIN_TARGET,
  bubbleBox,
  bubbleStorageKey,
  bubbleToPx,
  bubbleUnmounted,
  canCloseBubble,
  canMoveBubble,
  captionPlacement,
  clampBubble,
  clampScale,
  isDragNotTap,
  isSwipeOff,
  measuredBottomGap,
  orbSize,
  pinchScale,
  pxToBubble,
  sanitizeBubble,
  snapToEdge,
} from "./bubble";
import type { VoiceState } from "./voice-store";

const VP = { w: 375, h: 812 };
const SAFE = { top: 24, right: 0, bottom: 16, left: 0 };

describe("clampBubble: wholly on screen inside the safe area", () => {
  it("pulls an off-screen spot back in", () => {
    expect(clampBubble({ x: -50, y: -50 }, 64, VP, SAFE)).toEqual({ x: 0, y: 24 });
    expect(clampBubble({ x: 999, y: 999 }, 64, VP, SAFE)).toEqual({ x: 375 - 64, y: 812 - 16 - 64 });
  });

  it("an off-screen rehydrate (a bigger screen's spot) comes back on this screen", () => {
    const stored = sanitizeBubble({ x: 1.4, y: -3, side: "right", scale: 1 });
    const p = bubbleToPx(stored, 64, VP, SAFE, 72);
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x + 64).toBeLessThanOrEqual(VP.w);
    expect(p.y).toBeGreaterThanOrEqual(SAFE.top);
    expect(p.y + 64).toBeLessThanOrEqual(VP.h - SAFE.bottom);
  });

  it("NaN / garbage coordinates fall back on screen", () => {
    const p = clampBubble({ x: Number.NaN, y: Number.POSITIVE_INFINITY }, 64, VP, SAFE);
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  });

  it("a viewport smaller than the bubble pins it to the safe top-left", () => {
    expect(clampBubble({ x: 10, y: 10 }, 64, { w: 40, h: 40 })).toEqual({ x: 0, y: 0 });
  });
});

describe("snapToEdge", () => {
  it("snaps to the nearer side edge", () => {
    expect(snapToEdge({ x: 40, y: 400 }, 64, VP, SAFE)).toEqual({ x: EDGE_MARGIN, y: 400, side: "left" });
    expect(snapToEdge({ x: 300, y: 400 }, 64, VP, SAFE)).toEqual({ x: 375 - EDGE_MARGIN - 64, y: 400, side: "right" });
  });

  it("moves off a safety control on that edge to the nearest free height", () => {
    const killSwitch = { x: 0, y: 380, w: 120, h: 60 };
    const s = snapToEdge({ x: 20, y: 400 }, 64, VP, SAFE, [killSwitch]);
    expect(s.side).toBe("left");
    const grown = { y0: killSwitch.y - 8, y1: killSwitch.y + killSwitch.h + 8 };
    expect(s.y + 64 <= grown.y0 || s.y >= grown.y1).toBe(true);
  });

  it("tries the other edge when the near edge is fully covered (nav down the left side)", () => {
    const rail = { x: 0, y: 0, w: 100, h: 812 };
    expect(snapToEdge({ x: 20, y: 400 }, 64, VP, SAFE, [rail]).side).toBe("right");
  });

  it("stays inside the top bar / bottom nav margins", () => {
    const s = snapToEdge({ x: 20, y: 5000 }, 64, VP, SAFE);
    expect(s.y).toBe(812 - 16 - EDGE_MARGIN - 64);
  });
});

describe("pinch and size", () => {
  it("pinch scale stays within 0.6 – 1.25", () => {
    expect(pinchScale(1, 100, 1000)).toBe(BUBBLE_MAX_SCALE);
    expect(pinchScale(1, 100, 1)).toBe(BUBBLE_MIN_SCALE);
    expect(pinchScale(1, 100, 110)).toBeCloseTo(1.1);
    expect(pinchScale(0.9, 0, 50)).toBe(0.9);
  });

  it("the smallest pinch still leaves a 44 px stop target", () => {
    expect(orbSize(BUBBLE_MIN_SCALE)).toBeLessThan(MIN_TARGET);
    expect(bubbleBox(BUBBLE_MIN_SCALE)).toBe(MIN_TARGET);
    expect(bubbleBox(0.01)).toBe(MIN_TARGET);
    expect(bubbleBox(BUBBLE_MAX_SCALE)).toBe(80);
  });

  it("the smallest pinch, rehydrated off screen, is clamped with its 44 px box", () => {
    const p = clampBubble({ x: 999, y: -10 }, bubbleBox(BUBBLE_MIN_SCALE), VP, SAFE);
    expect(p).toEqual({ x: 375 - 44, y: 24 });
  });

  it("clampScale repairs garbage", () => {
    expect(clampScale("big")).toBe(1);
    expect(clampScale(9)).toBe(BUBBLE_MAX_SCALE);
  });
});

describe("tap vs drag, close and unmount", () => {
  it("8 px is a drag, less is a tap", () => {
    expect(isDragNotTap(3, 4)).toBe(false);
    expect(isDragNotTap(8, 0)).toBe(true);
    expect(isDragNotTap(6, 6)).toBe(true);
  });

  it("closing is refused while Tony listens, transcribes, thinks, waits on a card, speaks or holds", () => {
    const busy: VoiceState[] = ["listening", "transcribing", "thinking", "confirming", "speaking", "holding"];
    for (const s of busy) expect(canCloseBubble(s)).toBe(false);
    expect(canCloseBubble("idle")).toBe(true);
    expect(canCloseBubble("error")).toBe(true);
  });

  it("the default spot's bottom gap is measured from the bar under the centre column", () => {
    const safe = { top: 0, right: 0, bottom: 0, left: 0 };
    const nav = { x: 0, y: VP.h - 60, w: VP.w, h: 60 };
    expect(measuredBottomGap([nav], 64, VP, safe, 72)).toBe(60 + EDGE_MARGIN);
    // The higher of two bottom bars wins; the top bar and side-only bars are ignored.
    const dock = { x: 100, y: VP.h - 90, w: 175, h: 90 };
    const top = { x: 0, y: 0, w: VP.w, h: 56 };
    const side = { x: 0, y: VP.h - 200, w: 40, h: 200 };
    expect(measuredBottomGap([nav, dock, top, side], 64, VP, safe, 72)).toBe(90 + EDGE_MARGIN);
    // Nothing measured: the fallback.
    expect(measuredBottomGap([top, side], 64, VP, safe, 72)).toBe(72);
    expect(measuredBottomGap([], 64, VP, safe, -1)).toBe(-1);
    // The safe-area inset is already below the bar: not counted twice.
    expect(measuredBottomGap([{ x: 0, y: VP.h - 94, w: VP.w, h: 94 }], 64, VP, { ...safe, bottom: 34 }, 72)).toBe(60 + EDGE_MARGIN);
  });

  it("a page's own header, tab row or card scrolled low never counts as the bottom bar", () => {
    const safe = { top: 0, right: 0, bottom: 0, left: 0 };
    const nav = { x: 0, y: VP.h - 60, w: VP.w, h: 60 };
    const widgetHeader = { x: 16, y: Math.round(VP.h * 0.7), w: VP.w - 32, h: 40 };
    expect(measuredBottomGap([widgetHeader, nav], 64, VP, safe, 72)).toBe(60 + EDGE_MARGIN);
    // Alone, it falls back instead of lifting the bubble to 30% of the screen.
    expect(measuredBottomGap([widgetHeader], 64, VP, safe, 72)).toBe(72);
    // A bar ending inside the safe-area inset still counts.
    expect(measuredBottomGap([{ x: 0, y: VP.h - 94, w: VP.w, h: 60 }], 64, VP, { ...safe, bottom: 34 }, 72)).toBe(60 + EDGE_MARGIN);
  });

  it("a drag or pinch may start only while Tony rests (a busy press is always a stop)", () => {
    const busy: VoiceState[] = ["listening", "transcribing", "thinking", "confirming", "speaking", "holding"];
    for (const s of busy) expect(canMoveBubble(s)).toBe(false);
    expect(canMoveBubble("idle")).toBe(true);
    expect(canMoveBubble("error")).toBe(true);
  });

  it("a closed bubble is unmounted only while the status pill is mounted", () => {
    expect(bubbleUnmounted(true, true)).toBe(true);
    expect(bubbleUnmounted(true, false)).toBe(false);
    expect(bubbleUnmounted(false, true)).toBe(false);
  });

  it("dragging the bubble's centre to a side edge (about half off) is a close", () => {
    expect(isSwipeOff({ x: -32, y: 300 }, 64, VP)).toBe(true); // centre at 0: a finger at the edge
    expect(isSwipeOff({ x: -40, y: 300 }, 64, VP)).toBe(true);
    expect(isSwipeOff({ x: 343, y: 300 }, 64, VP)).toBe(true); // centre at 375
    expect(isSwipeOff({ x: 320, y: 300 }, 64, VP)).toBe(false);
    expect(isSwipeOff({ x: 12, y: 300 }, 64, VP)).toBe(false); // snapped to the edge is not a close
  });
});

describe("storage and placement", () => {
  it("each platform has its own key", () => {
    expect(bubbleStorageKey("desktop")).not.toBe(bubbleStorageKey("mobile"));
  });

  it("sanitizeBubble defaults and repairs", () => {
    expect(sanitizeBubble(undefined)).toEqual(DEFAULT_BUBBLE);
    expect(sanitizeBubble({ side: "top", hidden: "yes", overApps: false, scale: 0 })).toEqual({ ...DEFAULT_BUBBLE, scale: BUBBLE_MIN_SCALE, overApps: false });
  });

  it("the default spot is bottom-centre above the nav", () => {
    expect(bubbleToPx(DEFAULT_BUBBLE, 64, VP, SAFE, 72)).toEqual({ x: (375 - 64) / 2, y: 812 - 16 - 72 - 64 });
  });

  it("a snapped bubble stays on its edge after a rotation", () => {
    const saved = { ...pxToBubble({ x: 299, y: 400 }, VP), side: "right" as const };
    const land = { w: 812, h: 375 };
    expect(bubbleToPx(saved, 64, land, SAFE, 72).x).toBe(812 - EDGE_MARGIN - 64);
  });

  it("the caption flips inward near an edge and below near the top", () => {
    expect(captionPlacement({ x: 12, y: 400 }, 64, VP).align).toBe("start");
    expect(captionPlacement({ x: 299, y: 400 }, 64, VP).align).toBe("end");
    expect(captionPlacement({ x: 155, y: 400 }, 64, VP)).toEqual({ align: "center", below: false });
    expect(captionPlacement({ x: 155, y: 20 }, 64, VP).below).toBe(true);
  });
});

describe("the bubble keeps Tony's stop", () => {
  const src = readFileSync(fileURLToPath(new URL("./VoiceHUD.tsx", import.meta.url)), "utf8");
  const orb = src.slice(src.indexOf("function FloatingOrb()"), src.indexOf("function HoldBar()"));

  it("the orb inside the bubble carries the tony-stop mark and taps launchToggle", () => {
    expect(orb).toContain('safety("tony-stop")');
    expect(orb).toContain("onClick={launchToggle}");
  });

  it("the orb wires the shared gesture: busy is live voice state, the stop is launchToggle", () => {
    expect(orb).toMatch(/isBusy: \(\) => !canMoveBubble\(useVoice\.getState\(\)\.state\)/);
    expect(orb).toContain("onStop: launchToggle");
    expect(orb).toContain("data-bubble-orb");
    expect(orb).toMatch(/closest\("\[data-bubble-orb\]"\)/);
    expect(orb).toMatch(/gesture\.current!\.click\(e\.detail\)/);
  });

  it("the default spot is measured from real bottom bars only, keyed on the saved size", () => {
    expect(src).toContain('const BOTTOM_BAR = "[data-bottom-bar]"');
    expect(orb).toMatch(/measuredBottomGap\(bottomBars\(self\.current\), restBox/);
    expect(orb).toContain("[vp.w, vp.h, section, restBox]");
  });

  it("the bubble is a positioned, touch-action none element with data-voice-bubble", () => {
    expect(orb).toContain("data-voice-bubble");
    expect(orb).toContain('touchAction: "none"');
  });

  it("a closed bubble is unmounted (returns null), never hidden with CSS", () => {
    expect(src).toMatch(/bubbleUnmounted\(bubbleHidden, pillOnScreen\) \? null/);
    expect(orb).not.toMatch(/hidden \?|display:\s*"none"|visibility/);
  });
});
