// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  micOn: true,
  toggleListening: vi.fn(),
  setMicEnabled: vi.fn(async (on: boolean) => on),
  micListeners: [] as ((on: boolean) => void)[],
  toasts: [] as { id: string; title: string }[],
  push: vi.fn(),
  dismiss: vi.fn(),
  flashAt: 0,
  flash: vi.fn(),
  go: vi.fn(),
  requestSettingsTab: vi.fn(),
}));

vi.mock("@/features/voice/voice-controller", () => ({ toggleListening: h.toggleListening, setMicEnabled: h.setMicEnabled }));
vi.mock("@/features/voice/mic-gate", () => ({ MIC_LOCKED_MSG: "Mic locked off", micEnabled: () => h.micOn, onMicChange: (fn: (on: boolean) => void) => void h.micListeners.push(fn) }));
vi.mock("@/features/voice/MicLockBadge", () => ({
  flashMicLock: h.flash,
  useMicFlash: { getState: () => ({ at: h.flashAt }), setState: (p: { at: number }) => void (h.flashAt = p.at) },
  useMicIndicator: () => (h.micOn ? "armed" : "locked"),
  MicLockBadgeView: ({ kind }: { kind: string }) => createElement("span", { "data-mic": kind }),
}));
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ toasts: h.toasts, push: h.push, dismiss: h.dismiss }) } }));
vi.mock("@/stores/nav", () => ({ useNav: { getState: () => ({ go: h.go }) } }));
vi.mock("@/sections/settings/settings-tab", () => ({ requestSettingsTab: h.requestSettingsTab }));
vi.mock("@/features/voice/VoiceParts", () => ({ STATE_DOT: new Proxy({}, { get: () => "bg-teal" }) }));
vi.mock("@/stores/settings", () => ({ useSettings: () => ({ callsign: "GABAGOUL", subtitle: "TONY ACTIVE" }) }));
vi.mock("@/features/os/os-store", () => ({ useOsName: () => "Tony" }));

import { LONG_PRESS_MS, StatusPillView, createLongPress, createPillPress, createPillTapper, openVoiceSettings } from "./StatusPill";
import * as launch from "@/features/voice/voice-launch";
import { clearMicLockedState, isPillGesture, lockMicFromPill, micLockedToast, pillSingleTap, pillTap } from "@/features/voice/voice-launch";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { DOUBLE_TAP_MS } from "@/features/voice/pill-taps";
import { pressIsStop } from "@/features/voice/voice-status";
import { useBubble, useVoice, type VoiceState } from "@/features/voice/voice-store";
import { DEFAULT_BUBBLE, EDGE_MARGIN, bubbleToPx } from "@/features/voice/bubble";

const setState = (state: VoiceState) => useVoice.setState({ state, held: null });

// A stand-in for the pill's DOM element and for a release event on it. `isTrusted` and `target` are
// set as own properties (a real browser event gets them from the input that made it).
const pillEl = { closest: (sel: string) => (sel === "[data-status-pill]" ? pillEl : null) };
const otherEl = { closest: () => null };
const gesture = ({ trusted = true, target = pillEl as object } = {}): Event =>
  Object.create(Event.prototype, { isTrusted: { value: trusted }, target: { value: target } }) as Event;

beforeEach(() => {
  h.micOn = true;
  h.toasts = [];
  h.flashAt = 0;
  for (const f of [h.toggleListening, h.setMicEnabled, h.push, h.dismiss, h.flash, h.go, h.requestSettingsTab]) f.mockClear();
  useBubble.setState({ ...DEFAULT_BUBBLE, pills: 0 });
  setState("idle");
});

afterEach(() => vi.useRealTimers());

describe("status pill tap (same path as an orb tap)", () => {
  it("unlocked: a tap toggles listening", () => {
    pillTap();
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
    expect(h.push).not.toHaveBeenCalled();
  });

  it("locked at rest: a tap only toasts and never starts listening", () => {
    h.micOn = false;
    pillTap();
    expect(h.toggleListening).not.toHaveBeenCalled();
    expect(h.push).toHaveBeenCalledWith(expect.objectContaining({ title: "Mic locked off" }));
    expect(h.flash).toHaveBeenCalled();
  });

  it("locked while Tony speaks: a tap stops him", () => {
    h.micOn = false;
    setState("speaking");
    pillTap();
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
  });

  it("while a confirmation card waits: exactly today's orb behaviour (toggle unlocked, toast locked)", () => {
    setState("confirming");
    pillTap();
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
    h.micOn = false;
    pillTap();
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
    expect(h.push).toHaveBeenCalledTimes(1);
  });

  it("the busy tap (the stop) leaves a closed bubble closed", () => {
    setState("speaking");
    useBubble.setState({ hidden: true });
    pillTap();
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
    expect(useBubble.getState().hidden).toBe(true);
  });
});

