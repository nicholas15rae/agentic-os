/**
 * "Talk it through" (docs/director-talk-it-through.md): the brief model's contract (Gemini reply
 * parsing, the 3-question cap, schema validation, fallback), the editable brief, brief → plan →
 * shot list for a self-tape audition and a 30-second TikTok, the Google notice and the no-media
 * rule. Everything goes through a fake Director adapter: nothing here reaches Google or the PC.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DirectorAdapter, ShotListSlot } from "./adapter";
import { registerDirectorAdapter, directorAdapter, NO_ADAPTER_MESSAGE } from "./adapter";
import { BRIEF_SCHEMA, BriefContractError, MAX_QUESTIONS, briefRequest, cleanBrief, extractJson, parseBriefReply, questionsAsked, type BriefChatLine, type BriefPlan, type BriefTurnRequest } from "./brief-contract";
import { BUSY_MESSAGE, CONFUSED_MESSAGE, FALLBACK_HINT, NO_KEY_MESSAGE, OFFLINE_MESSAGE, PC_MODEL_MESSAGE, TIMEOUT_MESSAGE, runBriefTurn } from "./brief-assistant";
import { applyPlanOutputs, briefToPlan, blankBrief, defaultShots, sendBriefToDirector } from "./brief-plan";
import { BriefEditor, addShotRow, briefProblem, moveShotRow, removeShotRow, withFormat, withShot } from "./BriefEditor";
import { SEND_PARTIAL_MESSAGE, TalkItThrough, afterSend, briefNotice, readAttachment } from "./TalkItThrough";
import { EmptyStateView } from "./EmptyState";
import { manifest } from "./fixtures.test-util";
import { parseDirectorActions } from "./actions";
import type { TimelineManifest } from "./contract";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

/** Gemini's generateContent text for a brief reply (what director_brief.rs returns as `raw`). */
const geminiRaw = (o: unknown) => "```json\n" + JSON.stringify(o, null, 1) + "\n```";

const TIKTOK_WORDS = "a 30-second TikTok about my new pendant, moody, close-ups";
const TIKTOK_REPLY = {
  questions: [],
  brief: {
    title: "New pendant",
    format: "tiktok",
    aspect: "9:16",
    lengthSec: 30,
    tone: "moody",
    shots: [
      { label: "Hook: pendant catches the light", framing: "closeup", action: "Slow tilt as light hits the stone", targetSec: 3 },
      { label: "Clasp detail", framing: "insert", action: "Fingers close the clasp", targetSec: 5 },
      { label: "On the neck", framing: "closeup", action: "Pendant settles on the collarbone", targetSec: 8 },
      { label: "Ending", framing: "mcu", action: "Look to the lens", targetSec: 4 },
    ],
    captions: true,
    notes: "dark lo-fi beat",
  },
};
const SELF_TAPE_REPLY = {
  questions: [],
  brief: {
    title: "Self-tape: Sam (Drama pilot)",
    format: "self_tape",
    aspect: "16:9",
    lengthSec: 120,
    tone: "natural, grounded",
    shots: [
      { label: "Slate", framing: "mcu", action: "Name, height, location", targetSec: 8 },
      { label: "Scene 1", framing: "mcu", action: "Play it to the reader", targetSec: 60 },
      { label: "Scene 2", framing: "closeup", action: "The emotional turn", targetSec: 50 },
    ],
    captions: false,
    notes: "",
  },
};

interface Fake {
  a: DirectorAdapter;
  turns: BriefTurnRequest[];
  calls: string[];
  manifest: TimelineManifest;
  slots: ShotListSlot[] | null;
  brief: unknown;
}

