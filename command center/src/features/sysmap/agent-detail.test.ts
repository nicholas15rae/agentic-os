import { describe, expect, it } from "vitest";
import type { Handoff } from "@/features/arbiter/api";
import { agentTimings, lastTask, liveNeighbours, servedBusinesses, touchesRemoved, voiceText } from "./agent-detail";

const h = (at: number, from: string, to: string, ms: number | null = null, kind: Handoff["kind"] = "handoff", label = `${from}>${to}`): Handoff => ({ at, from, to, kind, ms, label });

describe("agent detail rows (Section 18.2)", () => {
  it("last task: the newest non-memory hand-off either way", () => {
    const feed = [h(30, "coder", "librarian", 5, "memory_write"), h(20, "tony", "coder", 40), h(10, "coder", "tony", 90)];
    expect(lastTask(feed, "coder")?.at).toBe(20);
    expect(lastTask(feed, "designer")).toBeNull();
  });

  it("timings: last / median / slowest from measured hand-offs only", () => {
    const feed = [h(1, "tony", "coder", 100), h(3, "coder", "tony", 300), h(2, "tony", "coder", null), h(4, "tony", "coder", 200), h(5, "coder", "x", 9, "memory_read")];
    expect(agentTimings(feed, "coder")).toEqual({ recent: [200, 300, 100], last: 200, p50: 200, max: 300 });
    expect(agentTimings([], "coder")).toEqual({ recent: [], last: null, p50: null, max: null });
  });

  it("hand-offs to or from the removed Ops role never count as a task or a timing", () => {
    const feed = [h(50, "ops", "booking", 999), h(40, "booking", "Ops", 888), h(10, "tony", "booking", 70)];
    expect(lastTask(feed, "booking")?.at).toBe(10);
    expect(agentTimings(feed, "booking")).toEqual({ recent: [70], last: 70, p50: 70, max: 70 });
    expect(touchesRemoved(feed[0])).toBe(true);
    expect(touchesRemoved(feed[2])).toBe(false);
  });

  it("voice line", () => {
    const row = { engine: "kokoro" as const, voice: "af_heart", autoSpeak: true };
    expect(voiceText(row, { isTony: false, loaded: true })).toBe("Kokoro · af_heart · speaks its reports");
    expect(voiceText(row, { isTony: false, allTony: true, loaded: true })).toMatch(/All Tony/);
    expect(voiceText({ ...row, ownVoice: false }, { isTony: false, loaded: true })).toMatch(/own voice off/);
    expect(voiceText(undefined, { isTony: false, loaded: true })).toMatch(/Tony's voice/);
    expect(voiceText({ engine: "elevenlabs", autoSpeak: false }, { isTony: true, loaded: true })).toBe("ElevenLabs");
    expect(voiceText(row, { isTony: false, loaded: false })).toBe("—");
  });

  it("Biz Ops serves every live business, Acting included; archived and Ops dropped", () => {
    const list = [
      { businessId: "trades_contracting", displayName: "Contracting", status: "active" },
      { businessId: "supplements_ecom", displayName: "BF Supplements", status: "active" },
      { businessId: "acting", displayName: "Acting", status: "active" },
      { businessId: "old", displayName: "Old", status: "archived" },
      { businessId: "ops", displayName: "Ops", status: "active" },
    ];
    expect(servedBusinesses(list)).toEqual(["Contracting", "BF Supplements", "Acting"]);
    expect(liveNeighbours(["tony", "ops", "finance"])).toEqual(["tony", "finance"]);
  });
});
