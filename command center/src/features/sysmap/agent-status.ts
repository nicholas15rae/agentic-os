/**
 * Section 18.1 + 18.2: ONE status model and ONE visual language for every agent, read by all three
 * System Map views (the Gabagool Blueprint's roster, the Schematic Flowchart and the Orbital
 * Ecosystem) and by the shared agent detail panel (DeepInspector).
 *
 * Status is computed once, here, from the live arbiter node, the master switchboard's frozen set
 * (os.json `switchboard.frozenAgents`) and, for the Trading Agent, the agent's own run state. No view
 * derives its own status any more. Colours are CSS custom properties (`--agent-*`, styles/index.css)
 * so they follow the theme; the hex fallbacks exist only for WebGL materials, which can't read CSS.
 *
 * Pure: no store, no React state (the icons are plain component references).
 */
import { Bot, Brain, Briefcase, CalendarCheck, Clapperboard, Code2, Eye, Landmark, Library, LineChart, Palette, ShieldCheck, Trash2, type LucideIcon } from "lucide-react";
import type { ArbiterNode } from "@/features/arbiter/api";
import { SUB_AGENT_IDS } from "@/features/dispatcher/roles";
import { ROSTER, type RosterId } from "./model";

// ── Status ──────────────────────────────────────────────────────────────────

/** The five states the views show, plus `off` (no engine data / not configured / switched off). */
export type AgentStatus = "busy" | "idle" | "queued" | "frozen" | "error" | "off";

export interface AgentStatusView {
  status: AgentStatus;
  /** One short line explaining the status ("waiting for the GPU token", "vault sealed", …). */
  detail: string;
  /** Finance only: the vault is sealed (status stays idle; the seal is a detail, not a fault). */
  sealed?: boolean;
}

/** Agents that are a background job, never on Tony's request path: the Librarian is storage plus
 * a scheduled script (its chat agent stays frozen by default, which is NOT a "frozen" status). */
export const BACKGROUND_AGENTS: readonly RosterId[] = ["librarian"];
export const isBackground = (id: string): boolean => (BACKGROUND_AGENTS as readonly string[]).includes(id);

/** Removed roles (Ops, os_core.rs `REMOVED_OPS_ROLE`): never drawn, never listed. */
export const REMOVED_AGENTS: readonly string[] = ["ops"];
export const isRemoved = (id: string): boolean => REMOVED_AGENTS.includes(id.trim().toLowerCase());

/** Agents the master switchboard can freeze: roles.ts SUB_AGENT_IDS (the list Settings edits) that
 * are on the map. Registry extras are not roster agents, so they never show here. */
export const FREEZABLE: readonly RosterId[] = SUB_AGENT_IDS.filter((id): id is (typeof SUB_AGENT_IDS)[number] & RosterId => (ROSTER as readonly string[]).includes(id));
export const isFreezable = (id: string): boolean => (FREEZABLE as readonly string[]).includes(id);

/** The Trading Agent's own state (features/trading AgentView, the fields this model needs). */
export interface TradingState {
  enabled: boolean;
  running: boolean;
}

export interface StatusInput {
  node: Pick<ArbiterNode, "state" | "configured" | "error" | "note"> | undefined;
  /** On the master switchboard's frozen list. */
  frozen: boolean;
  /** Trading only: the agent's own view (null = unknown). */
  trading?: TradingState | null;
  /** Finance only: the vault is open. */
  vaultOpen?: boolean;
}

/** One agent's status. Priority: frozen > error > queued > busy > idle > off. Pure. */
export function agentStatus(id: RosterId, i: StatusInput): AgentStatusView {
  const n = i.node;
  if (i.frozen && isFreezable(id) && !isBackground(id)) return { status: "frozen", detail: "Frozen on the master switchboard: it keeps its settings and never runs until thawed" };
  if (id === "trading" && i.trading) {
    if (n?.state === "ERROR") return { status: "error", detail: n.error ?? "The engine reported an error" };
    if (i.trading.running) return { status: "busy", detail: "Running a paper-trading cycle" };
    return i.trading.enabled ? { status: "idle", detail: "Armed (paper only), waiting for its next cycle" } : { status: "off", detail: "Switched off in the Trading Agent panel" };
  }
  if (!n) return { status: "off", detail: "No engine data (the desktop engine isn't reporting this agent)" };
  const bg = isBackground(id);
  switch (n.state) {
    case "ERROR":
      return { status: "error", detail: n.error ?? "The engine reported an error" };
    case "QUEUED":
      return { status: "queued", detail: "Queued for the GPU: waiting for the compute token" };
    case "ACTIVE_TOKEN":
      return { status: "busy", detail: "Working: holds the GPU token" };
    case "ACTIVE":
      return { status: "busy", detail: bg ? "Its scheduled script is running" : "Working" };
    case "LOCKED_VAULT":
      return { status: "idle", detail: "Vault sealed: opens only on your explicit unlock", sealed: true };
    case "DORMANT":
      if (bg) return { status: "idle", detail: i.frozen ? "Background storage: runs only as its scheduled script, off the request path" : "Background storage and scheduled script, off the request path" };
      if (id === "finance" && i.vaultOpen === false) return { status: "idle", detail: "Vault sealed: opens only on your explicit unlock", sealed: true };
      return n.configured ? { status: "idle", detail: "Ready, nothing to do" } : { status: "off", detail: n.note || "Not configured" };
  }
  return { status: "off", detail: "Unknown engine state" };
}

export interface StatusesInput {
  nodes: readonly (NonNullable<StatusInput["node"]> & { id: string })[];
  frozenAgents: readonly string[];
  trading?: TradingState | null;
  vaultOpen?: boolean;
}

