/**
 * 10.4 (desktop side of the hand-off listener): the directions this PC sent to the phone that are
 * still waiting there. Feeds `GET /api/maps/handoff?status=pending` through the listener's
 * `receiveList` (same parsing, TTL and kill-switch rule as the phone), then drops anything the
 * gateway no longer lists as pending (opened, dismissed or expired on the phone). The Maps widget
 * shows the list with Withdraw (acks it "dismissed"; nothing is deleted).
 */
import { gateway } from "@/lib/gateway";
import type { HandoffItem } from "./contract";
import { pendingHandoffs, useHandoffs } from "./handoff-listener";

/** How often the open Maps widget re-checks (and right after "To my phone"). */
export const SENT_POLL_MS = 30_000;

/** The ids the gateway still lists as pending, or null when the answer can't be trusted
 * (kill switch on, or not a hand-off list): then nothing is dropped. Pure. */
export function pendingIdsOf(raw: unknown): Set<string> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.killSwitch !== false || !Array.isArray(r.items)) return null;
  const ids = new Set<string>();
  for (const it of r.items.slice(0, 50)) {
    if (it && typeof it === "object" && typeof (it as { id?: unknown }).id === "string") ids.add((it as { id: string }).id);
  }
  return ids;
}

/** Fetch, merge and reconcile; returns what is still waiting, newest first. Never throws. */
export async function syncSentHandoffs(nowMs: number = Date.now()): Promise<HandoffItem[]> {
  let raw: unknown;
  try {
    raw = await gateway<unknown>("/api/maps/handoff?status=pending", { timeoutMs: 8000 });
  } catch {
    return pendingHandoffs(useHandoffs.getState(), nowMs);
  }
  const s = useHandoffs.getState();
  s.receiveList(raw, nowMs);
  const live = pendingIdsOf(raw);
  if (live) for (const id of Object.keys(useHandoffs.getState().items)) if (!live.has(id)) s.markSeen(id);
  s.prune(nowMs);
  return pendingHandoffs(useHandoffs.getState(), nowMs);
}
