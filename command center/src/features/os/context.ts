import { useWeather } from "@/features/weather/weather-store";
import { useHealthStore } from "@/features/services/use-health";
import { gabagoolOn, useCueRun } from "@/features/cues/player";
import { cmd, isTauri, type CachedStats } from "@/lib/platform";
import { gateway } from "@/lib/gateway";
import { isAndroidApp } from "@/stores/settings";
import { useOs } from "./os-store";

/**
 * Live dashboard state as plain text for Tony's turn, so he answers "what's the
 * weather / is the droplet up / how's the GPU" from what's on screen instead of
 * claiming it has no real-time access. Rust puts it in the LIVE DASHBOARD section
 * of the turn-context block after Nic's words in the last user message (never the
 * system message, which stays byte-identical so the model reuses its cached prefix).
 */
let statsCache: { at: number; st: Awaited<ReturnType<typeof cmd<"system_stats">>> } | null = null;

type StatsLike = Pick<CachedStats, "cpuPct" | "memUsedMb" | "memTotalMb" | "gpu"> & { hostname?: string | null; netDownBps?: number | null; netUpBps?: number | null };

const mbps = (b: number) => {
  const m = (b * 8) / 1_000_000;
  return m < 10 ? m.toFixed(1) : m.toFixed(0);
};

/** The LIVE DASHBOARD "System" line (the same shape as Rust `fastpath::system_line`). */
export function systemLine(st: StatsLike): string {
  const g = st.gpu;
  const temp = g?.tempC != null ? ` · ${g.tempC.toFixed(0)}°C` : "";
  const gpu = g ? `, GPU ${g.name} ${g.utilPct.toFixed(0)}% · VRAM ${(g.vramUsedMb / 1024).toFixed(1)}/${(g.vramTotalMb / 1024).toFixed(0)} GB${temp}` : "";
  const net = st.netDownBps != null && st.netUpBps != null ? `, network down ${mbps(st.netDownBps)} / up ${mbps(st.netUpBps)} Mbps` : "";
  return `System (${st.hostname ?? "desktop"}): CPU ${st.cpuPct.toFixed(0)}%, RAM ${(st.memUsedMb / 1024).toFixed(1)}/${(st.memTotalMb / 1024).toFixed(0)} GB${gpu}${net}`;
}

/** The gateway's `/api/system/stats` (Mortadella) → the System line's input; null without CPU/RAM. Pure. */
export function remoteStatsLike(r: { hostname?: string | null; cpuPct: number | null; memUsedMb: number | null; memTotalMb: number | null; gpu: StatsLike["gpu"] | null } | null): StatsLike | null {
  if (!r || r.cpuPct == null || r.memUsedMb == null || r.memTotalMb == null) return null;
  return { hostname: r.hostname ?? "Mortadella", cpuPct: r.cpuPct, memUsedMb: r.memUsedMb, memTotalMb: r.memTotalMb, gpu: r.gpu ?? null };
}

export async function liveContext(): Promise<string> {
  const lines: string[] = [];
  const now = new Date();
  lines.push(`Local time: ${now.toLocaleString("en-CA", { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })}`);

  const w = useWeather.getState().now;
  if (w) {
    const age = Math.round((Date.now() - w.fetchedAt) / 60000);
    lines.push(`Weather (${w.place}): ${Math.round(w.tempC)}°C ${w.label}, wind ${Math.round(w.windKph)} km/h${age > 1 ? ` (updated ${age} min ago)` : ""}`);
  }

  const svc = useHealthStore.getState().services;
  if (svc.length) {
    const up = svc.filter((s) => s.up).map((s) => s.label);
    const off = svc.filter((s) => !s.up).map((s) => `${s.label} (${s.manual ? s.detail.toLowerCase() : s.detail})`);
    lines.push(`Nodes up: ${up.join(", ") || "none"}`);
    if (off.length) lines.push(`Nodes down/off: ${off.join(", ")}`);
  }

  if (isAndroidApp()) {
    // The phone's Rust side would read the PHONE's CPU / RAM: ask Mortadella through the gateway.
    try {
      const s = remoteStatsLike(await gateway("/api/system/stats", { timeoutMs: 4000 }));
      if (s) lines.push(systemLine(s));
    } catch {
      /* stats are best-effort */
    }
  } else if (isTauri()) {
    try {
      // The Rust stats cache first (fastpath.json statsCache: a background job every 5 s, so the
      // turn never waits on a live reading); else our own reading, kept 15 s (nvidia-smi is slow).
      const cached = await cmd("fastpath_stats").catch(() => null);
      if (cached) {
        lines.push(systemLine(cached));
      } else {
        if (!statsCache || Date.now() - statsCache.at > 15_000) statsCache = { at: Date.now(), st: await cmd("system_stats") };
        lines.push(systemLine(statsCache.st));
      }
    } catch {
      /* stats are best-effort */
    }
  }

  const cfg = useOs.getState().cfg;
  if (cfg) {
    lines.push(
      `Compute mode: ${cfg.compute.mode.toUpperCase()}${cfg.privacy.killSwitch ? " · KILL SWITCH ON (local only)" : ""} · droplet ${cfg.droplet.enabled ? "enabled" : "off (manual)"}`,
    );
  }
  const run = useCueRun.getState();
  lines.push(`Gabagool mode: ${gabagoolOn(run) ? `ON (${run.running})` : "OFF"}`);
  return lines.join("\n");
}
