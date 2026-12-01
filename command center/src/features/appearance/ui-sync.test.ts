import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), store: new Map<string, string>(), puts: 0 }));
vi.mock("@/lib/cc-api", () => ({
  cc: {
    kvGet: async (k: string) => ({ value: h.kv.get(k) ?? null }),
    kvSet: async (k: string, v: unknown) => {
      h.puts++;
      h.kv.set(k, JSON.parse(JSON.stringify(v)));
    },
  },
}));
vi.stubGlobal("localStorage", {
  getItem: (k: string) => h.store.get(k) ?? null,
  setItem: (k: string, v: string) => void h.store.set(k, v),
  removeItem: (k: string) => void h.store.delete(k),
  key: (i: number) => [...h.store.keys()][i] ?? null,
  get length() {
    return h.store.size;
  },
});

import { lazy } from "react";
import { Shield } from "lucide-react";
import {
  PHONE_BACKUP_KEY,
  UI_SYNC_KEY,
  UI_SYNC_MAX,
  answerFollowNotice,
  copyDesktopUi,
  followDesktop,
  followNoticeDue,
  forPlatform,
  gatewaySize,
  isNewer,
  lastPushError,
  phoneBackupWhat,
  pullUi,
  pushUi,
  restorePhoneBackup,
  setFollowDesktop,
} from "./ui-sync";
import { layoutStorageKey, surfaceOfKey } from "./ui-file";
import { useAppearance } from "./appearance-store";
import { useLayout } from "@/core/widgets/layout-store";
import { getWidget, registerWidget } from "@/core/widgets/registry";

const phoneDevice = () => {
  // The phone keeps its own sync marks; the desktop's "last pushed" mark is the desktop's.
  for (const k of [...h.store.keys()]) if (k.startsWith("cc.ui.sync.")) h.store.delete(k);
};

