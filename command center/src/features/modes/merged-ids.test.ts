import { describe, expect, it } from "vitest";
import type { LayoutPage, PagesState } from "@/core/widgets/pages";
import type { VariantState } from "@/core/widgets/variants";
import { repointByMode, repointLayout, repointPages } from "./merged-ids";
import { viewFromMirror, type ModeMirror } from "./modes";

const page = (id: string, mode: string | null = null): LayoutPage => ({ id, name: id, items: [], mode });
const merged = { "operations-2": "operations" };

describe("merged mode ids (fix pass 2026-12-01 item 3)", () => {
  it("repoints a page linked to the removed mode", () => {
    const s: PagesState = { pages: [page("p1"), page("p2", "operations-2")], activePage: "p1" };
    expect(repointPages(s, merged).pages.map((p) => p.mode)).toEqual([null, "operations"]);
  });

  it("drops the link instead when the kept mode already has a page (one page per mode)", () => {
    const s: PagesState = { pages: [page("p1", "operations"), page("p2", "operations-2")], activePage: "p1" };
    expect(repointPages(s, merged).pages.map((p) => p.mode)).toEqual(["operations", null]);
  });

  it("returns the same object when nothing points to a removed id", () => {
    const s: PagesState = { pages: [page("p1", "builder")], activePage: "p1" };
    expect(repointPages(s, merged)).toBe(s);
    const l: PagesState & VariantState = { ...s, variant: "default", variants: { builder: s } };
    expect(repointLayout(l, merged)).toBe(l);
    const by = { operations: ["a", "b", "c"] };
    expect(repointByMode(by, merged)).toBe(by);
  });

  it("moves the removed mode's own layout to the kept mode unless it has one", () => {
    const own: PagesState = { pages: [page("q1", "operations-2")], activePage: "q1" };
    const l: PagesState & VariantState = { pages: [page("p1")], activePage: "p1", variant: "default", variants: { "operations-2": own } };
    const out = repointLayout(l, merged);
    expect(Object.keys(out.variants)).toEqual(["operations"]);
    expect(out.variants.operations.pages[0].mode).toBe("operations");
    const kept: PagesState = { pages: [page("k1")], activePage: "k1" };
    const both = repointLayout({ ...l, variants: { "operations-2": own, operations: kept } }, merged);
    expect(both.variants).toEqual({ operations: kept });
    // Live: the removed mode's layout is the live one and the kept mode has none: it becomes the kept mode's.
    const live = repointLayout({ pages: [page("p1")], activePage: "p1", variant: "operations-2", variants: { default: kept } }, merged);
    expect(live.variant).toBe("operations");
  });

  it("moves mantra lines unless the kept mode has its own", () => {
    expect(repointByMode({ "operations-2": ["x", "y", "z"] }, merged)).toEqual({ operations: ["x", "y", "z"] });
    expect(repointByMode({ "operations-2": ["x", "y", "z"], operations: ["a", "b", "c"] }, merged)).toEqual({ operations: ["a", "b", "c"] });
  });

  it("the store repoints the live surfaces and the mantra once per map", async () => {
    const { useLayout } = await import("@/core/widgets/layout-store");
    const { useSettings } = await import("@/stores/settings");
    const { repointMergedModes, resetModesForTests } = await import("./modes-store");
    resetModesForTests();
    const before = useLayout.getState();
    const linked = before.pages.map((p, i) => (i === 0 ? { ...p, mode: "operations-2" } : p));
    useLayout.setState({ pages: linked });
    const m = useSettings.getState().mantra;
    useSettings.getState().set({ mantra: { ...m, byMode: { ...m.byMode, "operations-2": ["x", "y", "z"], operations: ["a", "b", "c"] } } });
    await repointMergedModes(merged);
    expect(useLayout.getState().pages[0].mode).toBe("operations");
    expect(useSettings.getState().mantra.byMode["operations-2"]).toBeUndefined();
    expect(useSettings.getState().mantra.byMode.operations).toEqual(["a", "b", "c"]);
    // Once per map: a later link to the removed id (not possible from the UI) is left alone.
    useLayout.setState({ pages: linked });
    await repointMergedModes({ ...merged });
    expect(useLayout.getState().pages[0].mode).toBe("operations-2");
    useLayout.setState({ pages: before.pages });
    useSettings.getState().set({ mantra: m });
    resetModesForTests();
  });

  it("the phone view carries the map from the mirror", () => {
    const m: ModeMirror = { id: "learning", name: "Learning", icon: "graduation-cap", curiosity: "high", verbosity: "balanced", dispatch: "surface_only", feedbackLevel: 0, overridden: [], list: [{ id: "operations", name: "Operations", icon: "clipboard-list", isNovelty: false }], mergedIds: merged };
    expect(viewFromMirror(m).merged_ids).toEqual(merged);
    expect(viewFromMirror({ ...m, mergedIds: {} }).merged_ids).toBeUndefined();
  });
});
