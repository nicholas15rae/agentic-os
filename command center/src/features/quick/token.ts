import { gateway } from "@/lib/gateway";
import { native } from "@/lib/platform";
import { isAndroidApp } from "@/stores/settings";

/**
 * Lock-screen quick launch: the phone's lock-screen token. The unlocked app asks the gateway for
 * one with its full token (POST /api/devices/lockscreen-token) and keeps it in the Keystore store
 * under "lockscreen-token". Only `security_quick_state` reads it back, while a quick launch is live
 * over the lock screen. It reaches Tony's turns, speech and the translator only (lockscreen.py);
 * the desktop's Settings → Security → Where you're logged in lists it and can sign it out.
 */
const KEY = "lockscreen-token";

export async function hasLockscreenToken(): Promise<boolean> {
  if (!isAndroidApp()) return false;
  return !!(await native<string | null>("phone_secret_get", { key: KEY }).catch(() => null));
}

/** Mint a new one (the last one stops working). */
export async function renewLockscreenToken(): Promise<void> {
  const r = await gateway<{ token: string }>("/api/devices/lockscreen-token", { method: "POST", body: "{}" });
  if (!r?.token) throw new Error("the gateway gave no token");
  await native("phone_secret_set", { key: KEY, value: r.token });
}

let tried = false;
/** Once per app start on the unlocked phone: mint it if there isn't one yet. */
export async function ensureLockscreenToken(): Promise<void> {
  if (tried || !isAndroidApp()) return;
  tried = true;
  try {
    if (!(await hasLockscreenToken())) await renewLockscreenToken();
  } catch {
    tried = false; // gateway away or an older gateway: try again next start
  }
}
