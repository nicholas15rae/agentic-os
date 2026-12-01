import { useEffect, useState } from "react";
import { Cloud, Cpu, Layers, ShieldAlert, ShieldCheck, ShieldOff, ShieldQuestion } from "lucide-react";
import { type ComputeMode } from "@/lib/platform";
import { KILL_CONFIRM_MS, KILL_PRESSES, killStageLabel } from "@/features/trading/kill-switch-core";
import { isGatewayDown, onGatewayBack, useHealth } from "@/features/lifecycle/health-store";
import { useToasts } from "@/features/reminders/notify";
import { PHONE_READ_ONLY } from "@/sections/settings/use-providers";
import { engageLockdown, killSwitchActsOnPc, killSwitchPress, PC_OFF_ONLY, shownKillState } from "./lockdown";
import { useNav } from "@/stores/nav";
import { useSettings } from "@/stores/settings";
import { useOs } from "./os-store";

const MODES: { id: ComputeMode; label: string; short: string; icon: typeof Cpu; hint: string }[] = [
  { id: "local", label: "Local only", short: "LOCAL", icon: Cpu, hint: "Air-gapped inference: LM Studio + local AnythingLLM only. Every cloud call is blocked." },
  { id: "hybrid", label: "Hybrid auto-overflow", short: "HYBRID", icon: Layers, hint: "Local first; a turn moves to the droplet / cloud when VRAM is over the threshold or the prompt is huge." },
  { id: "cloud", label: "Cloud / droplet priority", short: "CLOUD", icon: Cloud, hint: "Remote first, keeping the RTX 3060 free; local stays as the fallback." },
];

/** LOCAL · HYBRID · CLOUD — one click (top bar + Services). */
export function ComputeModeSwitch({ compact = false }: { compact?: boolean }) {
  const cfg = useOs((s) => s.cfg);
  const patch = useOs((s) => s.patch);
  if (!cfg) return null;
  return (
    <div role="radiogroup" aria-label="Compute mode" className={`glass-thin flex h-11 items-center gap-0.5 rounded-full p-1 ${compact ? "" : "w-fit"}`}>
      {MODES.map((m) => {
        const on = cfg.compute.mode === m.id;
        const Icon = m.icon;
        return (
          <button
            key={m.id}
            role="radio"
            aria-checked={on}
            title={`${m.label} — ${m.hint}`}
            onClick={() => !on && void patch({ compute: { mode: m.id } })}
            className={`flex h-9 items-center gap-1.5 rounded-full px-3 font-mono fs-11 font-semibold tracking-wider transition-colors ${
              on ? (m.id === "local" ? "bg-teal/20 text-teal" : m.id === "cloud" ? "bg-volt/15 text-volt" : "bg-amber/20 text-amber-light") : "text-ink-3 hover:text-ink"
            }`}
          >
            <Icon size={13} />
            {compact ? m.short : m.label}
          </button>
        );
      })}
    </div>
  );
}

/** How often the phone re-reads the PC's kill switch while it is showing (and the gateway is up). */
const PC_STATE_POLL_MS = 60_000;

/**
 * Instant local lockdown: severs cloud, verifier, overseer, droplet and ElevenLabs traffic.
 * Engaging takes a deliberate 3-click ARM → CONFIRM → EXECUTE KILL sequence (each click within
 * 4 s of the last, so a stray click resets; a deliberate one fires in well under 2 s).
 *
 * Desktop: Rust `security_lockdown_engage` (audited + alerted; allowed even mid-step-up).
 * Disengaging is a settings change: it needs a step-up PIN (the Rust gate asks).
 *
 * Phone (mobile pass unit 0): the same sequence engages the PC's lockdown through the gateway
 * (./lockdown.ts) and the switch shows the PC's real state. Turning it off is refused ("turn it
 * off on the PC"); if the PC can't be reached it says so and never shows a phone-only Lockdown.
 * Shown at every width, 44 px icon-only below xl (the stage word joins it from sm while armed).
 */
