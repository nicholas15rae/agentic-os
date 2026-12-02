/**
 * AGENTS.md "Director Suite Rule: Self-Contained": inside features/director, only the Gabagoul
 * adapter implementation may reach the host (native commands, gateway fetches, inbox posts, Tony
 * dispatch, NetBird addresses, Gabagoul paths). Older Director files that still do are frozen in
 * LEGACY below and move behind the adapter when next touched; a NEW file that does fails here.
 * The "Talk it through" files must also import nothing from the host but the shared UI kit.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DIR = fileURLToPath(new URL(".", import.meta.url));

/** The one place the host may be reached for the adapter's work. */
const ADAPTER_IMPL = new Set(["adapter-gabagoul.ts"]);

/** Director files that reached the host before the adapter existed (12-02). Shrink, never grow. */
const LEGACY = new Set([
  "AssetDetails.tsx",
  "SendToDirectorButton.tsx",
  "StagingBin.tsx",
  "api.ts",
  "comfy-store.ts",
  "comfy-ui.ts",
  "director-chat.ts",
  "e2e/director-live.e2e.ts",
  "handoff.ts",
  "remote.ts",
]);

/** The "Talk it through" files: adapter-only, no host imports at all. */
const TALK_FILES = ["adapter.ts", "brief-contract.ts", "brief-plan.ts", "brief-assistant.ts", "BriefEditor.tsx", "TalkItThrough.tsx"];

const FORBIDDEN: [string, RegExp][] = [
  ["native command", /\b(?:x?cmd|native|nativeRaw|invoke)\s*(?:<[^>]*>)?\(/],
  ["Tauri API", /@tauri-apps\//],
  ["fetch", /\bfetch\s*\(/],
  ["gateway", /@\/lib\/gateway|\/api\/os\//],
  ["inbox post", /postInboxItem|@\/features\/dispatcher/],
  ["Tony dispatch", /os_turn|tony_dispatch|dispatchTony|@\/features\/tony/i],
  ["NetBird", /netbird|\b100\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/i],
  ["Gabagoul path", /ai-hub|agentic os|[A-Z]:\\\\/i],
  ["host platform", /@\/lib\/platform|@\/lib\/native-ext/],
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.(ts|tsx)$/.test(n) && !/\.test\.|\.test-util\.|\.spec\./.test(n) ? [p] : [];
  });
}

/** Code only: comments out, so a doc comment naming a rule isn't a breach. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");

const rel = (p: string) => relative(DIR, p).replace(/\\/g, "/");

describe("Director adapter boundary", () => {
  const files = sources(DIR).map((p) => ({ name: rel(p), src: code(readFileSync(p, "utf8")) }));

  it("only the adapter implementation (and the frozen legacy files) reach the host", () => {
    const breaches = files
      .filter((f) => !ADAPTER_IMPL.has(f.name) && !LEGACY.has(f.name))
      .flatMap((f) => FORBIDDEN.filter(([, re]) => re.test(f.src)).map(([what]) => `${f.name}: ${what}`));
    expect(breaches).toEqual([]);
  });

  it("the legacy list only shrinks (every entry still exists and still needs it)", () => {
    for (const name of LEGACY) {
      const f = files.find((x) => x.name === name);
      expect(f, `${name} is gone: drop it from LEGACY`).toBeDefined();
      expect(FORBIDDEN.some(([, re]) => re.test(f!.src)), `${name} no longer reaches the host: drop it from LEGACY`).toBe(true);
    }
  });

  it("the Talk it through files import only Director files, React, icons and the UI kit", () => {
    for (const name of TALK_FILES) {
      const f = files.find((x) => x.name === name);
      expect(f, name).toBeDefined();
      const imports = [...f!.src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
      const host = imports.filter((i) => !i.startsWith("./") && !["react", "lucide-react", "@/components/ui"].includes(i));
      expect(host, name).toEqual([]);
      // and never the old direct paths inside the Director either
      expect(imports.filter((i) => ["./api", "./remote", "./director-store", "./director-chat"].includes(i)), name).toEqual([]);
    }
  });

  it("the adapter implementation is the only file that registers itself with the host", () => {
    const impl = files.find((f) => f.name === "adapter-gabagoul.ts")!;
    expect(impl.src).toContain("registerDirectorAdapter(");
    expect(impl.src).toContain('"director_brief_turn"');
  });
});
