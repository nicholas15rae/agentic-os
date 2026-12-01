import { useEffect, useState } from "react";
import { Activity, Clock } from "lucide-react";
import { Card } from "@/components/ui";
import { usePoll } from "@/lib/use-poll";
import { HEARTBEAT_POLL_MS, heartbeatApi, idleText, lastDataText, staleNotice, type HeartbeatView } from "@/features/trading/heartbeat";

/**
 * Trading heartbeat, the view (pure: data + clock in, markup out, so it renders in tests).
 * The latest one-line check, "Last data: 13:24 ET (1 min ago)", and when no fresh data has come
 * for 10+ minutes in market hours, a calm amber notice (theme tokens, not red, not a modal).
 */
export function HeartbeatBody({ view, error, nowMs }: { view: HeartbeatView | null; error: string | null; nowMs: number }) {
  if (!view) {
    return <p className="fs-12 text-ink-3">{error ? "Heartbeat not available: the gateway isn't answering." : "Loading the heartbeat…"}</p>;
  }
  const notice = staleNotice(view);
  const idle = idleText(view);
  const latest = view.latest;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {notice && (
        <p role="status" className="r-12 border border-amber/40 bg-amber/10 px-2.5 py-1.5 fs-12 text-amber-light">
          {notice}
        </p>
      )}
      {latest ? (
        <p className="break-words font-mono fs-12 leading-snug text-ink" title={latest.blockers.join(" · ")}>
          {latest.line}
        </p>
      ) : (
        <p className="fs-12 text-ink-3">{idle}</p>
      )}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 fs-11 text-ink-3">
        <span className="inline-flex items-center gap-1">
          <Clock size={11} aria-hidden /> {lastDataText(view, nowMs)}
        </span>
        {!view.marketOpen && <span>· market closed, checks paused</span>}
        {error && <span>· last refresh failed</span>}
      </p>
    </div>
  );
}

/** The Trading page panel: polls GET /api/trading/heartbeat every 45 s, paused while the page is hidden. */
export function HeartbeatCard() {
  const { data, error } = usePoll<HeartbeatView>(() => heartbeatApi.get(12), HEARTBEAT_POLL_MS);
  // Re-render each 30 s so "1 min ago" keeps moving between polls (no fetch).
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) setTick((n) => n + 1);
    }, 30_000);
    return () => clearInterval(t);
  }, []);
  return (
    <Card className="!p-3">
      <div className="mb-1.5 flex items-center gap-2">
        <Activity size={14} className="text-ink-3" aria-hidden />
        <span className="label-caps text-amber-soft">Heartbeat</span>
        <span className="ml-auto fs-10 text-ink-3">read-only · every 5 min in market hours</span>
      </div>
      <HeartbeatBody view={data} error={error} nowMs={Date.now()} />
    </Card>
  );
}
