import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ gateway: vi.fn() }));
vi.mock("@/lib/gateway", () => ({ gateway: h.gateway, GatewayError: class extends Error {} }));

import { pendingIdsOf, syncSentHandoffs } from "./handoff-desktop";
import { useHandoffs } from "./handoff-listener";
import { HANDOFF_TTL_MS } from "./nav";

const NOW = Date.parse("2026-11-30T15:00:00-05:00");
const item = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  lat: 43.6426,
  lng: -79.3871,
  label: `Place ${id}`,
  mode: "navigate",
  status: "pending",
  createdMs: NOW - 60_000,
  expiresMs: NOW - 60_000 + HANDOFF_TTL_MS,
  from: "desktop",
  ...over,
});

beforeEach(() => {
  useHandoffs.getState().reset();
  h.gateway.mockReset();
});

describe("pendingIdsOf", () => {
  it("only trusts a list the gateway sent with the kill switch off", () => {
    expect(pendingIdsOf({ items: [item("a")], killSwitch: false })).toEqual(new Set(["a"]));
    expect(pendingIdsOf({ items: [item("a")], killSwitch: true })).toBeNull();
    expect(pendingIdsOf({ items: [item("a")] })).toBeNull();
    expect(pendingIdsOf([item("a")])).toBeNull();
    expect(pendingIdsOf(null)).toBeNull();
  });
});

describe("syncSentHandoffs (desktop: waiting on the phone)", () => {
  it("lists what is pending, newest first, through receiveList", async () => {
    h.gateway.mockResolvedValueOnce({ items: [item("a"), item("b", { createdMs: NOW - 10_000 })], killSwitch: false });
    const out = await syncSentHandoffs(NOW);
    expect(h.gateway).toHaveBeenCalledWith("/api/maps/handoff?status=pending", expect.objectContaining({ timeoutMs: 8000 }));
    expect(out.map((i) => i.id)).toEqual(["b", "a"]);
  });

  it("drops one the phone opened or dismissed (no longer pending on the gateway)", async () => {
    h.gateway.mockResolvedValueOnce({ items: [item("a"), item("b")], killSwitch: false });
    await syncSentHandoffs(NOW);
    h.gateway.mockResolvedValueOnce({ items: [item("b")], killSwitch: false });
    expect((await syncSentHandoffs(NOW)).map((i) => i.id)).toEqual(["b"]);
  });

  it("keeps the list as it was when the gateway is down or the kill switch is on", async () => {
    h.gateway.mockResolvedValueOnce({ items: [item("a")], killSwitch: false });
    await syncSentHandoffs(NOW);
    h.gateway.mockRejectedValueOnce(new Error("offline"));
    expect((await syncSentHandoffs(NOW)).map((i) => i.id)).toEqual(["a"]);
    h.gateway.mockResolvedValueOnce({ items: [], killSwitch: true });
    expect((await syncSentHandoffs(NOW)).map((i) => i.id)).toEqual(["a"]);
  });

  it("forgets expired ones", async () => {
    h.gateway.mockResolvedValueOnce({ items: [item("a")], killSwitch: false });
    await syncSentHandoffs(NOW);
    h.gateway.mockRejectedValueOnce(new Error("offline"));
    expect(await syncSentHandoffs(NOW + HANDOFF_TTL_MS)).toEqual([]);
  });
});
