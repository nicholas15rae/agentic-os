// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SUBTABS, applySettingsTabDetail, isSubOf, subOf, useSettingsTab } from "./settings-tab-store";

describe("Settings sub-tabs (UI redesign Phase 1: nothing buried)", () => {
  beforeEach(() => useSettingsTab.setState({ tab: "services", sub: {} }));

  it("Business has profiles | coins | ids, and ids is 'Signatures and IDs'", () => {
    expect(SUBTABS.business.map((s) => s.id)).toEqual(["profiles", "coins", "ids"]);
    expect(SUBTABS.business.find((s) => s.id === "ids")?.label).toBe("Signatures and IDs");
    expect(SUBTABS.integrations.map((s) => s.id)).toEqual(["os", "ai", "accounts", "pipelines"]);
    expect(SUBTABS.appearance.map((s) => s.id)).toEqual(["look", "nav", "ambient", "identity"]);
  });

  it("the confirmation gate's and the Security card's tabs have no sub-tabs (always visible)", () => {
    expect(SUBTABS.services).toBeUndefined();
    expect(SUBTABS.security).toBeUndefined();
  });

  it("SettingsSection never puts the confirmation gate or the Security card behind a sub-tab", () => {
    const src = readFileSync(fileURLToPath(new URL("../SettingsSection.tsx", import.meta.url)), "utf8");
    expect(src).not.toMatch(/tab === "services" && sub/);
    expect(src).not.toMatch(/tab === "security" && sub/);
    // Inside the Services block, after the desktop / phone cards, unconditionally.
    const services = src.slice(src.indexOf('{tab === "services" && ('), src.indexOf('{tab === "engine"'));
    expect(services).toMatch(/\r?\n {10}<ConfirmGateCard \/>\r?\n {8}<\/>/);
    expect(src).toMatch(/\{tab === "security" && <SecurityCard \/>\}/);
  });

  it("('business', 'ids') sets both the tab and its sub-tab", () => {
    useSettingsTab.getState().set("business", "ids");
    expect(useSettingsTab.getState().tab).toBe("business");
    expect(subOf(useSettingsTab.getState().sub, "business")).toBe("ids");
  });

  it("unknown tabs and sub-tabs are ignored", () => {
    useSettingsTab.getState().set("nope", "ids");
    expect(useSettingsTab.getState().tab).toBe("services");
    useSettingsTab.getState().set("business", "nope");
    expect(useSettingsTab.getState().tab).toBe("business");
    expect(useSettingsTab.getState().sub).toEqual({});
    useSettingsTab.getState().setSub("business", "look");
    useSettingsTab.getState().setSub("voice", "x");
    expect(useSettingsTab.getState().sub).toEqual({});
    expect(isSubOf("business", 3)).toBe(false);
  });

  it("one-argument calls still work and keep the remembered sub-tab", () => {
    useSettingsTab.getState().set("appearance", "nav");
    useSettingsTab.getState().set("voice");
    useSettingsTab.getState().set("appearance");
    expect(useSettingsTab.getState().tab).toBe("appearance");
    expect(subOf(useSettingsTab.getState().sub, "appearance")).toBe("nav");
  });

  it("a tab never chosen shows its first sub-tab; a tab without sub-tabs has none", () => {
    expect(subOf({}, "integrations")).toBe("os");
    expect(subOf({ integrations: "bogus" }, "integrations")).toBe("os");
    expect(subOf({}, "voice")).toBeNull();
  });

  it("a deep link made before Settings loads keeps its sub-tab (read from storage on mount)", async () => {
    const mem = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { setItem: (k: string, v: string) => mem.set(k, v), getItem: (k: string) => mem.get(k) ?? null });
    try {
      // The deep link fires first, while the store module is not loaded (no listener yet).
      const { requestSettingsTab } = await import("./settings-tab");
      requestSettingsTab("business", "ids");
      vi.resetModules();
      const fresh = await import("./settings-tab-store");
      expect(fresh.useSettingsTab.getState().tab).toBe("business");
      expect(fresh.subOf(fresh.useSettingsTab.getState().sub, "business")).toBe("ids");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("deep-link event details: a string (old) or { tab, sub } (new); junk is ignored", () => {
    applySettingsTabDetail("modes");
    expect(useSettingsTab.getState().tab).toBe("modes");
    applySettingsTabDetail({ tab: "business", sub: "ids" });
    expect(useSettingsTab.getState()).toMatchObject({ tab: "business", sub: { business: "ids" } });
    applySettingsTabDetail({ tab: 5 });
    applySettingsTabDetail(null);
    applySettingsTabDetail(42);
    expect(useSettingsTab.getState().tab).toBe("business");
  });
});
