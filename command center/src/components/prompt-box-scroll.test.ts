import { describe, expect, it } from "vitest";
import { PHONE_PROMPT_MAX, promptMaxHeight, promptOverflow, promptScrollGated } from "./prompt-box-fit";

describe("PromptBox: no scroll hijacking (UI redesign Phase 1)", () => {
  it("scrolls inside only while focused and taller than the box", () => {
    expect(promptOverflow(400, 200, true)).toBe("auto");
    expect(promptOverflow(400, 200, false)).toBe("hidden");
    expect(promptOverflow(120, 200, true)).toBe("hidden");
  });

  it("the focus gate is only for a coarse pointer or a compact width; desktop scrolls as before", () => {
    expect(promptScrollGated(true, false)).toBe(true);
    expect(promptScrollGated(false, true)).toBe(true);
    expect(promptScrollGated(false, false)).toBe(false);
    // Desktop (not gated): an overflowing box scrolls whether or not it has focus.
    expect(promptOverflow(400, 200, false, false)).toBe("auto");
    expect(promptOverflow(400, 200, true, false)).toBe("auto");
    expect(promptOverflow(120, 200, false, false)).toBe("hidden");
  });

  it("grows less on the phone, never more than the caller asked", () => {
    expect(promptMaxHeight(200, true)).toBe(PHONE_PROMPT_MAX);
    expect(promptMaxHeight(90, true)).toBe(90);
    expect(promptMaxHeight(200, false)).toBe(200);
  });
});
