import { describe, expect, it } from "vitest";
import { endPauseMs, joinBarge, turnVerdict, UNFINISHED_WAIT_MS } from "./end-of-turn";

describe("turnVerdict (fix 4)", () => {
  it("unfinished lines wait", () => {
    for (const t of ["check my email and", "um", "so", "find the email for the", "what did Chris say about", "send it to my agent,", "can you look up the…", "the one from St", "okay so um"]) expect(turnVerdict(t), t).toBe("unfinished");
  });
  it("finished lines end fast", () => {
    for (const t of ["check my email", "what's the weather", "did Chris get back to me about the shoot?", "thanks", "add milk to my list"]) expect(turnVerdict(t), t).toBe("finished");
  });
  it("no words: the pause decides", () => expect(turnVerdict("  ")).toBe("unknown"));
});

describe("endPauseMs (fix 4)", () => {
  it("keeps the 700 ms default when finished, waits ~1.5 s when not", () => {
    expect(endPauseMs(700, "finished", false)).toBe(700);
    expect(endPauseMs(700, "unknown", false)).toBe(700);
    expect(endPauseMs(700, "unfinished", false)).toBe(UNFINISHED_WAIT_MS);
  });
  it("Patient mode waits longer, the slider is clamped to 0.4-2.0 s", () => {
    expect(endPauseMs(700, "finished", true)).toBe(1000);
    expect(endPauseMs(700, "unfinished", true)).toBe(2000);
    expect(endPauseMs(100, "finished", false)).toBe(400);
    expect(endPauseMs(5000, "finished", false)).toBe(2000);
    expect(endPauseMs(1800, "unfinished", false)).toBe(1800);
  });
});

describe("joinBarge (fix 4)", () => {
  const prev = { text: "Tony, find the email from Chris.", at: 1000 };
  it("talking on joins your earlier line", () => {
    expect(joinBarge(prev, "About the Toronto shoot", 4000)).toBe("Tony, find the email from Chris about the Toronto shoot");
  });
  it("a fresh command, a correction or a late line is its own turn", () => {
    expect(joinBarge(prev, "No, check my calendar instead", 4000)).toBeNull();
    expect(joinBarge(prev, "Actually never mind", 4000)).toBeNull();
    expect(joinBarge(prev, "Tony what's the weather", 4000)).toBeNull();
    expect(joinBarge(prev, "about the shoot", 1000 + 9000)).toBeNull();
    expect(joinBarge(null, "about the shoot", 4000)).toBeNull();
  });
});
