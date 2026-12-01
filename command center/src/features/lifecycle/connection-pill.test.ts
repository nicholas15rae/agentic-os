import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Phone top bar: below sm the connection pill is a compact dot (a 44 px square tap target) whose
 * word is visually hidden, so it never crowds the status pill. sm and up keep the word.
 */
const src = readFileSync(fileURLToPath(new URL("./ConnectionPill.tsx", import.meta.url)), "utf8");

describe("ConnectionPill on a phone", () => {
  it("its text is sr-only below sm and visible from sm up", () => {
    const text = src.match(/<span data-connection-text className="([^"]*)"/)?.[1] ?? "";
    expect(text).toMatch(/(^|\s)max-sm:sr-only(\s|$)/);
    // Never hidden outright: screen readers still get the state word.
    expect(text).not.toMatch(/(^|\s)(max-sm:)?hidden(\s|$)/);
    expect(text).not.toMatch(/(^|\s)sr-only(\s|$)/);
  });

  it("keeps a 44 px square tap target and an aria-label naming the state", () => {
    const button = src.match(/data-connection=\{v\.kind\}[\s\S]*?className=\{`([^`]*)`\}/)?.[1] ?? "";
    expect(button).toMatch(/\bmin-h-11\b/);
    expect(button).toMatch(/max-sm:min-w-11\b/);
    expect(button).toMatch(/max-sm:justify-center\b/);
    expect(src).toMatch(/aria-label=\{`Connection: \$\{v\.label\}/);
  });

  it("the tone colour is its own class (not glued onto max-sm:px-0)", () => {
    expect(src).not.toMatch(/max-sm:px-0\$\{/);
    expect(src).toMatch(/max-sm:px-0 \$\{v\.tone/);
  });

  it("steps aside only below sm, only when asked (the top bar), and only while the connection is fine", () => {
    expect(src).toMatch(/quietOnPhone && !open && connectionQuietOnPhone\(v\.kind\) \? "max-sm:hidden" : ""/);
  });
});