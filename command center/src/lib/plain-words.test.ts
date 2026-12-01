// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ACTION_WORDS, TECH_ONLY_NOTE, idWords, plainIds, plainProblem, plainWords, plainWordsOrNote, shownText } from "./plain-words";

const src = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");
const RAW_ID = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/;
// Read from source (importing the Director UI modules pulls in the browser).
const PRESETS = [...src("../features/director/presets.ts").matchAll(/firstLine: "([^"]+)"/g)].map((m) => ({ firstLine: m[1] }));
const SHOT_LIST_PROMPT = /export const SHOT_LIST_PROMPT = "([^"]+)"/.exec(src("../features/director/ShotList.tsx"))?.[1] ?? "";

describe("plainWords", () => {
  it("drops the 'as a populate_shot_list action' aside the Director presets send", () => {
    expect(plainWords("New self-tape audition at 16:9. Draft a shot list as a populate_shot_list action: slate, the take in a medium close-up.")).toBe(
      "New self-tape audition at 16:9. Draft a shot list: slate, the take in a medium close-up.",
    );
    expect(plainWords(SHOT_LIST_PROMPT)).toBe("Draft a shot list for this project.");
  });

  it("no preset's first line shows a raw id", () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(6);
    for (const p of PRESETS) expect(plainWords(p.firstLine)).not.toMatch(RAW_ID);
  });

  it("known ids become their words, other snake_case ids are spaced out", () => {
    expect(plainWords("revise_edit refused by media_plan_check")).toBe("revision refused by plan check");
    expect(plainWords("the tony_turn timed out")).toBe("the tony turn timed out");
    expect(plainWords("Approve gmail.create_draft?")).toBe("Approve Gmail draft?");
  });

  it("a message that was only technical text never becomes an empty bubble", () => {
    expect(plainWords('```json\n{"type": "populate_shot_list"}\n```')).toBe("");
    expect(plainWordsOrNote('```json\n{"type": "populate_shot_list"}\n```')).toBe(TECH_ONLY_NOTE);
    expect(plainWordsOrNote("")).toBe("");
    expect(plainWordsOrNote("Here's the plan.")).toBe("Here's the plan.");
  });

  it("never rewrites real values: emails, @handles, #hashtags, URL queries (a confirmation card shows them exactly)", () => {
    for (const s of [
      "Send to john_doe@example.com",
      "Email jane.doe_x@ex.com",
      "Mail ops@my_host.example",
      "Reply to @some_user on the post",
      "Post with #throw_back",
      "Open https://x.com/p?utm_source=a_b&ref_id=c_d",
    ]) {
      expect(plainIds(s)).toBe(s);
      expect(plainWords(s)).toBe(s);
    }
    // An id next to such a value still reads as words.
    expect(plainIds("gmail.create_draft to john_doe@example.com")).toBe("Gmail draft to john_doe@example.com");
  });

  it("leaves file names, paths, URLs and ordinary words alone", () => {
    expect(plainWords("Saved my_clip.mp4 to D:/media/raw_footage/")).toBe("Saved my_clip.mp4 to D:/media/raw_footage/");
    expect(plainWords("Open https://example.com/a_b and C:\\x_y\\z")).toBe("Open https://example.com/a_b and C:\\x_y\\z");
    expect(plainWords("Shot list: 5 slots")).toBe("Shot list: 5 slots");
    expect(plainWords("MAX_SLOTS")).toBe("MAX_SLOTS");
  });

  it("drops stack traces, code fences and raw JSON", () => {
    const js = "Render failed\n    at runTurn (director-chat.ts:187:12)\n    at async send (DirectorChat.tsx:39:5)";
    expect(plainWords(js)).toBe("Render failed");
    const py = 'The gateway said no\nTraceback (most recent call last):\n  File "server.py", line 12, in run\n    boom()';
    expect(plainWords(py)).toBe("The gateway said no");
    expect(plainWords('Couldn\'t save: {"detail":"bad","code":422}')).toBe("Couldn't save");
    expect(plainWords('Here you go.\n```director-action\n{"type":"draft_brief"}\n```')).toBe("Here you go.");
  });

  it("shownText: the technical text in Dev mode, plain words otherwise", () => {
    expect(shownText("populate_shot_list: no slots", true)).toBe("populate_shot_list: no slots");
    expect(shownText("populate_shot_list: no slots", false)).toBe("shot list: no slots");
  });
});

describe("plainIds and idWords", () => {
  it("renames ids only, dropping nothing", () => {
    expect(plainIds('Send {"to":"a_b"} via gmail.send_message')).toBe('Send {"to":"a b"} via Gmail message');
  });
  it("an unknown dotted tool keeps its service", () => {
    expect(idWords("spotify.play_track")).toBe("Spotify play track");
    expect(idWords("populate_shot_list")).toBe("shot list");
  });
  it("every Director action id has words", () => {
    for (const id of ["draft_brief", "populate_shot_list", "match_footage", "propose_edit_plan", "revise_edit", "report_open_decisions", "execute_verified_render"]) expect(ACTION_WORDS[id]).toBeTruthy();
  });
});

describe("plainProblem", () => {
  it("a validator error becomes which suggestion couldn't be used", () => {
    expect(plainProblem('block 1: populate_shot_list: framing must be one of "wide", "medium"')).toBe("The shot list suggestion couldn't be used.");
    expect(plainProblem("block 2: broken JSON")).toBe("One suggestion couldn't be used.");
  });
  it("a refusal keeps its words", () => {
    expect(plainProblem("propose_edit_plan: not applied on an automatic turn (ask for it yourself if you want it)")).toBe(
      "Edit plan: not applied on an automatic turn (ask for it yourself if you want it)",
    );
  });
});

describe("where the plain words are shown", () => {
  it("toasts, the Director chat, the confirmation card and build status lines go through it (raw only in Dev mode)", () => {
    expect(src("../components/Toasts.tsx")).toMatch(/\{show\(t\.title\)\}[\s\S]*\{show\(t\.body\)\}/);
    const chat = src("../features/director/DirectorChat.tsx");
    expect(chat).toContain("dev ? m.text : m.autoFix || isAutoFixLine(m.role, m.text) ? AUTO_FIX_PLAIN : plainWordsOrNote(m.text)");
    expect(chat).toContain("dev ? `ignored action: ${e}` : plainProblem(e)");
    const card = src("../features/orchestrator/ConfirmCard.tsx");
    expect(card).toContain("{ids(plan.summary)}");
    expect(card).toContain("(dev ? plan.target.tool : idWords(plan.target.tool))");
    // Nic's own words on the card are never rewritten; the payload stays behind its toggle.
    expect(card).toContain("“{plan.utterance}”");
    expect(card).toContain("JSON.stringify(plan.payload, null, 2)");
    expect(src("../sections/PlayPlaceSection.tsx")).toContain("{show(truth.note ?? (failed && r.error ? r.error : r.label))}");
    expect(src("../features/modes/dev-mode.ts")).toContain("effective.debug_info");
    // The Director's first screen: the note under a preset's title box ("Start sends the Director: …").
    expect(src("../features/director/EmptyState.tsx")).toContain('`Start sends the Director: "${shownText(p.firstLine, dev)}"`');
    expect(src("../sections/DirectorSuiteSection.tsx")).toContain("dev={dev}");
  });

  it("the model-facing presets keep their action ids (only the screen changes)", () => {
    expect(PRESETS.some((p) => p.firstLine.includes("populate_shot_list"))).toBe(true);
    expect(SHOT_LIST_PROMPT).toContain("populate_shot_list");
  });
});
