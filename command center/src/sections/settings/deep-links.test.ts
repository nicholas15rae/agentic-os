import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SUBTABS, isSubOf } from "./settings-tab-store";
import { busSettingsSub } from "@/features/memmap/parts";

/**
 * Since UI redesign Phase 1 split Integrations, Business and Appearance into sub-tabs, a deep link
 * into one of them with no sub-tab lands on whatever sub-tab was open last (often OS & privacy),
 * not on the card it meant. Every such link in the app names its sub-tab, and the sub-tab exists.
 */
const SRC = fileURLToPath(new URL("../..", import.meta.url));

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const CALL = /requestSettingsTab\(\s*"([a-z]+)"\s*(?:,\s*"([a-z]+)"\s*)?\)/g;

describe("Settings deep links name their sub-tab", () => {
  const calls = sources(SRC).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(CALL)].map((m) => ({ file: file.slice(SRC.length), tab: m[1], sub: m[2] })),
  );

  it("finds the app's deep links", () => {
    expect(calls.length).toBeGreaterThan(5);
  });

  it("a link into a tab with sub-tabs names one that exists", () => {
    const bad = calls.filter((c) => SUBTABS[c.tab] && !isSubOf(c.tab, c.sub)).map((c) => `${c.file}: ${c.tab}/${c.sub ?? "(none)"}`);
    expect(bad).toEqual([]);
  });

  it("a Memory-map bus row opens Accounts for a built-in API, AI & models for an MCP server", () => {
    expect(busSettingsSub("builtin")).toBe("accounts");
    expect(busSettingsSub("stdio")).toBe("ai");
    expect(busSettingsSub(undefined)).toBe("ai");
    expect(isSubOf("integrations", busSettingsSub("builtin")) && isSubOf("integrations", busSettingsSub("http"))).toBe(true);
  });
});
