import { describe, expect, it } from "vitest";
import { isReadRequest, needsTap } from "./confirm-rules";

describe("isReadRequest (fix 3)", () => {
  it("a read stays a read whatever words sit inside it", () => {
    for (const t of [
      "find the thread where I asked Chris to move the shoot",
      "check if Sam replied about cancelling",
      "what did Chris say, the rate and the buyout?",
      "read me the email where they want to reschedule",
      "look through my calendar for the shoot I need to cancel",
      "search my inbox for the order confirmation",
      "did the agency send the call sheet?",
    ]) expect(isReadRequest(t), t).toBe(true);
  });
  it("a chained action, or a plain command, is not a read", () => {
    for (const t of ["find the email from Chris and reply yes", "check my calendar then cancel the 3pm", "send Chris the rate", "cancel my dinner with Sam", "delete the last email", "reply to Maria"]) {
      expect(isReadRequest(t), t).toBe(false);
    }
  });
});

describe("needsTap (fix 3)", () => {
  const plan = (utterance: string, tool?: string) => ({ mutating: true, utterance, intent: "", summary: "", target: tool ? { kind: "tool", tool } : { kind: "agent" } });
  it("send / spend / trade / delete need the tap", () => {
    for (const t of ["send a whatsapp to Sam saying I'm late", "pay the HST", "buy 10 shares of SPY", "delete the last email", "cancel my dinner with Sam", "text Sam I'm late"]) expect(needsTap(plan(t)), t).toBe(true);
  });
  it("a draft, a calendar add and other changes keep the spoken yes", () => {
    expect(needsTap(plan("draft a reply to Chris", "gmail.create_draft"))).toBe(false);
    expect(needsTap(plan("add the shoot to my calendar", "calendar.create_event"))).toBe(false);
    expect(needsTap(plan("set a timer for 10 minutes"))).toBe(false);
    expect(needsTap({ ...plan("send it over"), offer: { kind: "delegate" } })).toBe(false);
    expect(needsTap({ ...plan("send Sam the rate"), mutating: false })).toBe(false);
  });
});
