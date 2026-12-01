import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/cc-api", () => ({ cc: {}, collections: {} }));
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: () => "" }) }, systemNotify: async () => undefined }));
vi.mock("@/features/characters/events", () => ({ characterEvent: () => undefined }));

import { COIN_KINDS, DEFAULT_CAPS, DEFAULT_RULES, VERIFIABLE, detectCompletion, normalize, normalizeGym } from "./coins";
import { kindsInAnswer, newPayouts } from "./coins-store";
import { GYM_START, MAX_GAP_MS, gymStep, isCheckIn } from "./gym";
import { wrapUpDue, wrapUpQuestion } from "./wrap-up";

const GYM = { name: "LA Fitness", lat: 43.7, lng: -79.4 };
const at = (lat: number, lng: number, accuracyM = 20) => ({ lat, lng, accuracyM });
const MIN = 60_000;

describe("the action table (mirrors coins_api.py)", () => {
  it("has every kind with an amount and a cap, and the verifiable ones", () => {
    expect(COIN_KINDS).toEqual(["task", "workout", "audition", "job", "invoice", "lines", "goodday", "receipt", "estimate", "gym"]);
    for (const k of COIN_KINDS) {
      expect(DEFAULT_RULES[k]).toBeGreaterThan(0);
      expect(DEFAULT_CAPS[k]).toBeGreaterThan(0);
    }
    expect([...VERIFIABLE].sort()).toEqual(["estimate", "gym", "invoice", "receipt", "task"]);
  });

  it("fills the new settings on an older stored state", () => {
    const s = normalize({ balance: 4, rules: { task: 2 } });
    expect(s.rules.task).toBe(2);
    expect(s.rules.gym).toBe(3);
    expect(s.caps.receipt).toBe(5);
    expect(s.auto).toBe(true);
    expect(s.gym.minutes).toBe(20);
    expect(s.gym.notify.on).toBe(false);
    expect(s.wrapUp).toEqual({ on: false, time: "21:30" });
    expect(normalize({ wrapUp: { on: true, time: "25:00" } }).wrapUp).toEqual({ on: true, time: "21:30" });
  });

  it("cleans gym places and minutes", () => {
    const g = normalizeGym({ places: [GYM, { lat: 200, lng: 0 }, { name: "", lat: 1, lng: 2 }], minutes: 2 });
    expect(g.places).toEqual([GYM, { name: "Gym", lat: 1, lng: 2 }]);
    expect(g.minutes).toBe(5);
  });
});

describe("chat lines", () => {
  it("the gym and workouts now count, and estimates have their own kind", () => {
    expect(detectCompletion("I hit the gym")).toBe("gym");
    expect(detectCompletion("just went to the gym")).toBe("gym");
    expect(detectCompletion("I worked out this morning")).toBe("workout");
    expect(detectCompletion("I sent the estimate to the Smiths")).toBe("estimate");
    expect(detectCompletion("I need to go to the gym")).toBeNull();
    expect(detectCompletion("did I hit the gym this week?")).toBeNull();
  });

  it("a wrap-up answer can name several things", () => {
    expect(kindsInAnswer("went to the gym, learned my lines and sent the Smith estimate")).toEqual(["gym", "lines", "estimate"]);
    expect(kindsInAnswer("an audition, plus a good day")).toEqual(["audition", "goodday"]);
    expect(kindsInAnswer("nothing much, didn't make the gym")).toEqual([]);
  });
});

describe("announcing payouts", () => {
  it("only earned coins newer than the mark", () => {
    const log = [
      { at: 1, kind: "task" as const, coins: 1, label: "old" },
      { at: 5, kind: "receipt" as const, coins: 1, label: "Receipt logged" },
      { at: 6, kind: "spend" as const, coins: -2, label: "Treat" },
      { at: 7, kind: "powerup" as const, coins: 2, label: "3 done today" },
    ];
    expect(newPayouts({ log }, 1).map((e) => e.label)).toEqual(["Receipt logged", "3 done today"]);
  });
});

