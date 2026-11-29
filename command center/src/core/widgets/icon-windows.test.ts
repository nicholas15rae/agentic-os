import { describe, expect, it } from "vitest";
import { frontWindow } from "./floating";
import { mergeLook } from "./look";
import { noteCount } from "@/widgets/quick-notes/QuickNotes";

describe("widgets as app icons (follow-up)", () => {
  it("the phone sheet shows the front window; the rest wait in its switcher", () => {
    expect(frontWindow([])).toBeNull();
    const ws = [
      { instanceId: "a", z: 2 },
      { instanceId: "b", z: 3 },
      { instanceId: "c", z: 1 },
    ];
    expect(frontWindow(ws)?.instanceId).toBe("b");
  });

  it("the badge can be hidden per widget and shows by default", () => {
    expect(mergeLook(undefined, { badge: false }).badge).toBe(false);
    expect(mergeLook({ badge: false, font: "mono" }, { badge: true })).toEqual({ badge: true, font: "mono" });
  });

  it("quick notes badge counts non-empty lines", () => {
    expect(noteCount("")).toBe(0);
    expect(noteCount("milk\n\n  \neggs\r\ncall Sam")).toBe(3);
  });
});
