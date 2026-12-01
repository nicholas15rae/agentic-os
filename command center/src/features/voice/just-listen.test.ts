import { describe, expect, it } from "vitest";
import { capMs, chunkListenOpts, cleanPhrases, joinParts, JUST_LISTEN_CHUNK_MS, JUST_LISTEN_DEFAULTS, parseEndCue, parseJustListen, timeLeftLabel } from "./just-listen";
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

  it("uses Nic's own cues", () => {
    expect(parseEndCue("and that's everything. Your move, buddy", ["your move"])).toEqual({ before: "and that's everything" });
    expect(parseEndCue("go ahead", [])).toBeNull();
  });
});

describe("listen options and cap", () => {
  it("each chunk has no max-utterance cap (the continuous profile) and is bounded by the time left", () => {
    const o = chunkListenOpts(90_000.4);
    expect(o.maxUtteranceMs).toBe(LISTEN_PROFILES.continuous.maxUtteranceMs);
    expect(o.maxUtteranceMs).toBe(Infinity);
    expect(o.endSilenceMs).toBe(JUST_LISTEN_CHUNK_MS);
    expect(o.maxSilenceStartMs).toBe(90_000);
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
  it("cleans typed phrases", () => expect(cleanPhrases([" Go  Ahead ", "go ahead", "", "!!", "That's it"])).toEqual(["go ahead", "that's it"]));
});
