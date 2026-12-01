import { useEffect, useState } from "react";
import { Card, Input } from "@/components/ui";
import { isAndroidApp } from "@/stores/settings";
import { DEFAULT_WATCH, WATCH_EVENT_LABEL, useTradingWatch, watchApi, type WatchEvent } from "@/features/trading/trading-watch";

/**
 * Settings → Comms: Tony's trading watch (fix pass 12-01). The switch lives on the gateway, so the
 * desktop and the phone show and change the same one. Read-only towards the broker: it only sends
 * you lines about fills, stop-outs and the day's P&L; it never trades and adds nothing to Tony.
 */
export function TradingWatchCard() {
  const { view, error, load, set } = useTradingWatch();
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    void load();
  }, [load]);
  const cfg = view ?? { ...DEFAULT_WATCH, lastPoll: null, lastError: null, running: false };
  const phone = isAndroidApp();
  const sendNow = async () => {
    setNote("Asking the gateway…");
    try {
      const r = await watchApi.summaryNow();
      setNote(r.body);
    } catch (e) {
      setNote(`Couldn't get today's P&L: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return (
    <Card
      title="Trading watch"
      hint={'Tony tells you about fills, stop-outs and the day\'s P&L, as notifications in their own "Trading watch" category. Say "watch the trades" or "watch mode off". It only reads the trading desk: it never places, changes or cancels an order and loads nothing onto Tony.'}
    >
      <label className="flex items-center gap-2 text-sm text-ink">
        <input type="checkbox" checked={cfg.enabled} disabled={!view} onChange={(e) => void set({ enabled: e.target.checked })} />
        Watch the trades
      </label>
      <ul className="mt-2 space-y-1.5 text-sm text-ink-2">
        {(Object.keys(WATCH_EVENT_LABEL) as WatchEvent[]).map((k) => (
          <li key={k}>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={cfg.events[k]} disabled={!view} onChange={(e) => void set({ events: { ...cfg.events, [k]: e.target.checked } })} />
              {WATCH_EVENT_LABEL[k]}
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/5 pt-3 text-sm text-ink-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={cfg.quietHours.enabled} disabled={!view} onChange={(e) => void set({ quietHours: { ...cfg.quietHours, enabled: e.target.checked } })} />
          Quiet hours
        </label>
        <Input type="time" aria-label="Quiet hours start" className="!w-32 font-mono"
          value={cfg.quietHours.start}
          disabled={!view}
          onChange={(e) => void set({ quietHours: { ...cfg.quietHours, start: e.target.value } })}
        />
        <span className="text-ink-3">to</span>
        <Input type="time" aria-label="Quiet hours end" className="!w-32 font-mono"
          value={cfg.quietHours.end}
          disabled={!view}
          onChange={(e) => void set({ quietHours: { ...cfg.quietHours, end: e.target.value } })}
        />
      </div>
      <p className="mt-1 fs-11 text-ink-3">In quiet hours the lines are kept but don't buzz or get spoken.</p>
      <label className="mt-3 flex items-start gap-2 border-t border-white/5 pt-3 text-sm text-ink-2">
        <input type="checkbox" className="mt-1" checked={cfg.speak} disabled={!view} onChange={(e) => void set({ speak: e.target.checked })} />
        <span>Phone: Tony says each line out loud when he's idle (never over you or another reply; not while the mic is locked off).</span>
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/5 pt-3">
        <button className="pill-glass" disabled={!view} onClick={() => void sendNow()}>
          Send today's P&L now
        </button>
        <span className="fs-11 text-ink-3">
          {error
            ? `Gateway: ${error}`
            : view
              ? `${view.running ? "Watcher running" : "Watcher not running (restart the gateway to load it)"}${view.lastPoll ? ` · last check ${new Date(view.lastPoll * 1000).toLocaleTimeString()}` : ""}${view.lastError ? ` · ${view.lastError}` : ""}`
              : "Loading…"}
        </span>
      </div>
      {note && <p className="mt-2 text-sm text-ink-2">{note}</p>}
      {!phone && <p className="mt-2 fs-11 text-ink-3">Mute the category on each device under Phone notifications above (and in Android's own notification settings).</p>}
    </Card>
  );
}
