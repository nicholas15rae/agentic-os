import { describe, expect, it } from "vitest";
import { heuristicPlan } from "@/features/orchestrator/plan";
import { DROPLET_RESTART_WIRED, parseDropletAction, runDropletRestart } from "./droplet-actions";

describe("droplet action tiers", () => {
  it("a service restart on the droplet is the confirm tier", () => {
    expect(parseDropletAction("restart n8n on the droplet")).toEqual({ kind: "restart", service: "n8n" });
    expect(parseDropletAction("can you bounce the docker containers on the droplet")).toEqual({ kind: "restart", service: "docker" });
    expect(parseDropletAction("restart netbird on the digital ocean box")).toEqual({ kind: "restart", service: "netbird" });
  });

  it("status questions and local services are not droplet actions", () => {
    expect(parseDropletAction("is the droplet up?")).toBeNull();
    expect(parseDropletAction("restart n8n")).toBeNull();
    expect(parseDropletAction("restart the droplet's model")).toBeNull();
  });

  it("destructive or lock-out-prone actions are never offered, even mixed with a restart", () => {
    for (const s of ["wipe the droplet", "resize the droplet", "open port 22 in the droplet firewall", "delete the droplet volume", "reboot the droplet", "restart docker on the droplet and delete the volumes", "disable password login on the droplet ssh"]) {
      expect(parseDropletAction(s)?.kind, s).toBe("never");
    }
  });

  it("not wired: an approved restart runs nothing and says so", async () => {
    expect(DROPLET_RESTART_WIRED).toBe(false);
    const r = await runDropletRestart("n8n");
    expect(r.text).toMatch(/^Nothing was restarted\./);
    expect(r.meta).toBe("droplet · restart not wired");
  });
});

describe("heuristicPlan — droplet binding", () => {
  it("a restart is a mutating tool plan, so the confirmation card always shows first", () => {
    const p = heuristicPlan("Tony, restart n8n on the droplet", "general");
    expect(p.mutating).toBe(true);
    expect(p.target).toEqual({ kind: "tool", tool: "droplet.restart_service", args: { service: "n8n" } });
    expect(p.summary).toContain("not wired yet");
    expect(p.readBack).toMatch(/isn't wired up yet.*Proceed\?$/);
    expect(p.run).toBeTypeOf("function");
  });

  it("a destructive action is a plain reply, no card", async () => {
    const p = heuristicPlan("wipe the droplet", "general");
    expect(p.mutating).toBe(false);
    expect(p.target).toEqual({ kind: "agent" });
    const out = await p.run!();
    expect(out.text).toMatch(/^I won't do that one: wiping or rebuilding the droplet/);
  });
});
