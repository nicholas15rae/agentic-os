import { describe, expect, it } from "vitest";
import { bubbleCaption, guardCaption, isPrivateTurn, justListenBubbleCaption } from "./caption-guard";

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

  it("a streamed reply is not captioned until its route is known (tool events never reach the live turn)", () => {
    const streaming = { text: "Groceries were your biggest category this month", thread: "auto", role: "general", meta: "streaming…" };
    expect(bubbleCaption({ ...base, lastAgent: streaming })).toBe("Speaking");
    // The phone / os_turn stream pushes no role at all.
    expect(bubbleCaption({ ...base, lastAgent: { text: "Playing jazz now.", from: "os", thread: "auto", meta: "streaming…" } })).toBe("Speaking");
    // Cut off mid-stream: still unrouted.
    expect(bubbleCaption({ ...base, lastAgent: { ...streaming, meta: "interrupted" } })).toBe("Speaking");
    // Once finished with an ordinary route it captions.
    expect(bubbleCaption({ ...base, lastAgent: { text: "Playing jazz now.", thread: "auto", role: "general", meta: "lmstudio · 812ms" } })).toBe("Playing jazz now.");
  });

  it("the dispatcher's 'financer' id, agent:vault keys and the Trading desk are private", () => {
    expect(isPrivateTurn({ text: "Done.", thread: "auto", dispatch: { tasks: [{ targetAgent: "financer" }] } })).toBe(true);
    expect(isPrivateTurn({ text: "Done.", thread: "auto", packet: { results: [{ targetAgent: "financer" }] } })).toBe(true);
    expect(isPrivateTurn({ text: "ok", from: "financer", to: "os" })).toBe(true);
    expect(isPrivateTurn({ text: "ok", from: "os", to: "agent:vault" })).toBe(true);
    expect(bubbleCaption({ ...base, section: "trading", lastAgent: { text: "You're up on the day.", thread: "auto" } })).toBe("Speaking");
    // Ordinary agents are not.
    expect(isPrivateTurn({ text: "ok", from: "os", to: "director", dispatch: { tasks: [{ targetAgent: "librarian" }] } })).toBe(false);
  });

  it("a bare private comms thread key is suppressed", () => {
    for (const commsThread of ["finance", "agent:vault", "vault"]) expect(isPrivateTurn({ text: "Sent.", thread: "auto", commsThread }), commsThread).toBe(true);
    expect(isPrivateTurn({ text: "Sent.", thread: "auto", commsThread: "whatsapp:booking" })).toBe(false);
  });

  it("an error is guarded: private words or a private turn's error show a neutral line", () => {
    expect(bubbleCaption({ ...base, error: "vault.search failed: passport scan unreadable", lastAgent: null })).toBe("Something went wrong");
    expect(bubbleCaption({ ...base, error: "Tool timed out", lastAgent: { text: "Checking.", thread: "auto", meta: "tool finance.ask" } })).toBe("Something went wrong");
    expect(bubbleCaption({ ...base, error: "Tool timed out", section: "finance", lastAgent: null })).toBe("Something went wrong");
  });

  it("a follow-up or held line right after a private reply is not captioned", () => {
    const fin = { text: "Sure.", thread: "auto", meta: "tool finance.ask" };
    expect(bubbleCaption({ ...base, state: "listening", stateLabel: "Listening", partial: "and last month?", lastAgent: fin })).toBe("Listening");
    expect(bubbleCaption({ ...base, state: "holding", stateLabel: "Holding", held: ["and last month?"], lastAgent: fin })).toBe("Holding");
    expect(bubbleCaption({ ...base, state: "listening", stateLabel: "Listening", partial: "and last month?", lastAgent: { text: "Playing jazz.", thread: "auto" } })).toBe("“and last month?”");
  });

  it("isPrivateTurn checks the relay ends", () => {
    expect(isPrivateTurn({ text: "ok", from: "os", to: "finance" })).toBe(true);
    expect(isPrivateTurn({ text: "ok", from: "os", to: "booking" })).toBe(false);
  });
});

describe("just-listen caption (merge of Phase 1 and fix list 3b)", () => {
  const jl = { ...base, state: "listening", stateLabel: "Just listening", label: "Just listening", lastAgent: null, parts: [] as string[] };
  it("names the mode, then the newest thing heard", () => {
    expect(justListenBubbleCaption(jl)).toBe("Just listening…");
    expect(justListenBubbleCaption({ ...jl, parts: ["so the idea is", "a garden app"] })).toBe("Just listening · “so the idea is a garden app”");
    expect(justListenBubbleCaption({ ...jl, partial: "play some jazz" })).toBe("Just listening · “play some jazz”");
  });
  it("is guarded like every other caption", () => {
    expect(justListenBubbleCaption({ ...jl, partial: "my card number is 4520 1234 5678 9012" })).toBe("Just listening");
    expect(justListenBubbleCaption({ ...jl, section: "vault", parts: ["anything"] })).toBe("Just listening");
  });
  it("an error still wins", () => {
    expect(justListenBubbleCaption({ ...jl, error: "mic failed" })).toBe("mic failed");
  });
});
