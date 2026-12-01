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
  /** false: a type the shared library refuses (SVG, HEIC, BMP …): it stays on this device only. */
  shareable?: boolean;
}

/** The image types the gateway accepts (command_center_api.sniff_image). Keep the two in step. */
export const SHAREABLE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"] as const;
export const SHAREABLE_LABEL = "JPEG, PNG, WebP, GIF or AVIF";
/** Whether the shared library takes this MIME type. Pure. */
export const isShareableType = (mime: string) => (SHAREABLE_TYPES as readonly string[]).includes(mime.toLowerCase().split(";")[0].trim());

/** A wallpaper can be up to 25 MB, so the transfers get far longer than gateway()'s 15 s, but never forever. */
export const TRANSFER_TIMEOUT_MS = 60_000;

const base = () => useSettings.getState().gatewayUrl.replace(/\/+$/, "");

/** fetch with a deadline; a timeout or network failure becomes a GatewayError like gateway()'s. */
async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw new GatewayError("Gateway timed out");
    throw new GatewayError("Gateway unreachable");
  } finally {
    clearTimeout(timer);
  }
}

export const wallpaperApi = {
  list: () => gateway<{ items: RemoteWallpaper[] }>("/api/cc/wallpapers", { timeoutMs: 8000 }),
  upload: async (blob: Blob, name: string, timeoutMs = TRANSFER_TIMEOUT_MS): Promise<RemoteWallpaper & { existing: boolean }> => {
    const fd = new FormData();
    fd.append("file", blob, name);
    const res = await fetchWithTimeout(`${base()}/api/cc/wallpapers`, { method: "POST", body: fd, headers: authHeader(requestToken()) }, timeoutMs);
    if (!res.ok) throw new GatewayError((await res.json().catch(() => ({}))).detail ?? `Upload failed (${res.status})`, res.status);
    return res.json();
  },
  blob: async (id: string, timeoutMs = TRANSFER_TIMEOUT_MS): Promise<Blob> => {
    // The deadline covers the body too: the timer is only cleared once the download has finished.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${base()}/api/cc/wallpapers/${encodeURIComponent(id)}`, { headers: authHeader(requestToken()), signal: ctrl.signal });
      if (!res.ok) throw new GatewayError(`Download failed (${res.status})`, res.status);
      return await res.blob();
    } catch (err) {
      if (err instanceof GatewayError) throw err;
      if (err instanceof Error && err.name === "AbortError") throw new GatewayError("Gateway timed out");
      throw new GatewayError("Gateway unreachable");
    } finally {
      clearTimeout(timer);
    }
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

/** Uploads on this device that aren't in the shared library yet (and can go there). Pure. */
export const localOnly = <T extends SyncedFields>(items: readonly T[]): T[] => items.filter((i) => !i.builtin && !i.remoteId && i.shareable !== false);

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
