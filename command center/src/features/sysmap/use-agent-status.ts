import { useMemo } from "react";
import { useArbiter } from "@/features/arbiter/arbiter-store";
import { useOs } from "@/features/os/os-store";
import { isTauri } from "@/lib/platform";
import { DEFAULT_OS_SWITCHBOARD, osSwitchboard, toggleFrozen } from "@/features/os/switchboard";
import type { AgentView } from "@/features/trading/AgentPanel.contract";
import { agentStatuses, isFreezable, type AgentStatusView, type TradingState } from "./agent-status";
import type { RosterId } from "./model";

/** The master switchboard's frozen agents. No config loaded yet: in the desktop / phone app that
 * is Rust's default set (what the router assumes until os.json arrives); in a browser the os store
 * never loads os.json, so the frozen set is unknown and nothing is drawn frozen (rather than
 * always showing Booking frozen after Nic thawed it on the desktop). */
export function frozenAgentsOf(cfg: Parameters<typeof osSwitchboard>[0] | null | undefined, app: boolean = isTauri()): string[] {
  if (cfg) return osSwitchboard(cfg).frozenAgents;
  return app ? DEFAULT_OS_SWITCHBOARD.frozenAgents : [];
}

export const tradingStateOf = (v: Pick<AgentView, "enabled" | "runs"> | null | undefined): TradingState | null =>
  v ? { enabled: !!v.enabled, running: v.runs[0]?.status === "running" } : null;

/**
 * The live status of every roster agent (Section 18.1): the arbiter snapshot + the master
 * switchboard + the Trading Agent's own state, through the one pure `agentStatuses`. Every view
 * and the detail panel read this, so a status is identical everywhere.
 */
export function useAgentStatuses(trading?: Pick<AgentView, "enabled" | "runs"> | null): Record<RosterId, AgentStatusView> {
  const nodes = useArbiter((s) => s.snap?.nodes);
  const vaultOpen = useArbiter((s) => s.snap?.vaultOpen);
  const cfg = useOs((s) => s.cfg);
  const frozen = frozenAgentsOf(cfg);
  const frozenKey = frozen.join("|");
  const running = trading?.runs[0]?.status === "running";
  const enabled = trading?.enabled;
  return useMemo(
    () => agentStatuses({ nodes: nodes ?? [], frozenAgents: frozenKey ? frozenKey.split("|") : [], trading: trading ? { enabled: !!enabled, running } : null, vaultOpen }),
    // `trading` itself changes identity on every poll; its two fields are what matter.
    [nodes, frozenKey, !!trading, enabled, running, vaultOpen],
  );
}

/**
 * The agent on / off switch: the SAME action as Settings → Modes & Switchboard's agent pills
 * (`save({ switchboard: { ...sb, frozenAgents: toggleFrozen(...) } })` through `os_config_update`).
 * Desktop only (the os store refuses on the phone and in a browser). Resolves to the new frozen
 * state, or throws the os store's error.
 */
export async function setAgentFrozen(id: RosterId, frozen: boolean): Promise<boolean> {
  if (!isFreezable(id)) throw new Error("This agent isn't on the master switchboard");
  const os = useOs.getState();
  if (!os.cfg) await os.load();
  const cfg = useOs.getState().cfg;
  if (!cfg) throw new Error(useOs.getState().error ?? "The OS settings aren't loaded");
  const sb = osSwitchboard(cfg);
  if (sb.frozenAgents.includes(id) === frozen) return frozen;
  const next = await useOs.getState().patch({ switchboard: { ...sb, frozenAgents: toggleFrozen(sb.frozenAgents, id) } });
  if (!next) throw new Error("Switching agents needs the desktop app");
  return osSwitchboard(next).frozenAgents.includes(id);
}
