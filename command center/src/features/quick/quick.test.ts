import { describe, expect, it } from "vitest";
import { answerNeedsUnlock, lockscreenPrivate } from "./private";
import { cleanQuick, DEFAULT_QUICK, movePick, togglePick } from "./config";
import { isOverLock } from "./quick-store";
import { nextStepFor, visionLine, visionStep, type VisionState } from "./vision-flow";

// The same cases as tests/test_lockscreen.py and agents.rs `lockscreen_private_asks_need_the_fingerprint`.
const PRIVATE: [string, string][] = [
  ["read me my latest messages", "messages"],
  ["what did Sam say about the shoot", "messages"],
  ["any new whatsapp", "messages"],
  ["check my email", "email"],
  ["what's on my calendar tomorrow", "calendar"],
  ["how much do I owe ML Talent", "finance"],
  ["log a $42 receipt", "finance"],
  ["what's in my vault about the pilot", "vault"],
  ["how are my positions doing", "trading"],
  ["buy 10 shares of AAPL", "trading"],
  ["what's Chris's phone number", "contacts"],
  ["call mom", "contacts"],
];
const PUBLIC = ["what's the weather", "set a timer for ten minutes", "tell me a joke", "how do you say thank you in Italian", "what time is it", "is the droplet up"];

describe("lock-screen private asks", () => {
  it("need the fingerprint", () => {
    for (const [t, k] of PRIVATE) expect(lockscreenPrivate(t), t).toBe(k);
  });
  it("everyday asks don't", () => {
    for (const t of [...PUBLIC, ""]) expect(lockscreenPrivate(t), t).toBeNull();
  });
  it("reads the unlock answer from either Tony", () => {
    expect(answerNeedsUnlock({ needsUnlock: true })).toBe(true);
    expect(answerNeedsUnlock({ reason: "lockscreen-private" })).toBe(true);
    expect(answerNeedsUnlock({ reason: "phone → desktop Tony" })).toBe(false);
    expect(answerNeedsUnlock(null)).toBe(false);
  });
});

describe("quick launch settings", () => {
  it("defaults: single goes to Tony, double opens the picker", () => {
    expect(DEFAULT_QUICK).toEqual({ single: "tony", double: "picker", picker: ["tony", "vision", "translate"] });
  });
  it("cleans saved values", () => {
    expect(cleanQuick({ single: "trading" as never, double: "off", picker: ["translate", "picker" as never, "translate"] })).toEqual({ single: "tony", double: "off", picker: ["translate"] });
    expect(cleanQuick({ picker: [] })).toEqual(DEFAULT_QUICK);
    expect(cleanQuick(null)).toEqual(DEFAULT_QUICK);
  });
  it("reorders and hides picker options, keeping at least one", () => {
    expect(movePick(["tony", "vision", "translate"], "translate", -1)).toEqual(["tony", "translate", "vision"]);
    expect(movePick(["tony", "vision"], "tony", -1)).toEqual(["tony", "vision"]);
    expect(togglePick(["tony", "vision"], "vision")).toEqual(["tony"]);
    expect(togglePick(["tony"], "tony")).toEqual(["tony"]);
    expect(togglePick(["tony"], "translate")).toEqual(["tony", "translate"]);
  });
});

describe("quick mode", () => {
  it("is on only while live over the locked phone", () => {
    expect(isOverLock({ active: true, action: "tony", keyguardLocked: true })).toBe(true);
    expect(isOverLock({ active: true, action: "tony", keyguardLocked: false })).toBe(false);
    expect(isOverLock({ active: false, action: "", keyguardLocked: true })).toBe(false);
    expect(isOverLock(null)).toBe(false);
  });
});

describe("Tony Vision flow", () => {
  it("stages the next step and saves nothing until yes", () => {
    let s: VisionState = { phase: "idle" };
    s = visionStep(s, { type: "photo", photoId: "p1" });
    s = visionStep(s, { type: "seen", description: "A Home Depot receipt, $118.40.", kind: "receipt" });
    expect(s.phase).toBe("staged");
    expect(visionLine(s)).toBe("A Home Depot receipt, $118.40. Want me to log this receipt in Finance?");
    expect(visionStep(s, { type: "photo", photoId: "p2" }).phase).toBe("looking");
    expect(visionStep(s, { type: "no" })).toEqual({ phase: "discarded" });
    expect(visionStep(s, { type: "yes" })).toEqual({ phase: "done", run: "finance-receipt", photoId: "p1" });
  });
  it("offers the obvious step per kind", () => {
    expect(nextStepFor("sign").id).toBe("translate");
    expect(nextStepFor("job-site").id).toBe("estimate");
    expect(nextStepFor("document")).toMatchObject({ id: "finance-document", private: true });
    expect(nextStepFor("other").id).toBe("none");
  });
  it("a yes with nothing to do does nothing", () => {
    let s: VisionState = visionStep({ phase: "idle" }, { type: "photo", photoId: "p" });
    s = visionStep(s, { type: "seen", description: "A cat.", kind: "other" });
    expect(visionStep(s, { type: "yes" })).toBe(s);
  });
});
