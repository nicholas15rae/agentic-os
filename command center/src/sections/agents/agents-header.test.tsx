import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Some stores (nav, the Silero VAD) touch `window` / `location` at import; node has neither. A
// minimal stand-in is enough for server rendering (no effects run).
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  const noop = () => {};
  g.location ??= new URL("http://localhost/");
  const mem = new Map<string, string>();
  const localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  g.window ??= { location: g.location, localStorage, addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }) };
});
// The children with their own heavy imports (engines, gateway): plain stand-ins.
vi.mock("@/features/voice/VoiceParts", async () => {
  const { useVoice } = await import("@/features/voice/voice-store");
  return {
    MicButton: () => null,
    CommandInput: () => null,
    Transcript: ({ thread }: { thread: string }) =>
      useVoice((s) => s.turns)
        .filter((t) => t.thread === thread)
        .map((t) => t.text)
        .join(" "),
  };
});
// Server rendering reads a zustand store's initial state; read the live one so setState shows.
vi.mock("@/features/voice/voice-store", async (orig) => {
  const real = await orig<typeof import("@/features/voice/voice-store")>();
  const live = Object.assign(<T,>(sel: (s: ReturnType<typeof real.useVoice.getState>) => T) => sel(real.useVoice.getState()), real.useVoice);
  return { ...real, useVoice: live };
});
import { AgentChat, AgentThreadsBar } from "@/sections/AgentsSection";
import { useVoice } from "@/features/voice/voice-store";

/**
 * Mobile pass 12-01, item 3: the Agents header sits in one dark frosted bar (theme token), its
 * labels are bold and never the faint ink-3, and the chat has a framed top edge, its own scroll
 * viewport and a top fade.
 */
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("Agents header: a readable controls bar", () => {
  it("the tabs and the switches sit inside one glass-controls bar, in two groups", () => {
    useVoice.setState({ activeThread: "auto", turns: [{ id: "t1", who: "user", text: "hi", thread: "auto", at: 1 }] });
    const out = html(<AgentThreadsBar />);
    const bar = out.indexOf("data-agents-controls");
    expect(bar).toBeGreaterThan(-1);
    expect(out.slice(0, bar)).toContain("glass-controls");
    const tabs = out.indexOf('role="tablist"');
    const switches = out.indexOf("data-agents-switches");
    expect(bar).toBeLessThan(tabs);
    expect(tabs).toBeLessThan(switches);
    // The switches and Clear are in the second group, not in the tab list.
    expect(out.indexOf("Agent Chatter")).toBeGreaterThan(switches);
    expect(out.indexOf("Agent Log")).toBeGreaterThan(switches);
    expect(out.indexOf("Clear the Auto-route thread")).toBeGreaterThan(switches);
  });

  it("every label is bold and none uses the faint ink-3 colour", () => {
    useVoice.setState({ activeThread: "auto", turns: [{ id: "t1", who: "user", text: "hi", thread: "auto", at: 1 }] });
    const out = html(<AgentThreadsBar />);
    const buttons = out.match(/<button[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    for (const b of buttons) {
      expect(b).toContain("font-semibold");
      expect(b).not.toMatch(/\btext-ink-3\b/);
    }
  });

  it("the stacked switches row only floats right from md up (the phone wraps it under the tabs)", () => {
    const out = html(<AgentThreadsBar />);
    const row = out.match(/<div class="([^"]*)" data-agents-switches/)?.[1] ?? "";
    expect(row).toContain("w-full");
    expect(row).toContain("md:ml-auto");
    expect(row).not.toMatch(/(^| )ml-auto/);
  });
});

describe("Agents chat: framed top, own viewport, top fade", () => {
  it("a header strip, then the scroll viewport starting with the sticky fade", () => {
    useVoice.setState({ activeThread: "auto", turns: [{ id: "t1", who: "user", text: "first bubble", thread: "auto", at: 1 }] });
    const out = html(<AgentChat />);
    const head = out.indexOf("data-agents-chat-head");
    const zone = out.indexOf('aria-label="Conversation"');
    const fade = out.indexOf("data-chat-top-fade");
    const first = out.indexOf("first bubble");
    expect(head).toBeGreaterThan(-1);
    expect(head).toBeLessThan(zone);
    expect(zone).toBeLessThan(fade);
    expect(fade).toBeLessThan(first);
    expect(out).toContain("chat-top-fade");
    // The scroll viewport is marked, so a new turn scrolls it and never the phone's page (scroll-end.ts).
    expect(out.match(/<div[^>]*aria-label="Conversation"[^>]*>/)?.[0]).toContain("data-log-viewport");
    // The card clips to its rounded corners; the viewport scrolls itself.
    expect(out.match(/<div class="([^"]*)" data-agents-chat/)?.[1]).toContain("overflow-hidden");
    expect(out).toContain("Auto-route");
  });
});
