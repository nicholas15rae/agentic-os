/**
 * Client for the existing Agentic OS FastAPI backend (server.py, default :8080).
 * On desktop it runs next to the app; on mobile the PWA reaches it over NetBird.
 */
import { useSettings } from "@/stores/settings";
import { gatewayUpPerHeartbeat, noteWebviewReach } from "@/features/lifecycle/health-store";
import { phoneTokenReady } from "@/features/lifecycle/phone-token";
import { quickOverLock, quickToken } from "@/features/quick/quick-store";

/** The token a gateway call carries: over the lock screen (lock-screen quick launch) only the
 * lock-screen token, never the phone's full one, even when that one is loaded. */
export function requestToken(): string {
  return quickOverLock() ? (quickToken() ?? "") : useSettings.getState().gatewayToken;
}

/** Shown when the phone has no gateway address yet. Kept here (not imported) so tests that mock the settings store still load this module. */
export const PAIR_PHONE_MESSAGE = "Pair this phone: enter the desktop's gateway address (https://<NetBird IP>:8443) and token in Settings.";

/**
 * What went wrong with a gateway call:
 * - `network`: no answer at all (PC asleep, NetBird down, phone offline). Calm: views keep their copy.
 * - `timeout`: the request was sent but nothing came back in time. Calm too.
 * - `blocked`: the gateway is up but this window's origin isn't allowed (CORS). Explicit.
 * - `http`: the gateway answered with an error status. Explicit; 401 / 403 / 423 always are.
 * - `unpaired`: the phone has no gateway address yet. Explicit.
 */
export type GatewayErrorKind = "network" | "timeout" | "blocked" | "http" | "unpaired";

export const NETWORK_MESSAGE = "Gateway unreachable";
export const TIMEOUT_MESSAGE = "Gateway timed out";

export class GatewayError extends Error {
  readonly kind: GatewayErrorKind;
  /** The network lock's reason on a 401 / 503 (TOKEN_REVOKED, TOKEN_MISSING, TOKEN_UNKNOWN,
   *  GATEWAY_BUSY), when the gateway gave one. */
  code?: string;
  constructor(
    message: string,
    readonly status?: number,
    kind?: GatewayErrorKind,
  ) {
    super(message);
    // An HTTP status is always `http` (401 / 403 / 423 stay explicit); otherwise read the message.
    this.kind = kind ?? (status != null ? "http" : kindFromMessage(message));
  }
}

/**
 * The kind of a gateway failure, from the error itself or from its message (views keep errors as
 * strings). null = no error. An error that names no known network failure is `http`, so anything
 * unexpected stays explicit. Pure.
 */
export function gatewayErrorKind(e: unknown): GatewayErrorKind | null {
  if (e == null || e === "") return null;
  if (e instanceof GatewayError) return e.kind;
  return kindFromMessage(e instanceof Error ? e.message : String(e));
}

function kindFromMessage(msg: string): GatewayErrorKind {
  if (msg.includes(PAIR_PHONE_MESSAGE)) return "unpaired";
  if (msg.includes("Gateway blocked for this window")) return "blocked";
  if (msg.includes(TIMEOUT_MESSAGE)) return "timeout";
  if (msg.includes(NETWORK_MESSAGE) || /Failed to fetch|Load failed|NetworkError/i.test(msg)) return "network";
  return "http";
}

/** A failure that is only "can't reach the PC right now" (network or timeout): shown calmly. Pure. */
/** Pairing never expires: the ONE refusal that means the desktop unpaired this device (its token was
 *  revoked, or the shared token rotated). Any other 401 (no token sent yet, a token it can't place)
 *  is never worded as "pair again". Pure. */
export const isUnpairedError = (e: unknown): boolean => e instanceof GatewayError && e.status === 401 && e.code === "TOKEN_REVOKED";

export const isOfflineError = (e: unknown): boolean => {
  const k = gatewayErrorKind(e);
  return k === "network" || k === "timeout";
};

/**
 * Protected modules (trading / finance / settings) are Read-Only at the gateway
 * (security_api.py): a write needs an `X-CC-Elevation` token minted by Rust after a step-up
 * PIN. A 423 STEP_UP_REQUIRED opens the PIN modal (desktop) and retries once with a token.
 */
