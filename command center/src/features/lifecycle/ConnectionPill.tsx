import { useEffect, useRef, useState } from "react";
import { hasCachedData, syncLiveCollections } from "@/lib/cc-api";
import { GatewayPopover } from "./GatewayPopover";
import { connectionView } from "./health";
import { reconnectGateway, startHealth, useHealth } from "./health-store";
import { isDesktopApp, needsPairing, useSettings } from "@/stores/settings";
import { requestSettingsTab } from "@/sections/settings/settings-tab";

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
  const unpaired = useSettings((s) => !isDesktopApp() && needsPairing(s.gatewayUrl));
  // The desktop app's gateway is loopback: its own network being down is not an outage.
  const v = connectionView(health, { hasCachedData: hasCachedData(), browserOnline: browserOnline || isDesktopApp(), webview, needsPairing: unpaired });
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

  // Unpaired: open Settings → Services, where the gateway address and token are entered.
  const openPairing = () => {
    requestSettingsTab("services");
    // Loaded on tap: the nav store reads `location` at import, and this pill renders anywhere.
    void import("@/stores/nav").then(({ useNav }) => useNav.getState().go("settings"));
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        data-connection={v.kind}
        onClick={() => (v.kind === "pairing" ? openPairing() : v.down ? void reconnect() : setOpen((o) => !o))}
        aria-label={`Connection: ${v.label}. ${v.kind === "pairing" ? "Tap to open the gateway settings" : v.down ? "Tap to try again now" : "Tap for gateway details"}`}
        title={v.title}
        aria-expanded={v.down || v.kind === "pairing" ? undefined : open}
        aria-haspopup={v.down || v.kind === "pairing" ? undefined : "dialog"}
        className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-2.5 fs-11 ${v.tone === "ok" ? "text-ink-2" : v.tone === "warn" ? "text-amber-light" : "text-ink-3"} ${className}`}
      >
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${v.dot}`} />
        <span className="whitespace-nowrap">{trying ? "Reconnecting" : v.label}</span>
      </button>
      {open && !v.down && v.kind !== "pairing" && <GatewayPopover anchor={btn} health={health} onClose={() => setOpen(false)} onReset={() => void reconnect()} />}
    </>
  );
}
