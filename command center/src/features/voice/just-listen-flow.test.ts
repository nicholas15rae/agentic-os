import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Fix list 3b "just listen" through the real voice controller (engines, audio and the gateway
 * stubbed): the trigger opens chunk listens with no max-utterance cap, nothing reaches Tony until
 * the end cue, then everything goes as one turn. Tony's stop / a bare "stop" / the safety cap end
 * it at once with nothing sent.
 */
vi.hoisted(() => {
  const m = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 },
  });
});

const h = vi.hoisted(() => ({
  cmd: vi.fn(),
  speak: vi.fn(),
  ttsCancel: vi.fn(),
  sttStart: vi.fn(),
  sttStop: vi.fn(),
  sttAbort: vi.fn(),
  cutMedia: vi.fn(),
  settings: {
    osName: "Tony",
    wakeMode: false,
    wakeRequire: true,
    wakeWords: ["hey tony"],
    confirmTimeoutSec: 30,
    routing: { announcerHandoff: false },
    conversation: { audioRoute: "auto", bargeIn: true, followUp: false, followUpSecs: 6, bargeEndSilenceMs: 500 },
    justListen: undefined as undefined | { enabled: boolean; triggers: string[]; endCues: string[]; maxMinutes: number },
  },
}));

vi.mock("@/lib/platform", () => ({ cmd: h.cmd, isTauri: () => true, onNativeEvent: async () => () => undefined, platform: "desktop" }));
vi.mock("@/stores/nav", () => ({ useNav: { getState: () => ({ section: "command" }) } }));
vi.mock("@/stores/settings", () => ({
  isDesktopApp: () => true,
  isAndroidApp: () => false,
  useSettings: { getState: () => ({ ...h.settings, set: (p: Partial<typeof h.settings>) => Object.assign(h.settings, p) }) },
}));
vi.mock("@/features/os/os-store", () => ({ useOs: { getState: () => ({ cfg: null }) }, osName: () => "Tony", useOsName: () => "Tony" }));
vi.mock("@/sections/settings/use-providers", () => ({ useProviders: { getState: () => ({ view: null, load: async () => undefined }) } }));
vi.mock("@/features/cues/cue-runtime", () => ({ cueFor: () => null, fireCue: vi.fn(), registerCueIO: vi.fn() }));
vi.mock("@/features/cues/player", () => ({ cueRecentlyActive: () => false, registerSpeechCancel: vi.fn(), setCueDuck: vi.fn(), stopAllAudio: vi.fn() }));
vi.mock("@/features/os/os-intents", () => ({ cuePlayingNow: () => false, parseOsLine: () => null, runOsIntent: vi.fn() }));
vi.mock("@/features/os/spotify-intents", () => ({ cueOwnsVolume: () => false, parseSpotifyLine: async () => null, runPendingSpotify: vi.fn(), runSpotifyIntent: vi.fn() }));
vi.mock("@/features/os/pipeline-store", () => ({ runPipeline: vi.fn(), trackTask: vi.fn(), usePipelines: { getState: () => ({ runs: {}, recent: {} }) } }));
vi.mock("@/features/os/context", () => ({ liveContext: async () => "" }));
vi.mock("@/features/reminders/intents", () => ({ handleLocalIntent: async () => null }));
vi.mock("@/features/bridge/gate", () => ({ gated: (_o: unknown, call: (approved: boolean) => Promise<unknown>) => call(false) }));
vi.mock("@/features/orchestrator/execute", () => ({ execute: vi.fn() }));
vi.mock("@/features/memmap/client-trace", () => ({ clientTrace: new Proxy({}, { get: (_t, k) => (k === "id" ? null : () => undefined) }) }));
vi.mock("@/lib/cc-api", () => ({ cc: { search: vi.fn(), llmJson: vi.fn() }, collections: { create: vi.fn() } }));
vi.mock("@/features/dispatcher/dispatch", () => ({ dispatch: vi.fn(), queueDesktopTurn: vi.fn() }));
vi.mock("@/features/voice/engines", () => ({
  audioContext: () => null,
  createEngines: () => ({
    stt: { name: "test-stt", start: h.sttStart, stop: h.sttStop, abort: h.sttAbort },
    tts: { supported: true, name: "test", speak: h.speak, cancel: h.ttsCancel, duck: vi.fn() },
  }),
}));
vi.mock("@/features/voice/audio-route", () => ({ bargeSensitivityOffset: () => -30, detectRoute: async () => "headset", detectedRoute: () => "headset", effectiveRoute: () => "headset" }));
vi.mock("@/features/voice/media-hold", () => ({ cutMedia: h.cutMedia, holdMedia: async () => ({}), releaseMedia: async () => undefined }));
vi.mock("@/features/voice/spotify-duck", () => ({
  duckOnSpeech: vi.fn(),
  duckOnTrigger: vi.fn(),
  musicPlayingHere: () => false,
  restoreAfterPause: vi.fn(),
  restoreDuck: vi.fn(),
  scheduleRestore: vi.fn(),
  settleCommand: vi.fn(),
  settleNoise: vi.fn(),
}));

