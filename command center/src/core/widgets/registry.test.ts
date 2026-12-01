import { describe, expect, it } from "vitest";
import { lazy } from "react";
import { Shield } from "lucide-react";
import { allWidgets, availableOn, availableWidgets, getWidget, isLockedWidget, registerWidget, widgetPlatforms } from "./registry";

// Every page's own panels register on import (the trading kill switch among them), so the
// locked-widget check sees the whole shared registry, not just src/widgets.
import.meta.glob("../../sections/*/panels.tsx", { eager: true });

describe("shared widget registry (core rule: one registry, each platform decides)", () => {
  it("mobile never offers a desktop-only widget; the desktop does", () => {
    const desktopOnly = allWidgets().filter((w) => !w.locked && w.platforms && !w.platforms.includes("mobile"));
    expect(desktopOnly.map((w) => w.id)).toEqual(expect.arrayContaining(["staged-build", "n8n-pipelines", "google-drive"]));
    const mobile = new Set(availableWidgets("home", "mobile").map((w) => w.id));
    const desktop = new Set(availableWidgets("home", "desktop").map((w) => w.id));
    for (const w of desktopOnly) {
      expect(mobile.has(w.id)).toBe(false);
      if ((w.surfaces ?? ["home"]).includes("home")) expect(desktop.has(w.id)).toBe(true);
    }
  });

  it("platforms only ever names UI platforms", () => {
    for (const w of allWidgets()) for (const p of w.platforms ?? []) expect(["desktop", "mobile"]).toContain(p);
  });

  it("no locked widget (safety control) declares platforms", () => {
    const locked = allWidgets().filter((w) => isLockedWidget(w.id));
    expect(locked.length).toBeGreaterThan(0); // the trading kill switch at least
    for (const w of locked) expect({ id: w.id, platforms: w.platforms }).toEqual({ id: w.id, platforms: undefined });
  });

  it("even a wrongly declared locked widget stays available on every platform", () => {
    registerWidget({ id: "t-reg-estop", title: "Stop", description: "", icon: Shield, defaultSize: { w: 1, h: 1 }, defaultConfig: {}, component: lazy(async () => ({ default: () => null })), locked: true, platforms: ["desktop"] });
    const def = getWidget("t-reg-estop")!;
    expect(availableOn(def, "mobile")).toBe(true);
    expect(widgetPlatforms("t-reg-estop")).toBeUndefined();
    expect(availableWidgets("home", "mobile").some((w) => w.id === "t-reg-estop")).toBe(true);
  });
});
