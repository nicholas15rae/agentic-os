import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Learned instant cues through the real voice controller (mocks as fast-path-flow.test.ts): a line
 * that went to the model, followed by Nic opening a section, is logged; after enough repeats on
 * different days Tony offers to make it instant; a yes saves a learned fast cue; from then on the
 * phrase — and a close variation — opens the section with no model call. Unclear or unsafe lines
 * stay with the model.
 */
vi.hoisted(() => {
  const m = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 },
  });
});

const h = vi.hoisted(() => ({
  cmd: vi.fn(),
  execute: vi.fn(),
  speak: vi.fn(),
  setActive: vi.fn(),
  localIntent: vi.fn(),
  create: vi.fn(),
}));

const live = vi.hoisted(() => ({
  snapshots: {} as Record<string, unknown[]>,
  learnedCues: { learn: true, suggest: true, minRepeats: 3, fuzzy: true },
}));

/** A tiny nav store: `go` notifies subscribers like zustand does. */
const nav = vi.hoisted(() => {
  let state = { section: "command" as string };
  const subs = new Set<(s: typeof state, p: typeof state) => void>();
  const go = (section: string) => {
    const prev = state;
    state = { ...state, section };
    for (const f of subs) f(state, prev);
  };
  return {
    go: vi.fn(go),
    useNav: {
      getState: () => ({ ...state, go: nav.go }),
      subscribe: (f: (s: typeof state, p: typeof state) => void) => {
        subs.add(f);
        return () => subs.delete(f);
      },
    },
    reset: () => {
      state = { section: "command" };
    },
  };
});

