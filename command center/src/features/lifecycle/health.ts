/** Gateway heartbeat (Phase 1): the Rust `HealthSnapshot` and its pure indicator mapping. */

export type HealthState = "unknown" | "online" | "slow" | "timed_out" | "offline";

export interface HealthSnapshot {
  state: HealthState;
  latencyMs: number | null;
  /** Unix ms of the last probe (0 = never). */
  checkedAt: number;
  consecutiveFailures: number;
  needsReset: boolean;
  reconnecting: boolean;
  detail: string;
}

export const UNKNOWN_HEALTH: HealthSnapshot = { state: "unknown", latencyMs: null, checkedAt: 0, consecutiveFailures: 0, needsReset: false, reconnecting: false, detail: "" };

/** Mirrors lifecycle.rs (`SLOW_MS`, `RESET_AFTER`) for the phone's own probe. */
export const SLOW_MS = 1500;
export const RESET_AFTER = 2;

export type Probe = { ok: true; latencyMs: number } | { ok: false; timeout: boolean; detail: string };

/** Fold one probe into the previous snapshot (pure; the same rules as Rust `fold`). */
export function foldProbe(prev: HealthSnapshot, p: Probe, now: number): HealthSnapshot {
  if (p.ok) return { ...prev, state: p.latencyMs >= SLOW_MS ? "slow" : "online", latencyMs: p.latencyMs, checkedAt: now, consecutiveFailures: 0, needsReset: false, detail: `${p.latencyMs} ms` };
  const failures = prev.consecutiveFailures + 1;
  return { ...prev, state: p.timeout ? "timed_out" : "offline", latencyMs: null, checkedAt: now, consecutiveFailures: failures, needsReset: failures >= RESET_AFTER, detail: p.detail };
}

export interface HealthView {
  label: string;
  /** Tailwind classes for the dot. */
  dot: string;
  tone: "ok" | "warn" | "bad" | "idle";
  /** Highlight the control and offer the one-click reset. */
  alarm: boolean;
  title: string;
}

/** Compact indicator text: Online · 12 ms / Slow · 1.9 s / Timed out / Offline / Checking. */
/** What THIS window's own requests to the gateway last did (lib/gateway.ts). Rust's heartbeat
 * isn't subject to the webview's CORS / CSP, so it can say "online" while every view is blocked. */
export interface WebviewReach {
  ok: boolean;
  at: number;
  /** The page origin the gateway saw (the usual suspect when it's blocked). */
  origin: string;
  detail?: string;
}

/** The heartbeat as the user experiences it: Rust's probe, overruled by the window's own reach. Pure. */
export function healthView(h: HealthSnapshot, webview?: WebviewReach | null): HealthView {
  if (webview && !webview.ok && !h.reconnecting && (h.state === "online" || h.state === "slow")) {
    return {
      label: "Blocked here",
      dot: "bg-alert",
      tone: "bad",
      alarm: false,
      title: `Gateway is up, but this window can't reach it: its requests from ${webview.origin} fail${webview.detail ? ` (${webview.detail})` : ""}. Usually the gateway's CORS list doesn't allow this origin (server.py).`,
    };
  }
  const ms = h.latencyMs == null ? "" : h.latencyMs >= 1000 ? ` · ${(h.latencyMs / 1000).toFixed(1)} s` : ` · ${h.latencyMs} ms`;
  const base = (label: string, dot: string, tone: HealthView["tone"]): HealthView => ({
    label,
    dot,
    tone,
    alarm: h.needsReset,
    title: `Gateway: ${label}${h.detail ? ` (${h.detail})` : ""}${h.needsReset ? " · click to Reconnect" : ""}`,
  });
  if (h.reconnecting) return { ...base("Reconnecting…", "bg-amber animate-pulse", "warn"), alarm: false };
  switch (h.state) {
    case "online":
      return base(`Online${ms}`, "bg-teal", "ok");
    case "slow":
      return base(`Slow${ms}`, "bg-amber", "warn");
    case "timed_out":
      return base("Timed out", "bg-alert", "bad");
    case "offline":
      return base("Offline", "bg-alert", "bad");
    default:
      return base("Checking…", "bg-ink-3", "idle");
  }
}

// ── Calm connection status (UI redesign Phase 1, item 5) ─────────────────────

/** What the small connection pill says. Never red: an outage is amber at most. */
export type ConnectionKind = "checking" | "online" | "slow" | "reconnecting" | "cache" | "blocked" | "pairing";

export interface ConnectionView {
  kind: ConnectionKind;
  label: string;
  tone: "ok" | "warn" | "idle";
  /** Tailwind classes for the dot (theme tokens only; no alert colour). */
  dot: string;
  title: string;
  /** The gateway is not answering: a tap re-probes instead of opening the details. */
  down: boolean;
}