describe("phone sync of layouts and themes", () => {
  beforeEach(() => {
    h.kv.clear();
    h.store.clear();
    h.puts = 0;
    useLayout.getState().setEditing(false);
  });

  it("a copy applies when its content revision differs; clocks are never compared", () => {
    expect(isNewer("abc", "")).toBe(true);
    expect(isNewer("abc", "abc")).toBe(false);
    expect(isNewer(12345, "")).toBe(false);
  });

  it("the size check measures the way the gateway does (spaces after , and :, \\u escapes)", () => {
    expect(gatewaySize({ a: 1 })).toBe(JSON.stringify({ value: { a: 1 } }).length + 2);
    expect(gatewaySize("é")).toBe(JSON.stringify({ value: "é" }).length + 5 + 1);
    expect(UI_SYNC_MAX).toBe(256 * 1024);
  });

  it("panels the phone can't show are left out, in every mode's layout too", () => {
    const item = (widgetId: string) => ({ instanceId: widgetId, widgetId, col: 1, row: 1, w: 1, h: 1, config: {} });
    const layout = { pages: [{ id: "p", items: [item("hub"), item("cards")] }], variants: { builder: { pages: [{ id: "p", items: [item("hub")] }] } } };
    const out = forPlatform(layout, "mobile", (id) => (id === "hub" ? ["desktop"] : undefined)) as typeof layout;
    expect(out.pages[0].items.map((i) => i.widgetId)).toEqual(["cards"]);
    expect(out.variants.builder.pages[0].items).toEqual([]);
  });

  it("forPlatform('mobile') strips the registry's desktop-only widgets; locked safety panels always survive", () => {
    // A (wrongly declared) desktop-only safety control: the registry ignores `platforms` on locked widgets.
    registerWidget({ id: "t-sync-estop", title: "Kill switch", description: "", icon: Shield, defaultSize: { w: 2, h: 2 }, defaultConfig: {}, component: lazy(async () => ({ default: () => null })), locked: true, platforms: ["desktop"] });
    expect(getWidget("staged-build")?.platforms).toEqual(["desktop"]);
    const item = (widgetId: string) => ({ instanceId: widgetId, widgetId, col: 1, row: 1, w: 1, h: 1, config: {} });
    const layout = { pages: [{ id: "p", items: [item("staged-build"), item("t-sync-estop"), item("clock")] }] };
    const phone = forPlatform(layout, "mobile") as typeof layout;
    expect(phone.pages[0].items.map((i) => i.widgetId)).toEqual(["t-sync-estop", "clock"]);
    const desk = forPlatform(layout, "desktop") as typeof layout;
    expect(desk.pages[0].items.map((i) => i.widgetId)).toEqual(["staged-build", "t-sync-estop", "clock"]);
  });

  it("the home layout's storage key is cc.layout (other pages cc.layout.<page>)", () => {
    expect(layoutStorageKey("home")).toBe("cc.layout");
    expect(layoutStorageKey("playplace")).toBe("cc.layout.playplace");
    expect(surfaceOfKey("cc.layout")).toBe("home");
    expect(surfaceOfKey("cc.layout.vault")).toBe("vault");
    expect(surfaceOfKey("cc.settings")).toBe("");
  });

  it("Follow the desktop is off by default: a pull never replaces the phone's layout or theme", async () => {
    useAppearance.setState({ themes: [], activeTheme: "midnight", app: { radius: 9 }, pages: {}, lastReset: null });
    useLayout.getState().resetAll();
    useLayout.getState().renamePage(useLayout.getState().pages[0].id, "Desk");
    await pushUi(1000);
    phoneDevice();
    useAppearance.getState().resetAll();
    useLayout.getState().renamePage(useLayout.getState().pages[0].id, "Phone");
    expect(followDesktop()).toBe(false);
    expect(await pullUi()).toEqual([]);
    expect(useAppearance.getState().activeTheme).toBe("default");
    expect(useLayout.getState().pages[0].name).toBe("Phone");
  });

  it("Copy desktop layout copies only the layout, backs the phone's up, and Restore previous puts it back", async () => {
    useAppearance.setState({ themes: [], activeTheme: "midnight", app: { radius: 9 }, pages: {}, lastReset: null });
    useLayout.getState().resetAll();
    useLayout.getState().renamePage(useLayout.getState().pages[0].id, "Desk");
    await pushUi(1000);
    phoneDevice();
    useAppearance.getState().resetAll();
    useLayout.getState().renamePage(useLayout.getState().pages[0].id, "Phone");
    expect(phoneBackupWhat()).toBeNull();
    expect(await copyDesktopUi({ layouts: true, themes: false })).not.toContain("themes");
    expect(useLayout.getState().pages[0].name).toBe("Desk");
    expect(useAppearance.getState().activeTheme).toBe("default");
    expect(h.store.has(PHONE_BACKUP_KEY)).toBe(true);
    expect(phoneBackupWhat()).toEqual({ layouts: true, themes: false });
    // A theme change made after the copy is not undone by restoring the layout.
    useAppearance.setState({ activeTheme: "ember" });
    expect(restorePhoneBackup()).toBe(true);
    expect(useLayout.getState().pages[0].name).toBe("Phone");
    expect(useAppearance.getState().activeTheme).toBe("ember");
  });

  it("Copy desktop theme copies only the theme", async () => {
    useAppearance.setState({ themes: [], activeTheme: "midnight", app: { radius: 9 }, pages: {}, lastReset: null });
    useLayout.getState().resetAll();
    useLayout.getState().renamePage(useLayout.getState().pages[0].id, "Desk");
    await pushUi(1000);
    phoneDevice();
    useAppearance.getState().resetAll();
    useLayout.getState().renamePage(useLayout.getState().pages[0].id, "Phone");
    expect(await copyDesktopUi({ layouts: false, themes: true })).toEqual(["themes"]);
    expect(useAppearance.getState().activeTheme).toBe("midnight");
    expect(useLayout.getState().pages[0].name).toBe("Phone");
    expect(restorePhoneBackup()).toBe(true);
    expect(useAppearance.getState().activeTheme).toBe("default");
  });

  it("a copy with nothing shared yet says so", async () => {
    await expect(copyDesktopUi({ layouts: true, themes: false })).rejects.toThrow(/hasn't shared/);
  });

  it("turning Follow on backs the phone's own setup up before the first copy replaces it", async () => {
    useAppearance.setState({ themes: [], activeTheme: "midnight", app: { radius: 9 }, pages: {}, lastReset: null });
    await pushUi(1000);
    phoneDevice();
    useAppearance.getState().resetAll();
    setFollowDesktop(true);
    expect(await pullUi()).toContain("themes");
    expect(useAppearance.getState().activeTheme).toBe("midnight");
    expect(restorePhoneBackup()).toBe(true);
    expect(useAppearance.getState().activeTheme).toBe("default");
    // Restoring turns Follow off, so the next pull can't replace it again.
    expect(followDesktop()).toBe(false);
  });

  it("phones that followed by default get the one-time Keep this phone's layout notice", () => {
    expect(followNoticeDue("mobile")).toBe(false); // never synced: nothing to keep
    h.store.set("cc.ui.sync.rev", "abc");
    expect(followNoticeDue("desktop")).toBe(false);
    expect(followNoticeDue("mobile")).toBe(true);
    answerFollowNotice(true);
    expect(followNoticeDue("mobile")).toBe(false);
    expect(followDesktop()).toBe(false);
    h.store.clear();
    h.store.set("cc.ui.sync.rev", "abc");
    answerFollowNotice(false);
    expect(followDesktop()).toBe(true);
    expect(followNoticeDue("mobile")).toBe(false);
  });

  it("the desktop pushes only when saved content changed (not on clicks, windows or page switches)", async () => {
    useLayout.getState().resetAll();
    expect(await pushUi(1000)).toBe("pushed");
    useLayout.getState().setFocused("x");
    useLayout.getState().setEditing(true);
    useLayout.getState().setEditing(false);
    expect(await pushUi(2000)).toBe("same");
    useLayout.getState().renamePage(useLayout.getState().pages[0].id, "Changed");
    expect(await pushUi(3000)).toBe("pushed");
    expect(h.puts).toBe(2);
    expect(lastPushError()).toBe("");
  });

  it("the desktop's push reaches the phone; the same copy twice changes nothing", async () => {
    useAppearance.setState({ themes: [], activeTheme: "midnight", app: { radius: 9 }, pages: {}, lastReset: null });
    await pushUi(1000);
    phoneDevice();
    setFollowDesktop(true);
    useAppearance.getState().resetAll();
    expect(await pullUi()).toContain("themes");
    expect(useAppearance.getState()).toMatchObject({ activeTheme: "midnight", app: { radius: 9 } });
    useAppearance.getState().resetAll();
    expect(await pullUi()).toEqual([]);
    expect(useAppearance.getState().activeTheme).toBe("default");
  });

  it("a sync keeps the phone's page and never lands mid-edit", async () => {
    useLayout.getState().resetAll();
    useLayout.getState().addPage("Two");
    const two = useLayout.getState().activePage;
    await pushUi(1000);
    phoneDevice();
    setFollowDesktop(true);
    useLayout.getState().setEditing(true);
    expect(await pullUi()).toEqual([]);
    useLayout.getState().setEditing(false);
    expect((await pullUi()).length).toBeGreaterThan(0);
    expect(useLayout.getState().activePage).toBe(two);
  });

  it("'Follow the desktop' off keeps this device's own", async () => {
    await pushUi(1000);
    phoneDevice();
    setFollowDesktop(false);
    expect(await pullUi()).toEqual([]);
    expect(h.kv.has(UI_SYNC_KEY)).toBe(true);
  });
});
