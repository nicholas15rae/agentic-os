import { create } from "zustand";

/**
 * Remote readiness (item 5): keep the phone's gateway tokens working while Nic is out, silently.
 *
 * Nothing the phone holds has a lifetime: the gateway token (per device or the shared one), the
 * lock-screen token and the companion pairing key all last until the desktop signs the device out
 * or rotates the token (device_registry.py, companion.rs). What can still go wrong away from home is
 * local: the Keystore read at launch gave up (no token in memory → every call 401s), or the
 * lock-screen token was never minted because the gateway was out of reach at that start. So on
 * resume, when the network comes back and every few minutes the keeper:
 *
 * 1. reloads the stored token if the app has none in memory;
 * 2. asks the gateway who it is (`GET /api/devices/me`): a 401 there means the PC really signed this
 *    phone out (or rotated the shared token), and only then the pill says "Pair this phone";
 *    no answer (NetBird down, mobile data gone) changes nothing and stays calm;
 * 3. mints the lock-screen token if there is none yet. A token the desktop signed out is never
 *    re-minted behind its back (it is still stored, so it isn't "missing").
 */

export const CHECK_EVERY_MS = 5 * 60_000;

export type TokenCheck = "ok" | "rejected" | "offline" | "skipped";

export interface KeeperDeps {
  android: () => boolean;
  /** A lock-screen quick launch is live: its narrow token can't (and shouldn't) check anything. */
  overLock: () => boolean;
  url: () => string;
  token: () => string;
  setToken: (t: string) => void;
  /** The Keystore copy (null: none / unreadable). */
  readStored: () => Promise<string | null>;
  /** The HTTP status of `GET /api/devices/me`, or null when the gateway gave no answer. */
  probe: () => Promise<number | null>;
  /** Mint the lock-screen token when the phone has none. */
  ensureLockscreen: () => Promise<void>;
}

export const useTokenKeeper = create<{ rejected: boolean; checkedAt: number | null }>(() => ({ rejected: false, checkedAt: null }));

/** One silent check. Pure apart from `deps` and the keeper store. */
export async function checkTokens(d: KeeperDeps, now = Date.now()): Promise<TokenCheck> {
  if (!d.android() || d.overLock()) return "skipped";
  if (!d.token().trim()) {
    const stored = await d.readStored().catch(() => null);
    if (stored?.trim()) d.setToken(stored.trim());
  }
  if (!d.url().trim() || !d.token().trim()) return "skipped"; // unpaired: the pill already says so
  const status = await d.probe().catch(() => null);
  if (status === 401) {
    useTokenKeeper.setState({ rejected: true, checkedAt: now });
    return "rejected";
  }
  if (status == null || status >= 500 || status === 404 || status === 408 || status === 429) {
    // No answer, a gateway restart, or an older gateway without /me: say nothing, try again later.
    return "offline";
  }
  if (status >= 200 && status < 300) {
    useTokenKeeper.setState({ rejected: false, checkedAt: now });
    await d.ensureLockscreen().catch(() => undefined);
    return "ok";
  }
  return "offline";
}

let running: Promise<TokenCheck> | null = null;

/** Single-flight wrapper (resume, online and the timer can fire together). */
export function checkTokensOnce(d: KeeperDeps): Promise<TokenCheck> {
  running ??= checkTokens(d).finally(() => {
    running = null;
  });
  return running;
}

async function liveDeps(): Promise<KeeperDeps> {
  const [{ useSettings, isAndroidApp }, { gateway, GatewayError }, { cmd }, { quickOverLock }, quick] = await Promise.all([
    import("@/stores/settings"),
    import("@/lib/gateway"),
    import("@/lib/platform"),
    import("@/features/quick/quick-store"),
    import("@/features/quick/token"),
  ]);
  return {
    android: isAndroidApp,
    overLock: quickOverLock,
    url: () => useSettings.getState().gatewayUrl,
    token: () => useSettings.getState().gatewayToken,
    setToken: (t) => useSettings.getState().set({ gatewayToken: t }),
    readStored: async () => (await cmd("phone_secret_get", { key: "gateway-token" })) ?? null,
    probe: async () => {
      try {
        await gateway("/api/devices/me", { timeoutMs: 8000 });
        return 200;
      } catch (e) {
        return e instanceof GatewayError && e.status != null ? e.status : null;
      }
    },
    ensureLockscreen: async () => {
      // Read the Keystore directly: `hasLockscreenToken` reads an error as "none", and minting on
      // a failed read would replace (revoke) a good lock-screen token every 5 minutes.
      const have = await cmd("phone_secret_get", { key: "lockscreen-token" });
      if (!have) await quick.renewLockscreenToken();
    },
  };
}

/** Start the keeper (Android app, once unlocked). Returns the stop (effects / tests). */
export function startTokenKeeper(): () => void {
  if (typeof window === "undefined") return () => undefined;
  let deps: KeeperDeps | null = null;
  const run = () =>
    void (async () => {
      deps ??= await liveDeps();
      if (!deps.android()) return;
      await checkTokensOnce(deps);
    })().catch(() => undefined);
  const onVisible = () => {
    if (document.visibilityState === "visible") run();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", run);
  const t = window.setInterval(run, CHECK_EVERY_MS);
  // A new token typed in Settings: check it at once, so "Pair this phone" clears without waiting.
  let offToken: (() => void) | undefined;
  let stopped = false;
  void import("@/stores/settings").then(({ useSettings }) => {
    if (stopped) return;
    let last = useSettings.getState().gatewayToken;
    offToken = useSettings.subscribe((s) => {
      if (s.gatewayToken === last) return;
      last = s.gatewayToken;
      run();
    });
  });
  run();
  return () => {
    stopped = true;
    offToken?.();
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("online", run);
    window.clearInterval(t);
  };
}
