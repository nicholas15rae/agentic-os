// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { _resetSharedPolls, sharedState, subscribeShared } from "./shared-poll";
import { pickViewport } from "./viewport-store";

afterEach(() => {
  _resetSharedPolls();
  vi.useRealTimers();
});

describe("shared poll", () => {
  it("three charts on one key make one request and all see the result", async () => {
    const fn = vi.fn(async () => 7);
    const notes = [vi.fn(), vi.fn(), vi.fn()];
    const offs = notes.map((n) => subscribeShared("bars|SPY", fn, 60_000, n));
    await vi.waitFor(() => expect(sharedState<number>("bars|SPY").data).toBe(7));
    expect(fn).toHaveBeenCalledTimes(1);
    for (const n of notes) expect(n).toHaveBeenCalled();
    offs.forEach((off) => off());
  });

  it("keeps the last data on an error and reports it", async () => {
    let fail = false;
    const fn = vi.fn(async () => {
      if (fail) throw new Error("bridge down");
      return 1;
    });
    vi.useFakeTimers();
    const off = subscribeShared("k", fn, 1_000, () => {});
    await vi.waitFor(() => expect(sharedState<number>("k").data).toBe(1));
    fail = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sharedState<number>("k")).toMatchObject({ data: 1, error: "bridge down", loading: false });
    off();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fn).toHaveBeenCalledTimes(2); // stopped polling once nobody listens
  });

  it("a resubscribe within the cache window shows the cached data and refetches at once", async () => {
    let n = 0;
    const fn = vi.fn(async () => ++n);
    vi.useFakeTimers();
    const off = subscribeShared("bars|A", fn, 600_000, () => {});
    await vi.waitFor(() => expect(sharedState<number>("bars|A").data).toBe(1));
    off(); // switched to ticker B
    await vi.advanceTimersByTimeAsync(10_000);
    const off2 = subscribeShared("bars|A", fn, 600_000, () => {}); // back to A
    expect(sharedState<number>("bars|A").data).toBe(1); // cached data shown while refetching
    await vi.waitFor(() => expect(sharedState<number>("bars|A").data).toBe(2));
    expect(fn).toHaveBeenCalledTimes(2);
    off2();
  });
});

describe("viewport per view", () => {
  it("linked charts share one window; a window for another ticker / range is ignored", () => {
    const s = { linked: { key: "SPY|5m|5d", vp: { start: 1, end: 2 } }, local: { zones: { key: "GLD|1d|1y", vp: { start: 3, end: 4 } } } };
    expect(pickViewport(s, "price", true, "SPY|5m|5d")).toEqual({ start: 1, end: 2 });
    expect(pickViewport(s, "drawing", true, "QQQ|5m|5d")).toBeNull();
    expect(pickViewport(s, "zones", false, "GLD|1d|1y")).toEqual({ start: 3, end: 4 });
    expect(pickViewport(s, "price", false, "SPY|5m|5d")).toBeNull();
  });
});
