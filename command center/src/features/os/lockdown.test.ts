import { beforeEach, describe, expect, it, vi } from "vitest";

// Mobile pass unit 0: the kill switch's press path. Desktop → Rust security_lockdown_engage;
// phone (Android app) and browsers → the gateway's /api/os/lockdown, which asks the PC.
const h = vi.hoisted(() => ({
  tauri: true,
  android: false,
  gateway: vi.fn(),
  lockdownEngage: vi.fn(),
  load: vi.fn(async () => undefined),
  setState: vi.fn(),
}));

vi.mock("@/lib/platform", () => ({ isTauri: () => h.tauri }));
vi.mock("@/lib/platform-detect", () => ({ isAndroidApp: () => h.android }));
vi.mock("@/lib/gateway", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/gateway")>()), gateway: h.gateway }));
vi.mock("@/features/security/api", () => ({ securityApi: { lockdownEngage: h.lockdownEngage } }));
vi.mock("./os-store", () => ({ useOs: { getState: () => ({ load: h.load }), setState: h.setState } }));

import { GatewayError } from "@/lib/gateway";
import { engageLockdown, killSwitchActsOnPc, killSwitchPress, lockdownFailureMessage, LOCKDOWN_ROUTE, PC_APPLYING, PC_NO_ANSWER, PC_OFF_ONLY, PC_UNREACHABLE, shownKillState } from "./lockdown";

const cfg = (killSwitch: boolean) => ({ privacy: { killSwitch } }) as never;

beforeEach(() => {
  for (const f of [h.gateway, h.lockdownEngage, h.load, h.setState]) f.mockReset();
  h.load.mockResolvedValue(undefined);
  h.tauri = true;
  h.android = false;
});

describe("where the kill switch acts", () => {
  it("the desktop app acts on its own Rust; the Android app and browsers act on the PC", () => {
    expect(killSwitchActsOnPc()).toBe(false);
    h.android = true;
    expect(killSwitchActsOnPc()).toBe(true);
    h.android = false;
    h.tauri = false;
    expect(killSwitchActsOnPc()).toBe(true);
  });
});

describe("engageLockdown", () => {
  it("desktop: calls the Rust command (never the gateway) and takes its config", async () => {
    h.lockdownEngage.mockResolvedValue(cfg(true));
    expect(await engageLockdown("front-page 3-click")).toEqual({ engaged: true });
    expect(h.lockdownEngage).toHaveBeenCalledWith("front-page 3-click");
    expect(h.setState).toHaveBeenCalledWith({ cfg: cfg(true) });
    expect(h.gateway).not.toHaveBeenCalled();
  });

  it("desktop: a Rust refusal comes back as a message, never a throw", async () => {
    h.lockdownEngage.mockRejectedValue(new Error("os.json is read-only"));
    expect(await engageLockdown("x")).toEqual({ engaged: false, pending: false, message: "os.json is read-only" });
  });

  it("phone: calls the gateway route (never the phone's own Rust), engage only, then re-reads the PC", async () => {
    h.android = true;
    h.gateway.mockResolvedValue({ engaged: true, killSwitch: true });
    expect(await engageLockdown("phone top bar 3-click")).toEqual({ engaged: true });
    expect(h.lockdownEngage).not.toHaveBeenCalled();
    expect(h.gateway).toHaveBeenCalledTimes(1);
    const [path, init] = h.gateway.mock.calls[0];
    expect(path).toBe(LOCKDOWN_ROUTE);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ engage: true, source: "phone top bar 3-click" });
    expect(init.timeoutMs).toBeGreaterThan(12_000); // longer than the gateway's own wait for the PC
    expect(h.load).toHaveBeenCalled(); // the PC's real state, not an optimistic one
    expect(h.setState).not.toHaveBeenCalled();
  });

  it("phone: an unreachable PC says so, and the state is still re-read", async () => {
    h.android = true;
    h.gateway.mockRejectedValue(new GatewayError("503 Service Unavailable", 503, "http"));
    expect(await engageLockdown("x")).toEqual({ engaged: false, pending: false, message: PC_UNREACHABLE });
    expect(h.load).toHaveBeenCalled();
  });

  it("phone: a PC that claimed it but hasn't answered yet reads as on its way", async () => {
    h.android = true;
    h.gateway.mockResolvedValue({ engaged: false, pending: true });
    expect(await engageLockdown("x")).toEqual({ engaged: false, pending: true, message: PC_APPLYING });
  });
});

