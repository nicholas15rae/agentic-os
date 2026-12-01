import { LISTEN_PROFILES } from "@/features/brainstorm/listen-profiles";

/**
 * "Just listen" mode (fix list 3b). Nic says "just listen" and Tony keeps taking it in, with no
 * max-utterance cap and no end-of-turn cut-off, until a spoken end cue ("go ahead, Tony", "that's
 * it"). Then the whole thing goes to Tony as one turn. Trigger phrases, end cues and the safety cap
 * are editable in Settings → Voice & Triggers → Just listen.
 *
 * Pure and import-light (the listen-profiles table only), so Vitest runs it without browser code.
 * The voice controller does the listening; this decides what a line means.
 */
export interface JustListenSettings {
  /** Off: the trigger phrases are ordinary lines. */
  enabled: boolean;
  /** What starts it ("just listen"). Matched at the start of a line, after address words. */
  triggers: string[];
  /** What ends it and sends everything ("go ahead, Tony"). Matched at the end of a line. */
  endCues: string[];
  /** Safety cap on one session, in minutes: a forgotten session ends on its own (nothing is sent). */
  maxMinutes: number;
}

export const JUST_LISTEN_DEFAULTS: JustListenSettings = {
  enabled: true,
  triggers: ["just listen", "hear me out", "let me think out loud"],
  endCues: ["go ahead tony", "go ahead", "that's it", "thats it", "that's all", "over to you", "your turn"],
  maxMinutes: 15,
};

export const JUST_LISTEN_MIN_MINUTES = 1;
export const JUST_LISTEN_MAX_MINUTES = 60;

/**
 * The pause that closes one chunk of what Nic says (each chunk is transcribed and kept; a chunk
 * boundary is NOT the end of his turn, only the end cue is). Long enough that ordinary thinking
 * pauses stay inside one chunk.
 */
export const JUST_LISTEN_CHUNK_MS = 2500;

/**
 * The longest one chunk may run. The SESSION has no length cap (only the safety cap), but one
 * chunk is one Whisper clip, and `stt_transcribe` (voice.rs `MAX_AUDIO_BYTES`, 16 MB ≈ 8.7 min of
 * 16 kHz 16-bit WAV) rejects anything longer, which would lose the whole chunk. A chunk that hits
 * this is transcribed as it is and the next one opens straight away, so nothing is lost.
 */
export const JUST_LISTEN_MAX_CHUNK_MS = 5 * 60_000;

/**
 * The longest one chunk waits for speech to start. The mic buffers every frame from the moment it
 * opens (pre-speech audio included), so an unbounded wait while Nic thinks would grow that buffer
 * by ~11 MB a minute at 48 kHz. After this the chunk ends empty and the next one opens; the
 * session's own safety cap still ends it.
 */
export const JUST_LISTEN_MAX_START_WAIT_MS = 60_000;

/** The STT options for one chunk: the "continuous" profile's uncapped length (no 30 s cap) bounded
 * only by the backend's clip limit, a chunk pause instead of the end-of-turn wait, and a start
 * window bounded by the session's time left (and `JUST_LISTEN_MAX_START_WAIT_MS`). */
export function chunkListenOpts(leftMs: number): { endSilenceMs: number; maxUtteranceMs: number; maxSilenceStartMs: number } {
  return {
    endSilenceMs: JUST_LISTEN_CHUNK_MS,
    maxUtteranceMs: Math.min(LISTEN_PROFILES.continuous.maxUtteranceMs, JUST_LISTEN_MAX_CHUNK_MS),
    maxSilenceStartMs: Math.max(0, Math.min(JUST_LISTEN_MAX_START_WAIT_MS, Math.round(leftMs))),
  };
}

/** The session's safety cap in ms (minutes clamped to 1-60; junk → the default 15). */
export function capMs(maxMinutes: unknown): number {
  const m = typeof maxMinutes === "number" && Number.isFinite(maxMinutes) ? maxMinutes : JUST_LISTEN_DEFAULTS.maxMinutes;
  return Math.round(Math.min(JUST_LISTEN_MAX_MINUTES, Math.max(JUST_LISTEN_MIN_MINUTES, m)) * 60_000);
}

/** Lower-case word tokens ("That's it!" → that, s, it). Same split for lines and phrases. */
const words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** Each phrase as tokens, longest first, empties dropped. */
function table(list: readonly string[] | undefined): string[][] {
  return (list ?? [])
    .map(words)
    .filter((p) => p.length > 0)
    .sort((a, b) => b.length - a.length);
}

const startsAt = (w: string[], p: string[], at: number) => p.length <= w.length - at && p.every((x, i) => w[at + i] === x);

