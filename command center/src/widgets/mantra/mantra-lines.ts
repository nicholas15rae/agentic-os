/**
 * Section 23.5: the mantra (and the top bar's status line) can stay fixed, rotate through your own
 * sets, or follow Tony's current mode. Pure, so it is unit-tested; Mantra.tsx and TopBar.tsx draw it,
 * Settings → Appearance → Identity & mantra edits it (stores/settings.ts `mantra`).
 */

export type MantraLines = [string, string, string];
export type MantraFollow = "fixed" | "rotate" | "mode";

export interface MantraSettings {
  lines: MantraLines;
  quote: MantraLines;
  /** fixed = always `lines`; rotate = `lines` then each of `sets` in turn; mode = Tony's mode's own lines. */
  follow: MantraFollow;
  /** Seconds each set shows while rotating. */
  rotateSec: number;
  /** Extra sets for rotation. */
  sets: MantraLines[];
  /** Per-mode lines (a mode without its own lines shows `lines`). */
  byMode: Record<string, MantraLines>;
  /** The top bar's status line also names Tony's current mode ("TONY ACTIVE · BUILDER"). */
  statusFollowsMode: boolean;
}

export const ROTATE_MIN_SEC = 10;
export const ROTATE_MAX_SEC = 3600;

/** Shipped per-mode lines for the built-in modes (every one editable in Settings). */
export const DEFAULT_MODE_MANTRAS: Record<string, MantraLines> = {
  surface: ["FOCUS", "DISCIPLINE", "CONSISTENCY"],
  brainstorm: ["IMAGINE", "EXPLORE", "REFINE"],
  builder: ["BUILD", "TEST", "SHIP"],
  operations: ["ORGANIZE", "FOLLOW UP", "DELIVER"],
  executive: ["DECIDE", "DELEGATE", "REVIEW"],
  coach: ["MOVE", "PUSH", "FINISH"],
  development: ["BUILD", "MEASURE", "FIX"],
  learning: ["ASK", "LISTEN", "REMEMBER"],
  gabagool: ["EAT", "LAUGH", "REPEAT"],
};

export const DEFAULT_MANTRA_SETS: MantraLines[] = [
  ["CALM", "CLEAR", "DECISIVE"],
  ["SMALL STEPS", "EVERY DAY", "COMPOUND"],
];

const filled = (l: readonly string[] | undefined): l is MantraLines => Array.isArray(l) && l.length === 3 && l.some((x) => typeof x === "string" && x.trim() !== "");

/** The rotation interval, clamped (a hand-edited or damaged value never spins the widget). Pure. */
export const rotateSeconds = (sec: unknown): number => (typeof sec === "number" && Number.isFinite(sec) ? Math.min(ROTATE_MAX_SEC, Math.max(ROTATE_MIN_SEC, Math.round(sec))) : 60);

/** The three lines the mantra shows now. Pure. */
export function mantraLinesFor(m: Pick<MantraSettings, "lines" | "follow" | "rotateSec" | "sets" | "byMode">, modeId: string | null | undefined, nowMs: number): MantraLines {
  if (m.follow === "mode") {
    const own = modeId ? m.byMode?.[modeId] : undefined;
    return filled(own) ? own : m.lines;
  }
  if (m.follow === "rotate") {
    const all = [m.lines, ...(Array.isArray(m.sets) ? m.sets : [])].filter(filled);
    if (all.length <= 1) return m.lines;
    return all[Math.floor(nowMs / (rotateSeconds(m.rotateSec) * 1000)) % all.length];
  }
  return m.lines;
}

/** The status line, with Tony's mode when asked ("TONY ACTIVE · BUILDER"). Pure. */
export function statusWithMode(text: string, modeName: string | null | undefined, on: boolean): string {
  const name = (modeName ?? "").trim().replace(/\s+mode$/i, "").toUpperCase();
  return on && name ? `${text} · ${name}` : text;
}

/** "A / B / C" (how Settings edits a set on one line) → three lines; null when it isn't three non-empty parts. Pure. */
export function parseMantraLine(s: string): MantraLines | null {
  const parts = s.split("/").map((x) => x.trim());
  return parts.length === 3 && parts.every(Boolean) ? (parts as MantraLines) : null;
}

export const formatMantraLine = (l: MantraLines): string => l.join(" / ");
