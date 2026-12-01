// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/** The HUD's "just listen" bar: what was said, the end cue, the time left, Send and Stop (Stop
 * carries Tony's-stop safety mark). SSR reads the stores' state: plain stand-ins. */
const h = vi.hoisted(() => ({
  voice: { justListen: null as null | { parts: string[]; endsAt: number } },
  settings: { justListen: { enabled: true, triggers: ["just listen"], endCues: ["over and out"], maxMinutes: 15 } } as Record<string, unknown>,
}));
vi.mock("./voice-store", () => ({ useVoice: (sel: (s: unknown) => unknown) => sel(h.voice) }));
vi.mock("@/stores/settings", () => ({ useSettings: (sel: (s: unknown) => unknown) => sel(h.settings) }));
vi.mock("./voice-controller", () => ({ sendJustListen: vi.fn(), stopJustListen: vi.fn() }));

import { JustListenBar } from "./JustListenBar";

const render = () => renderToStaticMarkup(createElement(JustListenBar));

describe("JustListenBar", () => {
  it("renders nothing outside the mode", () => {
    h.voice.justListen = null;
    expect(render()).toBe("");
  });

  it("shows the label, Nic's end cue, what was said and the time left", () => {
    h.voice.justListen = { parts: ["the reel opens", "on the bridge"], endsAt: Date.now() + 14 * 60_000 };
    const html = render();
    expect(html).toContain("Just listening");
    expect(html).toContain("over and out");
    expect(html).toContain("the reel opens on the bridge");
    expect(html).toMatch(/14 min left/);
  });

  it("has a Send button and a Stop marked as Tony's stop", () => {
    h.voice.justListen = { parts: [], endsAt: Date.now() + 60_000 };
    const html = render();
    expect(html).toMatch(/<button[^>]*aria-label="Send what you&#x27;ve said to Tony"/);
    expect(html).toMatch(/<button[^>]*data-safety="tony-stop"[^>]*aria-label="Stop listening, send nothing"/);
  });
});
