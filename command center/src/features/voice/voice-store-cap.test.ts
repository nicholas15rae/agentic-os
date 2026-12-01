import { beforeEach, describe, expect, it } from "vitest";
import { PER_THREAD, PHONE_PER_THREAD, capTurns, isOpenCard, onPhone, threadCap, useBubble, useVoice, type VoiceTurn } from "./voice-store";
import { DEFAULT_BUBBLE } from "./bubble";

const line = (i: number, extra: Partial<VoiceTurn> = {}): VoiceTurn => ({ id: `t${i}`, who: "agent", text: `line ${i}`, thread: "auto", at: 1000 + i, ...extra });
const many = (n: number) => Array.from({ length: n }, (_, i) => line(i));

describe("voice-store phone cap (UI Phase 1 item 5)", () => {
  it("the desktop keeps PER_THREAD per thread", () => {
    expect(capTurns(many(PER_THREAD + 10), false)).toHaveLength(PER_THREAD);
  });

  it("the phone keeps PHONE_PER_THREAD settled turns, newest first", () => {
    const out = capTurns(many(100), true);
    expect(out).toHaveLength(PHONE_PER_THREAD);
    expect(out[0].id).toBe(`t${100 - PHONE_PER_THREAD}`);
    expect(out.at(-1)?.id).toBe("t99");
  });

  it("the phone never evicts a pending memory card or an approval packet, and they don't use a slot", () => {
    const memory = line(1, { pendingMemory: [{ id: "m1", text: "Nic likes jazz" } as never] });
    const approval = line(2, { dispatch: { id: "d1", state: "pending", priority: "normal", reason: "", tasks: [] } });
    const held = line(3, { dispatch: { id: "d2", state: "held", priority: "normal", reason: "", tasks: [] } });
    const turns = [memory, approval, held, ...many(100).map((t, i) => ({ ...t, id: `n${i}`, at: 5000 + i }))];
    const out = capTurns(turns, true);
    expect(out.map((t) => t.id)).toEqual(expect.arrayContaining(["t1", "t2", "t3"]));
    expect(out.filter((t) => !isOpenCard(t))).toHaveLength(PHONE_PER_THREAD);
    // Order is kept.
    expect(out.slice(0, 3).map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
  });

  it("an answered memory card and a queued packet are settled (evictable)", () => {
    expect(isOpenCard({ pendingMemory: [{ id: "m" } as never], memoryEnd: "saved" })).toBe(false);
    expect(isOpenCard({ dispatch: { id: "d", state: "queued", priority: "normal", reason: "", tasks: [] } })).toBe(false);
  });

  it("the phone cap covers the HUD page, the Android app and the browser PWA; the desktop app keeps the full cap", () => {
    expect(onPhone(true, "desktop")).toBe(true);
    expect(onPhone(false, "mobile")).toBe(true); // Android app or PWA: both are the mobile UI platform
    expect(onPhone(false, "desktop")).toBe(false);
  });

  it("outside the desktop app (here: no Tauri, the PWA's platform) the device cap is the phone's", () => {
    expect(threadCap()).toBe(PHONE_PER_THREAD);
  });

  it("threads are capped separately", () => {
    const a = many(70);
    const b = many(70).map((t, i) => ({ ...t, id: `b${i}`, thread: "coder" as const }));
    const out = capTurns([...a, ...b], true);
    expect(out.filter((t) => t.thread === "auto")).toHaveLength(PHONE_PER_THREAD);
    expect(out.filter((t) => t.thread === "coder")).toHaveLength(PHONE_PER_THREAD);
  });
});

describe("bubble prefs: close rules", () => {
  beforeEach(() => {
    useBubble.setState({ ...DEFAULT_BUBBLE, pills: 0 });
    useVoice.setState({ state: "idle", held: null });
  });

  it("close is refused with no status pill on screen (the bubble is the only stop)", () => {
    expect(useBubble.getState().close()).toBe(false);
    expect(useBubble.getState().hidden).toBe(false);
  });

  it("close is refused while Tony is busy, allowed at rest with a pill mounted", () => {
    const unmount = useBubble.getState().pillMounted();
    useVoice.setState({ state: "speaking" });
    expect(useBubble.getState().close()).toBe(false);
    useVoice.setState({ state: "idle" });
    expect(useBubble.getState().close()).toBe(true);
    expect(useBubble.getState().hidden).toBe(true);
    unmount();
    expect(useBubble.getState().pills).toBe(0);
  });

  it("show and reset bring it back", () => {
    useBubble.setState({ hidden: true, side: "left", x: 0.1, y: 0.4, scale: 0.7 });
    useBubble.getState().show();
    expect(useBubble.getState().hidden).toBe(false);
    useBubble.setState({ hidden: true });
    useBubble.getState().reset();
    expect(useBubble.getState()).toMatchObject({ hidden: false, side: "center", scale: 1 });
  });

  it("place sanitises its input", () => {
    useBubble.getState().place({ x: 5, y: -1, side: "left" });
    expect(useBubble.getState()).toMatchObject({ x: 1, y: 0, side: "left" });
  });
});
