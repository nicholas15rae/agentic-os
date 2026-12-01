import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AGENT_COLOR_DEFAULT, AGENT_LOOK, agentOpacity, agentStatus, agentStatuses, DIM_OPACITY, FREEZABLE, isRemoved, rosterOfRole, STATUS_LOOK, statusText, voiceKey, type AgentStatus } from "./agent-status";
import { ROSTER } from "./model";
import type { NodeState } from "@/features/arbiter/api";
import { DEFAULT_TOKENS, tokensToCss } from "@/features/appearance/theme";
import { SUB_AGENT_IDS } from "@/features/dispatcher/roles";

const css = readFileSync(resolve(__dirname, "../../styles/index.css"), "utf8");

const node = (state: NodeState, configured = true, error: string | null = null) => ({ state, configured, error, note: "" });

describe("agentStatus (Section 18.1: one status model)", () => {
  it("maps the engine states to busy / queued / error / idle / off", () => {
    expect(agentStatus("coder", { node: node("ACTIVE"), frozen: false }).status).toBe("busy");
    expect(agentStatus("tony", { node: node("ACTIVE_TOKEN"), frozen: false }).status).toBe("busy");
    const q = agentStatus("coder", { node: node("QUEUED"), frozen: false });
    expect(q.status).toBe("queued");
    expect(q.detail).toMatch(/GPU/);
    expect(agentStatus("coder", { node: node("ERROR", true, "boom"), frozen: false })).toEqual({ status: "error", detail: "boom" });
    expect(agentStatus("coder", { node: node("DORMANT"), frozen: false }).status).toBe("idle");
    expect(agentStatus("coder", { node: node("DORMANT", false), frozen: false }).status).toBe("off");
    expect(agentStatus("coder", { node: undefined, frozen: false }).status).toBe("off");
  });

  it("frozen wins over everything for a switchboard agent", () => {
    expect(agentStatus("booking", { node: node("ACTIVE"), frozen: true }).status).toBe("frozen");
    expect(agentStatus("booking", { node: node("ERROR"), frozen: true }).status).toBe("frozen");
  });

  it("never shows Tony or the auditors as frozen (they aren't on the switchboard)", () => {
    expect(agentStatus("tony", { node: node("DORMANT"), frozen: true }).status).toBe("idle");
    expect(agentStatus("security", { node: node("DORMANT"), frozen: true }).status).toBe("idle");
  });

  it("the Librarian is background storage + a scheduled script, never 'frozen'", () => {
    const l = agentStatus("librarian", { node: node("DORMANT"), frozen: true });
    expect(l.status).toBe("idle");
    expect(l.detail).toMatch(/scheduled script/);
    expect(l.detail).toMatch(/off the request path/);
    expect(agentStatus("librarian", { node: node("ACTIVE"), frozen: true })).toEqual({ status: "busy", detail: "Its scheduled script is running" });
  });

  it("the Trading Agent follows its own run state", () => {
    expect(agentStatus("trading", { node: undefined, frozen: false, trading: { enabled: true, running: true } }).status).toBe("busy");
    expect(agentStatus("trading", { node: undefined, frozen: false, trading: { enabled: true, running: false } }).status).toBe("idle");
    expect(agentStatus("trading", { node: undefined, frozen: false, trading: { enabled: false, running: false } }).status).toBe("off");
    expect(agentStatus("trading", { node: node("ERROR", true, "bridge down"), frozen: false, trading: { enabled: true, running: false } }).status).toBe("error");
  });

  it("a sealed vault is idle with a SEALED label, not an error", () => {
    const v = agentStatus("finance", { node: node("LOCKED_VAULT"), frozen: false });
    expect(v).toMatchObject({ status: "idle", sealed: true });
    expect(statusText(v)).toBe("SEALED");
    expect(agentStatus("finance", { node: node("DORMANT"), frozen: false, vaultOpen: false }).sealed).toBe(true);
    expect(agentStatus("finance", { node: node("DORMANT"), frozen: false, vaultOpen: true }).sealed).toBeUndefined();
  });

  it("agentStatuses covers the whole roster in one pass (case-insensitive frozen list)", () => {
    const all = agentStatuses({ nodes: [{ id: "coder", ...node("ACTIVE") }, { id: "booking", ...node("DORMANT") }], frozenAgents: ["Booking", "librarian"] });
    expect(Object.keys(all).sort()).toEqual([...ROSTER].sort());
    expect(all.coder.status).toBe("busy");
    expect(all.booking.status).toBe("frozen");
    expect(all.prompter.status).toBe("off");
    expect(all.librarian.status).toBe("off"); // no engine data, but never "frozen"
  });
});

