import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/native-ext", () => ({ xcmd: vi.fn(), onExtEvent: vi.fn() }));
const desk = vi.hoisted(() => ({ app: false }));
vi.mock("@/lib/platform-detect", async (orig) => ({ ...(await orig<typeof import("@/lib/platform-detect")>()), isDesktopApp: () => desk.app }));

import { BACK_ONLINE_DEBOUNCE_MS, healthWorkerConfig, isGatewayDown, onBrowserOnline, onGatewayBack, useHealth } from "./health-store";
import { foldProbe, UNKNOWN_HEALTH } from "./health";

const miss = { ok: false as const, timeout: false, detail: "unreachable" };
const fold = (p: Parameters<typeof foldProbe>[1]) => useHealth.getState().set(foldProbe(useHealth.getState().health, p, Date.now()));

describe("the phone heartbeat's config", () => {
  it("an unpaired phone (no or junk address) stops the probe instead of fetching a relative path", () => {
    for (const url of ["", "   ", "abc-token-pasted", "/api"]) expect(healthWorkerConfig(url, "t")).toBe("stop");
  });
  it("a paired phone probes its gateway (trailing slash trimmed)", () => {
    expect(healthWorkerConfig("https://10.0.0.5:8443/", "t")).toMatchObject({ base: "https://10.0.0.5:8443", token: "t" });
  });
});

describe("isGatewayDown and the back-online resync", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useHealth.setState({ health: UNKNOWN_HEALTH, webview: null, browserOnline: true });
  });
  afterEach(() => vi.useRealTimers());

  it("down only after two misses in a row (one miss is just Reconnecting)", () => {
    expect(isGatewayDown()).toBe(false);
    fold(miss);
    expect(isGatewayDown()).toBe(false);
    fold(miss);
    expect(isGatewayDown()).toBe(true);
    fold({ ok: true, latencyMs: 20 });
    expect(isGatewayDown()).toBe(false);
  });

  it("the device being offline is down", () => {
    onBrowserOnline(false);
    expect(isGatewayDown()).toBe(true);
    onBrowserOnline(true);
    expect(isGatewayDown()).toBe(false);
  });

  it("the desktop app's loopback gateway is never down just because the PC has no network", () => {
    desk.app = true;
    try {
      onBrowserOnline(false);
      expect(isGatewayDown()).toBe(false);
      // Real heartbeat misses still count on the desktop.
      fold(miss);
      fold(miss);
      expect(isGatewayDown()).toBe(true);
    } finally {
      desk.app = false;
      onBrowserOnline(true);
    }
  });

  it("a request from this window that got an answer in the last 15 s overrides the heartbeat", () => {
    fold(miss);
    fold(miss);
    useHealth.setState({ webview: { ok: true, at: Date.now(), origin: "x" } });
    expect(isGatewayDown()).toBe(false);
    vi.advanceTimersByTime(16_000);
    expect(isGatewayDown()).toBe(true);
  });

  it("down → online fires the resync once, debounced", () => {
    const fn = vi.fn();
    const off = onGatewayBack(fn);
    fold(miss);
    fold(miss);
    fold({ ok: true, latencyMs: 20 });
    fold(miss);
    fold(miss);
    fold({ ok: true, latencyMs: 20 }); // flapping
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(BACK_ONLINE_DEBOUNCE_MS);
    expect(fn).toHaveBeenCalledTimes(1);
    off();
  });

  it("no resync if it went down again within the debounce, or was never down", () => {
    const fn = vi.fn();
    const off = onGatewayBack(fn);
    fold({ ok: true, latencyMs: 20 });
    vi.advanceTimersByTime(BACK_ONLINE_DEBOUNCE_MS * 2);
    expect(fn).not.toHaveBeenCalled();
    fold(miss);
    fold(miss);
    fold({ ok: true, latencyMs: 20 });
    fold(miss);
    fold(miss);
    vi.advanceTimersByTime(BACK_ONLINE_DEBOUNCE_MS * 2);
    expect(fn).not.toHaveBeenCalled();
    off();
  });

  it("the network coming back counts as back online", () => {
    const fn = vi.fn();
    const off = onGatewayBack(fn);
    onBrowserOnline(false);
    onBrowserOnline(true);
    vi.advanceTimersByTime(BACK_ONLINE_DEBOUNCE_MS);
    expect(fn).toHaveBeenCalledTimes(1);
    off();
  });
});