describe("lockdownFailureMessage", () => {
  it("maps the gateway's answers to plain lines that never claim a lockdown", () => {
    expect(lockdownFailureMessage(new GatewayError("403 Forbidden", 403))).toBe(PC_OFF_ONLY);
    expect(lockdownFailureMessage(new GatewayError("503", 503))).toBe(PC_UNREACHABLE);
    expect(lockdownFailureMessage(new GatewayError("504", 504))).toBe(PC_NO_ANSWER);
    expect(lockdownFailureMessage(new GatewayError("The gateway isn't answering", undefined, "network"))).toBe(PC_UNREACHABLE);
    expect(lockdownFailureMessage(new GatewayError("timed out", undefined, "timeout"))).toBe(PC_UNREACHABLE);
    for (const s of [401, 404, 502]) expect(lockdownFailureMessage(new GatewayError(String(s), s))).toMatch(/NOT on|Check the PC/);
    expect(lockdownFailureMessage(new Error("boom"))).toBe("boom. The lockdown is NOT on.");
    // Pairing never expires: a plain 401 never says "pair again"; only TOKEN_REVOKED does.
    expect(lockdownFailureMessage(new GatewayError("401", 401))).not.toMatch(/Pair/);
    expect(lockdownFailureMessage(Object.assign(new GatewayError("401", 401), { code: "TOKEN_REVOKED" }))).toMatch(/unpaired on the desktop/);
  });
});

describe("killSwitchPress", () => {
  const base = { on: false as boolean | null, pressed: 0, busy: false, actsOnPc: true };
  it("arms, confirms, then engages on the third press", () => {
    expect(killSwitchPress(base)).toEqual({ kind: "arm", pressed: 1 });
    expect(killSwitchPress({ ...base, pressed: 1 })).toEqual({ kind: "arm", pressed: 2 });
    expect(killSwitchPress({ ...base, pressed: 2 })).toEqual({ kind: "engage" });
  });
  it("an unknown PC state can still be engaged (the safe direction)", () => {
    expect(killSwitchPress({ ...base, on: null, pressed: 2 })).toEqual({ kind: "engage" });
  });
  it("turning it off: refused on the phone, the PIN path on the desktop", () => {
    expect(killSwitchPress({ ...base, on: true })).toEqual({ kind: "refuse-off" });
    expect(killSwitchPress({ ...base, on: true, actsOnPc: false })).toEqual({ kind: "disengage" });
  });
  it("ignores presses while a request is in flight", () => {
    expect(killSwitchPress({ ...base, pressed: 2, busy: true })).toEqual({ kind: "busy" });
  });
});

describe("shownKillState", () => {
  const s = { cfgOn: true as boolean | null, actsOnPc: true, readFailed: false, gatewayDown: false };
  it("the phone shows the PC's state only while it is current", () => {
    expect(shownKillState(s)).toBe(true);
    expect(shownKillState({ ...s, cfgOn: false })).toBe(false);
    // A stale read is unknown, never a leftover "Lockdown" (or a leftover "off").
    expect(shownKillState({ ...s, readFailed: true })).toBeNull();
    expect(shownKillState({ ...s, gatewayDown: true })).toBeNull();
    expect(shownKillState({ ...s, cfgOn: false, gatewayDown: true })).toBeNull();
    expect(shownKillState({ ...s, cfgOn: null })).toBeNull();
  });
  it("the desktop shows its own state whatever the gateway does", () => {
    expect(shownKillState({ ...s, actsOnPc: false, gatewayDown: true, readFailed: true })).toBe(true);
    expect(shownKillState({ ...s, actsOnPc: false, cfgOn: null })).toBeNull();
  });
});