export interface ConnectionInputs {
  /** Some synced data is on screen (in memory only). */
  hasCachedData: boolean;
  /** `navigator.onLine` (false = this device has no network at all). */
  browserOnline: boolean;
  webview?: WebviewReach | null;
  /** This phone has no gateway address yet (`needsPairing`): nothing is probed. */
  needsPairing?: boolean;
  /** The gateway answered 401 TOKEN_REVOKED to the phone's silent token check (token-keeper.ts):
   *  the desktop unpaired this phone or rotated the shared token. Nothing else sets it. */
  tokenRejected?: boolean;
}

/**
 * The calm indicator. Pure.
 * - A good probe: Online (Slow when it is slow).
 * - One failed probe: Reconnecting (amber).
 * - Two or more failed probes, or the browser offline: Local cache when data is on screen,
 *   otherwise still Reconnecting (the probe keeps trying).
 * - No gateway address yet (an unpaired phone): Pair this phone (nothing is probed).
 */
export function connectionView(h: HealthSnapshot, o: ConnectionInputs): ConnectionView {
  const make = (kind: ConnectionKind, label: string, tone: ConnectionView["tone"], dot: string, title: string, down: boolean): ConnectionView => ({ kind, label, tone, dot, title, down });
  // Not paired yet: a calm hint, never a reconnect loop against an empty address.
  if (o.needsPairing) return make("pairing", "Pair this phone", "idle", "bg-ink-3", "No gateway address yet. Enter the desktop's gateway address and token in Settings.", false);
  if (o.tokenRejected) return make("pairing", "Pair this phone", "warn", "bg-amber", "This phone was unpaired on the desktop (Unpair this phone, or a new phone token). Enter a new token in Settings.", false);
  const failing = h.state === "offline" || h.state === "timed_out";
  if (!o.browserOnline || (failing && h.consecutiveFailures >= RESET_AFTER)) {
    const why = !o.browserOnline ? "This device is offline" : "The PC's gateway isn't answering";
    if (o.hasCachedData) return make("cache", "Local cache", "warn", "bg-amber", `${why}. Showing the copy already on screen; reconnecting on its own.`, true);
    return make("reconnecting", "Reconnecting", "warn", "bg-amber", `${why}. Trying again on its own; tap to try now.`, true);
  }
  if (h.reconnecting || failing) return make("reconnecting", "Reconnecting", "warn", "bg-amber", `Gateway missed a check${h.detail ? ` (${h.detail})` : ""}. Trying again on its own.`, true);
  if (o.webview && !o.webview.ok && (h.state === "online" || h.state === "slow"))
    return make("blocked", "Blocked here", "warn", "bg-amber", `Gateway is up, but this window's requests from ${o.webview.origin} fail. Usually the gateway's CORS list doesn't allow this origin.`, false);
  if (h.state === "online") return make("online", "Online", "ok", "bg-teal", `Gateway online${h.latencyMs != null ? ` · ${h.latencyMs} ms` : ""}`, false);
  if (h.state === "slow") return make("slow", "Slow", "warn", "bg-amber", `Gateway slow${h.latencyMs != null ? ` · ${(h.latencyMs / 1000).toFixed(1)} s` : ""}`, false);
  return make("checking", "Checking", "idle", "bg-ink-3", "Checking the gateway…", false);
}

/**
 * The phone's top bar (below sm, 360 px) has no room for a calm "Online" dot next to the status pill,
 * the kill switch, the clock and Widgets: Tony's status pill (his tap-to-stop) would shrink to a dot.
 * So there the pill steps aside while the connection is fine (or still on its first check) and shows
 * whenever it has something to say: Slow, Reconnecting, Local cache, Blocked, Pair this phone. Pure.
 */
export const connectionQuietOnPhone = (kind: ConnectionKind): boolean => kind === "online" || kind === "checking";

export const BACKOFF_BASE_MS = 5_000;
export const BACKOFF_CAP_MS = 60_000;

/** The next probe after `failures` misses in a row: 5, 10, 20, 40 s, capped at 60 s, with ±20 %
 * jitter so a reconnect doesn't retry in lockstep. `rand` is 0..1. No failures = the normal
 * cadence `everyMs`. Pure. */
export function backoffMs(failures: number, everyMs: number, rand: number = Math.random()): number {
  if (failures <= 0) return everyMs;
  const base = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.min(failures - 1, 10));
  const jitter = 1 + (Math.max(0, Math.min(1, rand)) * 2 - 1) * 0.2;
  return Math.min(BACKOFF_CAP_MS, Math.round(base * jitter));
}
