// @vitest-environment node
/**
 * Phone fix pass 12-01: at 360 px (Galaxy S22) Tony's status pill showed "MIC OF": the pill could
 * shrink with overflow-hidden, so when the kill switch, the connection pill and the clock (with
 * AM/PM and the temperature) took their room, the state word itself was clipped.
 *
 * This test rebuilds the phone header's widths from the classes the components really carry (it
 * first checks those classes are there) and checks that every state word fits whole in the worst
 * case: the connection pill showing (Reconnecting), a 5-character time, and the fit having dropped
 * the temperature. Fonts: label-caps is JetBrains Mono 10 px (0.6 em advance) with the phone's
 * 0.04 em tracking; the clock time is Mono 13 px with tracking-wider (0.05 em).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { PillLabel } from "@/features/voice/voice-status";
import { JUST_LISTENING_LABEL } from "@/features/voice/just-listen";

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");
const pillSrc = read("./StatusPill.tsx");
const barSrc = read("./TopBar.tsx");
const clockSrc = read("./TopBarClock.tsx");
const killSrc = read("../features/os/OsControls.tsx");
const connSrc = read("../features/lifecycle/ConnectionPill.tsx");
const css = read("../styles/index.css");

const VIEWPORT = 360;
const SP = 4; // --spacing (0.25rem)
const MONO = 0.6; // JetBrains Mono advance, em
const LABEL_PX = 10;
const PHONE_TRACKING = 0.04; // em, index.css [data-pill-label] below 40rem

const WORDS: (PillLabel | typeof JUST_LISTENING_LABEL)[] = ["Mic off", "Standby", "Listening", "Thinking", "Speaking", "Holding", JUST_LISTENING_LABEL];

const wordPx = (w: string) => w.length * LABEL_PX * (MONO + PHONE_TRACKING);
/** The pill on a phone: px-2 each side, the dot (the 16 px mic-off badge when locked, else 8 px), gap-1, the word. No callsign. */
const pillPx = (w: string) => 2 * 2 * SP + (w === "Mic off" ? 16 : 8) + 1 * SP + wordPx(w);
/** Kill switch (w-11) + gap-1 + connection pill (min-w-11, when not quiet) + gap-1 + the compact clock. */
function rightPx({ connection, tempChars }: { connection: boolean; tempChars: number }): number {
  const time = 5 * 13 * (MONO + 0.05); // "12:59"
  const temp = tempChars ? 1.5 * SP + tempChars * 12 * MONO : 0; // gap-1.5 + "-12°" at fs-12
  const clock = 1 * SP * 2 + 9 * SP + 0.5 * SP + 1.5 * SP * 2 + time + temp; // p-1, size-9 effects, gap-0.5, px-1.5
  return 11 * SP + (connection ? SP + 11 * SP : 0) + SP + clock;
}
const AVAILABLE = VIEWPORT - 2 * 4 * SP; // header px-4
const HEADER_GAP = 2 * SP; // header gap-2 (the Command button is md+ only)

describe("phone header classes the width model relies on", () => {
  it("the status pill: callsign hidden, never shrinks, px-2 / gap-1; the word whole, never hidden", () => {
    expect(pillSrc).toMatch(/data-callsign className="[^"]*\bmax-sm:hidden\b/);
    const button = pillSrc.match(/className="(glass-thin flex h-11[^"]*)"/)?.[1] ?? "";
    for (const c of ["max-sm:shrink-0", "max-sm:px-2", "max-sm:gap-1", "h-11", "min-h-11"]) expect(button.split(" ")).toContain(c);
    const label = pillSrc.match(/data-pill-label className=\{`([^`]*)`/)?.[1] ?? "";
    expect(label).toMatch(/\bshrink-0\b/);
    expect(label).toMatch(/\bwhitespace-nowrap\b/);
    expect(label).toMatch(/\bmax-sm:px-0\b/);
    expect(label).not.toMatch(/(^|\s)(max-sm:)?hidden\b/);
    expect(css).toMatch(/@media \(width < 40rem\) \{\s*\[data-pill-label\] \{ letter-spacing: 0\.04em; \}/);
  });

  it("the header and right group: px-4 / gap-2; the group may shrink on phones, the kill switch never", () => {
    expect(barSrc).toMatch(/<header className="flex items-center gap-2 px-4 /);
    expect(barSrc).toMatch(/className="ml-auto flex shrink-0 items-center gap-1 max-sm:min-w-0 max-sm:shrink /);
    expect(killSrc).toMatch(/className=\{`relative flex h-11 min-w-11 shrink-0 [^`]*max-sm:w-11 max-sm:px-0/);
    expect(connSrc).toMatch(/max-sm:min-w-11 max-sm:justify-center max-sm:px-0/);
  });

  it("the clock: compact px-1.5, no AM/PM on phones, the only part that may clip, and the fit runs on phones", () => {
    expect(clockSrc).toMatch(/data-testid="topbar-clock" className="glass-thin flex h-11 shrink-0 items-center gap-0\.5 rounded-full p-1 max-sm:min-w-0 max-sm:shrink max-sm:overflow-hidden"/);
    expect(clockSrc).toContain('p.density === "compact" ? "px-1.5" : "px-3"');
    expect(clockSrc).toContain('{dayPeriod && p.density !== "compact" &&');
    expect(clockSrc).toContain("useHeaderFit(alarms.triggerRef, true,");
    expect(clockSrc).toContain("clock.scrollWidth - clock.clientWidth");
  });
});

describe("every state word fits whole at 360 px", () => {
  it.each(WORDS)("%s: worst case (connection pill showing, temperature dropped by the fit)", (w) => {
    const need = pillPx(w) + HEADER_GAP + rightPx({ connection: true, tempChars: 0 });
    expect(need).toBeLessThanOrEqual(AVAILABLE);
  });

  it.each(WORDS)("%s: the usual case (online, so the connection pill is quiet) keeps the temperature", (w) => {
    const need = pillPx(w) + HEADER_GAP + rightPx({ connection: false, tempChars: 4 });
    expect(need).toBeLessThanOrEqual(AVAILABLE);
  });

  it("the old pill (callsign gap, label-caps 0.08 em, clock with AM/PM and temperature) did not fit: the MIC OF bug", () => {
    const oldWord = 7 * LABEL_PX * (MONO + 0.08);
    const oldPill = 2 * 2 * SP + 16 + 2 * SP + oldWord; // two gaps (the 0-width callsign kept its gap)
    const oldClock = 2 * SP + 9 * SP + 0.5 * SP + 2 * 2 * SP + 5 * 13 * (MONO + 0.05) + 1.5 * SP + 2 * LABEL_PX * (MONO + 0.08) - 0.5 * SP + 1.5 * SP + 4 * 12 * MONO;
    const oldRight = 11 * SP + SP + 11 * SP + SP + oldClock;
    expect(oldPill + HEADER_GAP + oldRight).toBeGreaterThan(AVAILABLE);
  });

  it("tap targets stay at least 44 px", () => {
    expect(11 * SP).toBeGreaterThanOrEqual(44);
    for (const w of WORDS) expect(pillPx(w)).toBeGreaterThanOrEqual(44);
  });
});
