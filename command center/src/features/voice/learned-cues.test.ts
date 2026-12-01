import { describe, expect, it, vi } from "vitest";
import {
  actionLabel,
  appendLog,
  cleanEntries,
  emptyStats,
  formatSaved,
  isLearnable,
  LOG_MAX,
  LOG_MAX_AGE_MS,
  loggablePhrase,
  parseMinRepeats,
  parseOfferAnswer,
  pushUndo,
  recordCueTurn,
  recordModelTurn,
  replyStyleLine,
  sanitizeLog,
  sanitizeStats,
  suggestFromLog,
  suggestionLine,
  UNDO_MAX,
  type LogEntry,
} from "./learned-cues";
import { applySlang, editDistance, FAST_HANDLERS, isForbiddenCueTarget, isVariation, matchFastPath, OPEN_SECTIONS, sectionOfHandler, validateFastCue, type FastCueSpec, type ValidateCtx } from "./fast-path";

const names = ["Tony", "hey tony", "yo tony"];
const at = (d: number, h: number) => new Date(2026, 10, 2 + d, h, 15).getTime();
const entry = (p: string, a: string, t: number) => ({ p, a, t }) as LogEntry;
const opts = (o: Partial<Parameters<typeof suggestFromLog>[1]> = {}) => ({ minRepeats: 3, dismissed: new Set<string>(), taken: () => false, now: at(10, 9), ...o });

describe("the log: local, capped, nothing secret-looking", () => {
  it("logs the normalised phrase only", () => {
    expect(loggablePhrase("Hey Tony, what's the damage?", names)).toBe("whats the damage");
  });

  it.each(["my pin is 4821", "the code is 553", "email nic@example.com", "card number please", "what's my password", "send ma a text", "pay the hydro bill", "buy 10 SPY", "sell everything", "transfer 200 to savings"])(
    "never logs %s",
    (line) => expect(loggablePhrase(line, names)).toBeNull(),
  );

  it("never logs a line too long to be a cue", () => {
    expect(loggablePhrase("so tell me everything that happened today with the store and the orders and the shipping", names)).toBeNull();
  });

  it("is capped and drops entries older than the max age", () => {
    let log: LogEntry[] = [];
    for (let i = 0; i < LOG_MAX + 20; i++) log = appendLog(log, entry("whats the damage", "open.finance", 1000 + i));
    expect(log).toHaveLength(LOG_MAX);
    expect(log[0].t).toBe(1020);
    const old = [entry("old", "open.finance", 0)];
    expect(appendLog(old, entry("new", "open.finance", LOG_MAX_AGE_MS + 10))).toEqual([entry("new", "open.finance", LOG_MAX_AGE_MS + 10)]);
  });

  it("a log read back from storage keeps only well-formed, learnable entries", () => {
    expect(sanitizeLog([entry("a b", "open.finance", 1), { p: "x", a: "whatsapp.send", t: 1 }, { p: 3 }, null, entry("c d", "mode.builder", 2), entry("e", "time", 3)])).toEqual([entry("a b", "open.finance", 1), entry("c d", "mode.builder", 2)]);
    expect(sanitizeLog("nope")).toEqual([]);
  });
});

describe("learnable actions are UI only", () => {
  it("sections and modes are learnable; sends, money, trades, OS controls and replies are not", () => {
    expect(isLearnable("open.finance")).toBe(true);
    expect(isLearnable("open.trading")).toBe(true); // the Trading *view*, never an order
    expect(isLearnable("mode.builder")).toBe(true);
    for (const a of ["reply", "time", "music.play", "whatsapp.send", "gmail.send", "finance.pay", "trade.buy", "os.killswitch", "killswitch", "open.nowhere"]) expect(isLearnable(a)).toBe(false);
  });
});

