import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * One-tap Listen / Talk switch (Section 9.3): the same note, the phrase in flight kept, and a
 * bridging wake hold taken before the old mode lets go, so Tony's hands-free never slips in.
 */
const h = vi.hoisted(() => ({
  log: [] as string[],
  listen: { listening: false, noteId: null as string | null },
  talk: { active: false, noteId: null as string | null },
  wrapup: vi.fn(),
  create: vi.fn(),
  talkUnavailable: null as string | null,
}));

vi.mock("./capture", async () => {
  const { create } = await import("zustand");
  const useBrainstorm = create(() => ({
    get listening() {
      return h.listen.listening;
    },
    get noteId() {
      return h.listen.noteId;
    },
    start: async (id?: string) => {
      h.log.push(`listen.start ${id}`);
      h.listen = { listening: true, noteId: id ?? "new-note" };
    },
    stop: async (o?: { organize?: boolean }) => {
      h.log.push(`listen.stop organize=${o?.organize}`);
      h.listen = { ...h.listen, listening: false };
    },
  }));
  return { useBrainstorm };
});
vi.mock("./talk", async () => {
  const { create } = await import("zustand");
  const useTalk = create(() => ({
    error: null,
    get active() {
      return h.talk.active;
    },
    get noteId() {
      return h.talk.noteId;
    },
    start: async (id: string) => {
      h.log.push(`talk.start ${id}`);
      h.talk = { active: true, noteId: id };
    },
    stop: async () => {
      h.log.push("talk.stop");
      h.talk = { ...h.talk, active: false };
    },
  }));
  return { useTalk, talkUnavailable: () => h.talkUnavailable };
});
vi.mock("@/features/voice/voice-controller", () => ({ holdWake: (on: boolean) => h.log.push(`bridge ${on}`) }));
vi.mock("@/lib/cc-api", () => ({ cc: { wrapup: h.wrapup }, collections: { create: h.create, sync: async () => undefined } }));

import { useBrainSession, sessionMode } from "./session";

beforeEach(() => {
  h.log.length = 0;
  h.listen = { listening: false, noteId: null };
  h.talk = { active: false, noteId: null };
  h.talkUnavailable = null;
  h.wrapup.mockReset();
  h.create.mockReset();
  h.create.mockResolvedValue({ id: "talk-note" });
  useBrainSession.setState({ switching: false, wrapping: false, wrapNotice: null, error: null });
});

describe("brainstorm session", () => {
  it("Listen → Talk keeps the note, flushes without organizing, and bridges the wake hold", async () => {
    await useBrainSession.getState().start("listen", "n1");
    await useBrainSession.getState().switchTo("talk");
    expect(h.log).toEqual(["listen.start n1", "bridge true", "listen.stop organize=false", "talk.start n1", "bridge false"]);
    expect(sessionMode()).toBe("talk");
  });

  it("Talk → Listen keeps the note", async () => {
    await useBrainSession.getState().start("talk", "n2");
    await useBrainSession.getState().switchTo("listen");
    expect(h.log).toEqual(["talk.start n2", "bridge true", "talk.stop", "listen.start n2", "bridge false"]);
  });

  it("switching to the current mode, while idle, or during a switch does nothing", async () => {
    await useBrainSession.getState().switchTo("talk");
    expect(h.log).toEqual([]);
    await useBrainSession.getState().start("listen", "n1");
    await useBrainSession.getState().switchTo("listen");
    useBrainSession.setState({ switching: true });
    await useBrainSession.getState().switchTo("talk");
    expect(h.log).toEqual(["listen.start n1"]);
  });

  it("Talk with no note starts a fresh one", async () => {
    await useBrainSession.getState().start("talk");
    expect(h.create).toHaveBeenCalledWith("notes", expect.objectContaining({ source: "talk", segments: [] }));
    expect(h.log).toEqual(["talk.start talk-note"]);
  });

  it("Talk that can't start (mic locked / no speech-to-text) leaves no empty note behind", async () => {
    h.talkUnavailable = "Mic is locked off";
    await useBrainSession.getState().start("talk");
    expect(h.create).not.toHaveBeenCalled();
    expect(h.log).toEqual([]);
    expect(useBrainSession.getState().error).toBe("Mic is locked off");
  });

  it("wrap up ends the live session first; a 503 keeps the fallback and says so", async () => {
    await useBrainSession.getState().start("talk", "n3");
    h.wrapup.mockRejectedValue(Object.assign(new Error("503"), { status: 503 }));
    await useBrainSession.getState().wrapUp("n3");
    expect(h.log).toEqual(["talk.start n3", "talk.stop"]);
    expect(h.wrapup).toHaveBeenCalledWith("n3");
    expect(useBrainSession.getState().wrapNotice).toMatch(/busy or unavailable/);
    expect(useBrainSession.getState().wrapping).toBe(false);
  });
});