vi.mock("@/features/modes/modes-store", async () => {
  const m = await vi.importActual<typeof import("@/features/modes/modes")>("@/features/modes/modes");
  return {
    useModes: { getState: () => ({ effective: m.DEFAULT_EFFECTIVE, modes: m.PRESET_MODES, activeId: "surface", setActive: h.setActive, load: async () => undefined }) },
    currentFreeze: () => ({ frozenTools: [] }),
    isToolLiveNow: () => true,
    isTonyToolLiveNow: () => true,
  };
});
vi.mock("@/lib/platform", () => ({ cmd: h.cmd, isTauri: () => true, onNativeEvent: async () => () => undefined, platform: "desktop" }));
vi.mock("@/stores/nav", () => ({ useNav: nav.useNav }));
vi.mock("@/stores/settings", () => ({
  isDesktopApp: () => true,
  isAndroidApp: () => false,
  useSettings: {
    getState: () => ({
      osName: "Tony",
      wakeWords: ["hey tony", "yo tony", "tony"],
      wakeMode: false,
      confirmTimeoutSec: 30,
      clock: { hourCycle: "h12" },
      fastPath: { builtins: true, userCues: true },
      learnedCues: live.learnedCues,
      styleLibrary: { slang: [], nicknames: [], replyStyle: "" },
      routing: { announcerHandoff: false },
      audioRoute: "auto",
      conversation: { audioRoute: "auto", bargeIn: false, followUp: false, followUpSecs: 6, bargeEndSilenceMs: 500 },
    }),
  },
}));
vi.mock("@/features/weather/weather-store", () => ({ useWeather: { getState: () => ({ now: null }) } }));
vi.mock("@/features/security/store", () => ({ useSecurity: { getState: () => ({ status: null }) } }));
vi.mock("@/features/os/os-store", () => ({ useOs: { getState: () => ({ cfg: null }) }, osName: () => "Tony", useOsName: () => "Tony" }));
vi.mock("@/sections/settings/use-providers", () => ({ useProviders: { getState: () => ({ view: null, load: async () => undefined }) } }));
vi.mock("@/features/cues/cue-runtime", () => ({ cueFor: () => null, fireCue: vi.fn(), registerCueIO: vi.fn() }));
vi.mock("@/features/cues/player", () => ({ cueRecentlyActive: () => false, registerSpeechCancel: vi.fn(), setCueDuck: vi.fn(), stopAllAudio: vi.fn() }));
vi.mock("@/features/os/os-intents", () => ({ cuePlayingNow: () => false, parseOsLine: () => null, runOsIntent: vi.fn() }));
vi.mock("@/features/os/spotify-intents", () => ({ cueOwnsVolume: () => false, parseSpotifyLine: async () => null, runPendingSpotify: vi.fn(), runSpotifyIntent: vi.fn() }));
vi.mock("@/features/os/pipeline-store", () => ({ runPipeline: vi.fn(), trackTask: vi.fn(), usePipelines: { getState: () => ({ runs: {}, recent: {} }) } }));
vi.mock("@/features/os/context", () => ({ liveContext: async () => "" }));
vi.mock("@/features/arbiter/api", () => ({ onArbiterEvent: async () => () => undefined }));
vi.mock("@/features/reminders/intents", () => ({ handleLocalIntent: h.localIntent }));
vi.mock("@/features/bridge/gate", () => ({ gated: (_o: unknown, call: (approved: boolean) => Promise<unknown>) => call(false) }));
vi.mock("@/features/orchestrator/execute", () => ({ execute: h.execute }));
vi.mock("@/features/memmap/client-trace", () => ({ clientTrace: new Proxy({}, { get: (_t, k) => (k === "id" ? null : () => undefined) }) }));
vi.mock("@/lib/cc-api", () => ({
  cc: { search: vi.fn(), llmJson: vi.fn(), agentSearch: vi.fn() },
  collections: {
    create: h.create,
    snapshot: (c: string) => live.snapshots[c] ?? [],
    loaded: () => false,
  },
}));
vi.mock("@/features/dispatcher/dispatch", () => ({ dispatch: vi.fn(), queueDesktopTurn: vi.fn(), queueDesktopItem: vi.fn() }));
vi.mock("@/features/voice/engines", () => ({
  audioContext: () => null,
  createEngines: () => ({ stt: null, tts: { supported: true, name: "test", speak: h.speak, cancel: vi.fn() } }),
}));
vi.mock("@/features/voice/audio-route", () => ({ bargeSensitivityOffset: () => -30, detectRoute: async () => "headset", detectedRoute: () => "headset", effectiveRoute: () => "headset" }));
vi.mock("@/features/voice/media-hold", () => ({ cutMedia: async () => undefined, holdMedia: async () => ({}), releaseMedia: async () => undefined }));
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

import { useDialogue } from "@/features/dialogue/dialogue-store";
import { useVoice } from "./voice-store";
import { handleInput, runTurnAction, stopVoice } from "./voice-controller";
import { clearLearning, readLog, readStats, resetStats } from "./learned-cues-live";

const text = { channel: "text" as const, thread: "auto" as const };
const modelCalls = () => h.cmd.mock.calls.map((c) => c[0] as string).filter((n) => n === "os_turn");
const turns = () => useVoice.getState().turns;
const lastAgent = () => [...turns()].reverse().find((t) => t.who === "agent");
const DAY = 24 * 60 * 60 * 1000;
const MORNING = new Date(2026, 10, 2, 8, 30).getTime();

