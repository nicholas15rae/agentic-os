import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OsConfig } from "@/lib/platform";
import { useOs } from "@/features/os/os-store";
import { frozenAgentsOf, setAgentFrozen, tradingStateOf } from "./use-agent-status";

/** The detail panel's on / off switch reuses the switchboard freeze (os_config_update via the os store). */
describe("setAgentFrozen", () => {
  const patch = vi.fn();
  beforeEach(() => {
    patch.mockReset();
    patch.mockImplementation(async (p: { switchboard: OsConfig["switchboard"] }) => {
      const cfg = { ...useOs.getState().cfg, switchboard: p.switchboard } as OsConfig;
      useOs.setState({ cfg });
      return cfg;
    });
    useOs.setState({ cfg: { switchboard: { version: 1, frozenAgents: ["booking"], frozenTools: ["shotcut"] } } as unknown as OsConfig, patch, load: async () => undefined });
  });

  it("freezes and thaws through the same switchboard patch Settings sends", async () => {
    expect(await setAgentFrozen("coder", true)).toBe(true);
    expect(patch).toHaveBeenLastCalledWith({ switchboard: { version: 1, frozenAgents: ["booking", "coder"], frozenTools: ["shotcut"] } });
    expect(await setAgentFrozen("booking", false)).toBe(false);
    expect(patch).toHaveBeenLastCalledWith({ switchboard: { version: 1, frozenAgents: ["coder"], frozenTools: ["shotcut"] } });
  });

  it("does nothing when already in that state", async () => {
    expect(await setAgentFrozen("booking", true)).toBe(true);
    expect(patch).not.toHaveBeenCalled();
  });

  it("refuses agents that aren't on the switchboard", async () => {
    await expect(setAgentFrozen("tony", true)).rejects.toThrow(/switchboard/);
    await expect(setAgentFrozen("trading", true)).rejects.toThrow(/switchboard/);
    expect(patch).not.toHaveBeenCalled();
  });

  it("says so when the os store can't write (browser / phone)", async () => {
    patch.mockResolvedValue(null);
    await expect(setAgentFrozen("coder", true)).rejects.toThrow(/desktop/);
  });
});

describe("helpers", () => {
  it("no config yet = Rust's default frozen set in the app; unknown (none) in a browser", () => {
    expect(frozenAgentsOf(null, true)).toEqual(["booking", "librarian"]);
    expect(frozenAgentsOf(null, false)).toEqual([]);
    expect(frozenAgentsOf(undefined)).toEqual([]); // vitest is not the Tauri app
    expect(frozenAgentsOf({ switchboard: { version: 1, frozenAgents: ["coder"], frozenTools: [] } }, false)).toEqual(["coder"]);
    expect(frozenAgentsOf({}, true)).toEqual([]);
  });

  it("trading state from the agent view", () => {
    expect(tradingStateOf(null)).toBeNull();
    expect(tradingStateOf({ enabled: true, runs: [{ status: "running" }] } as never)).toEqual({ enabled: true, running: true });
  });
});
