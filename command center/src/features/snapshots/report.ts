/**
 * What-happened reports (gateway `system_snapshots.py`, GET /api/snapshots/reports): the shapes and
 * the pure rules the notice, Tony's message, the history widget and the reconnect watcher share.
 */

export type ConnectorState = "up" | "partial" | "down" | "off" | "unknown" | "configured" | "missing";

export interface ConnectorRow {
  id: string;
  label: string;
  state: ConnectorState;
  detail: string;
}

export interface CrashLine {
  at: number;
  source: string;
  text: string;
  gaveUp?: boolean;
}

export interface SystemReport {
  id: string;
  /** Epoch seconds. */
  at: number;
  kind: "pc-restart" | "gateway-stop" | "app-crash" | "reconnect" | string;
  source: string;
  title: string;
  oneLine: string;
  what: string;
  downAt: number | null;
  lastSnapshot: string;
  lastSnapshotAt: number | null;
  crashLog: CrashLine[];
  recovered: string[];
  reconnectedOnRetry: string[];
  needsNic: string[];
  /** Down in the snapshot before too (idle by design or already broken): not "needs you". Older reports lack it. */
  stillDown?: string[];
  connectors: ConnectorRow[];
  note: string;
  seen: boolean;
}

/** The newest report nobody has dismissed yet (the list comes newest first), or null. */
export function newestUnseen(reports: SystemReport[]): SystemReport | null {
  return reports.find((r) => !r.seen) ?? null;
}

export function tone(r: Pick<SystemReport, "needsNic" | "kind">): "ok" | "warn" | "down" {
  if (r.needsNic.length) return r.kind === "reconnect" ? "warn" : "down";
  return "ok";
}

export const STATE_TONE: Record<ConnectorState, "ok" | "warn" | "down" | "idle"> = {
  up: "ok",
  configured: "ok",
  partial: "warn",
  down: "down",
  off: "idle",
  unknown: "idle",
  missing: "idle",
};

export const STATE_WORD: Record<ConnectorState, string> = {
  up: "up",
  configured: "set up",
  partial: "partly up",
  down: "down",
  off: "switched off",
  unknown: "unknown",
  missing: "not set up",
};

/** "Nov 30, 9:41 AM" for an epoch-seconds time. */
export function when(at: number | null | undefined, now = Date.now()): string {
  if (!at) return "unknown time";
  const d = new Date(at * 1000);
  const sameDay = new Date(now).toDateString() === d.toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return sameDay ? time : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

/** Tony's first message for a report (same wording as the gateway's `tony_text`). */
export function tonyText(r: SystemReport): string {
  const bits = [r.what || r.title];
  if (r.lastSnapshot) bits.push(`Last snapshot before it: ${r.lastSnapshot}.`);
  const last = r.crashLog[r.crashLog.length - 1];
  if (last) bits.push(`Crash log: ${last.text}.`);
  if (r.recovered.length) bits.push(`Back on its own: ${r.recovered.slice(0, 8).join(", ")}${r.recovered.length > 8 ? "…" : ""}.`);
  if (r.reconnectedOnRetry.length) bits.push(`Came back on a second check: ${r.reconnectedOnRetry.join(", ")}.`);
  bits.push(r.needsNic.length ? `Needs you: ${r.needsNic.join(", ")}.` : "Nothing needs you.");
  if (r.stillDown?.length) bits.push(`Still down, as before: ${r.stillDown.join(", ")}.`);
  return bits.join(" ");
}

// ── Reconnect watcher (pure) ────────────────────────────────────────────────

export type ReachState = "unknown" | "online" | "slow" | "timed_out" | "offline";

export interface ReconnectWatch {
  /** Unix ms the gateway first stopped answering (null while it answers). */
  offlineSince: number | null;
  /** The gateway answered at least once since this device started. Before that, "down" is the
   * gateway still starting (a PC boot): its own start report covers that, not a reconnect. */
  seenOnline?: boolean;
}

/**
 * One heartbeat result through the watcher. `fire` = the time the outage started, when this result
 * ends an outage of at least `afterMs` (a blip shorter than that files nothing).
 */
export function watchReach(prev: ReconnectWatch, state: ReachState, now: number, afterMs: number): { next: ReconnectWatch; fire: number | null } {
  const down = state === "offline" || state === "timed_out";
  const up = state === "online" || state === "slow";
  if (down) return { next: prev.seenOnline ? { ...prev, offlineSince: prev.offlineSince ?? now } : prev, fire: null };
  if (up && prev.offlineSince != null) {
    return { next: { offlineSince: null, seenOnline: true }, fire: now - prev.offlineSince >= afterMs ? prev.offlineSince : null };
  }
  if (up && !prev.seenOnline) return { next: { ...prev, seenOnline: true }, fire: null };
  return { next: prev, fire: null };
}

// ── The desktop's own connector states (Gmail, Instagram) for a reconnect sweep (pure) ──

export function desktopExtras(
  gmail: { configured: boolean; source: string } | null,
  instagram: { status: "ok" | "error" | "missing" | "off" | "blocked"; detail: string } | null,
): { id: string; state: ConnectorState; detail: string }[] {
  const out: { id: string; state: ConnectorState; detail: string }[] = [];
  if (gmail) out.push({ id: "gmail", state: gmail.configured ? "configured" : "missing", detail: gmail.configured ? `set up (${gmail.source})` : "not connected" });
  if (instagram) {
    const state: ConnectorState = { ok: "up", error: "down", missing: "missing", off: "off", blocked: "down" }[instagram.status] as ConnectorState;
    out.push({ id: "instagram", state, detail: instagram.detail.slice(0, 120) });
  }
  return out;
}
