import { describe, expect, it, vi } from "vitest";

// nav.ts reads the hash and listens for changes at load (node test env: no window).
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.location ??= { hash: "" };
  g.window ??= { addEventListener: () => undefined };
});

import { SECTIONS } from "@/stores/nav";
import { moveInOrder, orderAll, orderedSections } from "@/stores/nav-prefs";
import { ROW_MAX, ROW_MIN, buildTargets, currentIndex, indexAtY, rowHeight } from "./quick-switch";

describe("navigation order (one list for rail, More and hold-to-switch)", () => {
  it("keeps the default order when nothing is saved", () => {
    expect(orderAll([]).map((s) => s.id)).toEqual(SECTIONS.map((s) => s.id));
  });

  it("applies a saved order, drops unknown ids and appends new sections", () => {
    const ids = orderAll(["finance", "nope", "command", "finance"]).map((s) => s.id);
    expect(ids.slice(0, 2)).toEqual(["finance", "command"]);
    expect(ids).toHaveLength(SECTIONS.length);
  });

  it("moves a section and never moves past the ends", () => {
    const up = moveInOrder([], "agents", -1);
    expect(up.slice(0, 2)).toEqual(["agents", "command"]);
    expect(moveInOrder([], "command", -1)[0]).toBe("command");
  });

  it("hides sections but never Settings", () => {
    const vis = orderedSections({ order: [], hidden: ["trading", "settings"] }).map((s) => s.id);
    expect(vis).not.toContain("trading");
    expect(vis).toContain("settings");
  });
});

describe("hold-to-switch list", () => {
  const secs = [
    { id: "command" as const, label: "Command" },
    { id: "finance" as const, label: "Finance" },
  ];
  const pages = [
    { id: "p1", name: "Page 1" },
    { id: "p2", name: "Work" },
  ];

  it("lists named home pages under Command only when there are several and it's on", () => {
    expect(buildTargets(secs, pages, true).map((t) => t.label)).toEqual(["Command", "Page 1", "Work", "Finance"]);
    expect(buildTargets(secs, pages, false)).toHaveLength(2);
    expect(buildTargets(secs, [pages[0]], true)).toHaveLength(2);
  });

  it("starts on where you are", () => {
    const t = buildTargets(secs, pages, true);
    expect(currentIndex(t, "command", "p2")).toBe(2);
    expect(currentIndex(t, "finance", "p2")).toBe(3);
    expect(currentIndex(buildTargets(secs, pages, false), "command", "p2")).toBe(0);
  });

  it("picks the row under the finger, none outside the list", () => {
    expect(indexAtY(99, 100, 50, 4)).toBeNull();
    expect(indexAtY(100, 100, 50, 4)).toBe(0);
    expect(indexAtY(249, 100, 50, 4)).toBe(2);
    expect(indexAtY(300, 100, 50, 4)).toBeNull(); // on the bar below the list
  });

  it("rows stay big but fit", () => {
    expect(rowHeight(4, 700)).toBe(ROW_MAX);
    expect(rowHeight(16, 700)).toBe(43);
    expect(rowHeight(40, 700)).toBe(ROW_MIN);
  });
});