describe("suggestions", () => {
  const habit = [entry("whats the damage", "open.finance", at(0, 8)), entry("whats the damage", "open.finance", at(1, 8)), entry("whats the damage", "open.finance", at(2, 9))];

  it("three mornings → the doc's suggestion line", () => {
    const s = suggestFromLog(habit, opts());
    expect(s).toEqual({ phrase: "whats the damage", action: "open.finance", count: 3, when: "morning" });
    expect(suggestionLine(s!)).toBe("You say “whats the damage” every morning for Finance. Want that instant?");
  });

  it("not before minRepeats, not from one day's burst, not when the phrase leads to mixed actions", () => {
    expect(suggestFromLog(habit.slice(0, 2), opts())).toBeNull();
    expect(suggestFromLog([entry("x y", "open.finance", at(0, 8)), entry("x y", "open.finance", at(0, 9)), entry("x y", "open.finance", at(0, 10))], opts())).toBeNull();
    const mixed = [...habit, entry("whats the damage", "open.comms", at(3, 8)), entry("whats the damage", "open.trading", at(4, 8))];
    expect(suggestFromLog(mixed, opts())).toBeNull(); // 3 of 5 = 60% < 75%
  });

  it("not when dismissed or already instant; minRepeats is clamped", () => {
    expect(suggestFromLog(habit, opts({ dismissed: new Set(["whats the damage"]) }))).toBeNull();
    expect(suggestFromLog(habit, opts({ taken: (p) => p === "whats the damage" }))).toBeNull();
    expect(suggestFromLog(habit.slice(0, 2), opts({ minRepeats: 0 }))).not.toBeNull(); // floor 2
  });

  it("mixed times of day read 'a lot'; modes read as the mode", () => {
    const s = suggestFromLog([entry("lets cook", "mode.builder", at(0, 8)), entry("lets cook", "mode.builder", at(1, 14)), entry("lets cook", "mode.builder", at(2, 20))], opts());
    expect(suggestionLine(s!)).toBe("You say “lets cook” a lot for Builder mode. Want that instant?");
    expect(actionLabel("open.memorymap")).toBe("System Map");
  });

  it("yes / no to the offer (whole line only)", () => {
    expect(parseOfferAnswer("Yes")).toBe("yes");
    expect(parseOfferAnswer("yeah do it, tony")).toBe("yes");
    expect(parseOfferAnswer("make it instant")).toBe("yes");
    expect(parseOfferAnswer("nah")).toBe("no");
    expect(parseOfferAnswer("no thanks")).toBe("no");
    expect(parseOfferAnswer("yes send it to Sam")).toBeNull();
    expect(parseOfferAnswer("what's the weather")).toBeNull();
  });
});

describe("stats", () => {
  it("counts cue turns by source and estimates time saved against the model average", () => {
    let s = emptyStats(0);
    s = recordModelTurn(s, 3000);
    s = recordModelTurn(s, 2000);
    expect(s).toMatchObject({ modelAvgMs: 2500, modelSamples: 2 });
    s = recordCueTurn(s, "learned", 100);
    s = recordCueTurn(s, "builtin", 4000); // slower than the model: saves nothing, never negative
    expect(s).toMatchObject({ learned: 1, builtin: 1, user: 0, savedMs: 2400 });
    expect(recordModelTurn(s, -5)).toBe(s);
    expect(recordModelTurn(s, Number.NaN)).toBe(s);
  });

  it("reads back defensively and formats", () => {
    expect(sanitizeStats({ builtin: -1, user: "x", learned: 2, savedMs: 10 }, 5)).toMatchObject({ builtin: 0, user: 0, learned: 2, savedMs: 10, since: 5 });
    expect(formatSaved(3400)).toBe("3.4 s");
    expect(formatSaved(125_000)).toBe("2 min 5 s");
    expect(formatSaved(3_840_000)).toBe("1 h 4 min");
  });
});