describe("the shared visual language (Section 18.2)", () => {
  it("every status has a theme token colour, a label and a WebGL hex", () => {
    for (const k of ["busy", "idle", "queued", "frozen", "error", "off"] as AgentStatus[]) {
      expect(STATUS_LOOK[k].color).toMatch(/^var\(--agent-/);
      expect(STATUS_LOOK[k].hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(STATUS_LOOK[k].label.length).toBeGreaterThan(0);
    }
    expect(STATUS_LOOK.queued.label).toMatch(/GPU/);
  });

  it("frozen and off are dimmed the same way everywhere; the rest are not", () => {
    expect(agentOpacity({ status: "frozen", detail: "" })).toBe(DIM_OPACITY);
    expect(agentOpacity({ status: "off", detail: "" })).toBe(DIM_OPACITY);
    expect(agentOpacity({ status: "busy", detail: "" })).toBe(1);
  });

  it("one colour per agent: its own theme token, distinct from every other agent's", () => {
    for (const id of ROSTER) {
      expect(AGENT_LOOK[id].color).toBe(`var(--agent-color-${id}, ${AGENT_COLOR_DEFAULT[id]})`);
      expect(AGENT_LOOK[id].tint(0.45)).toBe(`color-mix(in srgb, ${AGENT_LOOK[id].color} 45%, transparent)`);
      expect(AGENT_LOOK[id].icon).toBeTruthy();
    }
    const defaults = ROSTER.map((id) => AGENT_COLOR_DEFAULT[id].toLowerCase());
    expect(new Set(defaults).size).toBe(ROSTER.length);
    expect(new Set(ROSTER.map((id) => AGENT_LOOK[id].icon)).size).toBe(ROSTER.length);
    expect(AGENT_LOOK.librarian.place).toBe("background");
    expect(AGENT_LOOK.trading.place).toBe("isolated");
  });

  it("index.css declares each agent's colour token with the same default", () => {
    for (const id of ROSTER) expect(css).toContain(`--agent-color-${id}: ${AGENT_COLOR_DEFAULT[id]};`);
  });

  it("every status colour is an appearance token, none a fixed hex (Section 18.7)", () => {
    const block = css.slice(css.indexOf("--agent-busy:"), css.indexOf("--agent-color-tony:"));
    for (const k of ["busy", "idle", "queued", "frozen", "error", "off"]) expect(block).toMatch(new RegExp(`--agent-${k}: var\\(--color-`));
    // Frozen is its own Appearance colour, emitted as --color-frozen.
    expect(tokensToCss({ ...DEFAULT_TOKENS, frozen: "#123456" })["--color-frozen"]).toBe("#123456");
  });

  it("the System Map glow follows the Appearance accent", () => {
    expect(css).toContain("--sysmap-glow-rgb: var(--cc-accent-rgb);");
    expect(tokensToCss({ ...DEFAULT_TOKENS, accent: "#336699" })["--cc-accent-rgb"]).toBe("51, 102, 153");
  });

  it("the freezable agents are the switchboard list Settings edits (roles.ts), on the map", () => {
    expect([...FREEZABLE]).toEqual(SUB_AGENT_IDS.filter((id) => (ROSTER as readonly string[]).includes(id)));
    expect(FREEZABLE).toContain("booking");
    expect(FREEZABLE).not.toContain("tony");
  });

  it("maps introspect roles onto the roster, and drops the removed Ops role", () => {
    expect(rosterOfRole("general")).toBe("tony");
    expect(rosterOfRole("bizops_acting")).toBe("bizops");
    expect(rosterOfRole("coder")).toBe("coder");
    expect(rosterOfRole("ops")).toBeNull();
    expect(rosterOfRole("whatever")).toBeNull();
    expect(isRemoved("Ops")).toBe(true);
    expect(ROSTER as readonly string[]).not.toContain("ops");
    expect(voiceKey("tony")).toBe("general");
    expect(voiceKey("director")).toBe("director");
  });
});
