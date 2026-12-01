import { describe, expect, it, vi } from "vitest";

vi.mock("@/sections/BrainstormSection", () => ({ BrainstormNotesPanel: () => null, BrainstormSessionPanel: () => null, BrainstormNotePanel: () => null, BrainstormWrapUpPanel: () => null }));

import { BRAINSTORM_DEFAULT, BRAINSTORM_PANELS, BRAINSTORM_SURFACE, useBrainstormLayout } from "./panels";
import { activeNoteId, filterNotes } from "./view-logic";
import { getWidget } from "@/core/widgets/registry";
import { fits } from "@/core/widgets/pages";

describe("Brainstorm on the shared layout", () => {
  it("every panel is a Brainstorm page panel", () => {
    for (const p of BRAINSTORM_PANELS) expect(getWidget(p.id)).toMatchObject({ surfaces: [BRAINSTORM_SURFACE], panel: true });
  });

  it("the default fills the board with no overlaps", () => {
    for (const i of BRAINSTORM_DEFAULT) expect(fits(BRAINSTORM_DEFAULT, i)).toBe(true);
    expect(BRAINSTORM_DEFAULT.reduce((a, i) => a + i.w * i.h, 0)).toBe(12 * 8);
    expect(new Set(BRAINSTORM_DEFAULT.map((i) => i.widgetId))).toEqual(new Set(BRAINSTORM_PANELS.map((p) => p.id)));
  });

  it("Reset brings the session controls back", () => {
    useBrainstormLayout.getState().remove("session");
    useBrainstormLayout.getState().reset();
    expect(useBrainstormLayout.getState().pages[0].items.some((i) => i.widgetId === "bs-session")).toBe(true);
  });
});

describe("Brainstorm view", () => {
  const notes = [
    { title: "Pricing", rawText: "free tier", organized: { tags: ["money"] } },
    { title: "Clock", rawText: "E46 face", organized: undefined },
  ];
  it("search matches title, transcript and tags", () => {
    expect(filterNotes(notes, "").length).toBe(2);
    expect(filterNotes(notes, "e46").map((n) => n.title)).toEqual(["Clock"]);
    expect(filterNotes(notes, "MONEY").map((n) => n.title)).toEqual(["Pricing"]);
  });
  it("the live session's note wins, then the picked one, then the newest", () => {
    expect(activeNoteId({ liveId: "live", selected: "sel", firstId: "first" })).toBe("live");
    expect(activeNoteId({ liveId: null, selected: "sel", firstId: "first" })).toBe("sel");
    expect(activeNoteId({ liveId: null, selected: null, firstId: "first" })).toBe("first");
  });
});
