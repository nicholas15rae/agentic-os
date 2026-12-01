import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The phone's mic gate against the desktop mirror (mobile UI pass item 1). The 10 s poll still
 * only ever locks, but a stale "off" (the desktop hasn't applied this phone's unlock yet, or its
 * mirror is old) must not re-lock a mic the user has just unlocked here: that re-lock is what
 * brought the "Mic is locked off" toast back on the Agents screen and the Language Hub.
 */
const h = vi.hoisted(() => ({ remote: false as unknown, posts: [] as unknown[] }));
vi.mock("@/lib/platform", () => ({ isTauri: () => false, cmd: vi.fn(), onNativeEvent: async () => () => undefined }));
vi.mock("@/lib/gateway", () => ({
  gateway: vi.fn(async (path: string, init?: { body?: string }) => {
    if (path === "/api/os/inbox") {
      h.posts.push(JSON.parse(init?.body ?? "null"));
      return { ok: true };
    }
    return { voice: { micEnabled: h.remote } };
  }),
}));

import { hydrateMic, micEnabled, pollLocks, requestMicEnabled, resetMicGateForTests } from "./mic-gate";

beforeEach(() => {
  vi.useFakeTimers();
  resetMicGateForTests();
  h.remote = false;
  h.posts = [];
});
afterEach(() => {
  resetMicGateForTests();
  vi.useRealTimers();
});

describe("pollLocks (pure)", () => {
  it("locks only on an off reading after the desktop was seen on", () => {
    expect(pollLocks(false, true)).toBe(true);
    expect(pollLocks(false, false)).toBe(false);
    expect(pollLocks(true, true)).toBe(false);
    expect(pollLocks(undefined, true)).toBe(false);
  });
});

describe("phone mic gate", () => {
  it("hydrates locked when the desktop says off (fail closed)", async () => {
    await hydrateMic();
    expect(micEnabled()).toBe(false);
  });

  it("an unlock here survives the desktop's stale 'off' on the next polls", async () => {
    await hydrateMic();
    expect(await requestMicEnabled(true)).toBe(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.posts).toContainEqual({ kind: "command", payload: { micEnabled: true } });
    expect(micEnabled()).toBe(true);
  });

  it("a desktop lock after it was seen on still locks the phone", async () => {
    await hydrateMic();
    await requestMicEnabled(true);
    h.remote = true; // the desktop applied the unlock
    await vi.advanceTimersByTimeAsync(10_000);
    expect(micEnabled()).toBe(true);
    h.remote = false; // then the desktop locked
    await vi.advanceTimersByTimeAsync(10_000);
    expect(micEnabled()).toBe(false);
  });

  it("hydrated live: a desktop lock locks the phone on the next poll (unchanged)", async () => {
    h.remote = true;
    await hydrateMic();
    expect(micEnabled()).toBe(true);
    h.remote = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(micEnabled()).toBe(false);
  });

  it("the poll never unlocks", async () => {
    await hydrateMic();
    h.remote = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(micEnabled()).toBe(false);
  });
});
