import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOUBLE_TAP_MS, createPillTaps, type PillTaps } from "./pill-taps";

/** The pill's tap sequencer as a pure state machine (mobile UI pass item 1). */

let busy = false;
const onStop = vi.fn();
const onSingle = vi.fn();
const onDouble = vi.fn();
const make = () => createPillTaps({ isBusy: () => busy, onStop, onSingle, onDouble });
/** A quick press released as a tap. */
const tap = (t: PillTaps) => {
  t.press();
  t.tap();
};

beforeEach(() => {
  vi.useFakeTimers();
  busy = false;
  for (const f of [onStop, onSingle, onDouble]) f.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("createPillTaps", () => {
  it("keeps the window short (~250 ms)", () => {
    expect(DOUBLE_TAP_MS).toBeLessThanOrEqual(300);
    expect(DOUBLE_TAP_MS).toBeGreaterThanOrEqual(200);
  });

  it("a resting tap waits the window, then is a single", () => {
    const t = make();
    tap(t);
    expect(t.pending()).toBe(true);
    vi.advanceTimersByTime(DOUBLE_TAP_MS - 1);
    expect(onSingle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onSingle).toHaveBeenCalledTimes(1);
    expect(onDouble).not.toHaveBeenCalled();
    expect(t.pending()).toBe(false);
  });

  it("a second press inside the window, released as a tap: a double, never a single", () => {
    const t = make();
    tap(t);
    vi.advanceTimersByTime(DOUBLE_TAP_MS - 10);
    tap(t);
    vi.advanceTimersByTime(1000);
    expect(onDouble).toHaveBeenCalledTimes(1);
    expect(onSingle).not.toHaveBeenCalled();
  });

  it("the window runs to the second press's start: a slow second release still counts", () => {
    const t = make();
    tap(t);
    vi.advanceTimersByTime(200);
    t.press();
    vi.advanceTimersByTime(200); // past the window by release, but it began in time
    expect(onSingle).not.toHaveBeenCalled();
    t.tap();
    expect(onDouble).toHaveBeenCalledTimes(1);
  });

  it("two taps further apart are two singles", () => {
    const t = make();
    tap(t);
    vi.advanceTimersByTime(DOUBLE_TAP_MS + 50);
    tap(t);
    vi.advanceTimersByTime(DOUBLE_TAP_MS);
    expect(onSingle).toHaveBeenCalledTimes(2);
    expect(onDouble).not.toHaveBeenCalled();
  });

  it("a busy tap stops at once, with nothing pending", () => {
    busy = true;
    const t = make();
    tap(t);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(t.pending()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(onSingle).not.toHaveBeenCalled();
  });

  it("busy tap, then a second tap in the window: stop at once, then the double", () => {
    busy = true;
    const t = make();
    tap(t);
    busy = false;
    vi.advanceTimersByTime(80);
    tap(t);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onDouble).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(onSingle).not.toHaveBeenCalled();
  });

  it("two busy taps in a row: the second is the double (lock), not a second stop", () => {
    busy = true;
    const t = make();
    tap(t);
    tap(t);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onDouble).toHaveBeenCalledTimes(1);
  });

  it("a third tap after a double starts afresh", () => {
    const t = make();
    tap(t);
    tap(t);
    vi.advanceTimersByTime(10);
    tap(t);
    vi.advanceTimersByTime(DOUBLE_TAP_MS);
    expect(onDouble).toHaveBeenCalledTimes(1);
    expect(onSingle).toHaveBeenCalledTimes(1);
  });

  it("lateTap completes a double begun in time, and is nothing on its own", () => {
    const t = make();
    t.press();
    t.lateTap();
    vi.advanceTimersByTime(1000);
    expect(onDouble).not.toHaveBeenCalled();
    expect(onSingle).not.toHaveBeenCalled();
    busy = true;
    tap(t);
    vi.advanceTimersByTime(100);
    t.press();
    t.lateTap();
    expect(onDouble).toHaveBeenCalledTimes(1);
  });

  it("a second press after the window is not a double", () => {
    busy = true;
    const t = make();
    tap(t);
    vi.advanceTimersByTime(DOUBLE_TAP_MS + 1);
    t.press();
    t.lateTap();
    expect(onDouble).not.toHaveBeenCalled();
  });

  it("a second press that moves away (drop) lets the held single run", () => {
    const t = make();
    tap(t);
    vi.advanceTimersByTime(100);
    t.press();
    vi.advanceTimersByTime(1000);
    expect(onSingle).not.toHaveBeenCalled(); // held back while the press is down
    t.drop();
    expect(onSingle).toHaveBeenCalledTimes(1);
    expect(onDouble).not.toHaveBeenCalled();
  });

  it("a first press that moves away is nothing", () => {
    const t = make();
    t.press();
    t.drop();
    vi.advanceTimersByTime(1000);
    expect(onSingle).not.toHaveBeenCalled();
  });

  it("cancel (a long-press) drops a held single and forgets the last tap", () => {
    const t = make();
    tap(t);
    t.press();
    t.cancel();
    vi.advanceTimersByTime(1000);
    expect(onSingle).not.toHaveBeenCalled();
    tap(t);
    vi.advanceTimersByTime(DOUBLE_TAP_MS);
    expect(onSingle).toHaveBeenCalledTimes(1);
    expect(onDouble).not.toHaveBeenCalled();
  });
});
