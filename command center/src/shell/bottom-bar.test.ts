// @vitest-environment node
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOTTOM_BAR_VAR, bottomBarValue, observeBottomBar } from "./bottom-bar";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const read = (p: string) => readFileSync(join(SRC, p), "utf8");

describe("bottomBarValue", () => {
  it("rounds up to whole pixels and never goes negative", () => {
    expect(bottomBarValue(56)).toBe("56px");
    expect(bottomBarValue(80.2)).toBe("81px");
    expect(bottomBarValue(0)).toBe("0px");
    expect(bottomBarValue(-3)).toBe("0px");
    expect(bottomBarValue(Number.NaN)).toBe("0px");
  });
});

describe("observeBottomBar", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("publishes the bar's height on the root, follows resizes, and clears on cleanup", () => {
    const props = new Map<string, string>();
    const root = { style: { setProperty: (k: string, v: string) => void props.set(k, v), removeProperty: (k: string) => void props.delete(k) } } as unknown as HTMLElement;
    let h = 80;
    const el = { getBoundingClientRect: () => ({ height: h }) } as unknown as HTMLElement;
    let roCb: (() => void) | null = null;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          roCb = cb;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const listeners = new Map<string, () => void>();
    vi.stubGlobal("window", { addEventListener: (k: string, f: () => void) => listeners.set(k, f), removeEventListener: (k: string) => listeners.delete(k) });

    const stop = observeBottomBar(el, root);
    expect(props.get(BOTTOM_BAR_VAR)).toBe("80px");
    h = 0; // md+: the bar is display:none
    roCb!();
    expect(props.get(BOTTOM_BAR_VAR)).toBe("0px");
    h = 104; // 3-button navigation inset
    listeners.get("resize")!();
    expect(props.get(BOTTOM_BAR_VAR)).toBe("104px");
    stop();
    expect(disconnect).toHaveBeenCalled();
    expect(props.has(BOTTOM_BAR_VAR)).toBe(false);
    expect(listeners.has("resize")).toBe(false);
  });
});

describe("the shell keeps every page above the bottom bar", () => {
  it("the bar is solid (theme token), measured, and never glass", () => {
    const nav = read("shell/Navigation.tsx");
    const bar = nav.slice(nav.indexOf("data-bottom-bar"), nav.indexOf("{primary.map"));
    expect(bar).toContain("bottom-bar-solid");
    expect(bar).not.toMatch(/\bglass(-thin)?\b/);
    expect(bar).toContain("ref={navRef}");
    expect(nav).toContain("observeBottomBar(el)");
    const css = read("styles/index.css");
    expect(css).toMatch(/--cc-nav-bg:\s*color-mix\(in srgb, var\(--color-canvas\) 9\d%, transparent\)/);
    expect(css).toMatch(/\.bottom-bar-solid\s*\{[^}]*background:\s*var\(--cc-nav-bg\)[^}]*border-top:[^}]*var\(--cc-nav-edge\)/);
  });

  it("<main> pads by the measured bar height (phones only)", () => {
    expect(read("App.tsx")).toMatch(/<main key=\{epoch\} className="above-bottom-bar /);
    const css = read("styles/index.css");
    expect(css).toMatch(/\.above-bottom-bar \{ padding-bottom: var\(--bottom-bar-h, 0px\); \}/);
    expect(css).toMatch(/@media \(width < 48rem\) \{\s*:root \{ --bottom-bar-h: calc\(3\.5rem \+ env\(safe-area-inset-bottom\)\); \}/);
  });

  it("no section still carries its own phone-only padding for the bar", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx$/.test(n) && !/\.test\./.test(n)) files.push(p);
      }
    };
    walk(join(SRC, "sections"));
    walk(join(SRC, "features"));
    // The old per-page workaround: a big phone bottom padding undone again from md up.
    const offenders = files.filter((f) => /\bpb-(28|32|36|40)\b[^"]*\bmd:pb-/.test(readFileSync(f, "utf8"))).map((f) => f.slice(SRC.length));
    expect(offenders).toEqual([]);
  });
});
