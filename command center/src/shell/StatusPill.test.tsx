// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  micOn: true,
  toggleListening: vi.fn(),
  push: vi.fn(),
  flash: vi.fn(),
  go: vi.fn(),
  requestSettingsTab: vi.fn(),
}));

vi.mock("@/features/voice/voice-controller", () => ({ toggleListening: h.toggleListening }));
vi.mock("@/features/voice/mic-gate", () => ({ MIC_LOCKED_MSG: "Mic locked off", micEnabled: () => h.micOn }));
vi.mock("@/features/voice/MicLockBadge", () => ({
  flashMicLock: h.flash,
  useMicIndicator: () => (h.micOn ? "armed" : "locked"),
  MicLockBadgeView: ({ kind }: { kind: string }) => createElement("span", { "data-mic": kind }),
}));
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: h.push }) } }));
vi.mock("@/stores/nav", () => ({ useNav: { getState: () => ({ go: h.go }) } }));
vi.mock("@/sections/settings/settings-tab", () => ({ requestSettingsTab: h.requestSettingsTab }));
vi.mock("@/features/voice/VoiceParts", () => ({ STATE_DOT: new Proxy({}, { get: () => "bg-teal" }) }));
vi.mock("@/stores/settings", () => ({ useSettings: () => ({ callsign: "GABAGOUL", subtitle: "TONY ACTIVE" }) }));
vi.mock("@/features/os/os-store", () => ({ useOsName: () => "Tony" }));

import { LONG_PRESS_MS, StatusPillView, createLongPress, createPillPress, openVoiceSettings } from "./StatusPill";
import { pillTap } from "@/features/voice/voice-launch";
import { pressIsStop } from "@/features/voice/voice-status";
import { useBubble, useVoice, type VoiceState } from "@/features/voice/voice-store";
import { DEFAULT_BUBBLE } from "@/features/voice/bubble";

const setState = (state: VoiceState) => useVoice.setState({ state, held: null });

beforeEach(() => {
  h.micOn = true;
  for (const f of [h.toggleListening, h.push, h.flash, h.go, h.requestSettingsTab]) f.mockClear();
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

  it("a tap brings a closed bubble back (clears orbHidden)", () => {
    useBubble.setState({ hidden: true });
    pillTap();
    expect(useBubble.getState().hidden).toBe(false);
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

  it("a stop press released after Tony went to rest is nothing (never opens the mic)", () => {
    vi.useFakeTimers();
    setState("speaking");
    const lp = createPillPress();
    lp.down(0, 0);
    setState("idle");
    vi.advanceTimersByTime(600);
    expect(lp.up()).toBe("none");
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
    expect(html).toMatch(/aria-label="Standby\. Tap to talk to Tony or stop\. Hold for voice settings\."/);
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