function fake(answer: (req: BriefTurnRequest) => Promise<string> | string, provider: "gemini" | "local" = "gemini", maxAttach = 4 * 1024 * 1024): Fake {
  const f: Fake = { turns: [], calls: [], manifest: manifest(), slots: null, brief: null, a: null as unknown as DirectorAdapter };
  f.a = {
    briefAssistant: {
      provider: () => provider,
      maxAttachBytes: () => maxAttach,
      turn: async (req) => {
        f.turns.push(req);
        return { raw: await answer(req), provider, providerId: "fake", latencyMs: 1 };
      },
    },
    model: { turn: vi.fn(async () => undefined) },
    storage: {
      createProject: async (title, quick) => (f.calls.push(`create:${title}:${quick}`), "slug-1"),
      saveManifest: async (edit) => (f.calls.push("manifest"), (f.manifest = edit(f.manifest)), true),
      saveBrief: async (b) => (f.calls.push("brief"), (f.brief = b), true),
      fillShotList: async (slots) => (f.calls.push("shots"), (f.slots = slots), true),
    },
    media: {
      useDictation: () => ({ state: "idle", level: 0, start: async () => undefined, stop: async () => null }),
      uploadForStaging: async () => {
        throw new Error("not in these tests");
      },
      dropUploadForStaging: async () => undefined,
    },
    notify: (m) => void f.calls.push(`notify:${m}`),
  };
  return f;
}

const nic = (text: string): BriefChatLine => ({ role: "nic", text });
const asst = (text: string): BriefChatLine => ({ role: "assistant", text });

// ── Contract ─────────────────────────────────────────────────────────────────

describe("brief model contract", () => {
  it("parses Gemini's fenced JSON into a validated brief", () => {
    const r = parseBriefReply(geminiRaw(TIKTOK_REPLY), 0);
    expect(r.kind).toBe("brief");
    if (r.kind !== "brief") return;
    expect(r.brief).toMatchObject({ format: "tiktok", aspect: "9:16", lengthSec: 30, tone: "moody", captions: true, notes: "dark lo-fi beat" });
    expect(r.brief.shots.map((s) => s.framing)).toEqual(["closeup", "insert", "closeup", "mcu"]);
  });

  it("caps questions at 3 across the whole chat, then refuses more", () => {
    const four = JSON.stringify({ questions: ["Which platform?", "How long?", "What tone?", "Captions?"], brief: null });
    expect(parseBriefReply(four, 0)).toEqual({ kind: "questions", questions: ["Which platform?", "How long?", "What tone?"] });
    expect(parseBriefReply(four, 2)).toEqual({ kind: "questions", questions: ["Which platform?"] });
    expect(() => parseBriefReply(four, MAX_QUESTIONS)).toThrow(BriefContractError);
    expect(questionsAsked([nic("a reel"), asst("Which platform?\nHow long?"), nic("tiktok, 20s")])).toBe(2);
  });

  it("asks nothing more once the cap is spent, and gives the local model the schema in words", () => {
    const spent = briefRequest("gemini", [nic("x"), asst("a?\nb?\nc?"), nic("y")]);
    expect(spent.system).toContain("Do not ask anything more");
    expect(spent.system).not.toContain('"OBJECT"'); // Gemini gets the schema as responseSchema
    expect(spent.schema).toBe(BRIEF_SCHEMA);
    const fresh = briefRequest("local", [nic("x")]);
    expect(fresh.system).toContain("at most 3 more short questions");
    expect(fresh.system).toContain(JSON.stringify(BRIEF_SCHEMA));
    expect(fresh.messages).toEqual([{ role: "user", text: "x" }]);
  });

  it("validates the schema: unknown format refused, bad fields defaulted or clamped", () => {
    expect(() => cleanBrief({ format: "myspace" })).toThrow(BriefContractError);
    const b = cleanBrief({ format: "Self-tape", aspect: "3:2", lengthSec: 9999, shots: [{ label: "" }, { label: "Take", framing: "dutch", targetSec: -1 }, "x"], captions: "yes" });
    expect(b).toMatchObject({ format: "self_tape", aspect: "16:9", lengthSec: 600, captions: false, title: "Self-tape audition" });
    expect(b.shots).toEqual([{ label: "Take", framing: null, action: "", targetSec: null }]);
    expect(() => extractJson("I can't help with that")).toThrow(BriefContractError);
    expect(() => parseBriefReply('{"questions":[],"brief":null}', 0)).toThrow(BriefContractError);
  });
});

// ── One turn through the adapter, with fallbacks ─────────────────────────────