/** Nic says the line (it goes to the model), then opens `section` himself (from somewhere else). */
async function sayThenOpen(line: string, section: string, at: number) {
  nav.reset();
  vi.setSystemTime(at);
  await handleInput(line, text);
  vi.setSystemTime(at + 5_000);
  nav.go(section);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  stopVoice();
  useVoice.setState({ turns: [], pending: null, state: "idle", error: null });
  useDialogue.setState({ sessions: {} });
  for (const f of Object.values(h)) f.mockReset();
  nav.go.mockClear();
  nav.reset();
  live.snapshots = {};
  live.learnedCues = { learn: true, suggest: true, minRepeats: 3, fuzzy: true };
  clearLearning();
  resetStats();
  h.cmd.mockImplementation(async (name: string, args: { req?: { text: string } }) => {
    if (name === "os_turn") return { answer: `Tony: ${args.req?.text}`, steps: [], providerId: "local", latencyMs: 1, routedRole: "general", routeKind: "Self", routeReason: "", redacted: false, reason: "" };
    throw new Error(`offline ${name}`);
  });
  h.speak.mockResolvedValue(undefined);
  h.execute.mockImplementation(async (plan: { run?: () => Promise<{ text: string; meta: string }> }) => (plan.run ? plan.run() : { text: "ok", meta: "" }));
  h.localIntent.mockResolvedValue(null);
  h.create.mockImplementation(async (_c: string, d: object) => ({ id: "new", _created: 1, _updated: 1, ...d }));
});
afterEach(() => vi.useRealTimers());

