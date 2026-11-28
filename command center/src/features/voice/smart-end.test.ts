import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Honesty fix 4 (smart end of turn) on the real capture layer. Harness copied from mic-capture-gate.test.ts.
 *
 * Phase 2 Part B — the concrete zero-capture / zero-STT proof the spec asks for. The real capture
 * layer (`engines.ts`: MicCapture, WhisperStt, WebSpeechStt) runs against fake browser audio:
 * getUserMedia hands out tracks with `stop` spies, the worklet's `port.onmessage` is driven by
 * hand, and `nativeRaw` (the only way audio reaches Whisper) is a spy. With the mic locked off:
 * zero getUserMedia calls, zero STT requests, every open track stopped.
 */
const h = vi.hoisted(() => {
  const m = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 },
  });
  return { nativeRaw: vi.fn(), cmd: vi.fn(), partial: vi.fn() };
});
// The smart-end word check (one caption pass at the pause) is the only stt_partial here.
vi.mock("./stt-partials", async (orig) => ({ ...(await orig<typeof import("./stt-partials")>()), sttPartial: h.partial }));
vi.mock("@/lib/platform", () => ({ isTauri: () => true, nativeRaw: h.nativeRaw, cmd: h.cmd, onNativeEvent: async () => () => undefined }));
// silero.ts reads `location` at import; the neural model is "failed" here, so the level gate decides alone.
vi.mock("./silero", () => ({
  preloadSilero: async () => false,
  SileroStream: class {
    ready = false;
    failed = true;
    prob = 0;
    push() {}
    close() {}
  },
}));

type Track = { stop: ReturnType<typeof vi.fn> };
type Frame = (e: { data: { pcm: Float32Array; rms: number } }) => void;

const fake = {
  tracks: [] as Track[],
  worklets: [] as { port: { onmessage: Frame | null } }[],
  gum: vi.fn(),
};

class FakeNode {
  connect<T>(n: T) {
    return n;
  }
  disconnect() {}
}
class FakeWorklet extends FakeNode {
  port = { onmessage: null as Frame | null };
  constructor() {
    super();
    fake.worklets.push(this);
  }
}
class FakeAudioContext {
  state = "running";
  sampleRate = 48_000;
  destination = new FakeNode();
  audioWorklet = { addModule: async () => undefined };
  createMediaStreamSource() {
    return new FakeNode();
  }
  createGain() {
    return Object.assign(new FakeNode(), { gain: { value: 1 } });
  }
  async resume() {}
}

function stream() {
  const t = { stop: vi.fn() };
  fake.tracks.push(t);
  return { getTracks: () => [t] };
}

vi.stubGlobal("AudioContext", FakeAudioContext);
vi.stubGlobal("AudioWorkletNode", FakeWorklet);
vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: fake.gum }, language: "en-US" });

import { WhisperStt, type SttHandlers } from "./engines";
import { resetMicGateForTests, setMicEnabledLocal } from "./mic-gate";
import { useSettings } from "@/stores/settings";

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const LOUD = 0.1; // -20 dBFS
const QUIET = 0.0001; // -80 dBFS
const frame = (rms: number) => ({ data: { pcm: new Float32Array(1024), rms } });

function handlers(): SttHandlers & { [K in keyof SttHandlers]-?: ReturnType<typeof vi.fn> } {
  return { onPartial: vi.fn(), onFinal: vi.fn(), onError: vi.fn(), onPhase: vi.fn() };
}

const vad0 = { ...useSettings.getState().vad };

beforeEach(() => {
  resetMicGateForTests();
  fake.tracks = [];
  fake.worklets = [];
  fake.gum.mockReset();
  fake.gum.mockImplementation(async () => stream());
  h.nativeRaw.mockReset();
  h.nativeRaw.mockResolvedValue("hello tony");
  h.partial.mockReset();
  useSettings.getState().set({ vad: { ...vad0, activationDb: -44 } });
});

afterEach(() => {
  vi.useRealTimers();
});

// 48 kHz / 1024-sample frames: ~21.3 ms each.
const FRAME_MS = (1024 / 48_000) * 1000;
const frames = (ms: number) => Math.ceil(ms / FRAME_MS);
const transcribes = () => h.nativeRaw.mock.calls.filter((c) => c[0] === "stt_transcribe").length;

async function listen() {
  setMicEnabledLocal(true);
  const hh = handlers();
  new WhisperStt().start(hh);
  await flush();
  const push = fake.worklets[0].port.onmessage!;
  const run = async (rms: number, ms: number) => {
    for (let i = 0; i < frames(ms); i++) {
      push(frame(rms));
      if (i % 4 === 0) await flush(); // let the word check answer between frames
    }
    await flush();
  };
  return { hh, run };
}

describe("smart end of turn (fix 4)", () => {
  it("a finished line ends at the normal 0.7 s pause", async () => {
    h.partial.mockResolvedValue({ text: "check my email" });
    const { hh, run } = await listen();
    await run(LOUD, 800);
    await run(QUIET, 760);
    expect(transcribes()).toBe(1);
    expect(hh.onFinal).toHaveBeenCalledWith("hello tony");
  });

  it("an unfinished line is held open, and going on keeps it ONE utterance", async () => {
    h.partial.mockResolvedValue({ text: "find the email from Chris and" });
    const { run } = await listen();
    await run(LOUD, 800);
    await run(QUIET, 1000); // past the 0.7 s pause, inside the 1.5 s hold
    expect(transcribes()).toBe(0);
    h.partial.mockResolvedValue({ text: "find the email from Chris and the call sheet" });
    await run(LOUD, 600); // you went on
    await run(QUIET, 800);
    expect(transcribes()).toBe(1); // one utterance, one transcription
  });

  it("an unfinished line still ends after ~1.5 s of quiet", async () => {
    h.partial.mockResolvedValue({ text: "um" });
    const { run } = await listen();
    await run(LOUD, 600);
    await run(QUIET, 1300);
    expect(transcribes()).toBe(0);
    await run(QUIET, 400);
    expect(transcribes()).toBe(1);
  });

  it("switched off: the pause alone ends it (no word check)", async () => {
    useSettings.getState().set({ vad: { ...useSettings.getState().vad, smartEnd: false } });
    h.partial.mockResolvedValue({ text: "and" });
    const { run } = await listen();
    await run(LOUD, 600);
    await run(QUIET, 760);
    expect(transcribes()).toBe(1);
    expect(h.partial).not.toHaveBeenCalled();
  });

  it("Patient mode waits 2 s on an unfinished line", async () => {
    useSettings.getState().set({ vad: { ...useSettings.getState().vad, patient: true } });
    h.partial.mockResolvedValue({ text: "so" });
    const { run } = await listen();
    await run(LOUD, 600);
    await run(QUIET, 1700);
    expect(transcribes()).toBe(0);
    await run(QUIET, 450);
    expect(transcribes()).toBe(1);
  });
});