describe("style library helpers", () => {
  it("undo stack is capped", () => {
    let st: number[] = [];
    for (let i = 0; i < UNDO_MAX + 5; i++) st = pushUndo(st, i);
    expect(st).toHaveLength(UNDO_MAX);
    expect(st[0]).toBe(5);
  });

  it("the 'after N times' draft can be empty while typing; a number is clamped", () => {
    expect(parseMinRepeats("")).toBeNull();
    expect(parseMinRepeats("  ")).toBeNull();
    expect(parseMinRepeats("abc")).toBeNull();
    expect(parseMinRepeats("1")).toBe(2);
    expect(parseMinRepeats("5")).toBe(5);
    expect(parseMinRepeats("99")).toBe(10);
  });

  it("the style Undo stack outlives the card: module-level, mirrored to sessionStorage, capped", async () => {
    const mem = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
    vi.resetModules();
    const u = await import("./style-undo");
    u.clearStyleUndo();
    const snap = (n: number) => ({ slang: [{ says: `s${n}`, means: "m" }], nicknames: [], replyStyle: "" });
    u.pushStyleUndo(snap(1));
    u.pushStyleUndo(snap(2));
    expect(JSON.parse(mem.get("cc.styleLibrary.undo")!)).toHaveLength(2);
    // A fresh module (a reload in the same session) reads the stack back.
    vi.resetModules();
    const again = await import("./style-undo");
    expect(again.popStyleUndo()).toEqual(snap(2));
    expect(again.popStyleUndo()).toEqual(snap(1));
    expect(again.popStyleUndo()).toBeNull();
    for (let i = 0; i < UNDO_MAX + 3; i++) again.pushStyleUndo(snap(i));
    expect(JSON.parse(mem.get("cc.styleLibrary.undo")!)).toHaveLength(UNDO_MAX);
    vi.unstubAllGlobals();
  });

  it("entries are trimmed, de-duplicated and need both sides", () => {
    expect(cleanEntries([{ says: " the damage ", means: "whats pending" }, { says: "The Damage", means: "x" }, { says: "", means: "y" }, { says: "z", means: " " }])).toEqual([{ says: "the damage", means: "whats pending" }]);
  });

  it("the reply style is one capped line, or nothing", () => {
    expect(replyStyleLine("short and blunt.")).toBe(" Nic's preferred reply style: short and blunt.");
    expect(replyStyleLine("  ")).toBe("");
    expect(replyStyleLine(undefined)).toBe("");
    expect(replyStyleLine("a\nb")).toBe(" Nic's preferred reply style: a b.");
    expect(replyStyleLine("x".repeat(500)).length).toBeLessThan(240);
  });
});

