import { useEffect } from "react";
import type { WidgetProps } from "@/core/widgets/types";
import { Empty, StatusDot, WidgetHeader } from "@/components/WidgetHeader";
import { useSettings } from "@/stores/settings";
import { ReportRow, useDevDetail } from "@/features/snapshots/ReportViews";
import { useReports } from "@/features/snapshots/store";

const DEFAULT_PREFS = { showOnLogin: true, tonyMessage: true, reconnectAfterSec: 60 };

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
        <button type="button" className="pill-glass !h-7 !px-2 fs-11 ml-auto" onClick={() => useSettings.getState().set({ systemReports: { ...DEFAULT_PREFS } })}>
          Reset
        </button>
      </div>
    </div>
  );
}
