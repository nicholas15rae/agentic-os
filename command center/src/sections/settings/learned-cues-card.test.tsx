// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// SSR renders read a zustand store's initial state: plain stand-ins (as fast-cues.test.tsx).
const h = vi.hoisted(() => {
  const m = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) } });
  return {
    m,
    state: {
      osName: "Tony",
      wakeWords: ["hey tony"],
      learnedCues: { learn: true, suggest: false, minRepeats: 4, fuzzy: true },
      styleLibrary: { slang: [{ says: "the sky", means: "the weather" }], nicknames: [{ says: "ma", means: "mom" }], replyStyle: "short and blunt" },
      set: () => undefined,
    } as Record<string, unknown>,
  };
});
vi.mock("@/stores/settings", () => ({
  useSettings: Object.assign((sel: (s: unknown) => unknown) => sel(h.state), { getState: () => h.state, subscribe: () => () => undefined }),
  LEARNED_CUES_DEFAULTS: { learn: true, suggest: true, minRepeats: 3, fuzzy: true },
  STYLE_LIBRARY_DEFAULTS: { slang: [], nicknames: [], replyStyle: "" },
}));
vi.mock("@/stores/nav", () => ({ useNav: { getState: () => ({ section: "settings" }), subscribe: () => () => undefined } }));
vi.mock("@/features/modes/modes-store", () => ({ useModes: { getState: () => ({ activeId: "surface", loaded: true }), subscribe: () => () => undefined } }));
vi.mock("@/features/os/os-store", () => ({ useOs: Object.assign((sel: (s: unknown) => unknown) => sel({ cfg: null }), { getState: () => ({ cfg: null }) }) }));
vi.mock("@/lib/cc-api", () => ({
  useCollection: () => ({ items: [{ id: "L", _created: 1, _updated: 1, enabled: true, phrases: [], fast: { phrase: "whats the damage", target: "open.finance", learned: true } }], loaded: true }),
  collections: { snapshot: () => [], create: vi.fn() },
}));

import { LearnedCuesCard } from "./LearnedCuesCard";

describe("Settings → Learned cues & style library", () => {
  it("renders the switches, stats, the learned-cue count and the style library (slang, nicknames, reply style, Undo, Reset)", () => {
    h.m.set("cc.learnedCues.stats", JSON.stringify({ builtin: 2, user: 1, learned: 3, savedMs: 12_400, modelAvgMs: 2600, modelSamples: 9, since: 1 }));
    const html = renderToStaticMarkup(createElement(LearnedCuesCard));
    expect(html).toContain("Learned cues &amp; style library");
    expect(html).toMatch(/<input type="checkbox"[^>]*checked=""[^>]*aria-label="Learn my phrases"|aria-label="Learn my phrases"[^>]*checked=""/);
    expect(html).not.toMatch(/aria-label="Suggest instant cues"[^>]*checked=""/);
    expect(html).toContain('value="4"');
    expect(html).toContain("<b>6</b> turns answered by cues");
    expect(html).toContain("built-in 2 · mine 1 · learned 3");
    expect(html).toContain("<b>12.4 s</b> saved");
    expect(html).toContain("1 learned cue (listed with your fast cues)");
    expect(html).toContain("“the sky”");
    expect(html).toContain("→ mom");
    expect(html).toContain('value="short and blunt"');
    expect(html).toContain("Undo");
    expect(html).toMatch(/aria-label="Reset style library"/);
  });
});
