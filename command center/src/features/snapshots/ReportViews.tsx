import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Activity, ChevronDown, X } from "lucide-react";
import { StatusDot } from "@/components/WidgetHeader";
import { useModes } from "@/features/modes/modes-store";
import { STATE_TONE, STATE_WORD, tone, when, type SystemReport } from "./report";
import { useReports } from "./store";

/** Dev mode (the active Tony mode carries `debug_info`): reports open with their full detail. */
export const useDevDetail = () => useModes((s) => !!s.effective.debug_info);

const TONE_LABEL = { ok: "Recovered", warn: "Check", down: "Needs you" } as const;

/** One report's full detail: what went down, the last snapshot, crash log, recovered, needs Nic, connectors. */
export function ReportDetail({ r }: { r: SystemReport }) {
  return (
    <div className="space-y-2 fs-12 leading-relaxed text-ink-2">
      <p className="text-ink">{r.what}</p>
      {r.downAt ? (
        <Line label="Went down">{when(r.downAt)}</Line>
      ) : null}
      <Line label="Last snapshot before">{r.lastSnapshot}</Line>
      {r.crashLog.length > 0 && (
        <Line label="Crash log">
          <ul className="space-y-0.5 font-mono fs-11">
            {r.crashLog.map((c, i) => (
              <li key={i}>
                {when(c.at)} · {c.source}: {c.text}
              </li>
            ))}
          </ul>
        </Line>
      )}
      {r.recovered.length > 0 && <Line label="Back on its own">{r.recovered.join(", ")}</Line>}
      {r.reconnectedOnRetry.length > 0 && <Line label="Back on a second check">{r.reconnectedOnRetry.join(", ")}</Line>}
      <Line label="Needs you">{r.needsNic.length ? r.needsNic.join(", ") : "nothing"}</Line>
      {r.stillDown?.length ? <Line label="Still down, as before">{r.stillDown.join(", ")}</Line> : null}
      {r.connectors.length > 0 && (
        <div>
          <span className="label-caps text-ink-3">Connectors</span>
          <ul className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
            {r.connectors.map((c) => (
              <li key={c.id} className="flex min-w-0 items-center gap-2" title={c.detail}>
                <StatusDot tone={STATE_TONE[c.state] ?? "idle"} label={c.label} />
                <span className="ml-auto shrink-0 font-mono fs-11 text-ink-3">{STATE_WORD[c.state] ?? c.state}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="fs-11 text-ink-3">{r.note}</p>
    </div>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <span className="label-caps mr-1.5 text-ink-3">{label}</span>
      {children}
    </div>
  );
}

/** One report as a row: a one-line summary and a Details toggle (open by default in Dev mode). */
export function ReportRow({ r, dev, onDismiss }: { r: SystemReport; dev: boolean; onDismiss?: () => void }) {
  const [open, setOpen] = useState(dev);
  const t = tone(r);
  return (
    <div className="min-w-0">
      <div className="flex items-start gap-2">
        <StatusDot tone={t} label={TONE_LABEL[t]} />
        <p className="min-w-0 flex-1 fs-12 text-ink">
          <span className="font-mono text-ink-3">{when(r.at)} · </span>
          {r.oneLine}
        </p>
        <button type="button" className="pill-glass !h-7 !px-2 fs-11 shrink-0" aria-expanded={open} onClick={() => setOpen(!open)}>
          Details <ChevronDown size={12} className={open ? "rotate-180" : ""} />
        </button>
        {onDismiss && (
          <button type="button" className="pill-glass !h-7 !w-7 !p-0 shrink-0" aria-label="Got it" title="Got it" onClick={onDismiss}>
            <X size={12} />
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 border-t border-white/10 pt-2">
          <ReportDetail r={r} />
        </div>
      )}
    </div>
  );
}

/**
 * The first screen after login (and after a reconnect): the newest unseen report, on top of the
 * page, until Nic dismisses it. Turned off with Settings `systemReports.showOnLogin`.
 */
export function SystemReportNotice() {
  const id = useReports((s) => s.notice);
  const r = useReports((s) => s.reports.find((x) => x.id === s.notice) ?? null);
  const dev = useDevDetail();
  if (!id || !r) return null;
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className="glass fixed left-1/2 top-16 z-[70] max-h-[70dvh] w-[min(620px,calc(100%-32px))] -translate-x-1/2 overflow-y-auto rounded-[var(--radius-card)] p-4"
    >
      <div className="mb-2 flex items-center gap-2">
        <Activity size={14} className="text-[rgb(var(--cc-accent-rgb))]" />
        <h2 className="label-caps text-ink-2">What happened</h2>
        <span className="ml-auto font-mono fs-11 text-ink-3">{r.title}</span>
      </div>
      <ReportRow key={r.id} r={r} dev={dev} onDismiss={() => void useReports.getState().dismiss(r.id)} />
    </div>,
    document.body,
  );
}
