/**
 * E46 clock faces: the pure time and dial maths (Section 9.4). No DOM, no timers.
 */

export const FACES = ["e46", "classic", "minimal", "lcd", "stack"] as const;
export type FaceId = (typeof FACES)[number];

export const FACE_LABEL: Record<FaceId, string> = { e46: "E46", classic: "Classic", minimal: "Minimal", lcd: "LCD", stack: "Stack" };

/** The classic cluster orange (decision 26). Other faces follow the app's accent unless changed. */
export const E46_ORANGE = "#FF7A1A";

export const FONTS = ["theme", "mono", "condensed", "serif"] as const;
export type ClockFont = (typeof FONTS)[number];
export const FONT_LABEL: Record<ClockFont, string> = { theme: "App font", mono: "Monospace", condensed: "Condensed", serif: "Serif" };

export type ClockConfig = {
  face: FaceId;
  /** "#rrggbb", or "" for the face's default (E46 orange; the app accent on the others). */
  accent: string;
  font: ClockFont;
  h24: boolean;
};

export const CLOCK_DEFAULTS: ClockConfig = { face: "e46", accent: "", font: "theme", h24: false };

export const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

/** A saved config read safely: unknown values fall back to the defaults. */
export function readConfig(c: Partial<Record<keyof ClockConfig, unknown>> | null | undefined): ClockConfig {
  const v = c ?? {};
  return {
    face: (FACES as readonly unknown[]).includes(v.face) ? (v.face as FaceId) : CLOCK_DEFAULTS.face,
    accent: isHex(v.accent) ? v.accent : "",
    font: (FONTS as readonly unknown[]).includes(v.font) ? (v.font as ClockFont) : CLOCK_DEFAULTS.font,
    h24: typeof v.h24 === "boolean" ? v.h24 : CLOCK_DEFAULTS.h24,
  };
}

/** The accent a face draws with: the chosen hex, else its default (a CSS colour). */
/**
 * A CSS colour value as the `#rrggbb` a colour input needs (#rgb, #rrggbb, rgb() / rgba()), or
 * `fallback` when it can't be read. Pure.
 */
export function toPickerHex(value: string, fallback: string): string {
  const v = value.trim();
  if (isHex(v)) return v.toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/i.exec(v);
  if (rgb) return `#${rgb.slice(1, 4).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`;
  return fallback;
}

export function accentFor(face: FaceId, accent: string): string {
  if (isHex(accent)) return accent;
  return face === "e46" ? E46_ORANGE : "var(--color-amber)";
}

/** Hand angles in degrees clockwise from 12. The hour and minute hands sweep with the minutes / seconds. */
export function handAngles(d: Date): { h: number; m: number; s: number } {
  const s = d.getSeconds();
  const m = d.getMinutes() + s / 60;
  const h = (d.getHours() % 12) + m / 60;
  return { h: h * 30, m: m * 6, s: s * 6 };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "HH:MM" plus "AM" / "PM" ("" in 24-hour). 12-hour shows 12, never 0. */
export function formatTime(d: Date, h24: boolean): { hm: string; hh: string; mm: string; ss: string; ampm: string } {
  const H = d.getHours();
  const hh = h24 ? pad(H) : pad(H % 12 || 12);
  const mm = pad(d.getMinutes());
  return { hm: `${hh}:${mm}`, hh, mm, ss: pad(d.getSeconds()), ampm: h24 ? "" : H < 12 ? "AM" : "PM" };
}

/** Milliseconds to the next wall-clock second (a tick aligned to the second never drifts). */
export function msToNextSecond(d: Date): number {
  return 1000 - d.getMilliseconds();
}

/** A point on a dial of radius r at `deg` (0 = 12 o'clock), in a -100..100 viewBox. */
export function polar(r: number, deg: number): { x: number; y: number } {
  const a = (deg * Math.PI) / 180;
  return { x: Math.round(r * Math.sin(a) * 100) / 100, y: Math.round(-r * Math.cos(a) * 100) / 100 };
}

/** 60 tick marks; every 5th is major and carries its numeral (12 at the top). */
export function dialTicks(outer: number, majorLen: number, minorLen: number): { x1: number; y1: number; x2: number; y2: number; major: boolean; n: number | null }[] {
  return Array.from({ length: 60 }, (_, i) => {
    const major = i % 5 === 0;
    const a = polar(outer, i * 6);
    const b = polar(outer - (major ? majorLen : minorLen), i * 6);
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, major, n: major ? i / 5 || 12 : null };
  });
}
