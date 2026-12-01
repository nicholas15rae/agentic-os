import { describe, expect, it } from "vitest";
import {
  capMs,
  chunkListenOpts,
  cleanPhrases,
  joinParts,
  JUST_LISTEN_CHUNK_MS,
  JUST_LISTEN_DEFAULTS,
  JUST_LISTEN_MAX_CHUNK_MS,
  JUST_LISTEN_MAX_START_WAIT_MS,
  JUST_LISTENING_LABEL,
  parseEndCue,
  parseJustListen,
  timeLeftLabel,
} from "./just-listen";
import { STATE_LABEL, voiceLabel } from "./voice-store";
import { LISTEN_PROFILES } from "@/features/brainstorm/listen-profiles";

const T = JUST_LISTEN_DEFAULTS.triggers;
const C = JUST_LISTEN_DEFAULTS.endCues;

describe("parseJustListen", () => {
  it.each(["just listen", "Just listen.", "Hey Tony, just listen", "Tony just listen", "ok just listen for a sec", "Just listen to me.", "hear me out", "Hear me out, will you?", "Let me think out loud."])(
    "%s starts it with nothing kept",
    (s) => expect(parseJustListen(s, T)).toEqual({ rest: "" }),
  );

  it("keeps what follows a pause mark as the first part", () => {
    expect(parseJustListen("Just listen, I've been thinking about the intro.", T)).toEqual({ rest: "I've been thinking about the intro." });
    expect(parseJustListen("Tony, just listen for a second: the app needs a new home page", T)).toEqual({ rest: "the app needs a new home page" });
  });

  it("leaves a line that runs on without a pause alone", () => {
    expect(parseJustListen("just listen to this song", T)).toBeNull();
    expect(parseJustListen("can you just listen", T)).toBeNull();
    expect(parseJustListen("what's the weather", T)).toBeNull();
    expect(parseJustListen("", T)).toBeNull();
  });

  it("uses Nic's own phrases and OS name", () => {
    expect(parseJustListen("Jarvis, brain dump time", ["brain dump time"], "Jarvis")).toEqual({ rest: "" });
    expect(parseJustListen("just listen", [])).toBeNull();
  });
});

describe("parseEndCue", () => {
  it.each(["go ahead", "Go ahead, Tony.", "That's it.", "thats it", "Okay, go ahead.", "over to you, Tony, thanks", "your turn"])("%s alone ends with nothing more", (s) =>
    expect(parseEndCue(s, C)).toEqual({ before: "" }),
  );

  it("keeps what came before the cue", () => {
    expect(parseEndCue("And that's the plan for the reel. Go ahead, Tony.", C)).toEqual({ before: "And that's the plan for the reel" });
    expect(parseEndCue("the last bit is the outro, okay that's it", C)).toEqual({ before: "the last bit is the outro" });
  });

  it("only counts at the end of the line", () => {
    expect(parseEndCue("then she said go ahead with the booking", C)).toBeNull();
    expect(parseEndCue("that's it for the intro, now the middle part", C)).toBeNull();
    expect(parseEndCue("", C)).toBeNull();
  });

  it("ordinary narration that just ends on cue words is not the cue", () => {
    expect(parseEndCue("so I told the contractor to go ahead", C)).toBeNull();
    expect(parseEndCue("the blue one that's it", C)).toBeNull();
    expect(parseEndCue("and then it's your turn", C)).toBeNull();
    expect(parseEndCue("we said okay go ahead", C)).toBeNull();
  });

  it("the cue counts when it stands alone: a pause mark before it, or Tony named", () => {
    expect(parseEndCue("so I told the contractor. Go ahead", C)).toEqual({ before: "so I told the contractor" });
    expect(parseEndCue("the blue one, that's it", C)).toEqual({ before: "the blue one" });
    expect(parseEndCue("the blue one — that's it", C)).toEqual({ before: "the blue one" });
    expect(parseEndCue("and that's the plan go ahead Tony", C)).toEqual({ before: "and that's the plan" });
    expect(parseEndCue("and that's the plan over to you Jarvis", C, "Jarvis")).toEqual({ before: "and that's the plan" });
    // A hyphen inside a word is not a pause.
    expect(parseEndCue("we need a follow-up go ahead", C)).toBeNull();
  });

  it("uses Nic's own cues", () => {
    expect(parseEndCue("and that's everything. Your move, buddy", ["your move"])).toEqual({ before: "and that's everything" });
    expect(parseEndCue("go ahead", [])).toBeNull();
  });
});

