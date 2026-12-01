import { describe, expect, it } from "vitest";
import { DEFAULT_MODE_MANTRAS, formatMantraLine, mantraLinesFor, parseMantraLine, rotateSeconds, statusWithMode, type MantraLines } from "./mantra-lines";
import { BUILTIN_MODE_IDS } from "@/features/modes/modes";
import { deepMergeDefaults, migrateSettings, useSettings } from "@/stores/settings";
import { TOP_BAR_CHIP_DEFAULTS, chipShown } from "@/shell/top-bar-chips";

const base = { lines: ["FOCUS", "DISCIPLINE", "CONSISTENCY"] as MantraLines, follow: "fixed" as const, rotateSec: 60, sets: [["A", "B", "C"]] as MantraLines[], byMode: { builder: ["BUILD", "TEST", "SHIP"] as MantraLines } };

describe("Section 23.5: mantra lines", () => {
  it("fixed shows the written lines whatever the mode or time", () => {
    expect(mantraLinesFor(base, "builder", 999_999)).toEqual(base.lines);
  });

  it("rotate walks the written lines, then each set, every rotateSec", () => {
    const m = { ...base, follow: "rotate" as const };
    expect(mantraLinesFor(m, null, 0)).toEqual(base.lines);
    expect(mantraLinesFor(m, null, 60_000)).toEqual(["A", "B", "C"]);
    expect(mantraLinesFor(m, null, 120_000)).toEqual(base.lines);
    // Empty sets are skipped; a lone set never rotates.
    expect(mantraLinesFor({ ...m, sets: [["", "", ""]] }, null, 60_000)).toEqual(base.lines);
  });

  it("follow mode shows the mode's own lines, else the written ones", () => {
    const m = { ...base, follow: "mode" as const };
    expect(mantraLinesFor(m, "builder", 0)).toEqual(["BUILD", "TEST", "SHIP"]);
    expect(mantraLinesFor(m, "custom-mode", 0)).toEqual(base.lines);
  });

  it("every built-in mode ships its own lines", () => {
    for (const id of BUILTIN_MODE_IDS) expect(DEFAULT_MODE_MANTRAS[id]?.length).toBe(3);
  });

  it("a damaged interval is clamped, never a spin", () => {
    expect([rotateSeconds(1), rotateSeconds(99_999), rotateSeconds("x"), rotateSeconds(45.4)]).toEqual([10, 3600, 60, 45]);
  });

  it("the status line names the mode only when asked", () => {
    expect(statusWithMode("TONY ACTIVE", "Builder", true)).toBe("TONY ACTIVE · BUILDER");
    expect(statusWithMode("TONY ACTIVE", "Gabagool Mode", true)).toBe("TONY ACTIVE · GABAGOOL");
    expect(statusWithMode("TONY ACTIVE", "Builder", false)).toBe("TONY ACTIVE");
  });

  it("a set is edited as one line split by /", () => {
    expect(parseMantraLine(" build / test/ship ")).toEqual(["build", "test", "ship"]);
    expect(parseMantraLine("a / b")).toBeNull();
    expect(parseMantraLine("a / / c")).toBeNull();
    expect(formatMantraLine(["A", "B", "C"])).toBe("A / B / C");
  });
});

describe("Section 23.5 / 23.6 settings defaults", () => {
  it("an older save gets the new mantra and top-bar fields backfilled, its own lines kept", () => {
    const old = { mantra: { lines: ["MY", "OWN", "LINES"], quote: ["a", "b", "c"] } };
    const s = deepMergeDefaults(migrateSettings(old, 10) as never, useSettings.getState()) as ReturnType<typeof useSettings.getState>;
    expect(s.mantra.lines).toEqual(["MY", "OWN", "LINES"]);
    expect(s.mantra.follow).toBe("fixed");
    expect(s.mantra.statusFollowsMode).toBe(false);
    expect(s.mantra.byMode.builder).toEqual(DEFAULT_MODE_MANTRAS.builder);
    expect(s.topBarChips).toEqual(TOP_BAR_CHIP_DEFAULTS);
  });
});

describe("Section 23.6: top bar chips", () => {
  it("every chip shows by default; a hidden one hides", () => {
    expect(chipShown(TOP_BAR_CHIP_DEFAULTS, "gpu")).toBe(true);
    expect(chipShown({ ...TOP_BAR_CHIP_DEFAULTS, gpu: false }, "gpu")).toBe(false);
    expect(chipShown(undefined, "droplet")).toBe(true);
  });

  it("a hidden shield comes back while the lockdown is on", () => {
    const hidden = { ...TOP_BAR_CHIP_DEFAULTS, shield: false };
    expect(chipShown(hidden, "shield", false)).toBe(false);
    expect(chipShown(hidden, "shield", true)).toBe(true);
  });

  it("the kill switch and Lock now are not chips and always render in the top bar", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const src = readFileSync(resolve(__dirname, "../../shell/TopBar.tsx"), "utf8");
    expect(src).toMatch(/^\s*<LockNowButton \/>$/m);
    expect(src).toMatch(/^\s*<KillSwitch \/>$/m);
  });
});
