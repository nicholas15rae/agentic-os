/**
 * Pairing never expires (urgent fix pass): the phone's pairing, versioned and kept where an app
 * update can't lose it.
 *
 * The gateway token has always lived in the Android Keystore store ("gateway-token"), but the
 * gateway ADDRESS lived only in the settings store's localStorage. Anything that empties that (an
 * APK update that moves the webview origin, a settings migration, Android clearing web data) left
 * `gatewayUrl` empty and the app said "Pair this phone" with a perfectly good token still stored.
 * So the address is now also kept as a small versioned record in the same Keystore store
 * ("pairing-record"), and every launch reconciles the two. A future build that changes the
 * pairing format bumps `PAIRING_FORMAT` and adds a case to `migratePairing`: older records are
 * migrated silently, never dropped.
 */

export const PAIRING_FORMAT = 1;
export const PAIRING_KEY = "pairing-record" as const;

export interface PairingRecord {
  v: typeof PAIRING_FORMAT;
  /** The desktop gateway, e.g. https://100.84.x.y:8443. */
  url: string;
  /** When this phone was first paired with that address (ms). */
  pairedAt: number;
}

const URL_RE = /^https?:\/\/[^\s/]+/i;
const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i;

/** A usable gateway address for the phone (not the phone itself, not junk). Pure. */
export const usableGatewayUrl = (u: unknown): string | null => {
  if (typeof u !== "string") return null;
  const t = u.trim().replace(/\/+$/, "");
  return URL_RE.test(t) && !LOOPBACK.test(t) ? t : null;
};

/**
 * Any stored pairing, in any format this app has ever written, as the current record; null when
 * it holds no usable address. Pure.
 * - v0 (never written as such, but tolerated): a bare URL string.
 * - unversioned objects: `{ url }` or `{ gatewayUrl }`.
 * - v1: `{ v: 1, url, pairedAt }`.
 * - a newer format from a later build that was rolled back: its `url` is kept.
 */
export function migratePairing(raw: unknown, now = Date.now()): PairingRecord | null {
  let v: unknown = raw;
  if (typeof v === "string") {
    const s = v.trim();
    if (s.startsWith("{")) {
      try {
        v = JSON.parse(s);
      } catch {
        return null;
      }
    } else {
      const url = usableGatewayUrl(s);
      return url ? { v: PAIRING_FORMAT, url, pairedAt: now } : null;
    }
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const url = usableGatewayUrl(o.url ?? o.gatewayUrl);
  if (!url) return null;
  const pairedAt = typeof o.pairedAt === "number" && Number.isFinite(o.pairedAt) ? o.pairedAt : now;
  return { v: PAIRING_FORMAT, url, pairedAt };
}

export const encodePairing = (r: PairingRecord): string => JSON.stringify(r);

/**
 * Launch reconciliation (pure): what the settings address should be and what the record should
 * hold. The settings value wins when it is usable (Nic may have changed it); otherwise the record
 * restores it. `save` is the record text to write, or null when nothing needs writing.
 */
export function reconcilePairing(settingsUrl: string, stored: unknown, now = Date.now()): { url: string | null; save: string | null } {
  const rec = migratePairing(stored, now);
  const live = usableGatewayUrl(settingsUrl);
  if (live) {
    const want: PairingRecord = { v: PAIRING_FORMAT, url: live, pairedAt: rec && rec.url === live ? rec.pairedAt : now };
    const text = encodePairing(want);
    return { url: live, save: typeof stored === "string" && stored === text ? null : text };
  }
  if (rec) {
    const text = encodePairing(rec);
    return { url: rec.url, save: typeof stored === "string" && stored === text ? null : text };
  }
  return { url: null, save: null };
}
