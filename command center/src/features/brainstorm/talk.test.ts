import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Brainstorm Talk it through (Section 9.1): Talk is routed first. Only cut / hold / "Tony, end
 * talk" / "wrap it up" act; every other line (Spotify / OS / dev-looking ones included) is a talk
 * turn answered by the plain, tool-free chat chain. Every line lands in the note, speaker-labelled.
 */
vi.hoisted(() => {
  const m = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 },
  });
});

type Handlers = { onPhase: (p: string) => void; onFinal: (t: string) => void; onError: (e: string) => void };
type Seg = { t: number; text: string; device: string; speaker?: string; mode?: string; unspoken?: unknown };
const h = vi.hoisted(() => ({
  starts: [] as { handlers: Handlers; opts: Record<string, unknown> }[],
  stop: vi.fn(),
  abort: vi.fn(),
  update: vi.fn(),
  cmd: vi.fn(),
  llmJson: vi.fn(),
  announce: vi.fn(),
  hushSpeech: vi.fn(),
  holdWake: vi.fn(),
  notes: [] as { id: string; segments?: Seg[]; source?: string }[],
}));

vi.mock("@/lib/platform", () => ({ platform: "desktop", isTauri: () => true, cmd: h.cmd }));
vi.mock("@/lib/cc-api", () => ({
  cc: { llmJson: h.llmJson },
  collections: { update: h.update, sync: async () => undefined, snapshot: () => h.notes },
}));
vi.mock("@/features/voice/voice-controller", () => ({ holdWake: h.holdWake, announce: h.announce, hushSpeech: h.hushSpeech }));
vi.mock("@/stores/settings", async (orig) => ({ ...(await orig<typeof import("@/stores/settings")>()), isDesktopApp: () => true, isAndroidApp: () => false }));
vi.mock("@/features/voice/engines", () => {
  class FakeStt {
    readonly name = "fake";
    readonly supported = true;
    start(handlers: Handlers, opts: Record<string, unknown>) {
      h.starts.push({ handlers, opts });
    }
    stop = h.stop;
    abort = h.abort;
  }
  return { WhisperStt: FakeStt, WebSpeechStt: FakeStt };
});

import { useTalk } from "./talk";
import { setMicEnabledLocal } from "@/features/voice/mic-gate";

const last = () => h.starts[h.starts.length - 1];
const segs = () => h.notes[0].segments ?? [];

beforeEach(async () => {
  setMicEnabledLocal(true);
  if (useTalk.getState().active) {
    h.stop.mockImplementation(() => last()?.handlers.onFinal(""));
    await useTalk.getState().stop();
  }
  useTalk.setState({ noteId: null, active: false, phase: "idle", held: false, error: null });
  h.starts.length = 0;
  for (const f of [h.stop, h.abort, h.update, h.cmd, h.llmJson, h.announce, h.hushSpeech, h.holdWake]) f.mockReset();
  h.notes = [{ id: "note-1", segments: [] }];
  h.update.mockImplementation(async (_c: string, id: string, patch: { segments: Seg[] }) => {
    const n = h.notes.find((x) => x.id === id);
    if (n) n.segments = patch.segments;
    return {};
  });
  h.cmd.mockResolvedValue({ content: "What's the catch?", providerId: "local", fellBack: false, reason: "", latencyMs: 1 });
  h.announce.mockResolvedValue(undefined);
});