describe("long-press", () => {
  it("fires after ~500 ms, opens Settings → Voice and never toggles", () => {
    vi.useFakeTimers();
    const lp = createLongPress({ onLongPress: openVoiceSettings });
    lp.down(10, 10);
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(h.go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(h.requestSettingsTab).toHaveBeenCalledWith("voice");
    expect(h.go).toHaveBeenCalledWith("settings");
    // The release after a long-press is not a tap.
    expect(lp.up()).toBe("long");
    expect(h.toggleListening).not.toHaveBeenCalled();
  });

  it("a quick press is a tap", () => {
    vi.useFakeTimers();
    const fire = vi.fn();
    const lp = createLongPress({ onLongPress: fire });
    lp.down(0, 0);
    vi.advanceTimersByTime(120);
    expect(lp.up()).toBe("tap");
    vi.advanceTimersByTime(1000);
    expect(fire).not.toHaveBeenCalled();
  });

  it("moving the finger cancels both the long-press and the tap", () => {
    vi.useFakeTimers();
    const fire = vi.fn();
    const lp = createLongPress({ onLongPress: fire });
    lp.down(0, 0);
    lp.move(3, 3);
    lp.move(12, 0);
    vi.advanceTimersByTime(1000);
    expect(fire).not.toHaveBeenCalled();
    expect(lp.up()).toBe("none");
  });

  it("cancel (pointer left / cancelled) fires nothing", () => {
    vi.useFakeTimers();
    const fire = vi.fn();
    const lp = createLongPress({ onLongPress: fire });
    lp.down(0, 0);
    lp.cancel();
    vi.advanceTimersByTime(1000);
    expect(fire).not.toHaveBeenCalled();
    expect(lp.up()).toBe("none");
  });
});

describe("long-press never swallows a stop (Tony busy)", () => {
  // The pill's own press (the factory StatusPill wires): its long-press opens Settings (h.go).
  const opened = () => h.go.mock.calls.some((c) => c[0] === "settings");

  it("StatusPill wires exactly createPillPress", () => {
    const src = readFileSync(fileURLToPath(new URL("./StatusPill.tsx", import.meta.url)), "utf8");
    expect(src).toMatch(/createPillPress = \(\): LongPress => createLongPress\(\{ onLongPress: openVoiceSettings, canArm: \(\) => !pressIsStop\(useVoice\.getState\(\)\.state\) \}\)/);
    expect(src).toContain("press.current ??= createPillPress();");
  });

  it.each(["speaking", "thinking", "holding", "listening", "transcribing", "confirming"] as VoiceState[])("while %s, a held press never opens settings and is a tap on release", (s) => {
    vi.useFakeTimers();
    setState(s);
    expect(pressIsStop(s)).toBe(true);
    const lp = createPillPress();
    lp.down(0, 0);
    vi.advanceTimersByTime(LONG_PRESS_MS * 4);
    expect(opened()).toBe(false);
    expect(lp.up()).toBe("tap");
  });

  it("while busy, a shaky press still ends as a tap", () => {
    setState("speaking");
    const lp = createPillPress();
    lp.down(0, 0);
    lp.move(30, 20);
    expect(lp.up()).toBe("tap");
  });

  it("idle and error still arm the long-press", () => {
    vi.useFakeTimers();
    for (const s of ["idle", "error"] as VoiceState[]) {
      h.go.mockClear();
      setState(s);
      const lp = createPillPress();
      lp.down(0, 0);
      vi.advanceTimersByTime(LONG_PRESS_MS);
      expect(h.go).toHaveBeenCalledTimes(1);
      expect(lp.up()).toBe("long");
    }
  });

  it("Tony starting to speak during the hold turns the press back into a tap", () => {
    vi.useFakeTimers();
    const lp = createPillPress();
    lp.down(0, 0);
    vi.advanceTimersByTime(200);
    setState("speaking");
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(opened()).toBe(false);
    expect(lp.up()).toBe("tap");
  });

  it("pressed at rest, Tony starts speaking, then the finger moves 30 px: still a tap (the stop)", () => {
    vi.useFakeTimers();
    const lp = createPillPress();
    lp.down(0, 0);
    expect(lp.isArmed()).toBe(true);
    vi.advanceTimersByTime(100);
    setState("speaking");
    lp.move(30, 0);
    expect(lp.isArmed()).toBe(false);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(opened()).toBe(false);
    expect(lp.up()).toBe("tap");
  });

  it("a stop press released after Tony went to rest is only 'late' (never a tap, never opens the mic)", () => {
    vi.useFakeTimers();
    setState("speaking");
    const lp = createPillPress();
    lp.down(0, 0);
    setState("idle");
    vi.advanceTimersByTime(600);
    expect(lp.up()).toBe("late");
    expect(opened()).toBe(false);
  });

  it("a stop press is never armed, so leaving the pill never cancels it", () => {
    setState("speaking");
    const lp = createPillPress();
    lp.down(0, 0);
    expect(lp.isArmed()).toBe(false);
  });
});

describe("StatusPillView markup", () => {
  const view = (over: Partial<Parameters<typeof StatusPillView>[0]> = {}) =>
    renderToStaticMarkup(createElement(StatusPillView, { callsign: "GABAGOUL", subtitle: "TONY", label: "Standby", mic: "armed", dotClass: "bg-teal", name: "Tony", ...over }));

  it("carries the tony-stop mark, an aria-label and a 44 px height", () => {
    const html = view();
    expect(html).toContain('data-safety="tony-stop"');
    expect(html).toMatch(/aria-label="Standby\. Tap to talk to Tony or stop\. Double-tap to lock the mic\. Hold for voice settings\."/);
    expect(html).toMatch(/class="[^"]*\bh-11\b/);
    expect(html).toMatch(/class="[^"]*\bmin-h-11\b/);
    expect(html).toContain("<button");
  });

  it("blocks native long-press selection and callout", () => {
    const html = view();
    expect(html).toContain("user-select:none");
    expect(html).toContain("-webkit-touch-callout:none");
    expect(html).toContain("touch-action:manipulation");
  });

  it("the label is never breakpoint-hidden (it shows at every width)", () => {
    const html = view({ label: "Listening" });
    const label = html.match(/<span data-pill-label="true" class="([^"]*)"/)?.[1] ?? "";
    expect(label).not.toMatch(/\bhidden\b/);
    expect(html).toContain(">Listening</span>");
  });

  it("never draws over its neighbours: overflow-hidden, the label stays whole and the callsign truncates first", () => {
    const html = view({ label: "Mic off", mic: "locked" });
    const button = html.match(/<button[^>]*class="([^"]*)"/)?.[1] ?? "";
    expect(button).toMatch(/\boverflow-hidden\b/);
    expect(button).toMatch(/\bmin-w-0\b/);
    const label = html.match(/<span data-pill-label="true" class="([^"]*)"/)?.[1] ?? "";
    expect(label).toMatch(/\bshrink-0\b/);
    expect(label).toMatch(/\bwhitespace-nowrap\b/);
    const callsign = html.match(/<span data-callsign="true" class="([^"]*)"/)?.[1] ?? "";
    expect(callsign).toMatch(/\btruncate\b/);
    expect(callsign).toMatch(/\bmin-w-0\b/);
    expect(callsign).not.toMatch(/\bshrink-0\b/);
  });

  it("a locked mic shows the locked dot and Mic off", () => {
    const html = view({ label: "Mic off", mic: "locked" });
    expect(html).toContain('data-mic="locked"');
    expect(html).toContain(">Mic off</span>");
  });
});

