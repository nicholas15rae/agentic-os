/**
 * Fix pass 12-01 (item 5c): the gym check-in (pure). The phone compares its own fixes with the gym
 * places set in Settings → Business → Coins, using Section 27.5's geofence rules (inside at
 * ENTER_M, outside again only past EXIT_M, inaccurate fixes ignored). A visit counts once it has
 * been continuously inside for the set minutes (20 by default), once per local day. Only the day,
 * the start time and the minutes ever leave the phone, never a position. The LA Fitness check-in
 * notification (GymNotifyPlugin.kt) is the backup; both share the gateway's once-a-day key.
 */
import { ENTER_M, EXIT_M, MAX_ACCURACY_M, metres } from "@/features/maps/geofence";
import type { GymPlace } from "./coins";

export interface GymState {
  /** When this stay inside a gym's fence began (ms epoch), or null when outside. */
  since: number | null;
  /** The last fix seen (ms epoch). */
  lastAt: number;
  /** The local day (YYYY-MM-DD) a visit was already sent for. */
  countedDay: string;
}

export const GYM_START: GymState = { since: null, lastAt: 0, countedDay: "" };

/** Longer than this without a fix and a stay starts over (the phone may have left and come back unseen). */
export const MAX_GAP_MS = 90 * 60_000;

export type GymEvent = { type: "visit"; day: string; startedAt: number; minutes: number };

/** The nearest gym's distance (m), or Infinity with none set. Pure. */
export function nearestGym(fix: { lat: number; lng: number }, gyms: readonly GymPlace[]): number {
  return gyms.reduce((m, g) => Math.min(m, metres(fix, g)), Infinity);
}

/** One fix → the next state, and a visit when the stay just reached `minMinutes` (once a day). Pure.
 * A short gap (no fix for a while, the phone in a locker) doesn't break a stay: a fix outside EXIT_M
 * does, and so does a gap longer than MAX_GAP_MS (the phone could have left and come back unseen). */
export function gymStep(st: GymState, fix: { lat: number; lng: number; accuracyM: number }, gyms: readonly GymPlace[], now: number, day: string, minMinutes: number): { state: GymState; event: GymEvent | null } {
  if (!gyms.length || fix.accuracyM > MAX_ACCURACY_M) return { state: st, event: null };
  const d = nearestGym(fix, gyms);
  let since = st.since !== null && now - st.lastAt > MAX_GAP_MS ? null : st.since;
  if (since === null && d <= ENTER_M) since = now;
  else if (since !== null && d > EXIT_M) since = null;
  // A stay that began yesterday counts for the day it reaches the minutes.
  const state = { since, lastAt: now, countedDay: st.countedDay };
  if (since === null || st.countedDay === day) return { state, event: null };
  const minutes = (now - since) / 60_000;
  if (minutes < minMinutes) return { state, event: null };
  return { state: { ...state, countedDay: day }, event: { type: "visit", day, startedAt: since, minutes: Math.round(minutes) } };
}

/** Does a posted notification look like the gym's check-in (package exact, text by the set pattern)? Pure. */
export function isCheckIn(n: { package: string; title?: string; text?: string }, cfg: { package: string; text: string }): boolean {
  if (!cfg.package || n.package !== cfg.package) return false;
  const body = `${n.title ?? ""} ${n.text ?? ""}`;
  if (!cfg.text.trim()) return true;
  try {
    return new RegExp(cfg.text, "i").test(body);
  } catch {
    return body.toLowerCase().includes(cfg.text.toLowerCase());
  }
}