/** Every roster agent's status in one pass (the one computation all views share). Pure. */
export function agentStatuses(i: StatusesInput): Record<RosterId, AgentStatusView> {
  const nodes = new Map(i.nodes.map((n) => [n.id, n] as const));
  const frozen = new Set(i.frozenAgents.map((a) => a.toLowerCase()));
  const out = {} as Record<RosterId, AgentStatusView>;
  for (const id of ROSTER) out[id] = agentStatus(id, { node: nodes.get(id), frozen: frozen.has(id), trading: id === "trading" ? i.trading : undefined, vaultOpen: i.vaultOpen });
  return out;
}

// ── Visual language ─────────────────────────────────────────────────────────

export interface StatusLook {
  label: string;
  /** CSS colour (a theme token): use in `style` / SVG `style.fill`. */
  color: string;
  /** Hex fallback for WebGL materials (matches the token's shipped value). */
  hex: string;
  /** Drawn dimmed (frozen, off). */
  dim: boolean;
  /** Gets the live pulse (busy). */
  pulse: boolean;
}

export const STATUS_LOOK: Readonly<Record<AgentStatus, StatusLook>> = {
  busy: { label: "BUSY", color: "var(--agent-busy)", hex: "#5eead4", dim: false, pulse: true },
  idle: { label: "IDLE", color: "var(--agent-idle)", hex: "#94a3b8", dim: false, pulse: false },
  queued: { label: "QUEUED · GPU", color: "var(--agent-queued)", hex: "#fbbf24", dim: false, pulse: false },
  frozen: { label: "FROZEN", color: "var(--agent-frozen)", hex: "#7dd3fc", dim: true, pulse: false },
  error: { label: "ERROR", color: "var(--agent-error)", hex: "#f87171", dim: false, pulse: false },
  off: { label: "OFF", color: "var(--agent-off)", hex: "#5a6275", dim: true, pulse: false },
};

/** The word a view shows (the sealed vault reads SEALED). */
export const statusText = (v: AgentStatusView): string => (v.sealed ? "SEALED" : STATUS_LOOK[v.status].label);

/** Opacity for a dimmed agent (frozen / off), the same in every view. */
export const DIM_OPACITY = 0.42;
export const agentOpacity = (v: AgentStatusView): number => (STATUS_LOOK[v.status].dim ? DIM_OPACITY : 1);

export type AgentPlace = "foreground" | "specialist" | "business" | "background" | "isolated" | "auditor";

export interface AgentLook {
  /** The agent's own colour, a theme token (`var(--agent-color-<id>)`): the same in every view. */
  color: string;
  /** The agent's colour at `alpha` (0-1), still read from the token (for glows, borders, fills). */
  tint: (alpha: number) => string;
  icon: LucideIcon;
  /** Where it sits in the architecture (the views use it for the request-path rules). */
  place: AgentPlace;
}

const ICON: Readonly<Record<RosterId, LucideIcon>> = {
  tony: Bot,
  prompter: Brain,
  coder: Code2,
  designer: Palette,
  director: Clapperboard,
  librarian: Library,
  finance: Landmark,
  booking: CalendarCheck,
  bizops: Briefcase,
  trading: LineChart,
  observer: Eye,
  security: ShieldCheck,
  garbage: Trash2,
};

const PLACE: Readonly<Record<RosterId, AgentPlace>> = {
  tony: "foreground",
  prompter: "specialist",
  coder: "specialist",
  designer: "specialist",
  director: "specialist",
  librarian: "background",
  finance: "specialist",
  booking: "business",
  bizops: "business",
  trading: "isolated",
  observer: "auditor",
  security: "auditor",
  garbage: "auditor",
};

/** Each agent's shipped colour: the defaults of the `--agent-color-<id>` tokens in styles/index.css
 * (a test keeps the two in step). Near its bus hue, but no two agents share one. */
export const AGENT_COLOR_DEFAULT: Readonly<Record<RosterId, string>> = {
  tony: "#22d3ee",
  prompter: "#fbbf24",
  coder: "#f59e0b",
  designer: "#fb923c",
  director: "#e879f9",
  librarian: "#34d399",
  finance: "#a78bfa",
  booking: "#60a5fa",
  bizops: "#818cf8",
  trading: "#84cc16",
  observer: "#fda4af",
  security: "#f43f5e",
  garbage: "#fb7185",
};

const agentVar = (id: RosterId) => `var(--agent-color-${id}, ${AGENT_COLOR_DEFAULT[id]})`;

export const AGENT_LOOK: Readonly<Record<RosterId, AgentLook>> = Object.fromEntries(
  ROSTER.map((id) => {
    const color = agentVar(id);
    const tint = (alpha: number) => `color-mix(in srgb, ${color} ${Math.round(Math.min(1, Math.max(0, alpha)) * 1000) / 10}%, transparent)`;
    return [id, { color, tint, icon: ICON[id], place: PLACE[id] }];
  }),
) as Record<RosterId, AgentLook>;

/** An introspect role ("general", "bizops_acting", …) → its roster id (null: not on the map). */
export function rosterOfRole(role: string): RosterId | null {
  const r = role.trim().toLowerCase();
  if (isRemoved(r)) return null;
  if (r === "general" || r === "tony") return "tony";
  if (r === "bizops" || r.startsWith("bizops_")) return "bizops";
  return (ROSTER as readonly string[]).includes(r) ? (r as RosterId) : null;
}

/** The voice roster key for an agent (providers.json `agentVoices`: Tony is "general"). */
export const voiceKey = (id: RosterId): string => (id === "tony" ? "general" : id);