describe("pill taps: unlock, double-tap lock, an immediate stop (mobile pass item 1)", () => {
  // Drive the pill exactly as its pointer handlers do: the press detector, then the sequencer.
  const tapPill = (lp: ReturnType<typeof createPillPress>, taps: ReturnType<typeof createPillTapper>) => {
    lp.down(0, 0);
    taps.press();
    const r = lp.up();
    if (r === "tap") taps.tap(gesture());
    else if (r === "late") taps.lateTap();
    else if (r === "long") taps.cancel();
    else taps.drop();
  };

  it("StatusPill wires exactly createPillTapper (busy = pressIsStop, stop = pillTap, single, double = lock)", () => {
    const src = readFileSync(fileURLToPath(new URL("./StatusPill.tsx", import.meta.url)), "utf8");
    expect(src).toContain("createPillTaps<Event>({ isBusy: () => pressIsStop(useVoice.getState().state), onStop: pillTap, onSingle: pillSingleTap, onDouble: lockMicFromPill })");
    expect(src).toContain("taps.current ??= createPillTapper();");
    expect(src).toContain('if (r === "tap") taps.current?.tap(e.nativeEvent);');
    expect(src).toContain("else pillSingleTap(e.nativeEvent);");
    expect(src).toContain('else if (r === "late") taps.current?.lateTap();');
    expect(src).toContain("taps.current?.press();");
  });

  it("locked, at rest: one tap unlocks through the Mic switch path and never listens", async () => {
    vi.useFakeTimers();
    h.micOn = false;
    const taps = createPillTapper();
    tapPill(createPillPress(), taps);
    expect(h.setMicEnabled).not.toHaveBeenCalled(); // waits the double-tap window
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    expect(h.setMicEnabled).toHaveBeenCalledWith(true);
    expect(h.setMicEnabled).toHaveBeenCalledTimes(1);
    expect(h.toggleListening).not.toHaveBeenCalled();
    expect(h.push).not.toHaveBeenCalled(); // no "Mic is locked off" toast any more
  });

  it("a refused unlock stays locked and says so", async () => {
    vi.useFakeTimers();
    h.micOn = false;
    h.setMicEnabled.mockResolvedValueOnce(false);
    const taps = createPillTapper();
    taps.tap(gesture());
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    expect(h.push).toHaveBeenCalledWith(expect.objectContaining({ title: "Couldn't unlock the mic" }));
  });

  it("unlocked, at rest: one tap talks after the window", () => {
    vi.useFakeTimers();
    const taps = createPillTapper();
    tapPill(createPillPress(), taps);
    expect(h.toggleListening).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DOUBLE_TAP_MS);
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
    expect(h.setMicEnabled).not.toHaveBeenCalled();
  });

  it("a double-tap at rest locks the mic and never talks", () => {
    vi.useFakeTimers();
    const lp = createPillPress();
    const taps = createPillTapper();
    tapPill(lp, taps);
    vi.advanceTimersByTime(120);
    tapPill(lp, taps);
    vi.advanceTimersByTime(1000);
    expect(h.setMicEnabled).toHaveBeenCalledTimes(1);
    expect(h.setMicEnabled).toHaveBeenCalledWith(false);
    expect(h.toggleListening).not.toHaveBeenCalled();
  });

  it("a double-tap on a locked mic never unlocks it", () => {
    vi.useFakeTimers();
    h.micOn = false;
    const lp = createPillPress();
    const taps = createPillTapper();
    tapPill(lp, taps);
    tapPill(lp, taps);
    vi.advanceTimersByTime(1000);
    expect(h.setMicEnabled).not.toHaveBeenCalledWith(true);
  });

  it.each(["speaking", "thinking", "listening", "confirming", "holding", "transcribing"] as VoiceState[])("while %s a single tap stops at once (no double-tap delay)", (s) => {
    vi.useFakeTimers();
    setState(s);
    tapPill(createPillPress(), createPillTapper());
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
  });

  it("while busy and locked, a tap still stops Tony at once", () => {
    vi.useFakeTimers();
    h.micOn = false;
    setState("speaking");
    tapPill(createPillPress(), createPillTapper());
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
    expect(h.setMicEnabled).not.toHaveBeenCalled();
  });

  it("a double-tap while Tony speaks: the first tap stops him at once, the second locks", () => {
    vi.useFakeTimers();
    setState("speaking");
    h.toggleListening.mockImplementationOnce(() => setState("idle"));
    const lp = createPillPress();
    const taps = createPillTapper();
    tapPill(lp, taps);
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    tapPill(lp, taps);
    expect(h.setMicEnabled).toHaveBeenCalledWith(false);
    vi.advanceTimersByTime(1000);
    expect(h.toggleListening).toHaveBeenCalledTimes(1); // the second tap never talks
  });

  it("a late stop press (Tony went to rest mid-press) still completes the double-tap", () => {
    vi.useFakeTimers();
    setState("speaking");
    const lp = createPillPress();
    const taps = createPillTapper();
    tapPill(lp, taps); // the stop
    lp.down(0, 0); // Tony still busy on the second press ...
    taps.press();
    setState("idle"); // ... and at rest by its release
    expect(lp.up()).toBe("late");
    taps.lateTap();
    expect(h.setMicEnabled).toHaveBeenCalledWith(false);
  });

  it("a long-press drops a single tap still waiting", () => {
    vi.useFakeTimers();
    const lp = createPillPress();
    const taps = createPillTapper();
    tapPill(lp, taps);
    vi.advanceTimersByTime(100);
    lp.down(0, 0); // a tap-and-hold: the second press holds the single back ...
    taps.press();
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(h.toggleListening).not.toHaveBeenCalled();
    expect(lp.up()).toBe("long");
    taps.cancel();
    vi.advanceTimersByTime(1000);
    expect(h.toggleListening).not.toHaveBeenCalled();
    expect(h.go).toHaveBeenCalledWith("settings");
  });
});