describe("learned cues: watch → suggest → approve → instant", () => {
  it("logs a model line followed by a section open; suggests after 3 mornings; a yes saves a learned cue", async () => {
    await sayThenOpen("what's the damage", "finance", MORNING);
    expect(readLog()).toEqual([{ p: "whats the damage", a: "open.finance", t: MORNING + 5_000 }]);
    await sayThenOpen("what's the damage", "finance", MORNING + DAY);
    expect(turns().some((t) => t.meta === "learned cue")).toBe(false); // 2 times: not yet
    await sayThenOpen("hey tony, what's the damage?", "finance", MORNING + 2 * DAY);
    const offer = turns().find((t) => t.meta === "learned cue");
    expect(offer?.text).toBe("You say “whats the damage” every morning for Finance. Want that instant?");
    expect(offer?.actions?.map((a) => a.run)).toEqual(["learn:yes", "learn:no"]);

    // A typed / spoken yes answers it (no model call for the yes).
    const before = modelCalls().length;
    await handleInput("yes", text);
    expect(modelCalls().length).toBe(before);
    expect(h.create).toHaveBeenCalledWith("cues", expect.objectContaining({ phrases: [], startup: false, fast: { phrase: "whats the damage", target: "open.finance", learned: true } }));
    expect(lastAgent()?.text).toBe("Done. “whats the damage” is instant now.");
  });

  it("the learned cue (and a close variation) opens the section with no model call; stats count it", async () => {
    live.snapshots = { cues: [{ id: "L", enabled: true, phrases: [], time: "", days: [], startup: false, fast: { phrase: "whats the damage", target: "open.finance", learned: true } }] };
    await handleInput("what's the damage", text);
    expect(modelCalls()).toEqual([]);
    expect(nav.go).toHaveBeenCalledWith("finance");
    expect(lastAgent()).toMatchObject({ text: "Finance is up.", meta: expect.stringMatching(/^learned cue · \d+ ms$/) });
    await handleInput("whats the damages then", text);
    expect(modelCalls()).toEqual([]);
    expect(readStats().learned).toBe(2);
    expect(readStats().savedMs).toBeGreaterThan(0);
    // Not a variation (a different meaning word) → the model.
    await handleInput("whats the forecast", text);
    expect(modelCalls()).toEqual(["os_turn"]);
  });

  it("a 'no' (button) is remembered: never offered again for that phrase", async () => {
    for (let i = 0; i < 3; i++) await sayThenOpen("what's the damage", "finance", MORNING + i * DAY);
    expect(turns().some((t) => t.meta === "learned cue")).toBe(true);
    runTurnAction("learn:no", "auto");
    expect(lastAgent()?.text).toBe("No worries, I'll leave it.");
    useVoice.setState({ turns: [] });
    await sayThenOpen("what's the damage", "finance", MORNING + 3 * DAY);
    expect(turns().some((t) => /Want that instant/.test(t.text))).toBe(false);
  });

  it("one burst on one day is not a habit; another line in between breaks the pair; old windows lapse", async () => {
    for (let i = 0; i < 4; i++) await sayThenOpen("what's the damage", "finance", MORNING + i * 60_000);
    expect(turns().some((t) => /Want that instant/.test(t.text))).toBe(false);
    clearLearning();
    vi.setSystemTime(MORNING);
    await handleInput("what's the damage", text);
    await handleInput("what time is it", text); // a cue line in between closes the window
    nav.go("finance");
    expect(readLog()).toEqual([]);
    await handleInput("what's the damage", text);
    vi.setSystemTime(MORNING + 60_000); // past the 45 s window
    nav.go("comms");
    expect(readLog()).toEqual([]);
  });

  it("send / money / secret-looking lines are never logged, and learning off logs nothing", async () => {
    await sayThenOpen("send ma a text saying hi", "comms", MORNING);
    await sayThenOpen("pay the hydro bill", "finance", MORNING + DAY);
    await sayThenOpen("my pin is 4821", "settings", MORNING + 2 * DAY);
    expect(readLog()).toEqual([]);
    live.learnedCues = { ...live.learnedCues, learn: false };
    await sayThenOpen("what's the damage", "finance", MORNING + 3 * DAY);
    expect(readLog()).toEqual([]);
  });

  it("a newer question owns the yes: after a model reply, 'yes' goes to the model and saves no cue", async () => {
    for (let i = 0; i < 3; i++) await sayThenOpen("what's the damage", "finance", MORNING + i * DAY);
    expect(turns().some((t) => /Want that instant/.test(t.text))).toBe(true);
    // Tony's next model reply asks something of his own.
    useVoice.getState().pushTurn({ who: "agent", from: "os", role: "general", text: "Want me to pull the report?", thread: "auto" });
    const before = modelCalls().length;
    await handleInput("yes", text);
    expect(modelCalls().length).toBe(before + 1);
    expect(h.create).not.toHaveBeenCalled();
    // The offer is still open for its buttons (a "no" didn't dismiss it for good either).
    runTurnAction("learn:yes", "auto");
    await vi.waitFor(() => expect(h.create).toHaveBeenCalledTimes(1));
  });

  it("a yes in another thread (a sub-agent tab) doesn't answer the offer", async () => {
    for (let i = 0; i < 3; i++) await sayThenOpen("what's the damage", "finance", MORNING + i * DAY);
    const before = modelCalls().length;
    await handleInput("yes", { channel: "text", thread: "general" });
    expect(h.create).not.toHaveBeenCalled();
    expect(turns().some((t) => t.thread === "general" && t.who === "user" && t.text === "yes")).toBe(true);
    expect(modelCalls().length).toBeGreaterThanOrEqual(before);
  });

  it("a line answered before handleTurn (the offer's yes) still closes the watch window", async () => {
    for (let i = 0; i < 3; i++) await sayThenOpen("what's the damage", "finance", MORNING + i * DAY);
    nav.reset();
    vi.setSystemTime(MORNING + 2 * DAY + 60_000); // the offer is still open
    // A model line in another thread opens a watch window (the offer stays latest in "auto")…
    await handleInput("what's the forecast", { channel: "text", thread: "general" });
    const logged = readLog().length;
    await handleInput("yes", text); // …then the offer's yes, answered before handleTurn
    await vi.waitFor(() => expect(h.create).toHaveBeenCalledTimes(1));
    nav.go("trading");
    expect(readLog().length).toBe(logged); // "whats the forecast" is not paired with Trading
  });

  it("an open confirmation card keeps its yes: the learned-cue offer doesn't take it", async () => {
    for (let i = 0; i < 3; i++) await sayThenOpen("what's the damage", "finance", MORNING + i * DAY);
    const pending = { plan: { summary: "Send a text to Sam", mutating: true, steps: [] }, createdAt: Date.now() };
    useVoice.setState({ pending: pending as never, state: "confirming" });
    await handleInput("yes", text);
    expect(h.create).not.toHaveBeenCalled();
    useVoice.setState({ pending: null as never, state: "idle" });
  });
});
