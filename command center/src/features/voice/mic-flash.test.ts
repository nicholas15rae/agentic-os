import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMicFlash } from "./MicLockBadge";

/**
 * The locked-mic badge flash. An unlock clears `useMicFlash.at` to 0 (clearMicLockedState); the
 * hook's effect then re-runs: the previous run's cleanup cancels its off-timer, so the cleared run
 * must turn the flash off itself, or the badge stays flashing for good once the mic locks again.
 */
describe("runMicFlash", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("flashes for the window, then goes off", () => {
    let on = false;
    runMicFlash(1000, (v) => (on = v), 1200);
    expect(on).toBe(true);
    vi.advanceTimersByTime(1199);
    expect(on).toBe(true);
    vi.advanceTimersByTime(1);
    expect(on).toBe(false);
  });

  it("a clear mid-flash (unlock) turns it off at once and for good", () => {
    let on = false;
    const set = (v: boolean) => (on = v);
    const cleanup = runMicFlash(1000, set, 1200);
    expect(on).toBe(true);
    // React: `at` changed to 0 -> the old run's cleanup, then the new run.
    cleanup?.();
    runMicFlash(0, set, 1200);
    expect(on).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(on).toBe(false);
  });

  it("nothing to clean up when cleared", () => {
    expect(runMicFlash(0, () => undefined)).toBeUndefined();
  });
});