describe("fast-path: variation matching for learned cues", () => {
  const learned = (phrase: string, target: string): FastCueSpec & { id: string } => ({ id: phrase, phrase, target: target as never, learned: true });
  const o = (cues: (FastCueSpec & { id: string })[], extra: object = {}) => ({ builtins: true, userCuesOn: true, userCues: cues, names, fuzzyLearned: true, ...extra });

  it("edit distance", () => {
    expect(editDistance("damage", "damages")).toBe(1);
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("abc", "xyzxyzxyz", 2)).toBe(3);
  });

  it.each([
    ["whats the damage", "whats the damage", true],
    ["whats the damages", "whats the damage", true],
    ["whats the damage then", "whats the damage", true],
    ["whats damage", "whats the damage", true],
    ["whats the garage", "whats the damage", false],
    ["whats not the damage", "whats the damage", false],
    ["whats the forecast", "whats the damage", false],
    ["show me everything about the damage today please now", "whats the damage", false],
  ])("isVariation(%s, %s) = %s", (line, phrase, ok) => expect(isVariation(line, phrase)).toBe(ok));

  it("a learned cue matches its variations; a manual cue stays exact", () => {
    expect(matchFastPath("what's the damages", o([learned("whats the damage", "open.finance")]))).toMatchObject({ handler: "open.finance", source: "learned" });
    expect(matchFastPath("what's the damages", o([{ id: "m", phrase: "whats the damage", target: "open.finance" }]))).toBeNull();
    expect(matchFastPath("what's the damages", o([learned("whats the damage", "open.finance")], { fuzzyLearned: false }))).toBeNull();
  });

  it("two learned cues both close with different targets → unclear → null (the model decides)", () => {
    expect(matchFastPath("whats the damage", o([learned("whats the damages", "open.finance"), learned("whats the damage then", "open.trading")]))).toBeNull();
  });

  it("a send / pay / trade-looking variation is never answered by a learned cue (it goes to Tony)", () => {
    const cues = [learned("spend report for today", "open.finance")];
    expect(isVariation("send report for today", "spend report for today")).toBe(true); // close by edit distance…
    expect(matchFastPath("send report for today", o(cues))).toBeNull(); // …but a send line falls through
    expect(matchFastPath("spend report for today", o(cues))).toMatchObject({ handler: "open.finance", source: "learned" });
  });

  it("an exact built-in still wins over a learned variation", () => {
    expect(matchFastPath("what time is it", o([learned("what time is it now", "open.command")]))).toMatchObject({ handler: "time", source: "builtin" });
  });

  it("slang and nicknames rewrite whole words before matching", () => {
    const slang = [{ says: "the sky", means: "the weather" }, { says: "ma", means: "mom" }];
    expect(applySlang("hows the sky", slang)).toBe("hows the weather");
    expect(applySlang("mama mia", slang)).toBe("mama mia");
    expect(matchFastPath("how's the sky", o([], { slang }))).toMatchObject({ handler: "weather", source: "builtin" });
    expect(applySlang("x", [{ says: "", means: "y" }])).toBe("x");
  });
});

describe("fast-path: open-a-section targets and safety", () => {
  const ctx: ValidateCtx = { existing: [], names, routingNames: [], cuePhrases: [] };

  it("every section can be opened by a cue", () => {
    expect(sectionOfHandler("open.finance")).toBe("finance");
    expect(sectionOfHandler("open.nowhere" as never)).toBeNull();
    expect(FAST_HANDLERS.find((h) => h.id === "open.finance")?.label).toBe("Open Finance");
    expect(validateFastCue({ phrase: "whats the damage", target: "open.finance" }, ctx)).toMatchObject({ ok: true });
    expect(validateFastCue({ phrase: "show me the charts", target: "open.trading" }, ctx)).toMatchObject({ ok: true });
  });

  it.each(["whatsapp.send", "gmail.send", "finance.pay", "money.transfer", "trade.buy", "ibkr.order", "os.killswitch", "kill_switch", "system.shutdown"])("refuses the target %s with the safety reason", (target) => {
    expect(isForbiddenCueTarget(target)).toBe(true);
    const r = validateFastCue({ phrase: "lets go", target }, ctx);
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/never send messages, move money, trade/);
  });

  it.each(["send ma a text", "text sam", "pay the invoice", "buy spy", "sell it all", "transfer the money", "restart the pc"])("refuses the phrase %s", (phrase) => {
    const r = validateFastCue({ phrase, target: "reply", reply: "ok" }, ctx);
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/never send messages/);
  });

  it("every legal target is safe", () => {
    for (const h of FAST_HANDLERS) expect(isForbiddenCueTarget(h.id)).toBe(false);
    expect(isForbiddenCueTarget("reply")).toBe(false);
  });
});

describe("OPEN_SECTIONS mirrors the nav store's SECTIONS", () => {
  it("same ids and labels, same order", async () => {
    vi.stubGlobal("location", { hash: "" });
    vi.stubGlobal("window", { addEventListener: () => undefined });
    vi.stubGlobal("history", { replaceState: () => undefined });
    const { SECTIONS } = await import("@/stores/nav");
    expect(OPEN_SECTIONS.map(([id, label]) => [id, label])).toEqual(SECTIONS.map((s) => [s.id, s.label]));
    vi.unstubAllGlobals();
  });
});
