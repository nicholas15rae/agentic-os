import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * App-wide rule: the safety controls can't be hidden, made click-through or styled invisible.
 * Each one must carry its `data-safety` mark, and the stylesheet must force marked elements visible.
 */
const src = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");

const MARKED: [file: string, id: string][] = [
  ["features/os/OsControls.tsx", "kill-switch"],
  ["features/hud/MobileHud.tsx", "kill-switch"],
  ["features/trading/KillButton.tsx", "trading-estop"],
  ["features/voice/VoiceHUD.tsx", "tony-stop"],
  ["features/voice/JustListenBar.tsx", "tony-stop"],
  ["features/voice/MicLockBadge.tsx", "tony-stop"],
  ["shell/StatusPill.tsx", "tony-stop"],
  ["features/orchestrator/ConfirmCard.tsx", "confirm-card"],
  ["features/cloud/PushConfirmCard.tsx", "confirm-card"],
  ["features/cloud/ShareConfirmCard.tsx", "confirm-card"],
];

describe("safety controls carry their lock", () => {
  it.each(MARKED)("%s marks %s", (file, id) => {
    expect(src(file)).toContain(`safety("${id}")`);
  });

  it("the status pill (Tony's stop while the bubble is closed) is mounted in the top bar outside any breakpoint wrapper", () => {
    const bar = src("shell/TopBar.tsx");
    const at = bar.indexOf("<StatusPill />");
    expect(at).toBeGreaterThan(-1);
    // It sits directly in <header>, before the md-only OS pill group.
    expect(at).toBeLessThan(bar.indexOf('className="hidden md:flex'));
  });

  it("the outbound kill switch is mounted in the top bar at every width (outside the md-only OS pill group)", () => {
    const bar = src("shell/TopBar.tsx");
    const group = bar.indexOf('className="hidden md:flex');
    const groupEnd = bar.indexOf("</div>", group);
    const at = bar.indexOf("<KillSwitch />");
    expect(group).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(groupEnd); // after the md-only group closes, not inside it
    expect(bar.match(/<KillSwitch \/>/g)).toHaveLength(1);
    // The switch itself never takes a breakpoint `hidden` on its root.
    const ks = src("features/os/OsControls.tsx");
    const root = ks.slice(ks.indexOf("export function KillSwitch"), ks.indexOf("/** Privacy shield status"));
    const cls = /className=\{`relative flex h-11 min-w-11 shrink-0[^`]*`/.exec(root)?.[0] ?? "";
    expect(cls).not.toBe("");
    expect(cls).not.toMatch(/(^|\s)(hidden|max-sm:hidden|sm:hidden)(\s|$)/);
    expect(root).not.toMatch(/if \(!cfg\) return null/);
  });

  it("at 360 px the phone's connection dot steps aside while fine, so Tony's status pill (his stop) keeps its room", () => {
    const bar = src("shell/TopBar.tsx");
    expect(bar).toMatch(/<ConnectionPill className="[^"]*" quietOnPhone \/>/);
  });

  it("the phone's connection pill sits in flow before the clock, never over the status pill or the kill switch", () => {
    const bar = src("shell/TopBar.tsx");
    const tag = bar.match(/<ConnectionPill className="([^"]*)"[^>]*\/>/);
    expect(tag).not.toBeNull();
    const cls = tag![1].split(/\s+/);
    expect(cls).toContain("md:hidden");
    for (const c of cls) expect(c).not.toMatch(/^(absolute|fixed|sticky|z-|-?m[lrxy]?-|inset|top-|left-|right-)/);
    const at = bar.indexOf("<ConnectionPill");
    expect(at).toBeGreaterThan(bar.indexOf("<KillSwitch />"));
    expect(at).toBeGreaterThan(bar.indexOf("<StatusPill />"));
    expect(at).toBeLessThan(bar.indexOf("<TopBarClock />"));
  });

  it("the stylesheet forces marked controls visible and clickable", () => {
    const css = src("styles/index.css");
    const rule = css.slice(css.indexOf("[data-safety] {"));
    for (const decl of ["visibility: visible !important", "pointer-events: auto !important", "clip-path: none !important"]) expect(rule).toContain(decl);
  });
});
