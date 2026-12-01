import { describe, expect, it } from "vitest";
import { BACKOFF_CAP_MS, backoffMs, connectionQuietOnPhone, connectionView, foldProbe, healthView, RESET_AFTER, SLOW_MS, UNKNOWN_HEALTH, type HealthSnapshot } from "./health";

describe("calm connection view (no red, ever)", () => {
  const on = { hasCachedData: true, browserOnline: true };
  const cases: [string, Partial<HealthSnapshot>, Partial<typeof on>, string, string][] = [
    ["never probed", {}, {}, "checking", "Checking"],
    ["a good probe", { state: "online", latencyMs: 12 }, {}, "online", "Online"],
    ["slow", { state: "slow", latencyMs: 1900 }, {}, "slow", "Slow"],
    ["one failure", { state: "offline", consecutiveFailures: 1 }, {}, "reconnecting", "Reconnecting"],
    ["one timeout", { state: "timed_out", consecutiveFailures: 1 }, {}, "reconnecting", "Reconnecting"],
    ["two failures with data on screen", { state: "offline", consecutiveFailures: 2, needsReset: true }, {}, "cache", "Local cache"],
    ["five failures with data", { state: "timed_out", consecutiveFailures: 5 }, {}, "cache", "Local cache"],
    ["two failures, nothing on screen", { state: "offline", consecutiveFailures: 2 }, { hasCachedData: false }, "reconnecting", "Reconnecting"],
    ["browser offline with data, even if the last probe was fine", { state: "online", latencyMs: 9 }, { browserOnline: false }, "cache", "Local cache"],
    ["browser offline, no data", { state: "online" }, { browserOnline: false, hasCachedData: false }, "reconnecting", "Reconnecting"],
    ["a desktop reconnect in progress", { state: "online", reconnecting: true }, {}, "reconnecting", "Reconnecting"],
  ];
  it.each(cases)("%s", (_name, h, o, kind, label) => {
    const v = connectionView({ ...UNKNOWN_HEALTH, ...h }, { ...on, ...o });
    expect(v.kind).toBe(kind);
    expect(v.label).toBe(label);
    expect(v.dot).not.toMatch(/alert|red/);
    expect(v.tone).not.toBe("bad");
    expect(v.down).toBe(kind === "cache" || kind === "reconnecting");
  });

  it("an unpaired phone shows a calm Pair this phone, whatever the probe or network says", () => {
    for (const h of [{}, { state: "offline", consecutiveFailures: 5 }, { state: "online", latencyMs: 9 }] as Partial<HealthSnapshot>[]) {
      for (const browserOnline of [true, false]) {
        const v = connectionView({ ...UNKNOWN_HEALTH, ...h }, { ...on, browserOnline, needsPairing: true });
        expect(v.kind).toBe("pairing");
        expect(v.label).toBe("Pair this phone");
        expect(v.down).toBe(false);
        expect(v.tone).toBe("idle");
        expect(v.dot).not.toMatch(/alert|red|amber/);
      }
    }
  });

  it("a window blocked by CORS while the gateway is up says so, in amber", () => {
    const v = connectionView({ ...UNKNOWN_HEALTH, state: "online", latencyMs: 9 }, { ...on, webview: { ok: false, at: 1, origin: "http://x" } });
    expect(v.kind).toBe("blocked");
    expect(v.dot).toBe("bg-amber");
    expect(v.down).toBe(false);
  });
});

describe("probe backoff", () => {
  it("normal cadence with no failures; 5, 10, 20, 40 s then capped at 60 s (no jitter at rand 0.5)", () => {
    expect(backoffMs(0, 10_000, 0.5)).toBe(10_000);
    expect([1, 2, 3, 4, 5, 6, 30].map((f) => backoffMs(f, 10_000, 0.5))).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
  });
  it("jitter stays within ±20 % and never passes the cap", () => {
    expect(backoffMs(1, 10_000, 0)).toBe(4_000);
    expect(backoffMs(1, 10_000, 1)).toBe(6_000);
    for (let i = 0; i <= 10; i++) expect(backoffMs(9, 10_000, i / 10)).toBeLessThanOrEqual(BACKOFF_CAP_MS);
  });
});

