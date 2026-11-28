import type { ReactNode } from "react";
import { BatteryLow } from "lucide-react";
import { REASON_TEXT, resolveSaver, useSaver } from "@/lib/saver";

/**
 * Section 27.6: a heavy view (3D) paused while the battery / data saver is on, with "Show anyway"
 * (for this session). Children aren't mounted at all while paused, so nothing renders or downloads.
 */
export function SaverPause({ what, id, children }: { what: string; id: string; children: ReactNode }) {
  // Plain values only: a selector returning a new object each time re-renders forever.
  const active = useSaver((s) => resolveSaver(s).active);
  const why = useSaver((s) => resolveSaver(s).reasons.map((r) => REASON_TEXT[r]).join(", "));
  const allowed = useSaver((s) => s.allowed.includes(id));
  if (!active || allowed) return <>{children}</>;
  return (
    <div className="grid h-full min-h-40 place-items-center p-6 text-center">
      <div className="max-w-xs space-y-2">
        <BatteryLow size={22} className="mx-auto text-amber-soft" aria-hidden />
        <p className="text-sm text-ink">{what} paused to save battery and data</p>
        <p className="fs-11 text-ink-3">Saver is on ({why}).</p>
        <button className="pill-glass" onClick={() => useSaver.getState().allow(id)}>
          Show anyway
        </button>
      </div>
    </div>
  );
}
