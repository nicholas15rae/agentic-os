import { describe, expect, it } from "vitest";
import { agentStatusText } from "./TradingAgentStatusCard";

describe("agentStatusText", () => {
  it("never promises a next run for the retired agent (12-01: it read 'ON · next run Tue 12:00')", () => {
    const t = agentStatusText({ retired: "retired as a trader", enabled: true, nextSlot: "Tue 12:00", blocked: null });
    expect(t).not.toMatch(/next run|ON/);
    expect(t).toContain("Engine R");
  });

  it("keeps the old ON / next run text for a bridge that predates Engine R", () => {
    expect(agentStatusText({ enabled: true, nextSlot: "Tue 12:00", blocked: null })).toBe("ON · next run Tue 12:00");
    expect(agentStatusText({ enabled: false, nextSlot: null, blocked: "x" })).toBe("OFF · blocked: x");
  });
});