const snap = (p: Partial<HealthSnapshot>): HealthSnapshot => ({ ...UNKNOWN_HEALTH, ...p });

describe("heartbeat state mapping", () => {
  it("never probed → Checking, no alarm", () => {
    const v = healthView(UNKNOWN_HEALTH);
    expect(v.label).toBe("Checking…");
    expect(v.alarm).toBe(false);
  });

  it("online shows latency in ms; slow shows seconds", () => {
    expect(healthView(snap({ state: "online", latencyMs: 12 })).label).toBe("Online · 12 ms");
    expect(healthView(snap({ state: "slow", latencyMs: 1900 })).label).toBe("Slow · 1.9 s");
    expect(healthView(snap({ state: "online", latencyMs: 12 })).tone).toBe("ok");
  });

  it("timed out / offline are bad; the reset is offered only once needsReset is set", () => {
    expect(healthView(snap({ state: "timed_out", consecutiveFailures: 1 })).alarm).toBe(false);
    const v = healthView(snap({ state: "timed_out", consecutiveFailures: 2, needsReset: true }));
    expect(v.label).toBe("Timed out");
    expect(v.tone).toBe("bad");
    expect(v.alarm).toBe(true);
    expect(v.title).toContain("Reconnect");
    expect(healthView(snap({ state: "offline", needsReset: true })).label).toBe("Offline");
  });

  it("reconnecting overrides the state and drops the alarm", () => {
    const v = healthView(snap({ state: "offline", needsReset: true, reconnecting: true }));
    expect(v.label).toBe("Reconnecting…");
    expect(v.alarm).toBe(false);
  });

  it("foldProbe mirrors Rust: failures count up, success clears them", () => {
    let h = foldProbe(UNKNOWN_HEALTH, { ok: false, timeout: true, detail: "no answer" }, 1);
    expect(h.state).toBe("timed_out");
    expect(h.needsReset).toBe(false);
    for (let i = 1; i < RESET_AFTER; i++) h = foldProbe(h, { ok: false, timeout: false, detail: "unreachable" }, 2);
    expect(h.state).toBe("offline");
    expect(h.needsReset).toBe(true);
    h = foldProbe(h, { ok: true, latencyMs: SLOW_MS + 1 }, 3);
    expect(h.state).toBe("slow");
    expect(h.consecutiveFailures).toBe(0);
    expect(h.needsReset).toBe(false);
  });
});

describe("the heartbeat reflects what this window can reach", () => {
  const blocked = { ok: false, at: 1, origin: "http://localhost:1422", detail: "network error" };
  it("Rust online but this window's requests fail → Blocked here, naming the origin", () => {
    const v = healthView(snap({ state: "online", latencyMs: 9 }), blocked);
    expect(v.label).toBe("Blocked here");
    expect(v.tone).toBe("bad");
    expect(v.title).toContain("http://localhost:1422");
    expect(v.title).toContain("CORS");
  });
  it("a window that gets responses, or a gateway that is really down, keeps Rust's reading", () => {
    expect(healthView(snap({ state: "online", latencyMs: 9 }), { ...blocked, ok: true }).label).toBe("Online · 9 ms");
    expect(healthView(snap({ state: "online", latencyMs: 9 }), null).label).toBe("Online · 9 ms");
    expect(healthView(snap({ state: "offline" }), blocked).label).toBe("Offline");
    expect(healthView(snap({ state: "online", reconnecting: true }), blocked).label).toBe("Reconnecting…");
  });
});

describe("connectionQuietOnPhone (360 px top bar)", () => {
  it("steps aside only while the connection is fine; anything worth saying still shows", () => {
    expect(connectionQuietOnPhone("online")).toBe(true);
    expect(connectionQuietOnPhone("checking")).toBe(true);
    for (const k of ["slow", "reconnecting", "cache", "blocked", "pairing"] as const) expect(connectionQuietOnPhone(k)).toBe(false);
  });
});
