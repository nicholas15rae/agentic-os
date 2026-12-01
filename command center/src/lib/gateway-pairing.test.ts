import { afterEach, describe, expect, it, vi } from "vitest";
import { gateway, GatewayError, PAIR_PHONE_MESSAGE } from "./gateway";
import { useSettings } from "@/stores/settings";

describe("gateway() before the phone is paired", () => {
  const url0 = useSettings.getState().gatewayUrl;
  afterEach(() => {
    useSettings.getState().set({ gatewayUrl: url0 });
    vi.unstubAllGlobals();
  });

  it("no gateway address: says Pair this phone and never fetches a relative path", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    useSettings.getState().set({ gatewayUrl: "  " });
    const err = await gateway("/api/status").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GatewayError);
    expect((err as Error).message).toBe(PAIR_PHONE_MESSAGE);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a paired address is used as before", async () => {
    const fetch = vi.fn(async (_url: string) => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    useSettings.getState().set({ gatewayUrl: "https://10.0.0.5:8443/" });
    await expect(gateway("/api/status")).resolves.toEqual({ ok: true });
    expect(fetch.mock.calls[0][0]).toBe("https://10.0.0.5:8443/api/status");
  });

  it("a refusal carries the network lock's code (only TOKEN_REVOKED means unpaired)", async () => {
    useSettings.getState().set({ gatewayUrl: "https://10.0.0.5:8443" });
    for (const [status, code] of [[401, "TOKEN_REVOKED"], [401, "TOKEN_MISSING"], [503, "GATEWAY_BUSY"]] as const) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: "x", code }), { status })));
      const err = (await gateway("/api/devices/me").catch((e: unknown) => e)) as GatewayError;
      expect([err.status, err.code]).toEqual([status, code]);
    }
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not json", { status: 401 })));
    const err = (await gateway("/api/devices/me").catch((e: unknown) => e)) as GatewayError;
    expect([err.status, err.code]).toEqual([401, undefined]);
  });
});
