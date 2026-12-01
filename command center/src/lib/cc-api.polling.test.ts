import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ down: false, back: [] as (() => void)[] }));
const gateway = vi.fn();
vi.mock("@/lib/gateway", () => ({ gateway: (...a: unknown[]) => gateway(...a), GatewayError: class extends Error {}, authHeader: () => ({}), requestToken: () => "" }));
vi.mock("@/stores/settings", () => ({ useSettings: Object.assign(() => "", { getState: () => ({ gatewayUrl: "http://127.0.0.1:8080" }) }) }));
vi.mock("@/features/lifecycle/health-store", () => ({
  isGatewayDown: () => h.down,
  onGatewayBack: (fn: () => void) => {
    h.back.push(fn);
    return () => undefined;
  },
}));

import { _focusListenerCount, hasCachedData, watchCollection } from "./cc-api";

const listeners = new Map<string, Set<() => void>>();
const win = {
  addEventListener: vi.fn((t: string, f: () => void) => void (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(f)),
  removeEventListener: vi.fn((t: string, f: () => void) => void listeners.get(t)?.delete(f)),
};
const focus = () => listeners.get("focus")?.forEach((f) => f());
const calls = (c: string) => gateway.mock.calls.filter(([p]) => String(p).startsWith(`/api/cc/c/${c}?`)).length;

describe("cc-api sync loop", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", { hidden: false });
    listeners.clear();
    gateway.mockReset();
    gateway.mockImplementation(async (p: string) => (p.includes("/api/cc/c/notes") ? { items: [{ id: "n1", _created: 1, _updated: 1 }], now: 10 } : { items: [], now: 10 }));
    h.down = false;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps one focus listener per collection however often views mount, and removes it with the last", async () => {
    const offs = [watchCollection("ideas", () => undefined), watchCollection("ideas", () => undefined)];
    offs.push(watchCollection("ideas", () => undefined));
    offs[0]();
    offs.push(watchCollection("ideas", () => undefined));
    await vi.advanceTimersByTimeAsync(0);
    expect(listeners.get("focus")?.size).toBe(1);
    focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("ideas")).toBe(2); // the first tick + one focus, not one per mount
    offs.slice(1).forEach((f) => f());
    expect(listeners.get("focus")?.size ?? 0).toBe(0);
    expect(_focusListenerCount()).toBe(0);
  });

  it("a second view while the first sync is in flight doesn't start a second loop", async () => {
    const a = watchCollection("goals", () => undefined);
    const b = watchCollection("goals", () => undefined);
    await vi.advanceTimersByTimeAsync(6000);
    expect(calls("goals")).toBe(2); // first tick + one 6 s tick
    a();
    b();
  });

  it("while the gateway is down: one first attempt, then skips background ticks and focus syncs, and resyncs when it's back", async () => {
    h.down = true;
    const off = watchCollection("reminders", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    // A collection with nothing cached still tries once.
    expect(calls("reminders")).toBe(1);
    await vi.advanceTimersByTimeAsync(6000 * 3);
    focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("reminders")).toBe(1);
    h.down = false;
    h.back.forEach((f) => f());
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("reminders")).toBe(2);
    off();
  });

  it("a failed first attempt while down counts as tried (no retry storm); a hidden app waits for its first", async () => {
    h.down = true;
    gateway.mockImplementation(async () => {
      throw new Error("Gateway unreachable");
    });
    const off = watchCollection("projects", () => undefined);
    await vi.advanceTimersByTimeAsync(6000 * 3);
    expect(calls("projects")).toBe(1);
    off();
    vi.stubGlobal("document", { hidden: true });
    const off2 = watchCollection("cues", () => undefined);
    await vi.advanceTimersByTimeAsync(6000 * 2);
    expect(calls("cues")).toBe(0);
    off2();
  });

  it("hasCachedData is true only while a view shows synced rows (memory only)", async () => {
    expect(hasCachedData()).toBe(false);
    const off = watchCollection("notes", () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(hasCachedData()).toBe(true);
    off();
    expect(hasCachedData()).toBe(false);
  });
});
