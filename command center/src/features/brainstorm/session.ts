import { create } from "zustand";
import { cc, collections } from "@/lib/cc-api";
import type { SessionMode } from "./session-types";
import { useBrainstorm, type BrainstormNote } from "./capture";
import { talkUnavailable, useTalk } from "./talk";

/**
 * One brainstorm session, two mic modes (Section 9.3): Listen (capture only) and Talk it through.
 * One tap switches between them on the same note without losing anything: the phrase in flight
 * is flushed into the note before the other mode opens the mic, and a bridging wake hold is taken
 * before the old mode lets go of its own, so Tony's hands-free listen never slips in between.
 */

export type SessionView = SessionMode | "idle";

interface SessionState {
  switching: boolean;
  wrapping: boolean;
  /** The wrap-up came from the no-model fallback (Nic's own lines); Retry runs the model again. */
  wrapNotice: string | null;
  error: string | null;
  start: (mode: SessionMode, noteId?: string) => Promise<void>;
  /** No-op if already in `mode`; a double tap while switching is ignored. */
  switchTo: (mode: SessionMode) => Promise<void>;
  /** Stop without a wrap-up; the transcript is kept. */
  end: () => Promise<void>;
  /** End the session (if live) and ask the gateway for the wrap-up of `noteId`. */
  wrapUp: (noteId: string) => Promise<void>;
}

/** Which mode is live now, read from the two mic stores. */
export function sessionMode(): SessionView {
  if (useTalk.getState().active) return "talk";
  if (useBrainstorm.getState().listening) return "listen";
  return "idle";
}

export function useSessionMode(): SessionView {
  const talk = useTalk((s) => s.active);
  const listen = useBrainstorm((s) => s.listening);
  return talk ? "talk" : listen ? "listen" : "idle";
}

/** The note the live session writes to. */
export function liveNoteId(): string | null {
  const m = sessionMode();
  return m === "talk" ? useTalk.getState().noteId : m === "listen" ? useBrainstorm.getState().noteId : null;
}

let vcModule: Promise<typeof import("@/features/voice/voice-controller") | null> | null = null;
async function bridgeWake(on: boolean) {
  const vc = await (vcModule ??= import("@/features/voice/voice-controller").catch(() => (vcModule = null)));
  vc?.holdWake(on);
}

const talkHooks = (noteId: string) => ({ onWrap: () => void useBrainSession.getState().wrapUp(noteId) });

export const useBrainSession = create<SessionState>((set, get) => ({
  switching: false,
  wrapping: false,
  wrapNotice: null,
  error: null,

  start: async (mode, noteId) => {
    set({ error: null });
    if (mode === "listen") return useBrainstorm.getState().start(noteId);
    // Talk needs a note to write to: the given one, or a fresh one (Listen makes its own).
    // Checked before a fresh note is made, so a Talk that can't start leaves no empty note behind.
    const why = talkUnavailable();
    if (why) return set({ error: why });
    let id = noteId;
    if (!id) {
      const n = await collections.create<BrainstormNote>("notes", {
        title: `Brainstorm · ${new Date().toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`,
        rawText: "",
        segments: [],
        source: "talk",
      });
      id = n.id;
    }
    await useTalk.getState().start(id, talkHooks(id));
    const err = useTalk.getState().error;
    if (!useTalk.getState().active && err) set({ error: err });
  },

  switchTo: async (mode) => {
    const cur = sessionMode();
    if (cur === mode || cur === "idle" || get().switching) return;
    set({ switching: true, error: null });
    await bridgeWake(true);
    try {
      if (cur === "listen") {
        const id = useBrainstorm.getState().noteId;
        await useBrainstorm.getState().stop({ organize: false });
        if (id) await useTalk.getState().start(id, talkHooks(id));
      } else {
        const id = useTalk.getState().noteId;
        await useTalk.getState().stop();
        await useBrainstorm.getState().start(id ?? undefined);
      }
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      await bridgeWake(false);
      set({ switching: false });
    }
  },

  end: async () => {
    const cur = sessionMode();
    if (cur === "talk") await useTalk.getState().stop();
    else if (cur === "listen") await useBrainstorm.getState().stop({ organize: false });
  },

  wrapUp: async (noteId) => {
    if (get().wrapping) return;
    set({ wrapping: true, wrapNotice: null, error: null });
    try {
      if (liveNoteId() === noteId) await get().end();
      try {
        await cc.wrapup(noteId);
      } catch (e) {
        const status = (e as { status?: number }).status;
        // 503: the gateway saved a no-model fallback (your own lines as items) on the note.
        if (status === 503) set({ wrapNotice: "The local model is busy or unavailable, so these are your own lines as items. Retry when it's free." });
        else if (status === 400) set({ error: "Nothing to wrap up yet." });
        else if (status === 409) set({ error: "A wrap-up for this note is already running." });
        else throw e;
      }
      await collections.sync("notes");
    } catch (e) {
      set({ error: `Wrap-up: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      set({ wrapping: false });
    }
  },
}));
