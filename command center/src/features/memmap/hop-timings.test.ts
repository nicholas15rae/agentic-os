import { describe, expect, it } from "vitest";
import type { TraceHop, TraceStep } from "@/lib/platform";
import { hopMsLabel, lastRoute } from "./hop-timings";
import { zoneOf } from "./trace-store";

const step = (traceId: string, seq: number, hop: TraceHop, ms: number, at: number, ok = true): TraceStep => ({ traceId, seq, hop, zone: zoneOf(hop), label: `${hop} step`, ok, ms, at });

describe("hop timings (Section 18.4)", () => {
  it("the newest trace becomes the route, hop by hop with its timings", () => {
    const steps = [
      step("old", 0, "router", 5, 1_000),
      step("t2", 0, "input", 0, 10_000),
      step("t2", 1, "router", 12, 10_012),
      step("t2", 2, "tool", 300, 10_320),
      step("t2", 3, "model", 1800, 12_200),
      step("t2", 4, "ui", 1, 12_201),
      step("t2", 5, "tts", 400, 12_650),
    ];
    const r = lastRoute(steps)!;
    expect(r.traceId).toBe("t2");
    expect(r.hops.map((h) => [h.hop, h.ms])).toEqual([
      ["input", 0],
      ["router", 12],
      ["tool", 300],
      ["model", 1800],
      ["tts", 400],
    ]);
    expect(r.hops.find((h) => h.slowest)?.hop).toBe("model");
    expect(r.ms).toBe(2650);
    expect(r.ok).toBe(true);
  });

  it("keeps a failed bookkeeping hop and marks the route failed", () => {
    const r = lastRoute([step("t", 0, "router", 10, 100), step("t", 1, "ui", 2, 120, false)])!;
    expect(r.hops.map((h) => h.hop)).toEqual(["router", "ui"]);
    expect(r.ok).toBe(false);
  });

  it("caps the strip to the newest hops", () => {
    const steps = Array.from({ length: 12 }, (_, i) => step("t", i, "tool", 10 + i, 1_000 + i * 20));
    const r = lastRoute(steps, 4)!;
    expect(r.hops).toHaveLength(4);
    expect(r.hops[3].ms).toBe(21);
  });

  it("no trace, no route; unmeasured hops get no label", () => {
    expect(lastRoute([])).toBeNull();
    expect(hopMsLabel(0)).toBeNull();
    expect(hopMsLabel(null)).toBeNull();
    expect(hopMsLabel(412)).toBe("412 ms");
    expect(hopMsLabel(1800)).toBe("1.8 s");
  });
});
