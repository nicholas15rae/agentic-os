/**
 * The Maps widget's places (pure): you, the next bookings / job sites with an address, and saved
 * places. Each is tappable (route there) except "you". Points off the map are dropped.
 */
import type { MapPoint, Trip, TripOrigin } from "./contract";
import { isLatLng } from "./nav";

export const MAX_TRIP_POINTS = 8;
export const MAX_SAVED_POINTS = 12;

export interface PointInputs {
  /** This device's own fix (phone), else the trip origin (home / last known). */
  me: { lat: number; lng: number; label?: string } | null;
  trips: readonly Trip[];
  saved: readonly { id: string; name: string; destination: { lat: number; lng: number; label: string } }[];
}

export function mapPoints(i: PointInputs, onTrip?: (t: Trip) => void, onSaved?: (id: string) => void): MapPoint[] {
  const out: MapPoint[] = [];
  if (i.me && isLatLng(i.me.lat, i.me.lng)) out.push({ key: "me", lat: i.me.lat, lng: i.me.lng, label: i.me.label || "You", kind: "me" });
  for (const t of i.trips.slice(0, MAX_TRIP_POINTS)) {
    if (!t.place || !isLatLng(t.place.lat, t.place.lng)) continue;
    out.push({ key: `trip:${t.event.id}`, lat: t.place.lat, lng: t.place.lng, label: `${t.event.title} · ${t.place.label}`, kind: "trip", onPick: onTrip ? () => onTrip(t) : undefined });
  }
  for (const s of i.saved.slice(0, MAX_SAVED_POINTS)) {
    const d = s.destination;
    if (!isLatLng(d.lat, d.lng)) continue;
    out.push({ key: `saved:${s.id}`, lat: d.lat, lng: d.lng, label: s.name, kind: "saved", onPick: onSaved ? () => onSaved(s.id) : undefined });
  }
  return out;
}

/** "You": the phone's own fix when there is one, else the trips' origin (home or last known). */
export function mePoint(fix: { lat: number; lng: number } | null, origin: TripOrigin | null | undefined): PointInputs["me"] {
  if (fix) return { lat: fix.lat, lng: fix.lng, label: "You" };
  if (origin && origin.source !== "default") return { lat: origin.lat, lng: origin.lng, label: origin.source === "home" ? "Home" : origin.label };
  return null;
}
