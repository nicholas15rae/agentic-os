import { useEffect, useRef, useState } from "react";
import { hasCachedData, syncLiveCollections } from "@/lib/cc-api";
import { GatewayPopover } from "./GatewayPopover";
import { connectionView } from "./health";
import { reconnectGateway, startHealth, useHealth } from "./health-store";

/**
 * The calm connection indicator (UI redesign Phase 1, item 5): a small Online / Reconnecting /
 * Local cache pill that replaces the red "Gateway unreachable" banners. Never red. A tap while the
 * gateway is down tries again now; otherwise it opens the gateway details. It starts the
 * heartbeat itself (startHealth is idempotent), so it works wherever it is mounted.
 */
export function ConnectionPill({ className = "" }: { className?: string }) {
  useEffect(startHealth, []);
  const health = useHealth((s) => s.health);
  const webview = useHealth((s) => s.webview);
  const browserOnline = useHealth((s) => s.browserOnline);
  const v = connectionView(health, { hasCachedData: hasCachedData(), browserOnline, webview });
  const [open, setOpen] = useState(false);
  const [trying, setTrying] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);

  const reconnect = async () => {
    if (trying) return;
    setTrying(true);
    try {
      const after = await reconnectGateway();
      if (after.state === "online" || after.state === "slow") await syncLiveCollections();
    } catch {
      /* the heartbeat keeps trying on its own; the pill already says so */
    } finally {
      setTrying(false);
    }
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        data-connection={v.kind}
        onClick={() => (v.down ? void reconnect() : setOpen((o) => !o))}
        aria-label={`Connection: ${v.label}. ${v.down ? "Tap to try again now" : "Tap for gateway details"}`}
        title={v.title}
        aria-expanded={v.down ? undefined : open}
        aria-haspopup={v.down ? undefined : "dialog"}
        className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-2.5 fs-11 ${v.tone === "ok" ? "text-ink-2" : v.tone === "warn" ? "text-amber-light" : "text-ink-3"} ${className}`}
      >
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${v.dot}`} />
        <span className="whitespace-nowrap">{trying ? "Reconnecting" : v.label}</span>
      </button>
      {open && !v.down && <GatewayPopover anchor={btn} health={health} onClose={() => setOpen(false)} onReset={() => void reconnect()} />}
    </>
  );
}
