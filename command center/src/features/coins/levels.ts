/**
 * Section 28.5: the Gabagool mascot levels up as coins pile up (pure). Levels follow the coins
 * earned in all (`lifetime`), which only ever grows: spending coins on yourself never costs a level,
 * and nothing takes one away. Each level adds to his look (drawings.tsx) and gives him a line for
 * the moment it happens. Points only; turning level-ups off keeps him as he started.
 */

export interface MascotLevel {
  /** Coins earned in all to reach it. */
  at: number;
  name: string;
  /** What he says when he gets there. */
  line: string;
}

export const MASCOT_LEVELS: readonly MascotLevel[] = [
  { at: 0, name: "Fresh slice", line: "Fresh off the slicer." },
  { at: 25, name: "Marbled", line: "Level up! Look at the shine on me." },
  { at: 75, name: "Seasoned", line: "Level up! A little basil, a little class." },
  { at: 200, name: "Cured", line: "Level up! Shades on. We're cured now." },
  { at: 500, name: "Il Capo", line: "Level up! Crown me. Il Capo of the deli." },
];

export interface LevelInfo {
  /** 0 = the starting look. */
  index: number;
  name: string;
  /** Coins earned in all for the next level, or null at the top. */
  nextAt: number | null;
  /** How many more coins until then (0 at the top). */
  toNext: number;
}

/** Which level `lifetime` coins reach. Pure. */
export function mascotLevel(lifetime: number): LevelInfo {
  const n = Number.isFinite(lifetime) ? Math.max(0, lifetime) : 0;
  let index = 0;
  for (let i = 0; i < MASCOT_LEVELS.length; i++) if (n >= MASCOT_LEVELS[i].at) index = i;
  const next = MASCOT_LEVELS[index + 1];
  return { index, name: MASCOT_LEVELS[index].name, nextAt: next ? next.at : null, toNext: next ? next.at - n : 0 };
}

/** The level reached by going from `before` to `after` coins earned in all, or null when none was. Pure. */
export function levelReached(before: number, after: number): MascotLevel | null {
  const a = mascotLevel(before).index;
  const b = mascotLevel(after).index;
  return b > a ? MASCOT_LEVELS[b] : null;
}

/** The look to draw: the level when coins are on, found and level-ups are on, else the starting look. Pure. */
export function mascotLook(s: { enabled: boolean; discovered: boolean; levelUps: boolean; lifetime: number }): number {
  return s.enabled && s.discovered && s.levelUps ? mascotLevel(s.lifetime).index : 0;
}