describe("closed orb: a pill tap brings it back and arms the mic (Nic's addition to item 1)", () => {
  const tapPill = (lp: ReturnType<typeof createPillPress>, taps: ReturnType<typeof createPillTapper>) => {
    lp.down(0, 0);
    taps.press();
    const r = lp.up();
    if (r === "tap") taps.tap(gesture());
    else if (r === "late") taps.lateTap();
    else taps.drop();
  };
  // The Mic switch path really flips the gate (the shared mock only resolves).
  const realUnlock = () => h.setMicEnabled.mockImplementation(async (on: boolean) => ((h.micOn = on), on));
  afterEach(() => h.setMicEnabled.mockImplementation(async (on: boolean) => on));

  it("closed + one tap: the orb comes back on its last edge, where it was, and Tony listens", async () => {
    vi.useFakeTimers();
    useBubble.setState({ hidden: true, side: "left", x: 0.02, y: 0.4, scale: 0.8 });
    tapPill(createPillPress(), createPillTapper());
    expect(useBubble.getState().hidden).toBe(true); // nothing before the double-tap window ends
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    expect(useBubble.getState()).toMatchObject({ hidden: false, side: "left", x: 0.02, y: 0.4, scale: 0.8 });
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
    expect(h.setMicEnabled).not.toHaveBeenCalled();
    // ... and that spot is drawn snapped to the left edge, clamped on screen.
    const p = bubbleToPx(useBubble.getState(), 64, { w: 360, h: 780 }, { top: 24, right: 0, bottom: 16, left: 0 }, 80);
    expect(p.x).toBe(EDGE_MARGIN);
    expect(p.y).toBeGreaterThanOrEqual(24);
    expect(p.y).toBeLessThanOrEqual(780 - 16 - 64);
  });

  it("a stored spot off screen comes back clamped on its edge", () => {
    const p = bubbleToPx({ side: "right", x: 1, y: 1 }, 64, { w: 360, h: 780 }, { top: 0, right: 0, bottom: 0, left: 0 }, 80);
    expect(p).toEqual({ x: 360 - EDGE_MARGIN - 64, y: 780 - 64 });
  });

  it("locked + closed + one tap: unlocks through the Mic switch path, brings the orb back, then listens", async () => {
    vi.useFakeTimers();
    h.micOn = false;
    realUnlock();
    useBubble.setState({ hidden: true, side: "right", x: 0.8, y: 0.3 });
    tapPill(createPillPress(), createPillTapper());
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    expect(h.setMicEnabled).toHaveBeenCalledWith(true);
    expect(h.micOn).toBe(true);
    expect(useBubble.getState()).toMatchObject({ hidden: false, side: "right" });
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
    // The unlock went first: the listen started only after it was acked.
    expect(h.setMicEnabled.mock.invocationCallOrder[0]).toBeLessThan(h.toggleListening.mock.invocationCallOrder[0]);
  });

  it("locked + closed: a refused unlock stays locked, says so and never listens", async () => {
    vi.useFakeTimers();
    h.micOn = false;
    h.setMicEnabled.mockResolvedValueOnce(false);
    useBubble.setState({ hidden: true, side: "left" });
    tapPill(createPillPress(), createPillTapper());
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    expect(h.toggleListening).not.toHaveBeenCalled();
    expect(h.push).toHaveBeenCalledWith(expect.objectContaining({ title: "Couldn't unlock the mic" }));
  });

  it("closed + double-tap: locks, the orb stays closed, nothing listens", async () => {
    vi.useFakeTimers();
    useBubble.setState({ hidden: true, side: "left", x: 0.02, y: 0.5 });
    const lp = createPillPress();
    const taps = createPillTapper();
    tapPill(lp, taps);
    await vi.advanceTimersByTimeAsync(100);
    tapPill(lp, taps);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.setMicEnabled).toHaveBeenCalledTimes(1);
    expect(h.setMicEnabled).toHaveBeenCalledWith(false);
    expect(h.toggleListening).not.toHaveBeenCalled();
    expect(useBubble.getState()).toMatchObject({ hidden: true, side: "left", x: 0.02, y: 0.5 });
  });

  it("a lock while the restore's unlock is still in flight cancels the listen", async () => {
    vi.useFakeTimers();
    h.micOn = false;
    let ack: (on: boolean) => void = () => {};
    h.setMicEnabled.mockImplementationOnce(() => new Promise<boolean>((r) => (ack = (on) => ((h.micOn = on), r(on)))));
    useBubble.setState({ hidden: true, side: "left" });
    tapPill(createPillPress(), createPillTapper());
    await vi.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    expect(h.setMicEnabled).toHaveBeenCalledWith(true);
    lockMicFromPill(); // a double-tap lands before Rust acked the unlock
    ack(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.toggleListening).not.toHaveBeenCalled();
  });

  it("busy + closed: a tap is only the stop, at once; the orb stays closed", () => {
    vi.useFakeTimers();
    setState("speaking");
    useBubble.setState({ hidden: true });
    tapPill(createPillPress(), createPillTapper());
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(h.toggleListening).toHaveBeenCalledTimes(1);
    expect(useBubble.getState().hidden).toBe(true);
    expect(h.setMicEnabled).not.toHaveBeenCalled();
  });

  it.each([
    ["no event (Tony, a tool, a widget)", undefined],
    ["an event-shaped object that is not an Event", { isTrusted: true, target: pillEl }],
    ["an untrusted event (dispatchEvent / .click())", "untrusted"],
    ["a trusted event on another surface (its own shortcut)", "elsewhere"],
  ] as const)("%s cannot restore-and-arm", async (_label, kind) => {
    vi.useFakeTimers();
    h.micOn = false;
    useBubble.setState({ hidden: true, side: "left" });
    const g = kind === "untrusted" ? gesture({ trusted: false }) : kind === "elsewhere" ? gesture({ target: otherEl }) : kind;
    pillSingleTap(g);
    const taps = createPillTapper();
    taps.tap(g as Event | undefined);
    await vi.advanceTimersByTimeAsync(1000);
    expect(useBubble.getState().hidden).toBe(true);
    expect(h.setMicEnabled).not.toHaveBeenCalled();
    expect(h.toggleListening).not.toHaveBeenCalled();
  });

  it("the restore-and-arm itself is not exported, and only the pill calls the gated entry", () => {
    expect(Object.keys(launch)).not.toContain("restoreAndArm");
    expect(isPillGesture(gesture())).toBe(true);
    expect(isPillGesture(gesture({ trusted: false }))).toBe(false);
    // Nothing outside voice-launch and the status pill names pillSingleTap (tests aside).
    const root = fileURLToPath(new URL("..", import.meta.url));
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && readFileSync(p, "utf8").includes("pillSingleTap")) users.push(relative(root, p).replace(/\\/g, "/"));
      }
    };
    walk(root);
    expect(users.sort()).toEqual(["features/voice/voice-launch.ts", "shell/StatusPill.tsx"]);
  });
});

