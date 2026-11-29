/**
 * Section 29 step 5: the ID vault on the phone (src-tauri/src/commands/vault_phone.rs,
 * VaultStorePlugin.kt). Off unless switched on at the PC.
 *
 * - View-only: Rust asks for the fingerprint / phone PIN and signs the request with the pairing key;
 *   this posts it to the gateway and polls for the PC's sealed answer, which only Rust can open.
 * - Keep on this phone (opt-in per entry, only when the PC allows it): the opened answer goes to the
 *   Keystore-backed private store. Never the gallery, Downloads or any shared folder.
 * - Remote wipe: the PC's signed order is checked by Rust; the store deletes its files and key, and
 *   the phone sends a signed acknowledgement. 30 days without reaching the PC wipes it too (Kotlin).
 */
import { native } from "@/lib/platform";
import { gateway } from "@/lib/gateway";

export interface PhoneAccess {
  view: boolean;
  keep: boolean;
}

export interface PhoneEntry {
  id: string;
  kind: "id" | "signature";
  category: string;
  label: string;
  expiry: string | null;
  sides: { side: string; mime: string }[];
}

export interface PhoneList {
  entries: PhoneEntry[];
  allowKeep: boolean;
}

export interface PhoneImage {
  mime: string;
  category: string;
  data: string; // base64
}

export interface KeepState {
  count: number;
  lastContact: number;
  wipedAt: number;
  selfWiped: boolean;
  selfWipeDays: number;
}

interface SignedRequest {
  id: string;
  kind: string;
  entry: string;
  side: string;
  ts: number;
  device: string;
  sig: string;
}

/** The kept file's name for one side (letters, digits, - and _ only). Pure. */
export function keepName(entry: string, side: string): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 40);
  return `${safe(entry)}-${safe(side)}`;
}

/** Index of the kept copy: names → entry ids. Pure. */
export function keptEntries(names: string[]): Set<string> {
  return new Set(names.map((n) => n.slice(0, n.lastIndexOf("-"))).filter(Boolean));
}

/** Days left before the kept copy deletes itself (30 days from the last contact). Pure. */
export function selfWipeDaysLeft(lastContact: number, now: number, days = 30): number | null {
  if (!lastContact) return null;
  return Math.max(0, Math.ceil(days - (now - lastContact) / 86_400));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ask the PC (signed + sealed end to end); resolves with its answer, opened by Rust. */
async function ask<T>(kind: "list" | "image", entry?: string, side?: string, timeoutMs = 30_000): Promise<T> {
  const req = await native<SignedRequest>("vault_phone_request", { kind, entry: entry ?? null, side: side ?? null });
  await gateway("/api/security/vault/request", { method: "POST", body: JSON.stringify(req) });
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    await sleep(1200);
    const r = await gateway<{ state: string; blob?: string; error?: string }>(`/api/security/vault/response/${req.id}`);
    if (r.state !== "done") continue;
    if (r.error) throw new Error(r.error);
    const out = await native<T>("vault_phone_open", { id: req.id, blob: r.blob ?? "" });
    void keep("touch").catch(() => undefined); // the 30-day clock starts again
    return out;
  }
  throw new Error("The PC didn't answer. It has to be on, with the app running and phone viewing switched on.");
}

function keep<T = unknown>(op: string, args?: Record<string, unknown>) {
  return native<T>("vault_keep", { op, args: args ?? null });
}

export const phoneVault = {
  list: () => ask<PhoneList>("list"),
  image: (entry: string, side: string) => ask<PhoneImage>("image", entry, side),
  /** `side` "meta" holds the entry's PhoneEntry (for the offline list); the others a PhoneImage. */
  keepPut: (entry: string, side: string, value: PhoneImage | PhoneEntry) => keep("put", { name: keepName(entry, side), data: JSON.stringify(value) }),
  keepGet: async <T = PhoneImage>(entry: string, side: string) => JSON.parse((await keep<{ data: string }>("get", { name: keepName(entry, side) })).data) as T,
  keepRemove: (entry: string, side: string) => keep("remove", { name: keepName(entry, side) }),
  keepNames: async () => (await keep<{ names: string[] }>("list")).names,
  keepState: () => keep<KeepState>("state"),
  wipeHere: () => keep<{ wiped: number }>("wipe"),
  secure: (on: boolean) => keep("secure", { on }).catch(() => undefined),
};

/**
 * Phone: obey a wipe order from the PC. Only an order signed with the pairing key counts (Rust checks);
 * then the kept copy goes and the phone confirms. Quiet when offline or there's no order.
 */
export async function checkWipeOrder(): Promise<boolean> {
  type WipeOrder = { wipeId: string; ts: number; sig: string; ackedAt: number | null };
  let order: WipeOrder | null = null;
  try {
    order = (await gateway<{ order: WipeOrder | null }>("/api/security/vault/wipe")).order;
  } catch {
    return false;
  }
  if (!order || order.ackedAt) return false;
  let ack: string;
  try {
    ack = await native<string>("vault_phone_wipe_ack", { wipeId: order.wipeId, ts: order.ts, sig: order.sig });
  } catch {
    return false; // not from the paired PC: ignore
  }
  await phoneVault.wipeHere();
  await gateway("/api/security/vault/wipe/ack", { method: "POST", body: JSON.stringify({ wipeId: order.wipeId, sig: ack }) });
  return true;
}

let started = false;

/** Phone: check for a wipe order now and every 10 minutes (and the 30-day self-wipe, in Kotlin). */
export function startVaultWipeWatch(isPhone: boolean) {
  if (!isPhone || started) return;
  started = true;
  const run = () => {
    void phoneVault.keepState().catch(() => undefined);
    void checkWipeOrder();
  };
  setTimeout(run, 8000);
  setInterval(run, 10 * 60_000);
}

export const desktopPhoneVault = {
  access: () => native<PhoneAccess>("vault_phone_access"),
  setAccess: (view: boolean, keep: boolean) => native<PhoneAccess>("vault_phone_access_set", { view, keep }),
  wipe: () => native<{ ordered: boolean; wipeId: string }>("vault_phone_wipe"),
  wipeStatus: () => native<{ ordered: boolean; orderedAt?: number; wipedAt?: number | null }>("vault_phone_wipe_status"),
};
