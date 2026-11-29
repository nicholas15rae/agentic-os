import { describe, expect, it } from "vitest";
import { keepName, keptEntries, selfWipeDaysLeft } from "./phone";

describe("phone vault helpers", () => {
  it("names kept files safely, one per side", () => {
    expect(keepName("a1b2c3", "front")).toBe("a1b2c3-front");
    expect(keepName("../x", "b/ack")).toBe("___x-b_ack");
    expect(keepName("x".repeat(60), "meta").length).toBeLessThanOrEqual(96);
  });
  it("reads the kept entries back from the file names", () => {
    expect([...keptEntries(["e1-front", "e1-back", "e1-meta", "e2-image", "e2-meta"])].sort()).toEqual(["e1", "e2"]);
    expect(keptEntries([]).size).toBe(0);
  });
  it("counts down the 30-day self-wipe from the last contact", () => {
    expect(selfWipeDaysLeft(0, 1e9)).toBeNull();
    expect(selfWipeDaysLeft(1000, 1000)).toBe(30);
    expect(selfWipeDaysLeft(1000, 1000 + 29.5 * 86_400)).toBe(1);
    expect(selfWipeDaysLeft(1000, 1000 + 40 * 86_400)).toBe(0);
  });
});
