import { describe, expect, it } from "vitest";
import { DEFAULT_COINS, award, detectCompletion, fundBalance, isSecretPhrase, normalize, spend, unlocked } from "./coins";

const NOW = Date.parse("2026-11-28T15:00:00Z");

describe("detecting 'I finished something'", () => {
  it.each([
    ["I finished the self-tape", "audition"],
    ["Tony, I just sent the invoice to Chris", "invoice"],
    ["I've learned my lines for Friday", "lines"],
    ["I'm off book for scene 4", "lines"],
    ["just finished my workout", "workout"],
    ["I did a 5k run", "workout"],
    ["finished the job on King Street", "job"],
    ["I've done the dishes and the email", "task"],
    ["that was a great day", "goodday"],
  ])("%s → %s", (line, kind) => expect(detectCompletion(line)).toBe(kind));

  it.each(["did I finish the invoice?", "I haven't finished the self-tape", "I need to send the invoice", "I'm gonna finish my workout", "what's on today", "I still need to learn my lines"])(
    "never: %s",
    (line) => expect(detectCompletion(line)).toBeNull(),
  );

  it("secret phrase", () => {
    expect(isSecretPhrase("Tony, where are my gabagool coins")).toBe(true);
    expect(isSecretPhrase("show me the gabagool")).toBe(true);
    expect(isSecretPhrase("make me a gabagool sandwich")).toBe(false);
  });
});

describe("earning", () => {
  it("coins by kind; the first coin reveals the teaser", () => {
    const r = award(DEFAULT_COINS, "audition", "2026-11-28", NOW);
    expect([r.gained, r.revealed, r.state.balance, r.state.discovered]).toEqual([5, true, 5, true]);
    expect(award(r.state, "task", "2026-11-28", NOW).revealed).toBe(false);
  });

  it("daily power-ups at 3 / 5 / 10", () => {
    let s = DEFAULT_COINS;
    const gains: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = award(s, "task", "2026-11-28", NOW);
      s = r.state;
      gains.push(r.gained);
    }
    expect(gains).toEqual([1, 1, 3, 1, 4]);
  });

  it("streaks: days in a row, a bonus at 3, a gap restarts it (no penalty)", () => {
    let s = award(DEFAULT_COINS, "task", "2026-11-26", NOW).state;
    s = award(s, "task", "2026-11-27", NOW).state;
    const r = award(s, "task", "2026-11-28", NOW);
    expect([r.state.streak, r.bonuses]).toEqual([3, ["3 days in a row: +5"]]);
    const later = award(r.state, "task", "2026-12-02", NOW);
    expect([later.state.streak, later.state.bestStreak]).toEqual([1, 3]);
    expect(later.state.balance).toBeGreaterThan(r.state.balance); // never loses coins
  });

  it("paused or off: nothing earns", () => {
    expect(award({ ...DEFAULT_COINS, paused: true }, "job", "2026-11-28", NOW).gained).toBe(0);
    expect(award({ ...DEFAULT_COINS, enabled: false }, "job", "2026-11-28", NOW).gained).toBe(0);
  });
});

describe("the just-for-me fund", () => {
  const incomes = [{ amount: 1000 }, { amount: 500 }, { amount: 900, _deleted: true }];

  it("is a share of income, minus what was spent", () => {
    expect(fundBalance(incomes, { fundPct: 10, spent: 0 })).toBe(150);
    expect(fundBalance(incomes, { fundPct: 10, spent: 40 })).toBe(110);
  });

  it("coins unlock part of it", () => {
    expect(unlocked(150, { balance: 30, perCoin: 1 })).toBe(30);
    expect(unlocked(150, { balance: 300, perCoin: 1 })).toBe(150);
  });

  it("spending uses coins and never more than the fund or the coins", () => {
    const s = { ...DEFAULT_COINS, balance: 30 };
    const r = spend(s, 12.5, 150, "New headphones", NOW);
    expect(r.ok && [r.coins, r.state.balance, r.state.spent]).toEqual([13, 17, 12.5]);
    expect(spend(s, 200, 150, "x", NOW)).toMatchObject({ ok: false });
    expect(spend(s, 40, 150, "x", NOW)).toMatchObject({ ok: false, reason: "That needs 40 coins; you have 30." });
    expect(spend(s, 0, 150, "x", NOW)).toMatchObject({ ok: false });
  });

  it("stored state is cleaned up", () => {
    const n = normalize({ balance: -5, fundPct: 99, name: "  ", rules: { task: 500 } });
    expect([n.balance, n.fundPct, n.name, n.rules.task, n.enabled]).toEqual([0, 50, "Gabagool coins", 100, true]);
  });
});
