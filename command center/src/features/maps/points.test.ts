import { describe, expect, it } from "vitest";
import { mapPoints, mePoint } from "./points";
import type { Trip } from "./contract";

const trip = (id: string, place: { lat: number; lng: number; label: string } | null): Trip =>
  ({ event: { id, title: `Gig ${id}`, kind: "booking", startMs: 0, endMs: null, locationText: "", source: "cal" }, place, placeStatus: place ? "resolved" : "unresolved", eta: null, leaveByMs: null, openInMaps: null, error: null }) as Trip;

describe("maps widget places", () => {
  it("you, bookings with an address, saved places; off-map points dropped", () => {
    const picked: string[] = [];
    const pts = mapPoints(
      {
        me: { lat: 43.65, lng: -79.38 },
        trips: [trip("a", { lat: 43.7, lng: -79.4, label: "Studio" }), trip("b", null), trip("c", { lat: 999, lng: 0, label: "bad" })],
        saved: [{ id: "s1", name: "Gym", destination: { lat: 43.6, lng: -79.5, label: "Gym st" } }],
      },
      (t) => picked.push(t.event.id),
      (id) => picked.push(id),
    );
    expect(pts.map((p) => `${p.kind}:${p.key}`)).toEqual(["me:me", "trip:trip:a", "saved:saved:s1"]);
    expect(pts[0].onPick).toBeUndefined();
    pts[1].onPick?.();
    pts[2].onPick?.();
    expect(picked).toEqual(["a", "s1"]);
  });

  it("'you' is the phone's fix, else home, never the default spot", () => {
    expect(mePoint({ lat: 1, lng: 2 }, null)).toEqual({ lat: 1, lng: 2, label: "You" });
    expect(mePoint(null, { lat: 3, lng: 4, label: "x", source: "home" })?.label).toBe("Home");
    expect(mePoint(null, { lat: 3, lng: 4, label: "x", source: "default" })).toBeNull();
  });
});
