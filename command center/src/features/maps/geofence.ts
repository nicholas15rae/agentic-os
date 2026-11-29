/**
 * Section 27.5, location reminders (pure). The phone compares its own position with the places
 * of upcoming trips (bookings, auditions, job sites from the calendar): arriving at a job site or
 * booking shows its details; leaving an audition offers to log it. Positions are never sent
 * anywhere: only this comparison, on the phone.
 */
import type { Trip } from "./contract";

/** Inside when this close (m)... */
export const ENTER_M = 150;
/** ...and outside again only past this (m), so GPS jitter at the edge doesn't flap. */
export const EXIT_M = 300;
/** A fix less accurate than this (m) is ignored. */
export const MAX_ACCURACY_M = 120;
/** Only trips starting within this window of now count (an audition's place stays "live" through it). */
export const WINDOW_BEFORE_MS = 3 * 3600_000;
export const WINDOW_AFTER_MS = 6 * 3600_000;
/** A visit shorter than this isn't "attended" (driving past). */
export const MIN_VISIT_MS = 5 * 60_000;

export interface Fence {
  id: string;
  lat: number;
  lng: number;
  kind: Trip["event"]["kind"];
  title: string;
  label: string;
  startMs: number;
}

export interface FenceState {
  /** fence id → when we arrived. */
  inside: Record<string, number>;
}

export type FenceEvent = { type: "arrive"; fence: Fence } | { type: "leave"; fence: Fence; stayedMs: number };

/** Great-circle distance in metres. */
export function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The places worth watching now: trips with a resolved place, starting around now. */
export function fencesFrom(trips: readonly Trip[], nowMs: number): Fence[] {
  return trips
    .filter((t) => t.place && t.event.startMs - nowMs <= WINDOW_BEFORE_MS && nowMs - t.event.startMs <= WINDOW_AFTER_MS)
    .map((t) => ({ id: t.event.id, lat: t.place!.lat, lng: t.place!.lng, kind: t.event.kind, title: t.event.title, label: t.place!.label, startMs: t.event.startMs }));
}

/** One new fix → arrivals and departures (hysteresis between ENTER_M and EXIT_M). */
export function step(state: FenceState, fix: { lat: number; lng: number; accuracyM: number }, fences: readonly Fence[], nowMs: number): { state: FenceState; events: FenceEvent[] } {
  if (fix.accuracyM > MAX_ACCURACY_M) return { state, events: [] };
  const inside = { ...state.inside };
  const events: FenceEvent[] = [];
  for (const f of fences) {
    const d = metres(fix, f);
    const was = inside[f.id];
    if (was === undefined && d <= ENTER_M) {
      inside[f.id] = nowMs;
      events.push({ type: "arrive", fence: f });
    } else if (was !== undefined && d > EXIT_M) {
      delete inside[f.id];
      events.push({ type: "leave", fence: f, stayedMs: nowMs - was });
    }
  }
  // A fence that dropped out of the list (the trip passed): forget it quietly.
  for (const id of Object.keys(inside)) if (!fences.some((f) => f.id === id)) delete inside[id];
  return { state: { inside }, events };
}

/** What each event should do (none for an arrival at an audition, or leaving a job). */
export function reminderFor(e: FenceEvent): { kind: "details" | "log"; title: string; body: string } | null {
  const f = e.fence;
  if (e.type === "arrive" && (f.kind === "job" || f.kind === "booking")) {
    const at = new Date(f.startMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return { kind: "details", title: `At ${f.title}`, body: `${f.kind === "job" ? "Job" : "Booking"} at ${at} · ${f.label}` };
  }
  if (e.type === "leave" && f.kind === "audition" && e.stayedMs >= MIN_VISIT_MS) {
    return { kind: "log", title: `Log the ${f.title} audition?`, body: "Tap Log it to mark it done in Audition & production." };
  }
  return null;
}