describe("runBriefTurn", () => {
  it("goes straight to the brief when Nic said enough (no question)", async () => {
    const f = fake(() => geminiRaw(TIKTOK_REPLY));
    const out = await runBriefTurn(f.a, [nic(TIKTOK_WORDS)]);
    expect(out.kind).toBe("brief");
    expect(f.turns).toHaveLength(1);
    expect(f.turns[0].messages).toEqual([{ role: "user", text: TIKTOK_WORDS }]);
  });

  it("falls back with a plain message: no key, offline, busy, timeout, nonsense, questions past the cap", async () => {
    const cases: [() => Promise<string> | string, string][] = [
      [() => Promise.reject(new Error("NO_KEY: add a Gemini API key in Settings")), NO_KEY_MESSAGE],
      [() => Promise.reject(new Error("OFFLINE: error sending request")), OFFLINE_MESSAGE],
      // 12-02: every Flash model the key can use answered 503 (the PC's exact error).
      [() => Promise.reject(new Error("BUSY: Gemini is busy right now")), BUSY_MESSAGE],
      [() => new Promise<string>(() => undefined), TIMEOUT_MESSAGE],
      [() => "Sure! Here's a brief: moody pendant", CONFUSED_MESSAGE],
    ];
    for (const [answer, message] of cases) {
      const out = await runBriefTurn(fake(answer).a, [nic("a reel")], null, 30);
      expect(out).toEqual({ kind: "failed", message });
    }
    const past = await runBriefTurn(fake(() => JSON.stringify({ questions: ["More?"], brief: null })).a, [nic("x"), asst("a?\nb?\nc?"), nic("y")]);
    expect(past).toEqual({ kind: "failed", message: CONFUSED_MESSAGE });
    // Local: the PC says its model isn't available (it never falls back off the PC); a refused
    // connection to the PC's model reads the same. Both end at the typed start.
    for (const err of ["The PC's model isn't available right now.", "error sending request for url (http://127.0.0.1:1235/v1)"]) {
      const out = await runBriefTurn(fake(() => Promise.reject(new Error(err)), "local").a, [nic("a reel")]);
      expect(out).toEqual({ kind: "failed", message: PC_MODEL_MESSAGE });
    }
    // The phone couldn't reach the PC at all: say that (its "connection" is not a model problem).
    const unreachable = "Couldn't reach the PC. Check the connection, then try again.";
    for (const provider of ["local", "gemini"] as const) {
      const out = await runBriefTurn(fake(() => Promise.reject(new Error(unreachable)), provider).a, [nic("a reel")]);
      expect(out, provider).toEqual({ kind: "failed", message: unreachable });
    }
    // Never a key in what the panel shows.
    const keyed = await runBriefTurn(fake(() => Promise.reject(new Error("Gemini 403: key AIzaSECRET denied"))).a, [nic("x")]);
    expect(keyed.kind === "failed" && keyed.message).not.toMatch(/AIza/);
  });

  it("with no adapter the panel offers only the typed start", () => {
    registerDirectorAdapter(null);
    expect(directorAdapter()).toBeNull();
    const h = html(createElement(TalkItThrough, { adapter: null, onClose: () => undefined, onFallback: () => undefined }));
    expect(h).toContain(NO_ADAPTER_MESSAGE);
    expect(h).toContain(FALLBACK_HINT);
    expect(h).toContain("Use the typed start");
  });
});

// ── The editable brief ───────────────────────────────────────────────────────

describe("brief editor", () => {
  const b = (cleanBrief(TIKTOK_REPLY.brief) as BriefPlan);

  it("adds, removes and reorders shot rows, and edits a row", () => {
    expect(addShotRow(b).shots.at(-1)).toEqual({ label: "Shot 5", framing: null, action: "", targetSec: null });
    expect(removeShotRow(b, 0).shots[0].label).toBe("Clasp detail");
    expect(moveShotRow(b, 0, 1).shots.map((s) => s.label).slice(0, 2)).toEqual(["Clasp detail", "Hook: pendant catches the light"]);
    expect(moveShotRow(b, 0, -1)).toBe(b);
    expect(withShot(b, 1, { framing: "wide" }).shots[1].framing).toBe("wide");
    expect(withFormat(b, "self_tape")).toMatchObject({ aspect: "16:9", captions: false });
    expect(briefProblem({ ...b, title: " " })).toBe("Give it a title.");
    expect(briefProblem({ ...b, shots: [] })).toBe("Add at least one shot.");
    expect(briefProblem(b)).toBeNull();
  });

  it("shows every field on one screen with Send to Director", () => {
    const h = html(createElement(BriefEditor, { brief: b, onChange: () => undefined, onSend: () => undefined }));
    for (const label of ["Brief title", "Format", "Aspect ratio", "Length in seconds", "Tone", "Shot 1 name", "Shot 4 framing", "Captions", "Music or style notes", "Move shot 2 up", "Remove shot 3"]) expect(h).toContain(`aria-label="${label}"`);
    expect(h).toContain("Add shot");
    expect(h).toContain("Send to Director");
  });
});

