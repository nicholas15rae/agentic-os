import { useState } from "react";
import { Loader2, Power, RefreshCw } from "lucide-react";
import { StatusDot, WidgetHeader } from "@/components/WidgetHeader";
import { GatewayNotice, calmText } from "@/components/GatewayNotice";
import { NETWORK_MESSAGE, isOfflineError } from "@/lib/gateway";
import { cmd } from "@/lib/platform";
import { isDesktopApp } from "@/stores/settings";
import { useServicesHealth } from "@/features/services/use-health";

const TAG: Record<string, string> = { local: "LOCAL", cloud: "CLOUD", "agentic-os": "AGENT", stt: "STT", tts: "TTS", n8n: "N8N" };

/**
 * A node row's tone. The gateway that only can't be reached right now (no answer / timed out) is
 * calm (amber dot, muted "Reconnecting" text), never red; every real error (401 / 403, a server
 * error, a service down) stays red. On the desktop app the gateway is local: down there is real
 * (server.py stopped, with its Start button), so it stays red. Pure.
 */
export function nodeTone(s: { id: string; up: boolean; manual?: boolean; detail?: string }, desktop: boolean): "up" | "idle" | "calm" | "down" {
  if (s.up) return "up";
  if (s.manual) return "idle";
  if (!desktop && s.id === "gateway" && isOfflineError(s.detail || NETWORK_MESSAGE)) return "calm";
  return "down";
}

/**
 * The widget header's dot. A health fetch that failed only because the phone / browser can't reach
 * the gateway is amber (the calm row below says why), never red; on the desktop app a failed fetch
 * of the local gateway is real, so it stays red (as nodeTone). Pure.
 */
export function headerTone(error: string | null | undefined, desktop: boolean, up: number, total: number): "down" | "warn" | "ok" | "idle" {
  if (error) return !desktop && isOfflineError(error) ? "warn" : "down";
  return up === total && up ? "ok" : up ? "warn" : "idle";
}
/** Every node is shown green only after a real probe answered (not just "configured"). */
export default function AgentNodes() {
  const { services, error, refresh, at } = useServicesHealth();
  const [starting, setStarting] = useState<string | null>(null);
  const up = services.filter((s) => s.up).length;
  const gateway = services.find((s) => s.id === "gateway");

  const desktop = isDesktopApp();
  const startGateway = async () => {
    if (!desktop) {
      // Phone / browser: the gateway runs on the PC. Re-test it and show the real reason.
      setStarting("Starting test…");
      await refresh();
      setStarting(null);
      return;
    }
    setStarting("Starting gateway…");
    try {
      const r = await cmd("gateway_ensure");
      setStarting(r.up ? null : r.detail);
      await refresh();
    } catch (e) {
      setStarting(String(e));
    }
  };

  return (
    <div className="flex h-full flex-col">
      <WidgetHeader
        title="Active nodes"
        status={
          <>
            <StatusDot tone={headerTone(error, desktop, up, services.length)} label={at ? `${up}/${services.length} up` : "probing"} />
            <button aria-label="Re-check nodes" onClick={() => void refresh()} className="grid size-6 place-items-center rounded-full text-ink-3 hover:text-ink">
              <RefreshCw size={11} />
            </button>
          </>
        }
      />
      {gateway && !gateway.up && (
        <button onClick={() => void startGateway()} disabled={!!starting && starting.startsWith("Starting")} className="pill-primary mb-2 !h-8 w-full text-xs">
          {starting?.startsWith("Starting") ? <Loader2 size={13} className="animate-spin" /> : desktop ? <Power size={13} /> : <RefreshCw size={13} />}{" "}
          {desktop ? "Start gateway (server.py)" : "Test gateway connection"}
        </button>
      )}
      {gateway && !gateway.up && !desktop && (
        <GatewayNotice error={gateway.detail || "Gateway unreachable"} hasData={false} className="mb-2">
          <p className="mb-2 fs-11 text-alert">{gateway.detail}</p>
        </GatewayNotice>
      )}
      {starting && !starting.startsWith("Starting") && <p className="mb-2 fs-11 text-alert">{starting}</p>}
      <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
        {services.map((s) => {
          const tone = nodeTone(s, desktop);
          return (
            <li key={s.id} title={s.detail} className="flex items-center gap-2.5 rounded-full border border-white/[0.06] bg-white/[0.02] px-3 py-1.5">
              <span className={`size-1.5 shrink-0 rounded-full ${tone === "up" ? "bg-teal shadow-[0_0_6px_#00e5c3]" : tone === "idle" ? "bg-ink-3" : tone === "calm" ? "bg-amber" : "bg-alert"}`} />
              <span className="truncate font-mono fs-12.5 text-ink">{s.label}</span>
              <span data-node-tone={tone} className={`truncate font-mono fs-10.5 ${tone === "down" ? "text-alert/80" : "text-ink-3"}`}>
                {s.up ? `${s.latencyMs}ms` : tone === "calm" ? calmText(false) : s.detail}
              </span>
              <span className="label-caps ml-auto shrink-0 text-amber-soft">{TAG[s.kind] ?? s.kind.toUpperCase()}</span>
            </li>
          );
        })}
        {!services.length && <li className="text-sm text-ink-3">{error ?? "Probing services…"}</li>}
      </ul>
    </div>
  );
}
