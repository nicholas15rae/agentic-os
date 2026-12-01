import { describe, expect, it } from "vitest";
import { CLOCK_DEFAULTS, E46_ORANGE, FACES, accentFor, dialTicks, formatTime, handAngles, msToNextSecond, polar, readConfig, toPickerHex } from "./clock-math";

describe("colour picker value", () => {
  it("reads the theme accent as #rrggbb, or falls back", () => {
    expect(toPickerHex(" #FF7A2F ", "#000000")).toBe("#ff7a2f");
    expect(toPickerHex("#0af", "#000000")).toBe("#00aaff");
    expect(toPickerHex("rgb(255, 122, 47)", "#000000")).toBe("#ff7a2f");
    expect(toPickerHex("rgba(0 128 255 / 0.5)", "#000000")).toBe("#0080ff");
    expect(toPickerHex("oklch(0.7 0.2 40)", "#123456")).toBe("#123456");
    expect(toPickerHex("", "#123456")).toBe("#123456");
  });
});

describe("E46 clock maths", () => {
  it("five faces, E46 first, 12-hour by default", () => {
    expect(FACES).toEqual(["e46", "classic", "minimal", "lcd", "stack"]);
    expect(CLOCK_DEFAULTS).toEqual({ face: "e46", accent: "", font: "theme", h24: false });
  });

  it("reads a saved config safely", () => {
    expect(readConfig(undefined)).toEqual(CLOCK_DEFAULTS);
    expect(readConfig({ face: "lcd", accent: "#00ff00", font: "mono", h24: true })).toEqual({ face: "lcd", accent: "#00ff00", font: "mono", h24: true });
    expect(readConfig({ face: "bmw", accent: "red", font: "comic", h24: "yes" })).toEqual(CLOCK_DEFAULTS);
  });

  it("E46 glows orange by default; other faces follow the app accent; a chosen hex wins", () => {
    expect(accentFor("e46", "")).toBe(E46_ORANGE);
    expect(accentFor("classic", "")).toBe("var(--color-amber)");
    expect(accentFor("e46", "#00ff00")).toBe("#00ff00");
  });

  it("hands sweep from 12 o'clock", () => {
    expect(handAngles(new Date(2026, 0, 1, 0, 0, 0))).toEqual({ h: 0, m: 0, s: 0 });
    expect(handAngles(new Date(2026, 0, 1, 3, 30, 0))).toEqual({ h: 105, m: 180, s: 0 });
    expect(handAngles(new Date(2026, 0, 1, 15, 0, 30)).s).toBe(180);
  });

  it("formats HH:MM in 12 and 24 hour", () => {
    expect(formatTime(new Date(2026, 0, 1, 0, 5, 9), false)).toMatchObject({ hm: "12:05", ampm: "AM", ss: "09" });
    expect(formatTime(new Date(2026, 0, 1, 13, 5, 0), false)).toMatchObject({ hm: "01:05", ampm: "PM" });
    expect(formatTime(new Date(2026, 0, 1, 13, 5, 0), true)).toMatchObject({ hm: "13:05", ampm: "" });
  });

  it("ticks are aligned to the wall-clock second", () => {
    expect(msToNextSecond(new Date(2026, 0, 1, 0, 0, 0, 250))).toBe(750);
    expect(msToNextSecond(new Date(2026, 0, 1, 0, 0, 0, 0))).toBe(1000);
  });

  it("the dial has 60 ticks and 12 numerals, 12 at the top", () => {
    const t = dialTicks(86, 12, 5);
    expect(t).toHaveLength(60);
    expect(t.filter((k) => k.major).map((k) => k.n)).toEqual([12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(polar(10, 0)).toEqual({ x: 0, y: -10 });
    expect(polar(10, 90)).toEqual({ x: 10, y: -0 });
  });
});
