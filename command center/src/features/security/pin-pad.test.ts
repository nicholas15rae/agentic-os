import { describe, expect, it } from "vitest";
import { dots, keyFromEvent, needsOk, press, type PadState } from "./pin-pad";

const type = (keys: string, length: number | null, min = 6) => {
  let s: PadState = { digits: "" };
  const submits: string[] = [];
  for (const d of keys) {
    const r = press(s, { kind: "digit", d }, length, min);
    s = r.state;
    if (r.submit) submits.push(r.submit);
  }
  return { s, submits };
};

describe("quick login keypad", () => {
  it("unlocks on the last digit when the length is known", () => {
    const { s, submits } = type("482916", 6);
    expect(submits).toEqual(["482916"]);
    expect(s.digits).toBe(""); // cleared after submitting
  });

  it("never submits early and ignores extra digits", () => {
    expect(type("48291", 6).submits).toEqual([]);
    const r = press({ digits: "48291" }, { kind: "digit", d: "x" }, 6, 6);
    expect(r.state.digits).toBe("48291");
  });

  it("needs OK (at the minimum length) when the length is unknown", () => {
    const { s, submits } = type("48291", null);
    expect(submits).toEqual([]);
    expect(press(s, { kind: "ok" }, null, 6).submit).toBeNull();
    const six = press(s, { kind: "digit", d: "6" }, null, 6).state;
    expect(press(six, { kind: "ok" }, null, 6)).toEqual({ state: { digits: "" }, submit: "482916" });
    expect(needsOk(null)).toBe(true);
    expect(needsOk(6)).toBe(false);
  });

  it("back and clear", () => {
    expect(press({ digits: "123" }, { kind: "back" }, 6, 6).state.digits).toBe("12");
    expect(press({ digits: "123" }, { kind: "clear" }, 6, 6).state.digits).toBe("");
  });

  it("maps keyboard keys and leaves shortcuts alone", () => {
    expect(keyFromEvent({ key: "7" })).toEqual({ kind: "digit", d: "7" });
    expect(keyFromEvent({ key: "Backspace" })).toEqual({ kind: "back" });
    expect(keyFromEvent({ key: "Enter" })).toEqual({ kind: "ok" });
    expect(keyFromEvent({ key: "Escape" })).toEqual({ kind: "clear" });
    expect(keyFromEvent({ key: "v", ctrlKey: true })).toBeNull();
    expect(keyFromEvent({ key: "1", ctrlKey: true })).toBeNull();
    expect(keyFromEvent({ key: "a" })).toBeNull();
  });

  it("draws the dots", () => {
    expect(dots(2, 6, 6)).toEqual({ total: 6, filled: 2 });
    expect(dots(0, null, 6)).toEqual({ total: 6, filled: 0 });
    expect(dots(8, null, 6)).toEqual({ total: 8, filled: 8 });
  });
});
