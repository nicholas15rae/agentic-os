import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkTokens, checkTokensOnce, useTokenKeeper, type KeeperDeps } from "./token-keeper";
import { connectionView, UNKNOWN_HEALTH } from "./health";

function deps(over: Partial<KeeperDeps> = {}): KeeperDeps & { tokenNow: () => string } {
  let token = "tok";
  const d: KeeperDeps = {
    android: () => true,
    overLock: () => false,
    url: () => "https://100.84.0.1:8443",
    token: () => token,
    setToken: (t) => {
      token = t;
    },
    readStored: async () => "stored-tok",
    probe: async () => 200,
    ensureLockscreen: vi.fn(async () => undefined),
    ...over,
  };
  return Object.assign(d, { tokenNow: () => token });
}

describe("token keeper (remote readiness)", () => {
  beforeEach(() => useTokenKeeper.setState({ rejected: false, checkedAt: null }));

  it("a good answer keeps things quiet and mints a missing lock-screen token", async () => {
    const d = deps();
    expect(await checkTokens(d, 1)).toBe("ok");
    expect(useTokenKeeper.getState()).toEqual({ rejected: false, checkedAt: 1 });
    expect(d.ensureLockscreen).toHaveBeenCalledOnce();
  });

  it("reloads the stored token when the app has none in memory", async () => {
    const d = deps({ token: () => "" });
    let set = "";
    d.setToken = (t) => (set = t);
    await checkTokens(d);
    expect(set).toBe("stored-tok");
  });

  it("only TOKEN_REVOKED (the desktop's Unpair this phone) says Pair this phone", async () => {
    expect(await checkTokens(deps({ probe: async () => ({ status: 401, code: "TOKEN_REVOKED" }) }), 5)).toBe("rejected");
    expect(useTokenKeeper.getState().rejected).toBe(true);
    // No answer, a restarting or older gateway: nothing changes, nothing is minted.
    for (const status of [null, 502, 503, 404, { status: 503, code: "GATEWAY_BUSY" }]) {
      const d = deps({ probe: async () => status });
      expect(await checkTokens(d)).toBe("offline");
      expect(useTokenKeeper.getState().rejected).toBe(true);
      expect(d.ensureLockscreen).not.toHaveBeenCalled();
    }
    const thrown = deps({ probe: async () => Promise.reject(new Error("boom")) });
    expect(await checkTokens(thrown)).toBe("offline");
    // The next good answer clears it.
    expect(await checkTokens(deps())).toBe("ok");
    expect(useTokenKeeper.getState().rejected).toBe(false);
  });

  it("a transient 401 (gateway booting, token not read yet, wifi to mobile data) never unpairs", async () => {
    for (const answer of [401, { status: 401 }, { status: 401, code: "TOKEN_MISSING" }, { status: 401, code: "TOKEN_UNKNOWN" }, { status: 403 }]) {
      const d = deps({ probe: async () => answer, token: () => "tok", readStored: async () => "tok" });
      expect(await checkTokens(d)).toBe("offline");
      expect(useTokenKeeper.getState().rejected).toBe(false);
    }
  });

  it("a 401 because the token wasn't read yet reloads the stored one, silently", async () => {
    const d = deps({ probe: async () => ({ status: 401, code: "TOKEN_MISSING" }), readStored: async () => "stored-tok" });
    expect(await checkTokens(d)).toBe("offline");
    expect(d.tokenNow()).toBe("stored-tok");
    expect(useTokenKeeper.getState().rejected).toBe(false);
  });

  it("24 h+ of checks with the gateway restarting and the phone switching networks: still paired", async () => {
    // Every 5 min for 26 h: mostly fine, with boot 503s, no-answer windows and codeless 401s.
    const answers: (number | null | { status: number; code?: string })[] = [200, null, { status: 503, code: "GATEWAY_BUSY" }, { status: 401, code: "TOKEN_MISSING" }, 200, null, 401];
    for (let i = 0; i < (26 * 60) / 5; i++) {
      const a = answers[i % answers.length];
      await checkTokens(deps({ probe: async () => a }), i * 300_000);
      expect(useTokenKeeper.getState().rejected).toBe(false);
    }
  });

  it("skips off Android, over the lock screen and before pairing", async () => {
    const probe = vi.fn(async () => 401);
    expect(await checkTokens(deps({ android: () => false, probe }))).toBe("skipped");
    expect(await checkTokens(deps({ overLock: () => true, probe }))).toBe("skipped");
    expect(await checkTokens(deps({ url: () => " ", probe }))).toBe("skipped");
    expect(await checkTokens(deps({ token: () => "", readStored: async () => null, probe }))).toBe("skipped");
    expect(probe).not.toHaveBeenCalled();
    expect(useTokenKeeper.getState().rejected).toBe(false);
  });

  it("a lock-screen mint that fails never fails the check", async () => {
    expect(await checkTokens(deps({ ensureLockscreen: async () => Promise.reject(new Error("away")) }))).toBe("ok");
  });

  it("runs one check at a time", async () => {
    let release!: () => void;
    const probe = vi.fn(() => new Promise<number>((r) => (release = () => r(200))));
    const d = deps({ probe });
    const a = checkTokensOnce(d);
    const b = checkTokensOnce(d);
    release();
    expect(await a).toBe("ok");
    expect(await b).toBe("ok");
    expect(probe).toHaveBeenCalledOnce();
  });

  it("the pill shows Pair this phone for a rejected token, calmly otherwise", () => {
    const h = { ...UNKNOWN_HEALTH, state: "online" as const, latencyMs: 40 };
    expect(connectionView(h, { hasCachedData: false, browserOnline: true, tokenRejected: true }).label).toBe("Pair this phone");
    expect(connectionView(h, { hasCachedData: false, browserOnline: true }).label).toBe("Online");
  });
});
