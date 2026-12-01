import { describe, expect, it, vi } from "vitest";

// nav.ts reads the hash and listens for changes at load (node test env: no window).
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.location ??= { hash: "" };
  g.window ??= { addEventListener: () => undefined };
});

import { SECTIONS } from "./nav";
import { DEFAULT_NAV_PREFS, blockOf, dropOn, moveTo, navLayout, newGroupId, orderedSections, stepInBlock, type NavPrefs } from "./nav-prefs";

const prefs = (p: Partial<NavPrefs>): NavPrefs => ({ ...DEFAULT_NAV_PREFS, ...p });
const ids = (secs: { id: string }[]) => secs.map((s) => s.id);

describe("side panel layout (17.1)", () => {
  it("with nothing set, one block in the default order", () => {
    const blocks = navLayout(DEFAULT_NAV_PREFS);
    expect(blocks).toHaveLength(1);
    expect(ids(blocks[0].items)).toEqual(ids(SECTIONS));
  });

  it("pinned first, then ungrouped, then each group in its order", () => {
    const p = prefs({ pinned: ["finance"], groups: [{ id: "g1", name: "Work" }, { id: "g2", name: "Media" }], groupOf: { director: "g2", operations: "g1", trading: "g1" } });
    const blocks = navLayout(p);
    expect(blocks.map((b) => b.id)).toEqual(["pinned", "", "g1", "g2"]);
    expect(ids(blocks[0].items)).toEqual(["finance"]);
    expect(ids(blocks[2].items)).toEqual(["operations", "trading"]);
    expect(blocks[3]).toMatchObject({ name: "Media" });
    const flat = ids(orderedSections(p));
    expect(flat[0]).toBe("finance");
    expect(flat.slice(-3)).toEqual(["operations", "trading", "director"]);
    expect(flat).toHaveLength(SECTIONS.length);
  });

  it("a pinned section shows with the pinned ones even if it has a group; a stale group id is ungrouped", () => {
    const p = prefs({ pinned: ["trading"], groups: [{ id: "g1", name: "Work" }], groupOf: { trading: "g1", vault: "gone" } });
    expect(blockOf(p, "trading")).toBe("pinned");
    expect(blockOf(p, "vault")).toBe("");
    expect(navLayout(p).map((b) => b.id)).toEqual(["pinned", ""]);
  });

  it("hidden sections leave the rail (never Settings) but stay in Settings' list", () => {
    const p = prefs({ hidden: ["trading", "settings"], pinned: ["trading"] });
    expect(ids(orderedSections(p))).not.toContain("trading");
    expect(ids(orderedSections(p))).toContain("settings");
    expect(ids(navLayout(p, SECTIONS, true)[0].items)).toEqual(["trading"]);
  });

  it("older saved prefs (order + hidden only) still work", () => {
    expect(ids(orderedSections({ order: ["vault"], hidden: [] }))[0]).toBe("vault");
  });
});

describe("reordering", () => {
  it("drops before / after a target", () => {
    expect(moveTo([], "settings", "command", "before")[0]).toBe("settings");
    const after = moveTo([], "command", "agents", "after");
    expect(after.slice(0, 2)).toEqual(["agents", "command"]);
    expect(moveTo([], "command", "command", "after")).toEqual(ids(SECTIONS));
    expect(after).toHaveLength(SECTIONS.length);
  });

  it("dropping on another block's row joins that block", () => {
    const p = prefs({ pinned: ["finance"], groups: [{ id: "g1", name: "Work" }], groupOf: { operations: "g1" } });
    const intoGroup = dropOn(p, "vault", "operations", "after");
    expect(intoGroup.groupOf.vault).toBe("g1");
    expect(ids(navLayout({ ...p, ...intoGroup }).find((b) => b.id === "g1")!.items)).toEqual(["operations", "vault"]);
    const intoPins = dropOn(p, "vault", "finance", "before");
    expect(intoPins.pinned).toEqual(["finance", "vault"]);
    expect(ids(navLayout({ ...p, ...intoPins })[0].items)).toEqual(["vault", "finance"]);
    // Out of the pins and the group, back to ungrouped.
    const back = dropOn({ ...p, ...intoGroup, pinned: ["vault", "finance"] }, "vault", "command", "after");
    expect(back.pinned).toEqual(["finance"]);
    expect(back.groupOf.vault).toBeUndefined();
  });

  it("the arrows move inside the block and stop at its edges", () => {
    const p = prefs({ groups: [{ id: "g1", name: "Work" }], groupOf: { operations: "g1", trading: "g1" } });
    expect(stepInBlock(p, "operations", -1)).toBeNull();
    const down = stepInBlock(p, "operations", 1)!;
    expect(ids(navLayout({ ...p, order: down }).find((b) => b.id === "g1")!.items)).toEqual(["trading", "operations"]);
    expect(stepInBlock(p, "command", -1)).toBeNull();
    expect(stepInBlock(p, "command", 1)!.slice(0, 2)).toEqual(["agents", "command"]);
  });

  it("new group ids never collide", () => {
    expect(newGroupId([])).toBe("g1");
    expect(newGroupId([{ id: "g2", name: "a" }])).toBe("g3");
    expect(newGroupId([{ id: "g1", name: "a" }, { id: "g3", name: "b" }])).toBe("g4");
  });
});