describe("Talk it through", () => {
  it("listens with Talk's own limits and holds Tony's wake listen", async () => {
    await useTalk.getState().start("note-1");
    expect(last().opts).toMatchObject({ endSilenceMs: 1300, maxUtteranceMs: 90_000 });
    await vi.waitFor(() => expect(h.holdWake).toHaveBeenCalledWith(true));
  });

  it("a line is saved as Nic's, Tony answers with the tool-free chat chain, and his reply is saved and spoken", async () => {
    await useTalk.getState().start("note-1");
    last().handlers.onFinal("what if the app had a free tier");
    await vi.waitFor(() => expect(h.announce).toHaveBeenCalledWith("What's the catch?"));
    expect(h.cmd).toHaveBeenCalledTimes(1);
    expect(h.cmd.mock.calls[0][0]).toBe("dispatch_chat");
    expect(segs().map((s) => [s.speaker, s.mode, s.text])).toEqual([
      ["nic", "talk", "what if the app had a free tier"],
      ["tony", "talk", "What's the catch?"],
    ]);
    expect(segs()[1].t).toBeGreaterThan(segs()[0].t);
    await vi.waitFor(() => expect(h.starts).toHaveLength(2)); // re-armed after he spoke
  });

  it("Spotify / OS / dev-looking lines are talk turns, never commands", async () => {
    await useTalk.getState().start("note-1");
    for (const line of ["play some Drake on Spotify", "what if we queue a fix for the build", "open the settings page"]) {
      const n = h.starts.length;
      last().handlers.onFinal(line);
      await vi.waitFor(() => expect(h.starts.length).toBe(n + 1));
    }
    expect(h.cmd.mock.calls.map((c) => c[0])).toEqual(["dispatch_chat", "dispatch_chat", "dispatch_chat"]);
    expect(segs().filter((s) => s.speaker === "nic").map((s) => s.text)).toEqual(["play some Drake on Spotify", "what if we queue a fix for the build", "open the settings page"]);
  });

  it("'cut it' stops Tony and is not saved or answered", async () => {
    await useTalk.getState().start("note-1");
    last().handlers.onFinal("cut it");
    await vi.waitFor(() => expect(h.hushSpeech).toHaveBeenCalled());
    expect(h.cmd).not.toHaveBeenCalled();
    expect(segs()).toEqual([]);
    expect(useTalk.getState().active).toBe(true);
  });

  it("a cut while Tony thinks keeps his reply, marked never voiced", async () => {
    let answer!: (v: unknown) => void;
    h.cmd.mockReturnValueOnce(new Promise((r) => (answer = r)));
    await useTalk.getState().start("note-1");
    last().handlers.onFinal("pricing idea");
    await vi.waitFor(() => expect(useTalk.getState().phase).toBe("thinking"));
    useTalk.getState().cut();
    answer({ content: "Late reply." });
    await vi.waitFor(() => expect(segs()).toHaveLength(2));
    expect(segs()[1]).toMatchObject({ speaker: "tony", unspoken: true });
    expect(h.announce).not.toHaveBeenCalled();
  });

  it("held: lines are still captured, Tony stays quiet", async () => {
    await useTalk.getState().start("note-1");
    useTalk.getState().hold(true);
    last().handlers.onFinal("just thinking out loud");
    await vi.waitFor(() => expect(segs()).toHaveLength(1));
    expect(h.cmd).not.toHaveBeenCalled();
  });

  it("'wrap it up' ends Talk and asks for the wrap-up", async () => {
    const onWrap = vi.fn();
    await useTalk.getState().start("note-1", { onWrap });
    h.stop.mockImplementation(() => undefined);
    last().handlers.onFinal("ok let's wrap it up");
    await vi.waitFor(() => expect(onWrap).toHaveBeenCalled());
    expect(useTalk.getState().active).toBe(false);
    expect(h.cmd).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(h.holdWake.mock.calls).toEqual([[true], [false]]));
  });

  it("'Tony, end talk' ends Talk; a bare 'end talk' is a talk turn", async () => {
    const onEnd = vi.fn();
    await useTalk.getState().start("note-1", { onEnd });
    last().handlers.onFinal("end talk");
    await vi.waitFor(() => expect(h.cmd).toHaveBeenCalledTimes(1));
    h.stop.mockImplementation(() => undefined);
    await vi.waitFor(() => expect(h.starts.length).toBeGreaterThan(1));
    last().handlers.onFinal("Tony, end talk");
    await vi.waitFor(() => expect(onEnd).toHaveBeenCalled());
    expect(useTalk.getState().active).toBe(false);
  });

  it("stop flushes the phrase in flight into the note, unanswered", async () => {
    await useTalk.getState().start("note-1");
    h.stop.mockImplementation(() => last().handlers.onFinal("my last thought"));
    await useTalk.getState().stop();
    expect(segs().map((s) => [s.speaker, s.text])).toEqual([["nic", "my last thought"]]);
    expect(h.cmd).not.toHaveBeenCalled();
  });

  it("a typed line goes through the same routing", async () => {
    await useTalk.getState().start("note-1");
    h.stop.mockImplementation(() => last().handlers.onFinal(""));
    await useTalk.getState().sayTyped("typed idea");
    await vi.waitFor(() => expect(h.announce).toHaveBeenCalled());
    expect(segs().map((s) => s.speaker)).toEqual(["nic", "tony"]);
  });

  it("a typed line closes the mic first: Tony answers and speaks with no engine open, then it re-opens", async () => {
    await useTalk.getState().start("note-1");
    h.stop.mockImplementation(() => last().handlers.onFinal(""));
    let openAtSpeak = -1;
    h.announce.mockImplementation(async () => {
      openAtSpeak = h.starts.length;
    });
    await useTalk.getState().sayTyped("typed idea");
    await vi.waitFor(() => expect(h.announce).toHaveBeenCalledWith("What's the catch?"));
    expect(h.stop).toHaveBeenCalledTimes(1); // the open listen was closed (flushed) first
    expect(openAtSpeak).toBe(1); // no new listen while Tony thought or spoke
    await vi.waitFor(() => expect(h.starts).toHaveLength(2)); // re-armed after he spoke
    expect(segs().map((s) => [s.speaker, s.text])).toEqual([
      ["nic", "typed idea"],
      ["tony", "What's the catch?"],
    ]);
  });

  it("a phrase in flight is flushed, not lost, when a line is typed", async () => {
    await useTalk.getState().start("note-1");
    h.stop.mockImplementation(() => last().handlers.onFinal("spoken first"));
    await useTalk.getState().sayTyped("typed second");
    await vi.waitFor(() => expect(h.cmd).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(segs().filter((s) => s.speaker === "nic").map((s) => s.text)).toEqual(["spoken first", "typed second"]));
  });

  it("a line typed while Tony is thinking waits for him; no second reply runs at once", async () => {
    let answer!: (v: unknown) => void;
    h.cmd.mockReturnValueOnce(new Promise((r) => (answer = r)));
    await useTalk.getState().start("note-1");
    last().handlers.onFinal("pricing idea");
    await vi.waitFor(() => expect(useTalk.getState().phase).toBe("thinking"));
    await useTalk.getState().sayTyped("and another thing");
    expect(h.cmd).toHaveBeenCalledTimes(1);
    expect(h.starts).toHaveLength(1);
    answer({ content: "First reply." });
    await vi.waitFor(() => expect(h.cmd).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(h.starts).toHaveLength(2)); // mic back only after both are answered
    expect(segs().filter((s) => s.speaker === "nic").map((s) => s.text)).toEqual(["pricing idea", "and another thing"]);
  });
});