/** Address words in front of a trigger ("hey Tony, just listen"). */
const LEAD = new Set(["hey", "yo", "ok", "okay", "alright", "so", "um", "uh", "yeah", "tony", "please", "and"]);
/** Filler right after a trigger: "just listen for a sec", "hear me out, will you". */
const AFTER_TRIGGER = table(["for a sec", "for a second", "for a minute", "for a moment", "for a bit", "for a while", "to me", "for me", "will you", "please", "okay", "ok", "tony", "a sec", "a second", "a minute"]);
/** Politeness after an end cue ("go ahead, Tony, thanks"). */
const TAIL = new Set(["please", "tony", "now", "then", "yeah", "man", "nic", "ok", "okay", "thanks", "thank", "you", "buddy", "bro"]);
/** Words left dangling in front of an end cue ("…and that's the plan. Okay, go ahead"). */
const BEFORE_CUE = new Set(["ok", "okay", "alright", "so", "and", "yeah", "tony", "hey", "yo", "right"]);

/** Character offsets of each token of `text` (aligned with `words`). */
function offsets(text: string): { start: number; end: number }[] {
  return [...text.matchAll(/[a-z0-9]+/gi)].map((m) => ({ start: m.index!, end: m.index! + m[0].length }));
}

/**
 * A line that starts "just listen" mode: `{ rest }` (what came after the trigger, kept as the
 * first part) or null. Address words may come first ("Hey Tony, just listen"). With more after the
 * trigger it only counts when a pause mark separates them ("Just listen, I've been thinking…"),
 * so "just listen to this song" stays an ordinary line. Pure.
 */
export function parseJustListen(text: string, triggers: readonly string[], osName = "Tony"): { rest: string } | null {
  const w = words(text);
  if (!w.length) return null;
  const name = osName.toLowerCase();
  let i = 0;
  while (i < w.length - 1 && (LEAD.has(w[i]) || w[i] === name)) i++;
  const p = table(triggers).find((t) => startsAt(w, t, i));
  if (!p) return null;
  let j = i + p.length;
  for (;;) {
    const f = AFTER_TRIGGER.find((t) => startsAt(w, t, j)) ?? (w[j] === name ? [name] : null);
    if (!f) break;
    j += f.length;
  }
  if (j >= w.length) return { rest: "" };
  const off = offsets(text);
  const between = text.slice(off[j - 1].end, off[j].start);
  if (!/[,.:;!?…—–-]/.test(between)) return null;
  return { rest: text.slice(off[j].start).trim() };
}

/** A sentence or pause mark between two words (a spaced dash counts; a hyphen inside a word doesn't). */
const PAUSE_MARK = /[,.:;!?…—–]|\s-\s/;

/**
 * A line that ENDS with an end cue: `{ before }` (what came before the cue, kept as the last part;
 * "" when the cue was the whole line) or null. Only the end of the line counts, allowing trailing
 * politeness ("go ahead, Tony, thanks"), so "then she said go ahead with it" stays part of the
 * thought. And the cue must stand alone, because a chunk ends at any pause and ordinary narration
 * often ends on cue words ("so I told him to go ahead", "the blue one that's it"): it is the whole
 * line, or a sentence / pause mark comes right before it ("…the plan. Go ahead"), or Nic names
 * Tony with it ("…go ahead Tony"). Pure.
 */
export function parseEndCue(text: string, cues: readonly string[], osName = "Tony"): { before: string } | null {
  const w = words(text);
  if (!w.length) return null;
  const name = osName.toLowerCase();
  let end = w.length;
  while (end > 0 && (TAIL.has(w[end - 1]) || w[end - 1] === name)) end--;
  // A cue may itself end in tail words ("go ahead tony", "over to you"): try every cut-off point
  // in the trailing politeness, longest line first.
  const cueTable = table(cues);
  for (let stop = w.length; stop >= end; stop--) {
    const p = cueTable.find((c) => c.length <= stop && startsAt(w, c, stop - c.length));
    if (!p) continue;
    const cueAt = stop - p.length;
    let from = cueAt;
    while (from > 0 && BEFORE_CUE.has(w[from - 1])) from--;
    if (from === 0) return { before: "" };
    const off = offsets(text);
    // Standing alone: a pause mark anywhere between the thought and the cue ("the outro, okay
    // that's it"), or Tony named in or after the cue.
    const marked = PAUSE_MARK.test(text.slice(off[from - 1].end, off[cueAt].start));
    const named = w.slice(cueAt).includes(name);
    if (!marked && !named) continue;
    return { before: text.slice(0, off[from - 1].end).trim() };
  }
  return null;
}

/** Everything said in the session, as one turn. Pure. */
export function joinParts(parts: readonly string[]): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(" ");
}

/** The orb / HUD chip while the mode is on. */
export const JUST_LISTENING_LABEL = "Just listening";

/** The floating orb's caption: the label, plus the newest thing heard (cut to its tail). Pure. */
export function justListenCaption(parts: readonly string[]): string {
  const all = joinParts(parts);
  if (!all) return `${JUST_LISTENING_LABEL}…`;
  const tail = all.length > 80 ? `…${all.slice(-80).trimStart()}` : all;
  return `${JUST_LISTENING_LABEL} · “${tail}”`;
}

/** "14 min" / "45 s" left, for the HUD. Pure. */
export function timeLeftLabel(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`;
}

/** Clean a typed list of phrases (Settings): trimmed, lower-case, de-duplicated, empties dropped. */
export function cleanPhrases(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const p = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (p && words(p).length && !out.includes(p)) out.push(p);
  }
  return out;
}