// ── Brief → plan → shot list ─────────────────────────────────────────────────

describe("brief → structured plan → shot list", () => {
  it("a 30-second TikTok about a pendant: TikTok preset, 9:16, captions on, close-ups, deterministic slots", async () => {
    const f = fake(() => geminiRaw(TIKTOK_REPLY));
    const out = await runBriefTurn(f.a, [nic(TIKTOK_WORDS)]);
    if (out.kind !== "brief") throw new Error("no brief");
    const plan = briefToPlan(out.brief, [TIKTOK_WORDS], "2026-12-02T00:00:00Z");
    expect(plan).toMatchObject({ title: "New pendant", preset: "tiktok", quick: "edit", outputs: ["tiktok"], aspect: "9:16", captions: true });
    expect(plan.brief).toMatchObject({ idea: TIKTOK_WORDS, platform: "tiktok", lengthSec: 30, aspect: "9:16", tone: "moody", references: ["Music / style: dark lo-fi beat"], approved: false, updatedBy: "nic", guessed: [] });
    expect(plan.slots.map((s) => [s.id, s.framing, s.targetSec])).toEqual([
      ["s1", "closeup", 3],
      ["s2", "insert", 5],
      ["s3", "closeup", 8],
      ["s4", "mcu", 4],
    ]);
    expect(plan.slots[0].phoneTips[0]).toBe("Hold the phone upright");
    // Same input, same plan: nothing for a model to guess.
    expect(briefToPlan(out.brief, [TIKTOK_WORDS], "2026-12-02T00:00:00Z")).toEqual(plan);
    // The slots pass the Director's own populate_shot_list validator unchanged.
    const parsed = parseDirectorActions("```json\n" + JSON.stringify({ type: "populate_shot_list", slots: plan.slots }) + "\n```", { assets: [], manifest: null });
    expect(parsed.errors).toEqual([]);
    expect(parsed.actions[0]).toEqual({ type: "populate_shot_list", slots: plan.slots });

    expect(await sendBriefToDirector(plan, f.a)).toBe(true);
    expect(f.calls).toEqual(["create:New pendant:edit", "manifest", "brief", "shots"]);
    expect(f.manifest.outputs.map((o) => [o.platform, o.aspect])).toEqual([["tiktok", "9:16"]]);
    expect(f.manifest.output.aspect).toBe("9:16");
    expect(f.manifest.captions.enabled).toBe(true);
    expect(f.slots).toBe(plan.slots);
  });

  it("a self-tape audition: self-tape preset on the stitch template, 16:9, no captions, slate first", async () => {
    const f = fake(() => geminiRaw(SELF_TAPE_REPLY));
    const out = await runBriefTurn(f.a, [nic("a self-tape for Sam in a drama pilot, two scenes")]);
    if (out.kind !== "brief") throw new Error("no brief");
    const plan = briefToPlan(out.brief, ["a self-tape for Sam in a drama pilot, two scenes"]);
    expect(plan).toMatchObject({ preset: "self_tape", quick: "stitch", outputs: ["self_tape"], aspect: "16:9", captions: false });
    expect(plan.slots.map((s) => s.label)).toEqual(["Slate", "Scene 1", "Scene 2"]);
    expect(plan.slots[0].phoneTips).toContain("Turn the phone sideways");
    expect(plan.slots[0].phoneTips).toContain("Light your face from the front");
    expect(await sendBriefToDirector(plan, f.a)).toBe(true);
    expect(f.manifest.outputs[0]).toMatchObject({ platform: "self_tape", aspect: "16:9", loudnessLufs: -18 });
    expect(f.manifest.captions.enabled).toBe(false);
  });

  it("a brief with no shots gets the format's default shots; an edited aspect wins over the format's", () => {
    expect(defaultShots("self_tape", 90).map((s) => s.label)).toEqual(["Slate", "The take"]);
    const plan = briefToPlan({ ...blankBrief("reels"), title: "x", shots: [], aspect: "4:5" }, []);
    expect(plan.slots.length).toBe(3);
    const m = applyPlanOutputs(manifest(), plan);
    expect([m.output.aspect, m.outputs[0].aspect, m.outputs[0].platform]).toEqual(["4:5", "4:5", "reels"]);
  });

  it("stops at the first failed step (no shot list into a project that didn't open)", async () => {
    const f = fake(() => "");
    f.a.storage.createProject = async () => null;
    expect(await sendBriefToDirector(briefToPlan(cleanBrief(TIKTOK_REPLY.brief), []), f.a)).toBe(false);
    expect(f.calls).toEqual([]);
  });

  it("a failure after the project opened (the panel is gone by then) is said through the host, never silent", () => {
    expect(afterSend(true, true)).toBe("close");
    expect(afterSend(false, true)).toBe("error");
    expect(afterSend(true, false)).toBe("gone");
    expect(afterSend(false, false)).toBe("notify");
    expect(SEND_PARTIAL_MESSAGE).toMatch(/project opened/);
  });
});

