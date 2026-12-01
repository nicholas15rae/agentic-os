import { afterEach, describe, expect, it, vi } from "vitest";
import { isAndroidApp, isDesktopApp, isTauri, uiPlatform } from "./platform-detect";
import * as platform from "./platform";
import * as settings from "@/stores/settings";

const tauri = (on: boolean) => vi.stubGlobal("window", on ? { __TAURI_INTERNALS__: {} } : {});

describe("which app this is", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("browser (PWA): not Tauri, not the desktop app, mobile UI", () => {
    expect([isTauri(), isAndroidApp(), isDesktopApp(), uiPlatform()]).toEqual([false, false, false, "mobile"]);
  });

  it("desktop app: Tauri on the PC, desktop UI", () => {
    tauri(true);
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/130" });
    expect([isTauri(), isAndroidApp(), isDesktopApp(), uiPlatform()]).toEqual([true, false, true, "desktop"]);
  });

  it("Android app: Tauri but never the desktop app, mobile UI", () => {
    tauri(true);
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 14; SM-S901W) wv" });
    expect([isTauri(), isAndroidApp(), isDesktopApp(), uiPlatform()]).toEqual([true, true, false, "mobile"]);
  });

  it("lib/platform and stores/settings re-export the same functions", () => {
    expect(platform.isDesktopApp).toBe(isDesktopApp);
    expect(platform.isAndroidApp).toBe(isAndroidApp);
    expect(platform.uiPlatform).toBe(uiPlatform);
    expect(settings.isDesktopApp).toBe(isDesktopApp);
    expect(settings.isAndroidApp).toBe(isAndroidApp);
  });
});
