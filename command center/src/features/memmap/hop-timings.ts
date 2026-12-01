/**
 * Section 18.4: real routing hops WITH timings. The Architecture Routing flowchart animates each
 * os-trace hop along its wire; these pure helpers give each hop's duration a label on the wire and
 * build the "last route" strip (Tony → tools / a specialist → back, hop by hop), so a slow hop is
 * visible live, in the same per-hop terms as the latency stress tests.
 */
import type { TraceHop, TraceStep } from "@/lib/platform";
import { fmtMs } from "./format";
import { groupTraces } from "./trace-store";

export interface RouteHop {
  hop: TraceHop;
  label: string;
  ms: number;
  ok: boolean;
  /** The slowest hop of the route. */
  slowest: boolean;
}

export interface Route {
  traceId: string;
  /** Wall time, first step start to last step end. */
  ms: number;
  ok: boolean;
  /** When it finished (epoch ms). */
  at: number;
  hops: RouteHop[];
}

/** Steps this short are bookkeeping (ui / vad ticks), not hops worth a slot in the strip. */
const NOISE_HOPS: ReadonlySet<TraceHop> = new Set(["vad", "ui"]);

/** The newest trace as a route, or null when there's none. `max` caps the hops kept (the tail). Pure. */
export function lastRoute(steps: readonly TraceStep[], max = 8): Route | null {
  const g = groupTraces(steps)[0];
  if (!g) return null;
  const hops = g.steps.filter((s) => !NOISE_HOPS.has(s.hop) || !s.ok);
  const kept = (hops.length ? hops : g.steps).slice(-max);
  const slow = kept.reduce<TraceStep | null>((m, s) => (!m || s.ms > m.ms ? s : m), null);
  return {
    traceId: g.traceId,
    ms: g.ms,
    ok: g.ok,
    at: g.endedAt,
    hops: kept.map((s) => ({ hop: s.hop, label: s.label, ms: s.ms, ok: s.ok, slowest: s === slow && s.ms > 0 })),
  };
}

/** The label a lit wire carries: the hop's duration ("—" never: no label when unmeasured). Pure. */
export function hopMsLabel(ms: number | null | undefined): string | null {
  return ms != null && ms > 0 ? fmtMs(ms) : null;
}
