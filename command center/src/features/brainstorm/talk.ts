import { create } from "zustand";
import { cc, collections } from "@/lib/cc-api";
import { cmd } from "@/lib/platform";
import { isAndroidApp, isDesktopApp, useSettings } from "@/stores/settings";
import { WebSpeechStt, WhisperStt, type SttEngine } from "@/features/voice/engines";
import { MIC_LOCKED_MSG, micEnabled, onMicChange } from "@/features/voice/mic-gate";
import type { BrainstormNote } from "./capture";
import type { NoteSegment } from "./session-types";
import { classifyTalkLine } from "./talk-intent";
import { TALK_LIMITS, buildTalkMessages, cleanReply, deviceKindOf, insertByTime, rawTextOf } from "./talk-turn";

/**
 * Brainstorm "Talk it through" (Section 9.1): Nic and Tony talk back and forth; every line, his
 * and Tony's, lands in the note as the raw transcript (speaker-labelled, sorted by time).
 *
 * Talk is routed first: each heard line goes through `classifyTalkLine` and only a cut, a hold /
 * stand-down, an addressed "Tony, end talk" or a whole-line "wrap it up" act. Everything else,
 * Spotify / OS / dev-looking lines included, is a talk turn: Tony answers it with NO tools, no
 * planner, no delegation and no memory or recall writes (the desktop's plain chat chain,
 * `dispatch_chat`, which keeps the kill switch and the privacy diffuser; a phone uses the
 * gateway's local model). A talk turn never runs anything.
 *
 * The mic is not open while Tony thinks or speaks (no echo of his voice in the transcript); tap
 * Cut to stop him mid-reply. Its own STT engine with Talk's own limits (~1.3 s pause, 90 s).
 */

export type TalkPhase = "idle" | "waiting" | "speech" | "transcribing" | "thinking" | "speaking";

interface TalkState {
  noteId: string | null;
  active: boolean;
  phase: TalkPhase;
  /** Held: lines are still captured, Tony stays quiet until Resume. */
  held: boolean;
  error: string | null;
  start: (noteId: string, opts?: { onWrap?: () => void; onEnd?: () => void }) => Promise<void>;
  /** Flush the phrase in flight (saved as Nic's line, unanswered) and end Talk. */
  stop: () => Promise<void>;
  /** Stop Tony's reply now (a reply still thinking is kept, marked never voiced). Talk goes on. */
  cut: () => void;
  hold: (on: boolean) => void;
  /** A typed line in Talk: routed exactly like a heard one. */
  sayTyped: (text: string) => Promise<void>;
}

let engine: SttEngine | null = null;
let probe: SttEngine | null = null;
const getEngine = () => (probe ??= ((w) => (w.supported ? w : new WebSpeechStt()))(new WhisperStt()));
const newEngine = (): SttEngine => (getEngine() instanceof WhisperStt ? new WhisperStt() : getEngine());

/** Longest a stop waits for the phrase in flight to be transcribed and saved. */
export const STOP_FLUSH_MS = 20_000;
/** Bumped by cut / stop: a reply from an older generation is never spoken. */
let gen = 0;
let hooks: { onWrap?: () => void; onEnd?: () => void } = {};
/** Resolves once the phrase in flight (if any) is handled; `stop()` awaits it. */
let pendingFinal: Promise<void> = Promise.resolve();
let writeChain: Promise<unknown> = Promise.resolve();
let wakeHeld = false;
/** The Tony line being spoken now (its `t`), for a cut to mark it partial. */
let speakingT: number | null = null;
/** >0 while a typed line is closing the mic: nothing re-opens it until that line is handled. */
let typing = 0;
/** Typed lines sent while Tony thinks or speaks: handled, in order, once he is done. */
let typedQueue: string[] = [];
const busy = () => {
  const p = useTalk.getState().phase;
  return p === "thinking" || p === "speaking";
};

/** The voice controller, loaded once on first use (it is heavy, and imports this store's neighbours). */
let vcModule: Promise<typeof import("@/features/voice/voice-controller") | null> | null = null;
const voice = () => (vcModule ??= import("@/features/voice/voice-controller").catch(() => (vcModule = null)));

function holdTonyWake(on: boolean) {
  if (on === wakeHeld) return;
  wakeHeld = on;
  void voice().then((m) => m?.holdWake(on));
}

const osName = () => useSettings.getState().osName || "Tony";
const device = () => deviceKindOf({ android: isAndroidApp(), desktop: isDesktopApp() });