// ── Notice and the no-media rule ─────────────────────────────────────────────

describe("Google notice and no media by default", () => {
  it("says the chat goes to Google with Gemini, and stays on the PC with Local", () => {
    expect(briefNotice("gemini")).toMatch(/go to Google/);
    expect(briefNotice("gemini")).toMatch(/No photos or videos go unless you attach one yourself/);
    // Local runs only on the PC's own model (Nic 12-02: never the droplet or cloud), so it says so.
    expect(briefNotice("local")).toMatch(/stays on this PC/);
    expect(briefNotice("local")).toMatch(/never the droplet or a cloud model/);
    expect(briefNotice("local")).not.toMatch(/Google|model chain/);
    const g = html(createElement(TalkItThrough, { adapter: fake(() => "", "gemini").a, onClose: () => undefined, onFallback: () => undefined }));
    expect(g).toContain('role="note"');
    expect(g).toContain("go to Google");
    expect(g).toContain('aria-label="Speak"');
    expect(g).toContain('aria-label="Tell the brief assistant"');
  });

  it("only an explicit attach button, none for Local; requests carry no file unless attached", async () => {
    const g = html(createElement(TalkItThrough, { adapter: fake(() => "", "gemini").a, onClose: () => undefined, onFallback: () => undefined }));
    expect(g).toContain('aria-label="Attach a photo or PDF"');
    expect(g).not.toContain("Attached:");
    const l = html(createElement(TalkItThrough, { adapter: fake(() => "", "local").a, onClose: () => undefined, onFallback: () => undefined }));
    expect(l).not.toContain("Attach a photo");
    expect(briefRequest("gemini", [nic("x")]).attachment).toBeNull();
    const f = fake(() => geminiRaw(TIKTOK_REPLY));
    await runBriefTurn(f.a, [nic(TIKTOK_WORDS)]);
    expect(f.turns[0].attachment).toBeNull();
    // Only Nic's words and the assistant's questions are in the request.
    expect(JSON.stringify(f.turns[0].messages)).toBe(JSON.stringify([{ role: "user", text: TIKTOK_WORDS }]));
  });

  it("an attachment must be a photo or PDF under the limit", async () => {
    const file = (type: string, size: number) => new File([new Uint8Array(size)], "f", { type });
    await expect(readAttachment(file("video/mp4", 10), 1000)).rejects.toThrow(/photo/);
    await expect(readAttachment(file("image/jpeg", 2000), 1000)).rejects.toThrow(/too big/);
    const ok = await readAttachment(file("image/png", 3), 1000);
    expect(ok).toEqual({ name: "f", mime: "image/png", dataBase64: "AAAA" });
  });
});

describe("first screen", () => {
  it("Talk it through sits next to the presets only when the host gives an adapter", () => {
    const withTalk = html(createElement(EmptyStateView, { onQuickStart: async () => undefined, onPreset: async () => undefined, board: null, talkAdapter: fake(() => "").a }));
    expect(withTalk).toContain("Talk it through");
    expect(withTalk).toMatch(/aria-label="Presets"[\s\S]*Talk it through/);
    const without = html(createElement(EmptyStateView, { onQuickStart: async () => undefined, onPreset: async () => undefined, board: null }));
    expect(without).not.toContain("Talk it through");
  });
});
