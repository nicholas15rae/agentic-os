/**
 * The phone's copy of Operations (mobile pass 12-01, item 4). Pure.
 *
 * The desktop owns businesses, the review queue, the audit chain and the rules check (Rust:
 * business_registry / quarantine / ops_audit / integrity). Its publisher (ops_mirror.rs) PUTs a
 * snapshot to the gateway; the phone reads `GET /api/ops/mirror` (ops_mirror_api.py) and shows
 * it read-only. The phone's own Rust copies are empty, which is why it showed "0 businesses".
 */
import { gatewayErrorKind } from "@/lib/gateway";
import { keepActive } from "./logic";
import type { AuditView, Business, IntegrityStatus, ReviewList, ReviewSettings } from "./types";

export const OPS_MIRROR_PATH = "/api/ops/mirror";
/** How often the phone re-reads the mirror while Operations is on screen (the PC publishes ~30 s). */
export const OPS_MIRROR_POLL_MS = 30_000;
/** Older than this, the phone says the copy may be out of date (the PC heartbeats every 5 min). */
export const OPS_MIRROR_STALE_S = 11 * 60;

export interface OpsMirrorSnapshot {
  businesses: Business[];
  review: ReviewList | null;
  audit: AuditView | null;
  integrity: IntegrityStatus | null;
  settings: ReviewSettings | null;
  /** Per section: why the desktop couldn't read it. */
  errors: Record<string, string>;
  publishedAtMs: number;
}

export interface OpsMirrorResponse {
  snapshot: OpsMirrorSnapshot;
  receivedAtMs: number | null;
  ageS: number;
}

/** What the store takes from a mirror read. */
export interface MirrorFields {
  businesses: Business[];
  activeBusinessId: string | null;
  review: ReviewList | null;
  audit: AuditView | null;
  integrity: IntegrityStatus | null;
  settings: ReviewSettings | null;
  mirrorAgeS: number | null;
  error: string | null;
  loaded: true;
}

const obj = <T>(v: unknown): T | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as T) : null);

/** A mirror response → the store's fields. Anything malformed reads as empty, never throws. */
export function fromMirror(res: unknown, activeId: string | null): MirrorFields {
  const r = obj<Partial<OpsMirrorResponse>>(res);
  const s = obj<Partial<OpsMirrorSnapshot>>(r?.snapshot);
  const businesses = Array.isArray(s?.businesses) ? s.businesses.filter((b): b is Business => !!obj<Business>(b) && typeof b.businessId === "string") : [];
  const review = obj<ReviewList>(s?.review);
  const errors = obj<Record<string, unknown>>(s?.errors) ?? {};
  const firstError = Object.entries(errors).find(([, v]) => typeof v === "string" && v);
  return {
    businesses,
    activeBusinessId: keepActive(activeId, businesses),
    review: review && Array.isArray(review.groups) ? { ...review, recentlyResolved: Array.isArray(review.recentlyResolved) ? review.recentlyResolved : [] } : null,
    audit: obj<AuditView>(s?.audit),
    integrity: obj<IntegrityStatus>(s?.integrity),
    settings: obj<ReviewSettings>(s?.settings),
    mirrorAgeS: typeof r?.ageS === "number" && Number.isFinite(r.ageS) ? Math.max(0, r.ageS) : null,
    error: firstError ? `The PC couldn't read its ${firstError[0]}: ${String(firstError[1])}` : null,
    loaded: true,
  };
}

/** A failed mirror read, in plain words. `hasCopy`: the phone already shows an earlier copy. */
export function mirrorFailure(e: unknown, hasCopy: boolean): string {
  const status = (e as { status?: number } | null)?.status;
  if (status === 404) return "The PC hasn't shared Operations yet. It does within a minute of the desktop app starting.";
  const kind = gatewayErrorKind(e);
  if (kind === "network" || kind === "timeout") return hasCopy ? "Can't reach the PC right now. Showing the last copy." : "Can't reach the PC right now.";
  if (kind === "unpaired") return e instanceof Error ? e.message : String(e);
  return `Couldn't load Operations from the PC: ${e instanceof Error ? e.message : String(e)}`;
}

/** "From the PC · updated 2 min ago". */
export function mirrorAgeLabel(ageS: number | null): string {
  if (ageS === null) return "From the PC";
  if (ageS < 60) return "From the PC · updated just now";
  const m = Math.round(ageS / 60);
  if (m < 60) return `From the PC · updated ${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `From the PC · updated ${h} h ago` : `From the PC · updated ${Math.round(h / 24)} days ago`;
}

/**
 * Phone: what a panel says while its part of the mirror is missing. Before the first read it is
 * loading; after a read that failed (or the PC couldn't read that part) it says why instead of
 * "Loading…" forever.
 */
export function mirrorPending(what: string, loaded: boolean, error: string | null): { text: string; alert: boolean } {
  if (!loaded) return { text: `Loading the ${what} from the PC…`, alert: false };
  if (error) return { text: error, alert: true };
  return { text: `The PC hasn't shared its ${what} yet.`, alert: false };
}

export const mirrorIsStale =(ageS: number | null): boolean => ageS !== null && ageS > OPS_MIRROR_STALE_S;