/** Serialised note writes: read the latest note, insert by time, save. Never resurrects a deleted note. */
function writeNote(noteId: string, edit: (segs: NoteSegment[]) => NoteSegment[]): Promise<NoteSegment[] | null> {
  const run = async (): Promise<NoteSegment[] | null> => {
    await collections.sync("notes");
    const note = collections.snapshot<BrainstormNote>("notes").find((n) => n.id === noteId);
    if (!note) throw new Error("That note was deleted");
    const segments = edit([...(note.segments ?? [])]);
    await collections.update<BrainstormNote>("notes", noteId, { segments, rawText: rawTextOf(segments, osName()), source: note.source ?? "talk" });
    return segments;
  };
  const p = writeChain.then(run, run);
  writeChain = p.catch(() => undefined);
  return p;
}

/** Tony's partner reply. Desktop: the plain chat chain (no tools). Phone / PWA: the gateway's local model. */
async function partnerReply(segments: NoteSegment[], line: string, t: number): Promise<string> {
  const messages = buildTalkMessages(segments, line, t, osName());
  if (isDesktopApp()) {
    const r = await cmd("dispatch_chat", { req: { messages, priority: "interactive", maxSecs: 60 } });
    return cleanReply(r.content);
  }
  const [system, ...rest] = messages;
  const convo = rest.map((m) => `${m.role === "assistant" ? osName() : "Nic"}: ${m.content}`).join("\n\n");
  const j = await cc.llmJson<{ reply?: unknown }>(`${system.content} Return ONLY JSON: {"reply": "<what you say>"}.`, convo);
  return cleanReply(typeof j?.reply === "string" ? j.reply : "");
}

async function speak(text: string): Promise<void> {
  const vc = await voice();
  await vc?.announce(text);
}

async function hush(): Promise<void> {
  const vc = await voice();
  vc?.hushSpeech();
}

/** Why Talk can't start here right now (mic locked, no speech-to-text), or null when it can. */
export function talkUnavailable(): string | null {
  if (!micEnabled()) return MIC_LOCKED_MSG;
  if (!getEngine().supported) return "No speech-to-text available here (desktop needs Whisper; phones need Chrome).";
  return null;
}

export const useTalk = create<TalkState>((set, get) => ({
  noteId: null,
  active: false,
  phase: "idle",
  held: false,
  error: null,

  start: async (noteId, opts = {}) => {
    const why = talkUnavailable();
    if (why) return set({ error: why });
    hooks = opts;
    gen++;
    typedQueue = [];
    set({ noteId, active: true, held: false, error: null, phase: "waiting" });
    holdTonyWake(true);
    listen(noteId);
  },

  stop: async () => {
    if (!get().active) return;
    gen++;
    typedQueue = [];
    set({ active: false });
    engine?.stop(); // flush: the phrase in flight is saved (unanswered), never lost
    await Promise.race([pendingFinal, new Promise((r) => setTimeout(r, STOP_FLUSH_MS))]);
    await writeChain;
    void hush();
    set({ phase: "idle", held: false });
    holdTonyWake(false);
    const end = hooks.onEnd;
    hooks = {};
    end?.();
  },

  cut: () => {
    gen++;
    void hush();
    const id = get().noteId;
    const t = speakingT;
    speakingT = null;
    if (id && t !== null) void writeNote(id, (segs) => segs.map((s) => (s.t === t && s.speaker === "tony" ? { ...s, unspoken: "partial" } : s))).catch(() => undefined);
    if (get().active && (get().phase === "thinking" || get().phase === "speaking")) {
      set({ phase: "waiting" });
      listen(id!);
    }
  },

  hold: (on) => {
    if (on) get().cut();
    set({ held: on });
  },

  sayTyped: async (text) => {
    const id = get().noteId;
    if (!id || !get().active || !text.trim()) return;
    // Tony is thinking or speaking (the mic is already closed): handled once he is done.
    if (busy()) {
      typedQueue.push(text);
      return;
    }
    // Close the mic first, so Tony never thinks or speaks with it open. The phrase in flight
    // is flushed and handled as a heard line, never lost.
    typing++;
    try {
      const stt = engine;
      engine = null;
      stt?.stop();
      await Promise.race([pendingFinal, new Promise((r) => setTimeout(r, STOP_FLUSH_MS))]);
    } finally {
      typing--;
    }
    if (!get().active || get().noteId !== id) return;
    // The flushed phrase got its own reply: this line waits for it.
    if (busy()) {
      typedQueue.push(text);
      return;
    }
    // `heard`: the mic re-opens only after this line (and Tony's reply) is done.
    await handleLine(id, text, Date.now(), true);
  },
}));

