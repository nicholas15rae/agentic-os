/**
 * The shared agent detail panel's derived rows (Section 18.2): last task, timings, voice and the
 * businesses Biz Ops serves. Pure, so the panel shows the same thing whichever view opened it.
 */
import type { Handoff } from "@/features/arbiter/api";
import type { AgentVoice } from "@/lib/platform";
import { isRemoved } from "./agent-status";

const isMemory = (h: Pick<Handoff, "kind">) => h.kind === "memory_read" || h.kind === "memory_write";

/** A hand-off to or from a removed role (Ops): never shown, so it never counts as a task or a timing. */
export const touchesRemoved = (h: Pick<Handoff, "from" | "to">): boolean => isRemoved(h.from) || isRemoved(h.to);

/** The newest non-memory hand-off this agent sent or received (the feed is newest first). */
export function lastTask(feed: readonly Handoff[], id: string): Handoff | null {
  let best: Handoff | null = null;
  for (const h of feed) {
    if (isMemory(h) || touchesRemoved(h) || (h.from !== id && h.to !== id)) continue;
    if (!best || h.at > best.at) best = h;
  }
  return best;
}

export interface AgentTimings {
  /** Hand-offs with a measured duration, newest first (at most `max`). */
  recent: number[];
  last: number | null;
  p50: number | null;
  max: number | null;
}

/** Hand-off durations for this agent (ms, from the arbiter feed). Pure. */
export function agentTimings(feed: readonly Handoff[], id: string, max = 20): AgentTimings {
  const recent = [...feed]
    .filter((h) => !isMemory(h) && !touchesRemoved(h) && (h.from === id || h.to === id) && h.ms != null && Number.isFinite(h.ms))
    .sort((a, b) => b.at - a.at)
    .slice(0, max)
    .map((h) => h.ms as number);
  if (!recent.length) return { recent, last: null, p50: null, max: null };
  const sorted = [...recent].sort((a, b) => a - b);
  return { recent, last: recent[0], p50: sorted[Math.floor((sorted.length - 1) / 2)], max: sorted[sorted.length - 1] };
}

/** "Kokoro · af_heart · speaks reports" — or why it uses Tony's voice. Pure. */
export function voiceText(row: AgentVoice | undefined, opts: { isTony: boolean; allTony?: boolean; loaded: boolean }): string {
  if (!opts.loaded) return "—";
  const engine = (e: AgentVoice["engine"]) => (e === "elevenlabs" ? "ElevenLabs" : "Kokoro");
  if (opts.isTony) return row ? `${engine(row.engine)}${row.voice ? ` · ${row.voice}` : ""}` : "The speech provider's default voice";
  if (opts.allTony) return "Tony's voice (All Tony is on)";
  if (!row) return "Tony's voice (no voice of its own set)";
  if (row.ownVoice === false) return "Tony's voice (own voice off)";
  return `${engine(row.engine)}${row.voice ? ` · ${row.voice}` : ""}${row.autoSpeak ? " · speaks its reports" : ""}`;
}

/** The businesses Biz Ops serves (active first, archived dropped), by display name. Pure. */
export function servedBusinesses(list: readonly { businessId: string; displayName: string; status: string }[]): string[] {
  return list.filter((b) => b.status !== "archived" && !isRemoved(b.businessId)).map((b) => b.displayName || b.businessId);
}

/** Hand-off neighbours, minus removed roles (Ops). */
export const liveNeighbours = (ids: readonly string[]): string[] => ids.filter((i) => !isRemoved(i));
