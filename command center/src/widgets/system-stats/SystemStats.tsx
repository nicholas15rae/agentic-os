import { useEffect } from "react";
import type { WidgetProps } from "@/core/widgets/types";
import { Empty, Meter, StatusDot, WidgetHeader } from "@/components/WidgetHeader";
import { cmd, isTauri } from "@/lib/platform";
import { api, gateway, GatewayError } from "@/lib/gateway";
import { isDesktopApp } from "@/stores/settings";
import { usePoll } from "@/lib/use-poll";
import { useServicesHealth } from "@/features/services/use-health";

export default function SystemStats({ config, setConfig, setBadge }: WidgetProps<{ pollMs: number; showPhone?: boolean }>) {
  // The desktop app shows its own PC. The phone (and the browser) show Mortadella through the
  // gateway; the phone's own numbers are an optional second line.
  if (isDesktopApp()) return <DesktopStats pollMs={config.pollMs} setBadge={setBadge} />;
  return <MortadellaStats showPhone={!!config.showPhone} onTogglePhone={() => setConfig({ showPhone: !config.showPhone })} setBadge={setBadge} />;
}

/** GET /api/system/stats (server.py + system_stats.py). */
interface RemoteStats {
  hostname: string | null;
  cpuPct: number | null;
  cpuTempC: number | null;
  memUsedMb: number | null;
  memTotalMb: number | null;
  gpu: { name: string; utilPct: number; vramUsedMb: number; vramTotalMb: number; tempC: number | null } | null;
  at: number;
}

function MortadellaStats({ showPhone, onTogglePhone, setBadge }: { showPhone: boolean; onTogglePhone: () => void; setBadge?: (b: string | null) => void }) {
  const { data, error } = usePoll(async () => {
    try {
      return { s: await gateway<RemoteStats>("/api/system/stats", { timeoutMs: 6000 }), old: false };
    } catch (e) {
      // The gateway still runs code from before this endpoint (until its next restart).
      if (e instanceof GatewayError && e.status === 404) return { s: null, old: true };
      throw e;
    }
  }, 5000);
  const s = data?.s ?? null;
  const cpu = s?.cpuPct != null ? Math.round(s.cpuPct) : null;
  useEffect(() => setBadge?.(cpu == null ? null : `${cpu}%`), [cpu, setBadge]);
  const name = s?.hostname || "Mortadella";
  if (error) return <Empty>Can’t reach Mortadella’s gateway. Check NetBird and the URL in Settings.</Empty>;
  if (data?.old) return <GatewayStats note="Mortadella’s CPU, RAM and GPU show here after the gateway’s next restart." />;
  if (!s) return <WidgetHeader title="Mortadella" />;
  const g = s.gpu;
  const temp = (t: number | null | undefined) => (t != null ? ` · ${Math.round(t)}°C` : "");
  return (
    <div className="space-y-3">
      <WidgetHeader title={name} status={<StatusDot tone="ok" label="Live" />} />
      {cpu != null && <Row label={`CPU${temp(s.cpuTempC)}`} value={`${cpu}%`} pct={cpu} />}
      {s.memUsedMb != null && s.memTotalMb ? <Row label="RAM" value={`${(s.memUsedMb / 1024).toFixed(1)} / ${(s.memTotalMb / 1024).toFixed(0)}G`} pct={(s.memUsedMb / s.memTotalMb) * 100} /> : null}
      {g ? (
        <>
          <Row label={`${g.name.replace(/NVIDIA GeForce /i, "")}${temp(g.tempC)}`} value={`${Math.round(g.utilPct)}%`} pct={g.utilPct} tone="amber" />
          <Row label="VRAM" value={`${(g.vramUsedMb / 1024).toFixed(1)} / ${(g.vramTotalMb / 1024).toFixed(0)}G`} pct={(g.vramUsedMb / g.vramTotalMb) * 100} tone="amber" />
        </>
      ) : (
        <p className="font-mono fs-11 text-ink-3">No NVIDIA GPU reported</p>
      )}
      {isTauri() && <PhoneLine on={showPhone} onToggle={onTogglePhone} />}
    </div>
  );
}

