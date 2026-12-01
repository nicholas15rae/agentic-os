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

  it("a turn answered by a Finance / Vault / ID tool is suppressed even when its words look plain", () => {
    for (const meta of ["openrouter · tool finance.ask · 812ms", "local · tool vault.search · 90ms", "tool vault.ids", "tool ids.lookup", "lmstudio · privacy-diffused · 400ms"]) {
      expect(bubbleCaption({ ...base, lastAgent: { text: "You're all set for the month.", thread: "auto", role: "general", meta } })).toBe("Speaking");
    }
    // An ordinary tool and plain latency meta still caption.
    expect(bubbleCaption({ ...base, lastAgent: { text: "Playing jazz now.", thread: "auto", meta: "lmstudio · tool spotify.play · 1234ms" } })).toBe("Playing jazz now.");
  });

  it("a turn routed to Finance / Vault (link pill, dispatch target, packet) is suppressed", () => {
    expect(isPrivateTurn({ text: "Done.", thread: "auto", link: "finance" })).toBe(true);
    expect(isPrivateTurn({ text: "Done.", thread: "auto", dispatch: { tasks: [{ targetAgent: "finance" }] } })).toBe(true);
    expect(isPrivateTurn({ text: "Done.", thread: "auto", packet: { results: [{ targetAgent: "vault" }] } })).toBe(true);
    expect(isPrivateTurn({ text: "Done.", thread: "auto", link: "booking", dispatch: { tasks: [{ targetAgent: "coder" }] } })).toBe(false);
  });

  it("number patterns are suppressed: card-like runs, masked cards, money, SIN and passport-like IDs", () => {
    const lines = [
      "It's 4520-1234-5678-9012.",
      "The Visa ending in 6411.",
      "Card •••• 6411 was charged.",
      "That came to $42.50 total.",
      "You spent 120 dollars there.",
      "It was CA$15.",
      "Number 123 456 789 on file.",
      "Document AB1234567 is on file.",
    ];
    for (const text of lines) expect(bubbleCaption({ ...base, lastAgent: { text, thread: "auto" } }), text).toBe("Speaking");
    expect(bubbleCaption({ ...base, state: "listening", stateLabel: "Listening", partial: "pay the 40 bucks", lastAgent: null })).toBe("Listening");
  });

  it("isPrivateTurn checks the relay ends", () => {
    expect(isPrivateTurn({ text: "ok", from: "os", to: "finance" })).toBe(true);
    expect(isPrivateTurn({ text: "ok", from: "os", to: "booking" })).toBe(false);
  });
});
