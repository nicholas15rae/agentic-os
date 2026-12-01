/**
 * Section 17.2: the shared wallpaper library on the gateway (command_center_api.py,
 * /api/cc/wallpapers), so the desktop, laptop and phone see the same uploads.
 *
 * The device's IndexedDB copy stays the offline cache: every wallpaper shows from it, the gateway
 * only adds what this device hasn't got yet. Uploads from before the library existed stay local
 * until Nic sends them up ("Upload to the shared library"); nothing here ever deletes a local copy
 * or anything on the gateway.
 */
import { authHeader, GatewayError, gateway, requestToken } from "@/lib/gateway";
import { useSettings } from "@/stores/settings";

export interface RemoteWallpaper {
  id: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  created: number;
}

/** What a local wallpaper record needs for sync (a subset of `Wallpaper`). */
export interface SyncedFields {
  id: string;
  builtin: boolean;
  /** The gateway's id once it is in the shared library. */
  remoteId?: string;
  /** sha256 of the image bytes (hex), when known. */
  sha256?: string;
}

const base = () => useSettings.getState().gatewayUrl.replace(/\/+$/, "");

export const wallpaperApi = {
  list: () => gateway<{ items: RemoteWallpaper[] }>("/api/cc/wallpapers", { timeoutMs: 8000 }),
  upload: async (blob: Blob, name: string): Promise<RemoteWallpaper & { existing: boolean }> => {
    const fd = new FormData();
    fd.append("file", blob, name);
    const res = await fetch(`${base()}/api/cc/wallpapers`, { method: "POST", body: fd, headers: authHeader(requestToken()) });
    if (!res.ok) throw new GatewayError((await res.json().catch(() => ({}))).detail ?? `Upload failed (${res.status})`, res.status);
    return res.json();
  },
  blob: async (id: string): Promise<Blob> => {
    const res = await fetch(`${base()}/api/cc/wallpapers/${encodeURIComponent(id)}`, { headers: authHeader(requestToken()) });
    if (!res.ok) throw new GatewayError(`Download failed (${res.status})`, res.status);
    return res.blob();
  },
};

/** Local id for a wallpaper that came from the gateway. Pure. */
export const localIdFor = (remoteId: string) => `g-${remoteId.slice(0, 16)}`;

/**
 * Sync plan. Pure.
 *  - `link`: local-only uploads whose bytes are already on the gateway (same sha256): they just
 *    get the gateway id, nothing is downloaded twice;
 *  - `download`: gateway wallpapers this device has no copy of (and Nic didn't remove here).
 */
export function planSync(local: readonly SyncedFields[], remote: readonly RemoteWallpaper[], dismissed: readonly string[]): { link: { localId: string; remoteId: string }[]; download: RemoteWallpaper[] } {
  const linked = new Set(local.map((l) => l.remoteId).filter(Boolean) as string[]);
  const localIds = new Set(local.map((l) => l.id));
  const link: { localId: string; remoteId: string }[] = [];
  const download: RemoteWallpaper[] = [];
  for (const r of remote) {
    if (linked.has(r.id)) continue;
    const same = local.find((l) => !l.builtin && !l.remoteId && l.sha256 && l.sha256 === r.sha256 && !link.some((k) => k.localId === l.id));
    if (same) {
      link.push({ localId: same.id, remoteId: r.id });
      linked.add(r.id);
      continue;
    }
    if (dismissed.includes(r.id) || localIds.has(localIdFor(r.id))) continue;
    download.push(r);
  }
  return { link, download };
}

/** Uploads on this device that aren't in the shared library yet. Pure. */
export const localOnly = <T extends SyncedFields>(items: readonly T[]): T[] => items.filter((i) => !i.builtin && !i.remoteId);

/** sha256 (hex) of a blob, or undefined where WebCrypto isn't available (plain-http origins). */
export async function sha256Hex(blob: Blob): Promise<string | undefined> {
  try {
    if (!globalThis.crypto?.subtle) return undefined;
    const buf = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}
