import { describe, expect, it, vi } from "vitest";

/** Style library: Nic's preferred reply style joins the TS-side Tony prompt (gateway / phone turns). */
const st = vi.hoisted(() => ({ styleLibrary: { slang: [], nicknames: [], replyStyle: "" } as { replyStyle: string } }));
vi.mock("@/stores/settings", () => ({ useSettings: { getState: () => ({ osName: "Tony", ...st }) }, isAndroidApp: () => false, isDesktopApp: () => true }));
vi.mock("@/features/os/os-store", () => ({ osName: () => "Tony" }));

import { SUB_AGENTS } from "./agents";

describe("Tony's TS prompt and the style library's reply style", () => {
  it("unset: no extra line; set: one line after the style rule, stable turn to turn", () => {
    const base = SUB_AGENTS.general.systemPrompt;
    expect(base).not.toContain("preferred reply style");
    st.styleLibrary = { replyStyle: "short and blunt" } as never;
    const withStyle = SUB_AGENTS.general.systemPrompt;
    expect(withStyle).toContain("Nic's preferred reply style: short and blunt.");
    expect(SUB_AGENTS.general.systemPrompt).toBe(withStyle);
    // Other agents never get it.
    expect(SUB_AGENTS.finance.systemPrompt).not.toContain("preferred reply style");
  });
});
