import { describe, expect, it } from "vitest";
import { DEFAULT_COINS, award, normalize, spend } from "./coins";
import { MASCOT_LEVELS, levelReached, mascotLevel, mascotLook } from "./levels";
import { levelParts } from "@/features/characters/drawings";

describe("Section 28.5 mascot levels", () => {
  it("levels follow coins earned in all", () => {
    expect(mascotLevel(0)).toMatchObject({ index: 0, nextAt: 25, toNext: 25 });
    expect(mascotLevel(24).index).toBe(0);
    expect(mascotLevel(25)).toMatchObject({ index: 1, name: "Marbled", nextAt: 75, toNext: 50 });
    expect(mascotLevel(499).index).toBe(3);
    expect(mascotLevel(10_000)).toMatchObject({ index: MASCOT_LEVELS.length - 1, nextAt: null, toNext: 0 });
    expect(mascotLevel(NaN).index).toBe(0);
    expect(mascotLevel(-5).index).toBe(0);
  });

  it("levelReached only on the way up", () => {
    expect(levelReached(20, 26)?.name).toBe("Marbled");
    expect(levelReached(26, 30)).toBeNull();
    expect(levelReached(70, 600)?.name).toBe("Il Capo"); // a big jump lands on the highest reached
    expect(levelReached(600, 10)).toBeNull(); // never down
  });

  it("spending coins never costs a level (lifetime is untouched)", () => {
    const s = { ...DEFAULT_COINS, discovered: true, balance: 100, lifetime: 100 };
    const r = spend(s, 50, 1000, "Treat", 0);
    expect(r.ok).toBe(true);
    if (r.ok) expect(mascotLevel(r.state.lifetime).index).toBe(mascotLevel(100).index);
  });

  it("an award that crosses a threshold is a level-up", () => {
    const s = { ...DEFAULT_COINS, discovered: true, lifetime: 23, balance: 23 };
    const r = award(s, "audition", "2026-11-30", 0);
    expect(levelReached(s.lifetime, r.state.lifetime)?.name).toBe("Marbled");
  });

  it("the look: off, not found or level-ups off = first look", () => {
    const base = { enabled: true, discovered: true, levelUps: true, lifetime: 300 };
    expect(mascotLook(base)).toBe(3);
    expect(mascotLook({ ...base, levelUps: false })).toBe(0);
    expect(mascotLook({ ...base, discovered: false })).toBe(0);
    expect(mascotLook({ ...base, enabled: false })).toBe(0);
  });

  it("levelUps defaults on and survives normalize", () => {
    expect(normalize({}).levelUps).toBe(true);
    expect(normalize({ levelUps: false }).levelUps).toBe(false);
  });

  it("each level adds to the drawing", () => {
    expect(levelParts(0)).toEqual({ sparkle: false, basil: false, shades: false, crown: false });
    expect(levelParts(1)).toEqual({ sparkle: true, basil: false, shades: false, crown: false });
    expect(levelParts(2)).toEqual({ sparkle: true, basil: true, shades: false, crown: false });
    expect(levelParts(3)).toEqual({ sparkle: true, basil: true, shades: true, crown: false });
    expect(levelParts(4)).toEqual({ sparkle: true, basil: false, shades: true, crown: true });
  });
});
