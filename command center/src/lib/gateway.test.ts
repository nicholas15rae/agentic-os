import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gateway, GatewayError, gatewayErrorKind, isOfflineError, NETWORK_MESSAGE, PAIR_PHONE_MESSAGE, TIMEOUT_MESSAGE } from "./gateway";
import { useSettings } from "@/stores/settings";
import { useHealth } from "@/features/lifecycle/health-store";
import { UNKNOWN_HEALTH } from "@/features/lifecycle/health";

const fail = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as GatewayError);

describe("GatewayError kinds", () => {
  const url0 = useSettings.getState().gatewayUrl;
  beforeEach(() => {
    useSettings.getState().set({ gatewayUrl: "https://10.0.0.5:8443" });
    useHealth.setState({ health: UNKNOWN_HEALTH, webview: null });
  });
  afterEach(() => {
    useSettings.getState().set({ gatewayUrl: url0 });
    vi.unstubAllGlobals();
  });

  it("no answer at all is a network error (calm)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const e = await fail(gateway("/api/status"));
    expect(e).toBeInstanceOf(GatewayError);
    expect(e!.kind).toBe("network");
    expect(e!.message).toBe(NETWORK_MESSAGE);
    expect(isOfflineError(e)).toBe(true);
  });

  it("an abort is a timeout (calm)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    const e = await fail(gateway("/api/status"));
    expect(e!.kind).toBe("timeout");
    expect(e!.message).toBe(TIMEOUT_MESSAGE);
    expect(isOfflineError(e)).toBe(true);
  });

  it("a network failure while the heartbeat says the gateway is up is a block (explicit)", async () => {
    useHealth.setState({ health: { ...UNKNOWN_HEALTH, state: "online", latencyMs: 9, checkedAt: 1 } });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const e = await fail(gateway("/api/status"));
    expect(e!.kind).toBe("blocked");
    expect(isOfflineError(e)).toBe(false);
  });

  it("401 and 403 stay explicit http errors with their status", async () => {
    for (const status of [401, 403, 500]) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status, statusText: "X" })));
      const e = await fail(gateway("/api/status"));
      expect(e!.kind).toBe("http");
      expect(e!.status).toBe(status);
      expect(isOfflineError(e)).toBe(false);
    }
  });

  it("423 stays a security error (explicit, status 423), never a calm offline one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: { code: "HARD_LOCKED", message: "Locked down" } }), { status: 423 })));
    const e = await fail(gateway("/api/finance/x"));
    expect(e!.status).toBe(423);
    expect(e!.kind).toBe("http");
    expect(e!.message).toBe("Locked down");
    expect(isOfflineError(e)).toBe(false);
  });

  it("an unpaired phone is its own explicit kind", async () => {
    useSettings.getState().set({ gatewayUrl: "" });
    const e = await fail(gateway("/api/status"));
    expect(e!.kind).toBe("unpaired");
    expect(isOfflineError(e)).toBe(false);
  });

  it("gatewayErrorKind reads strings that views keep (and errors built elsewhere)", () => {
    expect(gatewayErrorKind(null)).toBeNull();
    expect(gatewayErrorKind("")).toBeNull();
    expect(gatewayErrorKind(NETWORK_MESSAGE)).toBe("network");
    expect(gatewayErrorKind(`Error: ${TIMEOUT_MESSAGE}`)).toBe("timeout");
    expect(gatewayErrorKind("TypeError: Load failed")).toBe("network");
    expect(gatewayErrorKind("Gateway blocked for this window (origin x isn't allowed)")).toBe("blocked");
    expect(gatewayErrorKind(PAIR_PHONE_MESSAGE)).toBe("unpaired");
    expect(gatewayErrorKind("401 Unauthorized")).toBe("http");
    expect(gatewayErrorKind("Locked")).toBe("http");
    expect(new GatewayError(NETWORK_MESSAGE).kind).toBe("network");
    expect(new GatewayError(NETWORK_MESSAGE, 423).kind).toBe("http");
    expect(new GatewayError("Locked", 423).kind).toBe("http");
  });
});