/** The phone's own numbers, one optional line under Mortadella's. */
function PhoneLine({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const { data } = usePoll(() => (on ? cmd("system_stats") : Promise.resolve(null)), on ? 10_000 : 3_600_000, [on]);
  return (
    <div className="flex items-center gap-2 border-t border-white/5 pt-2 fs-11 text-ink-3">
      <button className="underline-offset-2 hover:underline" onClick={onToggle}>
        {on ? "This phone:" : "Show this phone"}
      </button>
      {on && data && (
        <span className="font-mono tabular">
          CPU {Math.round(data.cpuPct)}% · RAM {(data.memUsedMb / 1024).toFixed(1)}/{(data.memTotalMb / 1024).toFixed(0)}G
        </span>
      )}
    </div>
  );
}

function DesktopStats({ pollMs, setBadge }: { pollMs: number; setBadge?: (b: string | null) => void }) {
  const { data, error } = usePoll(() => cmd("system_stats"), pollMs);
  // App-icon live value: CPU load.
  const cpu = data ? Math.round(data.cpuPct) : null;
  useEffect(() => setBadge?.(cpu == null ? null : `${cpu}%`), [cpu, setBadge]);
  if (error) return <Empty>Telemetry error: {error}</Empty>;
  if (!data) return <WidgetHeader title="System" />;
  const memPct = (data.memUsedMb / data.memTotalMb) * 100;
  const gpu = data.gpu;
  const vramPct = gpu ? (gpu.vramUsedMb / gpu.vramTotalMb) * 100 : 0;
  return (
    <div className="space-y-3">
      <WidgetHeader title={data.hostname ?? "System"} status={<StatusDot tone="ok" label="Live" />} />
      <Row label="CPU" value={`${data.cpuPct.toFixed(0)}%`} pct={data.cpuPct} />
      <Row label="RAM" value={`${(data.memUsedMb / 1024).toFixed(1)} / ${(data.memTotalMb / 1024).toFixed(0)}G`} pct={memPct} />
      {gpu ? (
        <>
          <Row label={gpu.name.replace(/NVIDIA GeForce /i, "")} value={`${gpu.utilPct.toFixed(0)}%`} pct={gpu.utilPct} tone="amber" />
          <Row label="VRAM" value={`${(gpu.vramUsedMb / 1024).toFixed(1)} / ${(gpu.vramTotalMb / 1024).toFixed(0)}G`} pct={vramPct} tone="amber" />
        </>
      ) : (
        <p className="font-mono fs-11 text-ink-3">No NVIDIA GPU detected (nvidia-smi)</p>
      )}
      <NodeStrip />
    </div>
  );
}

/** One dot per live-probed node, so telemetry and node health sit together. */
function NodeStrip() {
  const { services } = useServicesHealth();
  if (!services.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-white/5 pt-2.5">
      <span className="label-caps mr-1 text-ink-3">Nodes</span>
      {services.map((s) => (
        <span key={s.id} title={`${s.label}: ${s.up ? "up" : s.detail}`} className={`size-2 rounded-full ${s.up ? "bg-teal shadow-[0_0_6px_#00e5c3]" : "bg-alert/80"}`} />
      ))}
      <span className="ml-auto font-mono fs-10.5 text-ink-3">
        {services.filter((s) => s.up).length}/{services.length}
      </span>
    </div>
  );
}

function Row({ label, value, pct, tone = "teal" }: { label: string; value: string; pct: number; tone?: "teal" | "amber" }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="label-caps truncate text-ink-2">{label}</span>
        <span className={`font-mono text-sm tabular ${tone === "amber" ? "text-amber-soft" : "text-teal-soft"}`}>{value}</span>
      </div>
      <Meter value={pct} tone={pct > 90 ? "alert" : tone} />
    </div>
  );
}

function GatewayStats({ note }: { note?: string }) {
  const { data, error } = usePoll(async () => {
    const t = performance.now();
    await api.status();
    return Math.round(performance.now() - t);
  }, 10_000);
  return (
    <div>
      <WidgetHeader title="Gateway" status={<StatusDot tone={error ? "down" : data != null ? "ok" : "idle"} label={error ? "Offline" : "Online"} />} />
      {error ? (
        <Empty>Can’t reach the desktop gateway. Check NetBird and the URL in Settings.</Empty>
      ) : (
        <p className="font-mono text-2xl text-teal-soft tabular">{data ?? "—"} <span className="text-sm text-ink-3">ms RTT</span></p>
      )}
      <p className="mt-2 text-xs text-ink-3">{note ?? "Full CPU/GPU telemetry is available in the desktop app."}</p>
    </div>
  );
}
