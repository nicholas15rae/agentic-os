import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_SUB_KEY, SETTINGS_TAB_EVENT, SETTINGS_TAB_KEY, requestSettingsTab } from "./settings-tab";

/** Fix pass: "Manage modes…" must switch a Settings view that is already open on another tab. */
describe("requestSettingsTab", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("remembers the tab and announces it to a mounted Settings view", () => {
    const store = new Map<string, string>();
    const events: { type: string; detail: unknown }[] = [];
    vi.stubGlobal("sessionStorage", { setItem: (k: string, v: string) => store.set(k, v) });
    vi.stubGlobal("window", { dispatchEvent: (e: CustomEvent) => (events.push({ type: e.type, detail: e.detail }), true) });
    requestSettingsTab("modes");
    expect(store.get(SETTINGS_TAB_KEY)).toBe("modes");
    expect(events).toEqual([{ type: SETTINGS_TAB_EVENT, detail: "modes" }]);
  });

  it("a sub-tab rides along as { tab, sub } and is remembered too (merged with other tabs' subs)", () => {
    const store = new Map<string, string>([[SETTINGS_SUB_KEY, JSON.stringify({ appearance: "nav" })]]);
    const events: unknown[] = [];
    vi.stubGlobal("sessionStorage", { setItem: (k: string, v: string) => store.set(k, v), getItem: (k: string) => store.get(k) ?? null });
    vi.stubGlobal("window", { dispatchEvent: (e: CustomEvent) => (events.push(e.detail), true) });
    requestSettingsTab("business", "ids");
    expect(store.get(SETTINGS_TAB_KEY)).toBe("business");
    expect(JSON.parse(store.get(SETTINGS_SUB_KEY)!)).toEqual({ appearance: "nav", business: "ids" });
    expect(events).toEqual([{ tab: "business", sub: "ids" }]);
  });

  it("a corrupt sub-tab record is replaced, and a tab-only call leaves it alone", () => {
    const store = new Map<string, string>([[SETTINGS_SUB_KEY, "not json"]]);
    vi.stubGlobal("sessionStorage", { setItem: (k: string, v: string) => store.set(k, v), getItem: (k: string) => store.get(k) ?? null });
    vi.stubGlobal("window", { dispatchEvent: () => true });
    requestSettingsTab("business", "coins");
    expect(JSON.parse(store.get(SETTINGS_SUB_KEY)!)).toEqual({ business: "coins" });
    requestSettingsTab("voice");
    expect(JSON.parse(store.get(SETTINGS_SUB_KEY)!)).toEqual({ business: "coins" });
  });

  it("never throws without storage or a window", () => {
    vi.stubGlobal("sessionStorage", undefined);
    vi.stubGlobal("window", undefined);
    expect(() => requestSettingsTab("voice")).not.toThrow();
  });

  it("SettingsSection listens for it, and the deep links use it", () => {
    const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
    // The shared tab store (tab bar and content panels) listens; Settings reads it.
    expect(read("./settings-tab-store.ts")).toMatch(/addEventListener\(SETTINGS_TAB_EVENT/);
    expect(read("../SettingsSection.tsx")).toMatch(/useSettingsTab/);
    expect(read("../../widgets/tony-mode/ModePanel.tsx")).toMatch(/requestSettingsTab\("modes"\)/);
  });

  it("the bubble's settings card is mounted under Voice & Triggers (where the pill's long-press lands)", () => {
    const src = readFileSync(fileURLToPath(new URL("../SettingsSection.tsx", import.meta.url)), "utf8");
    const voice = src.slice(src.indexOf('{tab === "voice" && ('), src.indexOf('{tab === "modes"'));
    expect(voice).toContain("<BubbleSettings />");
    expect(src).toMatch(/import \{ BubbleSettings \} from "@\/features\/voice\/BubbleSettings";/);
  });
});
