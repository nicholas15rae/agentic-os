import { describe, expect, it } from "vitest";
import { bubbleCaption, guardCaption, isPrivateTurn } from "./caption-guard";

const base = { error: null, partial: "", held: null, state: "speaking", stateLabel: "Speaking", section: "command" };

describe("caption guard: Vault, ID and Finance never float", () => {
  it("a Finance agent turn is suppressed (state word shown instead)", () => {
    expect(bubbleCaption({ ...base, lastAgent: { text: "Sure thing.", thread: "finance" } })).toBe("Speaking");
    expect(bubbleCaption({ ...base, lastAgent: { text: "Sure thing.", role: "finance", thread: "auto" } })).toBe("Speaking");
  });

  it("ID and vault words, and long numbers, are suppressed", () => {
    expect(bubbleCaption({ ...base, lastAgent: { text: "Your passport expires in March.", thread: "auto" } })).toBe("Speaking");
    expect(bubbleCaption({ ...base, lastAgent: { text: "It's in the vault.", thread: "auto" } })).toBe("Speaking");
    expect(bubbleCaption({ ...base, lastAgent: { text: "The number is 4520 1234 5678", thread: "auto" } })).toBe("Speaking");
  });

  it("nothing is captioned on the Vault or Finance pages", () => {
    expect(guardCaption("Turning the lights on.", { section: "vault" })).toBeNull();
    expect(bubbleCaption({ ...base, section: "finance", lastAgent: { text: "Turning the lights on.", thread: "auto" } })).toBe("Speaking");
  });

  it("what Nic says is guarded too", () => {
    expect(bubbleCaption({ ...base, state: "listening", stateLabel: "Listening", partial: "my card number is 4520 1234 5678 9012", lastAgent: null })).toBe("Listening");
    expect(bubbleCaption({ ...base, state: "listening", stateLabel: "Listening", partial: "play some jazz", lastAgent: null })).toBe("“play some jazz”");
  });

  it("ordinary lines still show, and idle shows nothing", () => {
    expect(bubbleCaption({ ...base, lastAgent: { text: "Playing jazz now.", thread: "auto" } })).toBe("Playing jazz now.");
    expect(bubbleCaption({ ...base, state: "idle", stateLabel: "Standby", lastAgent: { text: "hi", thread: "auto" } })).toBeNull();
  });

  it("errors are shown as before", () => {
    expect(bubbleCaption({ ...base, error: "Mic blocked", lastAgent: null })).toBe("Mic blocked");
  });

  it("isPrivateTurn checks the relay ends", () => {
    expect(isPrivateTurn({ text: "ok", from: "os", to: "finance" })).toBe(true);
    expect(isPrivateTurn({ text: "ok", from: "os", to: "booking" })).toBe(false);
  });
});
