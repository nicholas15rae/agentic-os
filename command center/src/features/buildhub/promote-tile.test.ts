import { beforeEach, describe, expect, it, vi } from "vitest";

type Item = { instanceId: string; widgetId: string; config: Record<string, unknown> };
const h = vi.hoisted(() => ({
  pages: [] as { items: Item[] }[],
  add: vi.fn(),
  setLook: vi.fn(),
  push: vi.fn(),
}));
vi.mock("@/core/widgets/layout-store", () => ({
  useLayout: { getState: () => ({ pages: h.pages, add: h.add, setLook: h.setLook }) },
}));
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: h.push }) } }));

import { placePromotedTile, promotedInstanceId } from "./promote-tile";

beforeEach(() => {
  h.pages = [{ items: [{ instanceId: "w1", widgetId: "clock", config: {} }] }];
  h.add.mockReset();
  h.setLook.mockReset();
  h.push.mockReset();
  h.add.mockImplementation((widgetId: string, config: Record<string, unknown>) => {
    h.pages[0].items.push({ instanceId: "new1", widgetId, config });
    return { ok: true, pageId: "home" };
  });
});

describe("placePromotedTile (6.11 frameless)", () => {
  it("finds the build's tile", () => {
    expect(promotedInstanceId(h.pages, "b1")).toBeNull();
    h.pages[0].items.push({ instanceId: "t9", widgetId: "staged-build", config: { buildId: "b1" } });
    expect(promotedInstanceId(h.pages, "b1")).toBe("t9");
  });

  it("places an object widget frameless", () => {
    placePromotedTile("b-clock", "Analog clock", true);
    expect(h.add).toHaveBeenCalledWith("staged-build", { buildId: "b-clock", title: "Analog clock" });
    expect(h.setLook).toHaveBeenCalledWith("new1", { frame: "frameless" });
    expect(h.push.mock.calls[0][0].body).toContain("frameless");
  });

  it("leaves a panel widget's frame alone, and never changes an existing tile's look", () => {
    placePromotedTile("b-chart", "Sales chart");
    expect(h.setLook).not.toHaveBeenCalled();
    h.add.mockClear();
    placePromotedTile("b-chart", "Sales chart", true); // re-promote: the tile is already there
    expect(h.add).not.toHaveBeenCalled();
    expect(h.setLook).not.toHaveBeenCalled();
  });
});
