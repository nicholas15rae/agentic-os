import { describe, expect, it } from "vitest";
import { formatPairCode, isShortPairCode, makePairCode, normPairCode, PAIR_CODE_ALPHABET } from "./pair-code";

describe("typed pairing code", () => {
  it("is 8 characters with no look-alikes", () => {
    const c = makePairCode();
    expect(c).toHaveLength(8);
    expect([...c].every((ch) => PAIR_CODE_ALPHABET.includes(ch))).toBe(true);
    expect(PAIR_CODE_ALPHABET).not.toMatch(/[01OI]/);
    expect(makePairCode(() => new Uint8Array([0, 31, 32, 63, 1, 2, 3, 4]))).toBe("A9A9BCDE");
  });

  it("reads what people type", () => {
    expect(normPairCode(" abcd-2345 ")).toBe("ABCD2345");
    expect(isShortPairCode("abcd-2345")).toBe(true);
    expect(isShortPairCode("ABCD-0345")).toBe(false);
    expect(isShortPairCode("gbgpair1|xxxxxxxxxxxxxxxxxxxxxxxxxxxx")).toBe(false);
    expect(formatPairCode("ABCD2345")).toBe("ABCD-2345");
  });
});
