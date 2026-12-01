/**
 * Trading heartbeat (12-01): the gateway's `trading_heartbeat.py` runs one read-only check every
 * 5 minutes in market hours and logs a one-liner ("13:25 ET · 7 symbols · data fresh · 0 signals ·
 * no trade: no setup (...); next scan 15:45 ET"). This file is the contract for
 * GET /api/trading/heartbeat and the pure text the Trading page card shows. Nothing here can trade.
 */
import { gateway } from "@/lib/gateway";

export interface HeartbeatSymbol {
  symbol: string;
  state: "signal" | "no_setup" | "held" | "disabled" | "no_bars";
  why: string;
  failed?: string[];
}

export interface HeartbeatRecord {
  at: number;
  atNy: string;
  slot?: string;
  symbols: string[];
  symbolsChecked: number;
  fresh: boolean;
  lastDataAt: number | null;
  signals: string[];
  perSymbol: HeartbeatSymbol[];
  blockers: string[];
  reason: string;
  line: string;
}

export interface HeartbeatView {
  latest: HeartbeatRecord | null;
  line: string | null;
  /** Unix s: end of the newest market-data bar the bridge returned. */
  lastDataAt: number | null;
  lastDataNy: string | null;
  stale: boolean;
  staleSince: number | null;
  lagMin: number;
  /** Expected feed delay (15 on IBKR delayed data, 0 on live). */
  delayMin: number;
  staleAfterMin: number;
  marketOpen: boolean;
  nextCheckAt: number | null;
  now: number;
  history: HeartbeatRecord[];
  running: boolean;
}

export const heartbeatApi = {
  get: (limit = 12) => gateway<HeartbeatView>(`/api/trading/heartbeat?limit=${limit}`, { timeoutMs: 6000 }),
};

/** The card polls every 45 s (usePoll pauses while the page is hidden). */
export const HEARTBEAT_POLL_MS = 45_000;

const NY_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "13:24 ET" (New York time, whatever the device's zone). */
export function nyTime(unixS: number): string {
  return `${NY_FMT.format(new Date(unixS * 1000))} ET`;
}

/** "just now" / "1 min ago" / "42 min ago" / "3 h ago" / "2 days ago". */
export function relTime(unixS: number, nowMs: number): string {
  const s = Math.max(0, nowMs / 1000 - unixS);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

/** "Last data: 13:24 ET (1 min ago)", plus the delay note on a delayed feed. */
export function lastDataText(v: Pick<HeartbeatView, "lastDataAt" | "delayMin">, nowMs: number): string {
  if (!v.lastDataAt) return "Last data: none yet";
  const delay = v.delayMin > 0 ? ` · ${v.delayMin}-min delayed feed` : "";
  return `Last data: ${nyTime(v.lastDataAt)} (${relTime(v.lastDataAt, nowMs)}${delay})`;
}

/** The calm notice when no fresh data has come for 10+ minutes in market hours, else null. */
export function staleNotice(v: Pick<HeartbeatView, "stale" | "lastDataAt">): string | null {
  if (!v.stale) return null;
  return v.lastDataAt
    ? `No fresh market data since ${nyTime(v.lastDataAt)}. Trading is paused until data returns.`
    : "No market data has arrived yet. Trading is paused until data returns.";
}

/** What the card's small status line says when there is no check to show. */
export function idleText(v: Pick<HeartbeatView, "latest" | "marketOpen" | "nextCheckAt">): string | null {
  if (v.latest) return null;
  if (v.nextCheckAt) return `No check yet. First check ${v.marketOpen ? "" : `${NY_DAY.format(new Date(v.nextCheckAt * 1000))} `}${nyTime(v.nextCheckAt)}.`;
  return "No check yet.";
}

const NY_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" });
