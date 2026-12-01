import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Probe } from "./health";
import { createHealthLoop } from "./health-worker";

const cfg = { base: "https://pc:8443", token: "t", everyMs: 10_000, failEveryMs: 5_000, timeoutMs: 3_000 };

function setup(answer: () => Promise<Response>) {
  const posts: Probe[] = [];
  const fetch = vi.fn(answer);
  const loop = createHealthLoop({ fetch: fetch as unknown as typeof globalThis.fetch, post: (p) => posts.push(p), now: () => 0, rand: () => 0.5 });
  return { loop, fetch, posts };
}

const down = () => Promise.reject(new TypeError("Failed to fetch"));
const up = () => Promise.resolve(new Response("{}", { status: 200 }));
/** Let the probe's awaits settle without moving the clock. */
const flush = () => vi.advanceTimersByTimeAsync(0);

describe("phone heartbeat worker: backoff with jitter, pause / resume / online", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("stop (an unpaired phone): no probe runs, not even on now / resume / online, until a new config", async () => {
    const { loop, fetch } = setup(down);
    loop.onMessage(cfg);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(1);
    loop.onMessage("stop");
    expect(loop.state()).toMatchObject({ failures: 0, scheduled: false });
    loop.onMessage("now");
    loop.onMessage("online");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    loop.onMessage(cfg);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("backs off 5, 10, 20, 40 s after misses, then stays at 60 s", async () => {
    const { loop, fetch, posts } = setup(down);
    loop.onMessage(cfg);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(posts.at(-1)).toMatchObject({ ok: false, timeout: false, detail: "unreachable" });
    for (const [wait, calls] of [
      [5_000, 2],
      [10_000, 3],
      [20_000, 4],
      [40_000, 5],
      [60_000, 6],
      [60_000, 7],
    ] as const) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(fetch).toHaveBeenCalledTimes(calls - 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetch).toHaveBeenCalledTimes(calls);
    }
    loop.stop();
  });

  it("a success resets to the normal 10 s cadence", async () => {
    let ok = false;
    const { loop, fetch } = setup(() => (ok ? up() : down()));
    loop.onMessage(cfg);
    await flush();
    await vi.advanceTimersByTimeAsync(5_000); // 2nd miss
    ok = true;
    await vi.advanceTimersByTimeAsync(10_000); // 3rd probe answers
    expect(loop.state().failures).toBe(0);
    const n = fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetch).toHaveBeenCalledTimes(n + 1);
    loop.stop();
  });

  it("pause stops probing; resume probes at once", async () => {
    const { loop, fetch } = setup(up);
    loop.onMessage(cfg);
    await flush();
    loop.onMessage("pause");
    expect(loop.state()).toMatchObject({ paused: true, scheduled: false });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    loop.onMessage("resume");
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(loop.state().scheduled).toBe(true);
    loop.stop();
  });

  it("online forgets the backoff and probes now", async () => {
    const { loop, fetch } = setup(down);
    loop.onMessage(cfg);
    await flush();
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(loop.state().failures).toBe(3);
    loop.onMessage("online");
    await flush();
    expect(fetch).toHaveBeenCalledTimes(4);
    // That probe missed again: the backoff starts over at 5 s, not 40 s.
    expect(loop.state().failures).toBe(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetch).toHaveBeenCalledTimes(5);
    loop.stop();
  });

  it("an abort is reported as a timeout", async () => {
    const { loop, posts } = setup(() => Promise.reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    loop.onMessage(cfg);
    await flush();
    expect(posts[0]).toEqual({ ok: false, timeout: true, detail: "no answer" });
    loop.stop();
  });
});
