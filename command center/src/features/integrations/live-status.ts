import type { InstagramStatus, MapsStatus } from "@/lib/platform";

export type Tone = "ok" | "warn" | "down" | "idle";

/** Settings badge for the Instagram card, from the live `instagram_status` (never a cached guess). */
export function instagramBadge(s: InstagramStatus | null): { label: string; tone: Tone } {
  if (!s) return { label: "CHECKING…", tone: "idle" };
  switch (s.status) {
    case "ok":
      return { label: s.username ? `CONNECTED · @${s.username}` : "CONNECTED", tone: "ok" };
    case "missing":
      return { label: "NO TOKEN", tone: "idle" };
    case "off":
      return { label: "TOOLS OFF", tone: "idle" };
    case "blocked":
      return { label: "KILL SWITCH", tone: "warn" };
    default:
      return { label: "ERROR", tone: "down" };
  }
}

export function mapsBadge(s: MapsStatus | null): { label: string; tone: Tone } {
  if (!s) return { label: "CHECKING…", tone: "idle" };
  switch (s.status) {
    case "ok":
      return { label: s.latencyMs != null ? `ONLINE · ${s.latencyMs} ms` : "ONLINE", tone: "ok" };
    case "off":
      return { label: "TOOLS OFF", tone: "idle" };
    case "blocked":
      return { label: "KILL SWITCH", tone: "warn" };
    default:
      return { label: "UNREACHABLE", tone: "down" };
  }
}

/** "Renews automatically · expires in 52 days" / "expiry unknown until the first renewal". */
export function tokenExpiryLine(s: Pick<InstagramStatus, "tokenExpiresAt">, nowSec = Date.now() / 1000): string {
  if (s.tokenExpiresAt == null) return "Expiry unknown until the app's first renewal (tokens must be ≥ 24 h old to renew).";
  const days = Math.floor((s.tokenExpiresAt - nowSec) / 86_400);
  if (days < 0) return "Token expired — paste a new INSTAGRAM_ACCESS_TOKEN.";
  return `Renews automatically · expires in ${days} day${days === 1 ? "" : "s"}.`;
}

/** Days before a token lapses that the reminder starts (the app's own renewal starts at 15 days,
 * so a reminder only fires when renewal keeps failing). Settings → Integrations can change it. */
export const IG_REMIND_DAYS_DEFAULT = 7;

/** Meta's "invalid or expired token" answers (code 190, OAuth errors), as `instagram.rs` words them. */
const IG_TOKEN_DEAD = /invalid or expired|code 190|oauthexception|error validating access token|session has expired/i;

/**
 * Whether the card shows the Connect / Reconnect steps (21.2). "connect" = no token yet;
 * "reconnect" = Meta refused the token or its known expiry has passed. Pure.
 */
export function instagramReconnect(s: Pick<InstagramStatus, "status" | "detail" | "tokenExpiresAt"> | null, nowSec = Date.now() / 1000): "connect" | "reconnect" | null {
  if (!s) return null;
  if (s.status === "missing") return "connect";
  if (s.tokenExpiresAt != null && s.tokenExpiresAt <= nowSec) return "reconnect";
  if (s.status === "error" && IG_TOKEN_DEAD.test(s.detail)) return "reconnect";
  return null;
}

export interface TokenReminder {
  key: string;
  title: string;
  body: string;
}

/** Clamp the reminder lead time to 1–30 days (bad input → the default). Pure. */
export function igRemindDays(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(1, Math.min(30, Math.round(v))) : IG_REMIND_DAYS_DEFAULT;
}

/**
 * The reminder before the Instagram token lapses (or once it has), else null. Carries only dates,
 * never the token. Tools off / kill switch / no token: no reminder. Pure.
 */
export function instagramTokenReminder(s: Pick<InstagramStatus, "status" | "detail" | "tokenExpiresAt"> | null, remindDays: unknown = IG_REMIND_DAYS_DEFAULT, nowSec = Date.now() / 1000): TokenReminder | null {
  if (!s || s.status === "off" || s.status === "blocked" || s.status === "missing") return null;
  const where = "Settings → Integrations → Instagram → Reconnect.";
  if (instagramReconnect(s, nowSec) === "reconnect")
    return { key: `ig-token:dead:${s.tokenExpiresAt ?? "unknown"}`, title: "Instagram needs reconnecting", body: `Meta no longer accepts the Instagram token, so Biz Ops can't read the account. ${where}` };
  if (s.tokenExpiresAt == null) return null;
  const days = Math.floor((s.tokenExpiresAt - nowSec) / 86_400);
  if (days > igRemindDays(remindDays)) return null;
  const when = days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  return {
    key: `ig-token:soon:${s.tokenExpiresAt}`,
    title: `Instagram token expires ${when}`,
    body: `The app couldn't renew it by itself. Renew it now, or get a fresh token: ${where}`,
  };
}