export function KillSwitch() {
  const cfg = useOs((s) => s.cfg);
  const patch = useOs((s) => s.patch);
  const [pressed, setPressed] = useState(0);
  const [busy, setBusy] = useState(false);
  const remote = killSwitchActsOnPc();
  useEffect(() => {
    if (!pressed) return;
    const t = window.setTimeout(() => setPressed(0), KILL_CONFIRM_MS);
    return () => window.clearTimeout(t);
  }, [pressed]);
  // Phone: keep the PC's state fresh while the switch is on screen (the HUD-style pause rules),
  // and read it again as soon as the gateway is back after an outage.
  useEffect(() => {
    if (!remote) return;
    const load = () => !document.hidden && !isGatewayDown() && void useOs.getState().load();
    load();
    const iv = window.setInterval(load, PC_STATE_POLL_MS);
    document.addEventListener("visibilitychange", load);
    const offBack = onGatewayBack(load);
    return () => {
      window.clearInterval(iv);
      document.removeEventListener("visibilitychange", load);
      offBack();
    };
  }, [remote]);
  // The last read of the PC's config failed (PHONE_READ_ONLY is a refused edit, not a failed read).
  const readFailed = useOs((s) => s.error !== null && s.error !== PHONE_READ_ONLY);
  const gatewayDown = useHealth(() => isGatewayDown());
  // null = the PC's state isn't known (not read yet, the last read failed, or the gateway is down):
  // never shown as Lockdown, and never a stale value.
  const on = shownKillState({ cfgOn: cfg ? cfg.privacy.killSwitch : null, actsOnPc: remote, readFailed, gatewayDown });
  const toast = (title: string, body: string, tone: "error" | "warn" | "info") => useToasts.getState().push({ title, body, tone });
  const press = () => {
    const step = killSwitchPress({ on, pressed, busy, actsOnPc: remote });
    switch (step.kind) {
      case "busy":
        return;
      case "refuse-off":
        return void toast("Kill switch stays on", PC_OFF_ONLY, "warn");
      case "disengage":
        return void patch({ privacy: { killSwitch: false } }).catch(() => undefined);
      case "arm":
        return setPressed(step.pressed);
      case "engage":
        setPressed(0);
        setBusy(true);
        void engageLockdown(remote ? "phone top bar 3-click" : "front-page 3-click")
          .then((r) => {
            if (!r.engaged) toast(r.pending ? "Lockdown on its way" : "Lockdown NOT engaged", r.message, r.pending ? "warn" : "error");
          })
          .finally(() => setBusy(false));
    }
  };
  const armed = pressed > 0 && on !== true;
  const where = remote ? "the PC's " : "";
  const label = busy ? "Engaging" : on ? "Lockdown" : armed ? killStageLabel(pressed) : "Kill switch";
  const aria = busy
    ? `Kill switch: engaging ${where}lockdown`
    : on
      ? `Kill switch on (${where}lockdown)${remote ? ". Turn it off on the PC" : ""}`
      : armed
        ? `Kill switch: click to ${killStageLabel(pressed)}`
        : `Kill switch: click 3 times to engage${remote ? " the PC's lockdown" : ""}${on === null && remote ? " (the PC's state is unknown)" : ""}`;
  return (
    <button
      {...safety("kill-switch")}
      role="switch"
      aria-checked={on === true}
      aria-busy={busy || undefined}
      aria-label={aria}
      data-kill-state={on === null ? "unknown" : on ? "on" : "off"}
      onClick={press}
      title={
        on
          ? remote
            ? "The PC's kill switch is ON: everything stays on 127.0.0.1. Turn it off on the PC (it needs your PIN)."
            : "Kill switch ON — everything stays on 127.0.0.1. Click to restore cloud routing (needs your PIN)."
          : armed
            ? `${KILL_PRESSES - pressed} more click${KILL_PRESSES - pressed === 1 ? "" : "s"} within ${KILL_CONFIRM_MS / 1000} s to engage the lockdown`
            : remote
              ? `Outbound cloud kill switch for the PC — ARM → CONFIRM → EXECUTE (3 taps)${on === null ? ". The PC's state can't be read right now." : ""}`
              : "Outbound cloud kill switch — ARM → CONFIRM → EXECUTE (3 clicks) for instant local lockdown"
      }
      className={`relative flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full px-3.5 transition-colors max-sm:w-11 max-sm:px-0 ${
        on ? "bg-alert/90 text-white shadow-[0_0_18px_rgba(255,77,77,0.55)]" : armed || busy ? "bg-alert/40 text-white ring-2 ring-alert" : on === null && remote ? "glass-thin text-ink-3" : "glass-thin text-ink-2 hover:text-ink"
      }`}
    >
      {on ? <ShieldOff size={15} /> : on === null && remote ? <ShieldQuestion size={15} /> : <ShieldAlert size={15} />}
      <span className={`label-caps ${armed || busy ? "hidden sm:inline" : "hidden xl:inline"}`}>{label}</span>
      {/* Phones stay icon-only (44 px): the stage shows as a count badge instead of the word. */}
      {armed && !busy && (
        <span aria-hidden className="absolute -right-0.5 -top-0.5 grid size-4 place-items-center rounded-full bg-alert font-mono fs-10 font-bold text-white sm:hidden">
          {pressed}
        </span>
      )}
    </button>
  );
}

/** Privacy shield status; click → Settings → Integrations. */
export function PrivacyPill() {
  const cfg = useOs((s) => s.cfg);
  if (!cfg) return null;
  const p = cfg.privacy;
  const full = p.diffuser && p.networkLock && p.destructiveGate;
  const tone = p.killSwitch ? "text-alert" : full ? "text-teal" : "text-amber-soft";
  const label = p.killSwitch ? "Local lockdown" : full ? "Shield on" : "Shield partial";
  return (
    <button
      onClick={() => {
        requestSettingsTab("integrations", "os");
        useNav.getState().go("settings");
      }}
      title={`Diffuser ${p.diffuser ? "on" : "off"} · network lock ${p.networkLock ? "on" : "off"} · destructive gate ${p.destructiveGate ? "on" : "off"}`}
      className={`glass-thin flex h-11 items-center gap-2 rounded-full px-3.5 ${tone}`}
    >
      <ShieldCheck size={15} />
      <span className="label-caps hidden 2xl:inline">{label}</span>
    </button>
  );
}