describe("the locked-mic warning", () => {
  it("one toast at a time: a repeated locked press only flashes", () => {
    micLockedToast();
    expect(h.push).toHaveBeenCalledTimes(1);
    h.toasts.push({ id: "t1", title: "Mic locked off" });
    micLockedToast();
    micLockedToast();
    expect(h.push).toHaveBeenCalledTimes(1);
    expect(h.flash).toHaveBeenCalledTimes(3);
  });

  it("the toast points at the Mic pill too", () => {
    micLockedToast();
    expect(h.push).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringMatching(/Mic pill/) }));
  });

  it("an unlock from anywhere clears the toast, the flash and the locked voice error", () => {
    h.toasts.push({ id: "t1", title: "Mic locked off" }, { id: "t2", title: "Something else" });
    h.flashAt = 123;
    useVoice.getState().setError("Mic locked off");
    // voice-launch registered its unlock listener with the mic gate.
    expect(h.micListeners.length).toBeGreaterThan(0);
    for (const l of h.micListeners) l(true);
    expect(h.dismiss).toHaveBeenCalledWith("t1");
    expect(h.dismiss).not.toHaveBeenCalledWith("t2");
    expect(h.flashAt).toBe(0);
    expect(useVoice.getState().error).toBeNull();
  });

  it("clearing leaves an unrelated voice error alone", () => {
    useVoice.getState().setError("Couldn't reach Whisper");
    clearMicLockedState();
    expect(useVoice.getState().error).toBe("Couldn't reach Whisper");
  });
});