describe("listen options and cap", () => {
  it("each chunk has no 30 s cap (the continuous profile), only the backend's clip limit", () => {
    const o = chunkListenOpts(90_000.4);
    expect(LISTEN_PROFILES.continuous.maxUtteranceMs).toBe(Infinity);
    expect(o.maxUtteranceMs).toBe(JUST_LISTEN_MAX_CHUNK_MS);
    expect(o.endSilenceMs).toBe(JUST_LISTEN_CHUNK_MS);
  });

  it("a capped chunk stays under stt_transcribe's MAX_AUDIO_BYTES (16 MB of 16 kHz 16-bit WAV)", () => {
    const MAX_AUDIO_BYTES = 16 * 1024 * 1024; // src-tauri/src/commands/voice.rs
    const wavBytes = (ms: number) => 44 + Math.ceil((ms / 1000) * 16_000) * 2;
    // Plus the ~300 ms pre-roll and the gate's end-of-speech pause, with room to spare.
    expect(wavBytes(chunkListenOpts(60 * 60_000).maxUtteranceMs + JUST_LISTEN_CHUNK_MS + 1000)).toBeLessThan(MAX_AUDIO_BYTES * 0.75);
  });

  it("the start wait is bounded (pre-speech audio is buffered) and never past the time left", () => {
    expect(chunkListenOpts(60 * 60_000).maxSilenceStartMs).toBe(JUST_LISTEN_MAX_START_WAIT_MS);
    expect(JUST_LISTEN_MAX_START_WAIT_MS).toBeLessThanOrEqual(60_000);
    expect(chunkListenOpts(20_000.4).maxSilenceStartMs).toBe(20_000);
    expect(chunkListenOpts(-5).maxSilenceStartMs).toBe(0);
  });

  it("clamps the safety cap to 1-60 minutes, default 15", () => {
    expect(capMs(15)).toBe(15 * 60_000);
    expect(capMs(0)).toBe(60_000);
    expect(capMs(500)).toBe(60 * 60_000);
    expect(capMs("x")).toBe(15 * 60_000);
    expect(capMs(Number.NaN)).toBe(15 * 60_000);
  });
});

describe("helpers", () => {
  it("joins the parts as one turn", () => expect(joinParts([" first part ", "", "second."])).toBe("first part second."));
  it("labels the time left", () => {
    expect(timeLeftLabel(14 * 60_000 + 1)).toBe("15 min");
    expect(timeLeftLabel(45_000)).toBe("45 s");
    expect(timeLeftLabel(-1)).toBe("0 s");
  });
  it("every voice label reads 'Just listening' for the whole mode", () => {
    expect(voiceLabel({ state: "listening", justListen: { parts: [], endsAt: 1 } })).toBe(JUST_LISTENING_LABEL);
    expect(voiceLabel({ state: "transcribing", justListen: { parts: ["x"], endsAt: 1 } })).toBe(JUST_LISTENING_LABEL);
    expect(voiceLabel({ state: "transcribing", justListen: null })).toBe(STATE_LABEL.transcribing);
  });
  it("cleans typed phrases",() => expect(cleanPhrases([" Go  Ahead ", "go ahead", "", "!!", "That's it"])).toEqual(["go ahead", "that's it"]));
});