/** 0–100 % opacity for every ultra-glass panel (0–5 % = crystal-clear floating HUD). */
export function GlassOpacitySlider({ className = "" }: { className?: string }) {
  const v = useSettings((s) => s.glassOpacity);
  const set = useSettings((s) => s.set);
  return (
    <label className={`pill-glass !h-9 shrink-0 gap-2 !px-3 fs-13 ${className}`} title="Ultra-glass opacity — 0–5 % is a crystal-clear HUD over the wallpaper">
      <span className="label-caps text-ink-3">Opacity</span>
      <input type="range" min={0} max={100} step={1} value={v} onChange={(e) => set({ glassOpacity: Number(e.target.value) })} className="w-24 accent-teal" aria-label="Ultra-glass opacity" />
      <span className="w-9 text-right font-mono fs-11 text-ink-2">{v}%</span>
    </label>
  );
}

// ── Phase 2 status pills ────────────────────────────────────────────────────

import { useEffect as useEffect2, useState as useState2 } from "react";
import { cmd as cmd2, isTauri as isTauri2, onNativeEvent as onNativeEvent2, type DropletLink, type SlotView } from "@/lib/platform";
import { useCueRun } from "@/features/cues/player";
import { toggleGabagool } from "@/features/cues/cue-runtime";
import { requestSettingsTab } from "@/sections/settings/settings-tab";
import { safety } from "@/lib/safety";

/** "ACTIVE GPU SLOT" — who holds the local GPU baton, and what's queued. */
export function ActiveSlotPill() {
  const [v, setV] = useState2<SlotView | null>(null);
  useEffect2(() => {
    if (!isTauri2()) return;
    void cmd2("gpu_slot_view").then(setV).catch(() => undefined);
    let off: (() => void) | undefined;
    void onNativeEvent2<SlotView>("gpu-slot", setV).then((u) => (off = u));
    return () => off?.();
  }, []);
  if (!v) return null;
  const busy = v.active.length > 0;
  const queued = v.queuedForeground + v.queuedBackground;
  return (
    <span
      className={`glass-thin flex h-11 items-center gap-2 rounded-full px-3.5 font-mono fs-10 tracking-wider ${busy ? "text-amber-light" : "text-ink-3"}`}
      title={busy ? `GPU: ${v.active.join(", ")}${queued ? ` · queued: ${v.queuedForeground} Tony, ${v.queuedBackground} background` : ""}` : `GPU idle · ${v.capacity} slot${v.capacity === 1 ? "" : "s"}`}
    >
      <span className={`size-2 rounded-full ${busy ? "animate-pulse bg-amber" : "bg-teal/70"}`} />
      <span className="hidden xl:inline">{busy ? `GPU · ${v.active[0].split(" · ").pop()?.toUpperCase()}` : "GPU IDLE"}</span>
      {queued > 0 && <span className="rounded-full bg-white/10 px-1.5">+{queued}</span>}
    </span>
  );
}

/** "DROPLET: CONNECTED" — fed by the auto-reconnect manager. */
export function DropletBadge() {
  const [d, setD] = useState2<DropletLink | null>(null);
  useEffect2(() => {
    if (!isTauri2()) return;
    void cmd2("droplet_link").then(setD).catch(() => undefined);
    let off: (() => void) | undefined;
    void onNativeEvent2<DropletLink>("droplet-status", setD).then((u) => (off = u));
    return () => off?.();
  }, []);
  if (!d || d.state === "disabled") return null;
  const tone = d.state === "connected" ? "text-teal" : d.state === "offline" ? "text-alert" : "text-amber-soft";
  return (
    <span className={`glass-thin hidden h-11 items-center gap-1.5 rounded-full px-3.5 font-mono fs-10 tracking-wider lg:flex ${tone}`} title={`${d.detail}${d.latencyMs ? ` · ${d.latencyMs}ms` : ""}`}>
      <Cloud size={13} /> DROPLET: {d.state.toUpperCase()}
    </span>
  );
}

/** 🍝 GABAGOOL MODE — starts the Gabagool cue; tap again to stop. */
export function GabagoolPill() {
  const running = useCueRun((s) => s.running);
  return (
    <button
      onClick={toggleGabagool}
      aria-pressed={!!running}
      title={running ? `Stop “${running}”` : "Enter Gabagool Mode"}
      className={`flex h-11 items-center gap-1.5 rounded-full px-3.5 font-mono fs-10 font-semibold tracking-wider transition-colors ${running ? "bg-amber/90 text-canvas glow-amber" : "glass-thin text-ink-2 hover:text-ink"}`}
    >
      🍝 <span className="hidden 2xl:inline">{running ? "GABAGOOL ON" : "GABAGOOL MODE"}</span>
    </button>
  );
}
