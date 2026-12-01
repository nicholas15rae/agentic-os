import { useEffect, useState } from "react";
import { Smartphone, Undo2 } from "lucide-react";
import { ackHandoff, expiresText, pendingHandoffs, useHandoffs } from "@/features/maps/handoff-listener";
import { SENT_POLL_MS, syncSentHandoffs } from "@/features/maps/handoff-desktop";

/**
 * Desktop Maps widget: directions sent to the phone that it hasn't opened yet (10.4). Polls only
 * while the widget is showing and the window is visible. Withdraw acks the hand-off "dismissed".
 */
export default function SentToPhone() {
  const state = useHandoffs();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const run = () => {
      if (document.hidden) return;
      setNow(Date.now());
      void syncSentHandoffs();
    };
    run();
    const t = window.setInterval(run, SENT_POLL_MS);
    document.addEventListener("visibilitychange", run);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", run);
    };
  }, []);
  const items = pendingHandoffs(state, now);
  if (!items.length) return null;
  return (
    <ul className="mt-2 space-y-1" aria-label="Waiting on your phone">
      {items.slice(0, 3).map((it) => (
        <li key={it.id} className="flex items-center gap-1.5 fs-11 text-ink-2">
          <Smartphone size={12} className="shrink-0 text-ink-3" />
          <span className="min-w-0 flex-1 truncate">
            Waiting on your phone: <span className="text-ink">{it.label}</span> <span className="text-ink-3">· {expiresText(it, now)}</span>
          </span>
          <button onClick={() => void ackHandoff(it.id, "dismissed")} className="pill-glass !h-6 !px-2 fs-10" title="Take it back: the phone won't offer it">
            <Undo2 size={11} /> Withdraw
          </button>
        </li>
      ))}
    </ul>
  );
}
