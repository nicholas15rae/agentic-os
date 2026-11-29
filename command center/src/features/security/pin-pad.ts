/**
 * Section 25: the quick login keypad's logic (pure, so it's tested without a DOM).
 *
 * - `length` known (Rust recorded it after a correct entry): the dots show the full PIN and the
 *   last digit submits on its own; no Enter key or text field.
 * - `length` unknown (a PIN changed in the CLI, or never entered here yet): the dots grow as you
 *   type and an OK key submits once the minimum is reached.
 */

export const PIN_MAX = 32;

export interface PadState {
  digits: string;
}

export type PadKey = { kind: "digit"; d: string } | { kind: "back" } | { kind: "clear" } | { kind: "ok" };

export interface PadResult {
  state: PadState;
  /** The PIN to check now (the last digit landed, or OK was pressed). */
  submit: string | null;
}

export function press(s: PadState, key: PadKey, length: number | null, minLength: number): PadResult {
  const cap = length ?? PIN_MAX;
  switch (key.kind) {
    case "digit": {
      if (!/^\d$/.test(key.d) || s.digits.length >= cap) return { state: s, submit: null };
      const digits = s.digits + key.d;
      if (length != null && digits.length === length) return { state: { digits: "" }, submit: digits };
      return { state: { digits }, submit: null };
    }
    case "back":
      return { state: { digits: s.digits.slice(0, -1) }, submit: null };
    case "clear":
      return { state: { digits: "" }, submit: null };
    case "ok":
      if (s.digits.length < minLength) return { state: s, submit: null };
      return { state: { digits: "" }, submit: s.digits };
  }
}

/** A physical key → keypad key (digits, numpad, Backspace, Escape, Enter); null = not ours. */
export function keyFromEvent(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): PadKey | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (/^\d$/.test(e.key)) return { kind: "digit", d: e.key };
  if (e.key === "Backspace" || e.key === "Delete") return { kind: "back" };
  if (e.key === "Escape") return { kind: "clear" };
  if (e.key === "Enter") return { kind: "ok" };
  return null;
}

/** How many dots to draw and how many are filled. */
export function dots(typed: number, length: number | null, minLength: number): { total: number; filled: number } {
  if (length != null) return { total: length, filled: Math.min(typed, length) };
  return { total: Math.max(minLength, typed), filled: typed };
}

/** Whether the OK key shows (only when the length is unknown). */
export const needsOk = (length: number | null) => length == null;