describe("gym dwell (geofence)", () => {
  const day = "2026-12-01";
  it("counts after the minutes inside, once a day", () => {
    let st = GYM_START;
    let r = gymStep(st, at(43.7, -79.4), [GYM], 0, day, 20);
    expect(r.event).toBeNull();
    st = r.state;
    r = gymStep(st, at(43.7001, -79.4), [GYM], 10 * MIN, day, 20);
    expect(r.event).toBeNull();
    st = r.state;
    r = gymStep(st, at(43.7, -79.4001), [GYM], 21 * MIN, day, 20);
    expect(r.event).toEqual({ type: "visit", day, startedAt: 0, minutes: 21 });
    st = r.state;
    r = gymStep(st, at(43.7, -79.4), [GYM], 40 * MIN, day, 20);
    expect(r.event).toBeNull();
  });

  it("leaving resets the stay; jitter at the edge doesn't", () => {
    let st = gymStep(GYM_START, at(43.7, -79.4), [GYM], 0, day, 20).state;
    // ~200 m away: between ENTER_M and EXIT_M, still inside.
    st = gymStep(st, at(43.7018, -79.4), [GYM], 5 * MIN, day, 20).state;
    expect(st.since).toBe(0);
    // ~1 km away: left.
    st = gymStep(st, at(43.709, -79.4), [GYM], 8 * MIN, day, 20).state;
    expect(st.since).toBeNull();
  });

  it("a long gap starts the stay over, and bad fixes are ignored", () => {
    let st = gymStep(GYM_START, at(43.7, -79.4), [GYM], 0, day, 20).state;
    const r = gymStep(st, at(43.7, -79.4), [GYM], MAX_GAP_MS + 30 * MIN, day, 20);
    expect(r.event).toBeNull();
    expect(r.state.since).toBe(MAX_GAP_MS + 30 * MIN);
    st = r.state;
    expect(gymStep(st, at(0, 0, 500), [GYM], st.lastAt + MIN, day, 20).state).toBe(st);
    expect(gymStep(GYM_START, at(43.7, -79.4), [], 0, day, 20).event).toBeNull();
  });
});

describe("the check-in notification", () => {
  const cfg = { package: "com.lafitness.lafitness", text: "check(ed)? ?in|welcome" };
  it("matches the package and the text only", () => {
    expect(isCheckIn({ package: "com.lafitness.lafitness", title: "LA Fitness", text: "You checked in at Yonge" }, cfg)).toBe(true);
    expect(isCheckIn({ package: "com.lafitness.lafitness", title: "Class reminder", text: "Spin at 6" }, cfg)).toBe(false);
    expect(isCheckIn({ package: "com.other", text: "checked in" }, cfg)).toBe(false);
    expect(isCheckIn({ package: "com.lafitness.lafitness", text: "anything" }, { ...cfg, text: "" })).toBe(true);
    expect(isCheckIn({ package: "com.lafitness.lafitness", text: "a (b" }, { ...cfg, text: "(b" })).toBe(true);
  });
});

describe("nightly wrap-up", () => {
  const s = { enabled: true, paused: false, discovered: true, wrapUp: { on: true, time: "21:30" } };
  const day = (h: number, m = 0) => new Date(2026, 11, 1, h, m);
  it("is off by default, and due once from the set time for three hours", () => {
    expect(wrapUpDue({ ...s, wrapUp: { on: false, time: "21:30" } }, day(21, 45), "")).toBe(false);
    expect(wrapUpDue(s, day(21, 0), "")).toBe(false);
    expect(wrapUpDue(s, day(21, 45), "")).toBe(true);
    expect(wrapUpDue(s, day(21, 45), "2026-12-01")).toBe(false);
    expect(wrapUpDue(s, day(23, 59), "")).toBe(true);
    expect(wrapUpDue({ ...s, discovered: false }, day(21, 45), "")).toBe(false);
    expect(wrapUpDue({ ...s, paused: true }, day(21, 45), "")).toBe(false);
  });

  it("lists what's already counted and asks about the rest", () => {
    const q = wrapUpQuestion([{ kind: "gym", label: "Gym visit (32 min)", coins: 3 }], "Gabagool coins");
    expect(q).toContain("Already counted today: Gym visit (32 min).");
    expect(q).not.toMatch(/gym visit,/i);
    expect(q).toContain("card");
    expect(wrapUpQuestion([], "Gabagool coins")).toContain("Nothing's counted");
  });
});