import { useVoice } from "./voice-store";
import { handleInput, justListening, sendJustListen, stopJustListen, stopVoice, toggleListening } from "./voice-controller";
import { useMic } from "./mic-gate";

useMic.setState({ enabled: true, hydrated: true });

type Handlers = { onPhase: (p: string) => void; onFinal: (t: string) => void; onError: (e: string) => void; onPartial: (t: string) => void };
const last = () => h.sttStart.mock.calls.at(-1)! as [Handlers, Record<string, unknown>];
const texts = () => useVoice.getState().turns.map((t) => t.text);
const osTurns = () => h.cmd.mock.calls.filter(([n]) => n === "os_turn");
/** The user line Tony's turn was sent (the last user bubble). */
const sentLine = () => useVoice.getState().turns.filter((t) => t.who === "user").at(-1)?.text;

beforeEach(() => {
  stopVoice();
  useVoice.setState({ turns: [], pending: null, state: "idle", held: null, justListen: null, error: null });
  for (const f of [h.cmd, h.speak, h.ttsCancel, h.sttStart, h.sttStop, h.sttAbort, h.cutMedia]) f.mockReset();
  h.settings.justListen = undefined;
  h.cmd.mockImplementation(async (name: string) => {
    if (name === "os_turn") return { answer: "Got it, here's what I think.", steps: [], providerId: "local", latencyMs: 1, routedRole: "general", routeKind: "Self", routeReason: "", redacted: false, reason: "" };
    return undefined;
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("just listen: entering", () => {
  it("a spoken trigger opens an uncapped chunk listen and sends nothing to Tony", async () => {
    await handleInput("Hey Tony, just listen", { channel: "voice", origin: "tap" });
    expect(justListening()).toBe(true);
    expect(useVoice.getState().justListen).toMatchObject({ parts: [] });
    expect(useVoice.getState().state).toBe("listening");
    expect(h.sttStart).toHaveBeenCalledTimes(1);
    const [, opts] = last();
    expect(opts.maxUtteranceMs).toBe(Infinity); // no 30 s cap
    expect(opts.endSilenceMs).toBe(2500); // a chunk pause, not the end-of-turn wait
    expect(opts.maxSilenceStartMs).toBeGreaterThan(14 * 60_000); // bounded by the 15 min cap
    expect(osTurns()).toHaveLength(0);
    expect(texts().some((t) => t.startsWith("Just listening."))).toBe(true);
  });

  it("typed, or a line that runs on, is an ordinary turn", async () => {
    await handleInput("just listen", { channel: "text" });
    expect(justListening()).toBe(false);
    await handleInput("just listen to this song", { channel: "voice", origin: "tap" });
    expect(justListening()).toBe(false);
    expect(osTurns().length).toBeGreaterThan(0);
  });

  it("off in Settings: the trigger is an ordinary line", async () => {
    h.settings.justListen = { enabled: false, triggers: ["just listen"], endCues: ["go ahead"], maxMinutes: 15 };
    await handleInput("just listen", { channel: "voice", origin: "tap" });
    expect(justListening()).toBe(false);
  });
});

describe("just listen: collecting and the end cue", () => {
  it("chunks pile up with no answer; the end cue sends them all as one turn", async () => {
    await handleInput("Just listen, so the reel opens on the bridge.", { channel: "voice", origin: "tap" });
    expect(useVoice.getState().justListen?.parts).toEqual(["so the reel opens on the bridge."]);
    last()[0].onPhase("speech");
    last()[0].onFinal("Then a slow pan to the cafe.");
    expect(h.sttStart).toHaveBeenCalledTimes(2); // a chunk pause just opens the next chunk
    last()[0].onFinal("Then she said go ahead with the booking.");
    expect(justListening()).toBe(true); // "go ahead" mid-thought is not the cue
    expect(osTurns()).toHaveLength(0);
    last()[0].onFinal("And that's the plan. Go ahead, Tony.");
    expect(justListening()).toBe(false);
    expect(useVoice.getState().justListen).toBeNull();
    await vi.waitFor(() => expect(osTurns()).toHaveLength(1));
    expect(sentLine()).toBe("so the reel opens on the bridge. Then a slow pan to the cafe. Then she said go ahead with the booking. And that's the plan");
  });

  it("Nic's own end cue from Settings", async () => {
    h.settings.justListen = { enabled: true, triggers: ["brain dump"], endCues: ["over and out"], maxMinutes: 15 };
    await handleInput("brain dump", { channel: "voice", origin: "tap" });
    last()[0].onFinal("first idea. go ahead");
    expect(justListening()).toBe(true);
    last()[0].onFinal("second idea, over and out");
    await vi.waitFor(() => expect(osTurns()).toHaveLength(1));
    expect(sentLine()).toBe("first idea. go ahead second idea");
  });

  it("silence between chunks keeps listening; an end cue with nothing said sends nothing", async () => {
    await handleInput("just listen", { channel: "voice", origin: "tap" });
    last()[0].onFinal("");
    expect(h.sttStart).toHaveBeenCalledTimes(2);
    last()[0].onFinal("that's it");
    expect(justListening()).toBe(false);
    expect(osTurns()).toHaveLength(0);
    expect(texts().at(-1)).toMatch(/nothing was sent/);
  });

  it("the HUD's Send mid-chunk finishes that chunk, then sends", async () => {
    await handleInput("just listen", { channel: "voice", origin: "tap" });
    last()[0].onFinal("part one");
    last()[0].onPhase("speech");
    sendJustListen();
    expect(h.sttStop).toHaveBeenCalled();
    expect(justListening()).toBe(true);
    last()[0].onFinal("part two");
    await vi.waitFor(() => expect(osTurns()).toHaveLength(1));
    expect(sentLine()).toBe("part one part two");
  });
});

describe("just listen: safety", () => {
  it("a bare spoken stop ends it at once, nothing sent", async () => {
    await handleInput("just listen", { channel: "voice", origin: "tap" });
    last()[0].onFinal("part one");
    last()[0].onFinal("Stop.");
    expect(justListening()).toBe(false);
    expect(useVoice.getState().justListen).toBeNull();
    expect(osTurns()).toHaveLength(0);
    expect(texts().some((t) => t.includes("Not sent: part one"))).toBe(true);
    expect(useVoice.getState().state).toBe("idle");
  });

  it("'stop' inside a sentence is part of the thought", async () => {
    await handleInput("just listen", { channel: "voice", origin: "tap" });
    last()[0].onFinal("stop the timer at ten seconds in the edit");
    expect(justListening()).toBe(true);
  });

  it("Tony's stop (the orb / mic button) ends it at once, nothing sent", async () => {
    await handleInput("just listen", { channel: "voice", origin: "tap" });
    last()[0].onFinal("part one");
    last()[0].onPhase("speech");
    toggleListening();
    expect(justListening()).toBe(false);
    expect(h.sttAbort).toHaveBeenCalled();
    expect(h.sttStop).not.toHaveBeenCalled(); // never submits, unlike a normal listen
    expect(osTurns()).toHaveLength(0);
  });

  it("the HUD's Stop and Esc end it too", async () => {
    await handleInput("just listen", { channel: "voice", origin: "tap" });
    stopJustListen();
    expect(justListening()).toBe(false);
    await handleInput("just listen", { channel: "voice", origin: "tap" });
    stopVoice();
    expect(justListening()).toBe(false);
    expect(osTurns()).toHaveLength(0);
  });

  it("the mic lock ends it", async () => {
    await handleInput("just listen", { channel: "voice", origin: "tap" });
    useMic.setState({ enabled: false });
    try {
      const { lockDown } = await import("./voice-controller");
      lockDown();
      expect(justListening()).toBe(false);
    } finally {
      useMic.setState({ enabled: true, hydrated: true });
    }
  });

  it("the safety cap ends a forgotten session, nothing sent", async () => {
    vi.useFakeTimers();
    h.settings.justListen = { enabled: true, triggers: ["just listen"], endCues: ["go ahead"], maxMinutes: 1 };
    await handleInput("just listen", { channel: "voice", origin: "tap" });
    last()[0].onFinal("room noise");
    expect(last()[1].maxSilenceStartMs).toBeLessThanOrEqual(60_000);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(justListening()).toBe(false);
    expect(h.sttAbort).toHaveBeenCalled();
    expect(osTurns()).toHaveLength(0);
    expect(texts().some((t) => /after 1 min \(the safety cap\)\. Not sent: room noise/.test(t))).toBe(true);
  });

  it("a dead STT gives up instead of spinning until the cap", async () => {
    vi.useFakeTimers();
    await handleInput("just listen", { channel: "voice", origin: "tap" });
    for (let i = 0; i < 5; i++) {
      last()[0].onError("Whisper: down");
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(justListening()).toBe(false);
    expect(texts().at(-1)).toMatch(/speech-to-text isn't answering/);
  });
});
