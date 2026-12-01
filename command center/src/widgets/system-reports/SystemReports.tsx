import { useEffect } from "react";
import type { WidgetProps } from "@/core/widgets/types";
import { Empty, StatusDot, WidgetHeader } from "@/components/WidgetHeader";
import { SYSTEM_REPORTS_DEFAULTS, useSettings } from "@/stores/settings";
import { ReportRow, useDevDetail } from "@/features/snapshots/ReportViews";
import { useReports } from "@/features/snapshots/store";

/** The history of what-happened reports. Normal mode: one line each + Details; Dev mode: details open. */
export default function SystemReports({ config, setBadge }: WidgetProps<{ limit: number }>) {
  const { reports, loaded, error, load } = useReports();
  const dev = useDevDetail();
  const prefs = useSettings((s) => s.systemReports);
  const unseen = reports.filter((r) => !r.seen).length;
  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);
  useEffect(() => setBadge?.(unseen ? String(unseen) : null), [unseen, setBadge]);
  const setPrefs = (p: Partial<typeof prefs>) => useSettings.getState().set({ systemReports: { ...prefs, ...p } });
  const list = reports.slice(0, Math.max(1, config.limit || 10));
  return (
    <div className="flex h-full min-h-0 flex-col">
      <WidgetHeader title="System reports" status={<StatusDot tone={unseen ? "warn" : "ok"} label={unseen ? `${unseen} new` : dev ? "Dev detail" : "All read"} />} />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
        {error && !reports.length ? (
          <Empty>Can’t read the reports from the gateway yet. They show here after its next restart.</Empty>
        ) : !list.length ? (
          <Empty>Nothing has gone down since snapshots started. A crash, power cut, restart or lost connection files a report here.</Empty>
        ) : (
          list.map((r) => <ReportRow key={`${r.id}-${dev}`} r={r} dev={dev} onDismiss={r.seen ? undefined : () => void useReports.getState().dismiss(r.id)} />)
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-white/10 pt-2 fs-11 text-ink-3">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={prefs.showOnLogin} onChange={(e) => setPrefs({ showOnLogin: e.target.checked })} /> Show on login
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={prefs.tonyMessage} onChange={(e) => setPrefs({ tonyMessage: e.target.checked })} /> Tony says it
        </label>
        <label className="flex items-center gap-1.5" title="How long the gateway must be unreachable before getting it back files a reconnect report">
          Reconnect report after
          <input
            type="number"
            min={10}
            max={3600}
            step={10}
            className="w-16 rounded bg-transparent px-1 font-mono fs-11 text-ink ring-1 ring-white/10"
            key={prefs.reconnectAfterSec}
            defaultValue={prefs.reconnectAfterSec}
            onBlur={(e) => {
              const v = Math.round(Number(e.target.value));
              const next = Number.isFinite(v) && e.target.value !== "" ? Math.min(3600, Math.max(10, v)) : prefs.reconnectAfterSec;
              if (next !== prefs.reconnectAfterSec) setPrefs({ reconnectAfterSec: next });
              else e.target.value = String(next);
            }}
          />
          s
        </label>
        <button type="button" className="pill-glass !h-7 !px-2 fs-11 ml-auto" onClick={() => useSettings.getState().set({ systemReports: { ...SYSTEM_REPORTS_DEFAULTS } })}>
          Reset
        </button>
      </div>
    </div>
  );
}