export async function gateway<T>(path: string, init?: RequestInit & { timeoutMs?: number }, retried = false): Promise<T> {
  if (!quickOverLock()) await phoneTokenReady(); // Android: the stored token, before the first calls at launch
  const { gatewayUrl } = useSettings.getState();
  const gatewayToken = requestToken();
  const base = gatewayUrl.trim().replace(/\/+$/, "");
  // The phone app before pairing has no gateway address (no mesh IP is compiled in): say so
  // instead of fetching a relative path from the app's own origin.
  if (!base) throw new GatewayError(PAIR_PHONE_MESSAGE, undefined, "unpaired");
  const method = (init?.method ?? "GET").toUpperCase();
  const elevation = method !== "GET" ? await elevationFor(path) : null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init?.timeoutMs ?? 15_000);
  try {
    const res = await fetch(`${base}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", ...authHeader(gatewayToken), ...(elevation ? { "X-CC-Elevation": elevation } : {}), ...(init?.headers ?? {}) },
    });
    noteWebviewReach(true);
    if (res.status === 423) {
      clearTimeout(timer);
      return await onLocked<T>(res, path, init, retried);
    }
    if (!res.ok) {
      const err = new GatewayError(`${res.status} ${res.statusText}`, res.status, "http");
      // The network lock says why it refused (server.py): only TOKEN_REVOKED means "signed out".
      if (res.status === 401 || res.status === 503) err.code = await authCode(res);
      throw err;
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof GatewayError) throw err;
    if (err instanceof Error && err.name === "AbortError") throw new GatewayError(TIMEOUT_MESSAGE, undefined, "timeout");
    noteWebviewReach(false, "network error");
    // The heartbeat (Rust, no CORS) reaching it while this window can't means a block, not an outage.
    if (gatewayUpPerHeartbeat()) throw new GatewayError(`Gateway blocked for this window (origin ${typeof location !== "undefined" ? location.origin : "?"} isn't allowed)`, undefined, "blocked");
    throw new GatewayError(NETWORK_MESSAGE, undefined, "network");
  } finally {
    clearTimeout(timer);
  }
}

async function elevationFor(path: string): Promise<string | null> {
  const { gatewayModule } = await import("@/features/security/api");
  const module = gatewayModule(path);
  if (!module) return null;
  const { elevationHeader } = await import("@/features/security/store");
  return elevationHeader(module);
}

async function onLocked<T>(res: Response, path: string, init: (RequestInit & { timeoutMs?: number }) | undefined, retried: boolean): Promise<T> {
  const body = (await res.json().catch(() => null)) as { detail?: { code?: string; module?: string; message?: string } } | null;
  const d = body?.detail ?? {};
  const { isTauri } = await import("@/lib/platform");
  if (d.code === "STEP_UP_REQUIRED" && d.module && isTauri() && !retried) {
    const { useSecurity } = await import("@/features/security/store");
    try {
      await useSecurity.getState().requestStepUp(d.module);
    } catch (e) {
      throw new GatewayError(e instanceof Error ? e.message : "step-up cancelled", 423); // cancelled: stays read-only
    }
    return gateway<T>(path, init, true);
  }
  if (d.code === "HARD_LOCKED" && isTauri()) {
    const { useSecurity } = await import("@/features/security/store");
    void useSecurity.getState().refresh();
  }
  throw new GatewayError(d.message ?? (d.code === "STEP_UP_REQUIRED" ? `${d.module ?? "This module"} is read-only on this device` : "Locked"), 423);
}

/** Network lock: the phone presents the gateway token (the desktop on loopback doesn't need it). */
/** The `code` of a refusal body (`{"detail": ..., "code": "TOKEN_REVOKED"}`), or undefined. */
export async function authCode(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { code?: unknown };
    return typeof body?.code === "string" ? body.code : undefined;
  } catch {
    return undefined;
  }
}

export const authHeader = (token: string): Record<string, string> => (token.trim() ? { Authorization: `Bearer ${token.trim()}` } : {});

// ── Typed endpoints (see server.py) ──────────────────────────────────────────

export interface AgentHealth {
  name: string;
  status: string;
  version?: string;
  success_rate?: number;
  last_seen?: string;
}

export const api = {
  status: () => gateway<Record<string, unknown>>("/api/status"),
  agentsHealth: () => gateway<{ agents: AgentHealth[]; updated: string }>("/api/agents/health"),
  routerSuggest: (task: string) =>
    gateway<{ suggested_agent: string; confidence: string }>("/api/router/suggest", {
      method: "POST",
      body: JSON.stringify({ task }),
    }),
  chat: (agent: "opencode" | "agy", message: string) =>
    gateway<{ status: string; response: { content: string; agent: string; timestamp: string } }>("/api/chat", {
      method: "POST",
      body: JSON.stringify({ agent, message }),
      timeoutMs: 180_000,
    }),
};
