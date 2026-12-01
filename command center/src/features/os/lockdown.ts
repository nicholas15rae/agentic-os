/**
 * The outbound kill switch's press path (mobile pass, unit 0).
 *
 * Desktop app: Rust `security_lockdown_engage` (audited, alerted, allowed even while locked).
 * Phone (Android app) and any browser over the gateway: the switch acts on the PC. Engaging goes
 * through the gateway (`POST /api/os/lockdown`, with the phone's token), which asks the desktop app
 * to engage ITS lockdown and waits for its answer; the phone then re-reads the PC's real state
 * (`desktopConfig()` through os-store). Turning it off from the phone is refused: the PC needs its
 * PIN. It fails safe and visible: if the PC can't be reached the phone says so, and it never shows
 * a phone-only "Lockdown".
 */
import { gateway, GatewayError, gatewayErrorKind, isUnpairedError } from "@/lib/gateway";
import { isTauri } from "@/lib/platform";
import { isAndroidApp } from "@/lib/platform-detect";
import { securityApi } from "@/features/security/api";
import { KILL_PRESSES } from "@/features/trading/kill-switch-core";
import { useOs } from "./os-store";

/** The route the phone calls (os_api.py `lockdown_engage`). */
export const LOCKDOWN_ROUTE = "/api/os/lockdown";
/** The gateway waits up to 12 s for the PC (LOCKDOWN_WAIT_SECS); the phone waits a little longer. */
export const LOCKDOWN_TIMEOUT_MS = 20_000;

export const PC_OFF_ONLY = "Turn the kill switch off on the PC: it needs your PIN there.";
export const PC_UNREACHABLE = "Can't reach the PC. The lockdown is NOT on.";
export const PC_NO_ANSWER = "The PC didn't pick it up in time. The lockdown is NOT on.";
export const PC_APPLYING = "The PC is applying the lockdown. Check it in a moment.";

/** Does this app's kill switch act on the PC through the gateway (true) or on its own Rust (false)? */
export const killSwitchActsOnPc = (): boolean => !isTauri() || isAndroidApp();

export type LockdownOutcome = { engaged: true } | { engaged: false; pending: boolean; message: string };

/** What a failed engage means for the person holding the phone (pure; by the gateway's status). */
export function lockdownFailureMessage(e: unknown): string {
  const status = e instanceof GatewayError ? e.status : undefined;
  switch (status) {
    case 403:
      return PC_OFF_ONLY;
    case 502:
      return "The PC couldn't engage the lockdown. Check the PC.";
    case 503:
      return PC_UNREACHABLE;
    case 504:
      return PC_NO_ANSWER;
    case 401:
      // Pairing never expires: "pair again" only when the desktop really unpaired this phone.
      return isUnpairedError(e) ? "This phone was unpaired on the desktop. Pair it again. The lockdown is NOT on." : "The gateway didn't get this phone's token just now. Try again. The lockdown is NOT on.";
    case 404:
      return "The gateway is too old for the phone's kill switch. Update it on the PC. The lockdown is NOT on.";
  }
  const kind = gatewayErrorKind(e);
  if (kind === "network" || kind === "timeout" || kind === "unpaired" || kind === "blocked") return PC_UNREACHABLE;
  return `${e instanceof Error ? e.message : String(e)}. The lockdown is NOT on.`;
}

/** Engage the lockdown (after the 3-press ARM → CONFIRM → EXECUTE). Never throws. */
export async function engageLockdown(source: string): Promise<LockdownOutcome> {
  if (!killSwitchActsOnPc()) {
    try {
      const cfg = await securityApi.lockdownEngage(source);
      useOs.setState({ cfg });
      return cfg.privacy.killSwitch ? { engaged: true } : { engaged: false, pending: false, message: "The lockdown didn't engage." };
    } catch (e) {
      return { engaged: false, pending: false, message: e instanceof Error ? e.message : String(e) };
    }
  }
  try {
    const r = await gateway<{ engaged?: boolean; pending?: boolean }>(LOCKDOWN_ROUTE, { method: "POST", body: JSON.stringify({ engage: true, source }), timeoutMs: LOCKDOWN_TIMEOUT_MS });
    return r.engaged ? { engaged: true } : { engaged: false, pending: !!r.pending, message: r.pending ? PC_APPLYING : PC_NO_ANSWER };
  } catch (e) {
    return { engaged: false, pending: false, message: lockdownFailureMessage(e) };
  } finally {
    // The phone only ever shows the PC's own state: read it back whatever happened.
    await useOs
      .getState()
      .load()
      .catch(() => undefined);
  }
}

/**
 * The PC's kill-switch state as the phone may show it (pure): null = unknown. Away from the PC a
 * value read earlier is only shown while it is current: once the last read failed or the gateway
 * is down it is unknown, never a stale "Lockdown" (or a stale "off"). The desktop shows its own.
 */
export function shownKillState(s: { cfgOn: boolean | null; actsOnPc: boolean; readFailed: boolean; gatewayDown: boolean }): boolean | null {
  if (s.cfgOn === null) return null;
  if (s.actsOnPc && (s.readFailed || s.gatewayDown)) return null;
  return s.cfgOn;
}

/** One press of the top-bar switch (pure). `on`: the PC's state as last read (null = unknown). */
export type KillSwitchPress = { kind: "arm"; pressed: number } | { kind: "engage" } | { kind: "refuse-off" } | { kind: "disengage" } | { kind: "busy" };

export function killSwitchPress(s: { on: boolean | null; pressed: number; busy: boolean; actsOnPc: boolean }, presses = KILL_PRESSES): KillSwitchPress {
  if (s.busy) return { kind: "busy" };
  if (s.on === true) return s.actsOnPc ? { kind: "refuse-off" } : { kind: "disengage" };
  const next = s.pressed + 1;
  return next < presses ? { kind: "arm", pressed: next } : { kind: "engage" };
}