/** One listen; re-armed after each line is handled (and Tony has finished speaking). */
function listen(noteId: string) {
  const s = useTalk.getState();
  if (!s.active || s.noteId !== noteId || !micEnabled() || typing > 0) return;
  engine?.abort();
  const stt = newEngine();
  engine = stt;
  let resolve!: () => void;
  pendingFinal = new Promise<void>((r) => (resolve = r));
  stt.start(
    {
      onPartial: () => undefined,
      onPhase: (phase) => {
        if (engine === stt && useTalk.getState().active) useTalk.setState({ phase });
      },
      onFinal: (text) => {
        const at = Date.now();
        void handleLine(noteId, text, at, true).finally(resolve);
      },
      onError: (e) => {
        resolve();
        if (!useTalk.getState().active) return;
        useTalk.setState({ error: e });
        setTimeout(() => listen(noteId), 1500);
      },
    },
    TALK_LIMITS,
  );
}

/** Route one line (heard or typed). `heard`: re-arm the mic afterwards. */
async function handleLine(noteId: string, text: string, at: number, heard: boolean): Promise<void> {
  const st = useTalk.getState();
  const rearm = () => {
    if (heard && useTalk.getState().active && useTalk.getState().noteId === noteId) {
      useTalk.setState({ phase: "waiting" });
      const next = typedQueue.shift();
      if (next !== undefined) void handleLine(noteId, next, Date.now(), true);
      else listen(noteId);
    }
  };
  // Ended meanwhile (stop flushed this phrase): keep it as Nic's line, unanswered.
  if (!st.active) {
    if (text.trim()) await writeNote(noteId, (segs) => insertByTime(segs, { t: at, text: text.trim(), device: device(), speaker: "nic", mode: "talk" })).catch(() => undefined);
    return;
  }
  const intent = classifyTalkLine(text, { osName: osName(), busy: st.phase === "thinking" || st.phase === "speaking", holding: st.held });
  switch (intent.kind) {
    case "empty":
      return rearm();
    case "reflex":
      if (intent.reflex.kind === "cut") useTalk.getState().cut();
      else useTalk.getState().hold(true);
      return rearm();
    case "end_talk":
      void useTalk.getState().stop();
      return;
    case "wrap": {
      // Not awaited: stop() waits for the phrase in flight, which is this one.
      const wrap = hooks.onWrap;
      void useTalk.getState().stop().then(() => wrap?.());
      return;
    }
    case "talk":
      break;
  }
  const line = intent.text;
  let segments: NoteSegment[];
  try {
    segments = (await writeNote(noteId, (segs) => insertByTime(segs, { t: at, text: line, device: device(), speaker: "nic", mode: "talk" }))) ?? [];
  } catch (e) {
    useTalk.setState({ error: `Couldn't save that line: ${e instanceof Error ? e.message : String(e)}` });
    return rearm();
  }
  if (useTalk.getState().held) return rearm();
  // The line is saved: the caller (and a stop waiting on the phrase in flight) goes on; the reply follows.
  void respond(noteId, segments, line, at, rearm);
}

/** Tony's reply to one saved line: kept in the note, spoken unless cut / held / ended meanwhile. */
async function respond(noteId: string, segments: NoteSegment[], line: string, at: number, rearm: () => void): Promise<void> {
  const myGen = gen;
  const asked = Date.now();
  useTalk.setState({ phase: "thinking" });
  let reply = "";
  try {
    reply = await partnerReply(segments, line, at);
  } catch (e) {
    useTalk.setState({ error: `${osName()} couldn't answer: ${e instanceof Error ? e.message : String(e)}` });
  }
  if (reply) {
    const voiced = myGen === gen && useTalk.getState().active && !useTalk.getState().held;
    // Tony's line is placed by when its request started, so it follows the line it answers.
    const t = Math.max(asked, at + 1);
    await writeNote(noteId, (segs) => insertByTime(segs, { t, text: reply, device: device(), speaker: "tony", mode: "talk", ...(voiced ? {} : { unspoken: true as const }) })).catch(() => undefined);
    if (voiced) {
      useTalk.setState({ phase: "speaking", error: null });
      speakingT = t;
      await speak(reply);
      if (speakingT === t) speakingT = null;
    }
  }
  if (myGen === gen) rearm();
}

// Locking the mic ends Talk at once; the phrase in flight is discarded, not flushed.
onMicChange((on) => {
  if (on || !useTalk.getState().active) return;
  gen++;
  typedQueue = [];
  engine?.abort();
  void hush();
  useTalk.setState({ active: false, phase: "idle", held: false, error: "Mic locked off: Talk stopped (last phrase discarded)" });
  holdTonyWake(false);
  hooks = {};
});
