import { describe, expect, it } from "vitest";
import { ENTER_M, fencesFrom, metres, reminderFor, step, type Fence } from "./geofence";
import type { Trip } from "./contract";

const NOW = Date.parse("2026-11-28T15:00:00Z");
const STUDIO = { lat: 43.6532, lng: -79.3832 };
// ~111 m per 0.001 degree of latitude.
const north = (m: number) => ({ lat: STUDIO.lat + m / 111_000, lng: STUDIO.lng, accuracyM: 20 });

const fence = (kind: Fence["kind"]): Fence => ({ id: kind, ...STUDIO, kind, title: "Bell spot", label: "1 Studio Rd", startMs: NOW });

describe("location reminders", () => {
  it("measures distance", () => {
    expect(Math.round(metres(STUDIO, north(1000)))).toBeGreaterThan(990);
  });

  it("arrive inside 150 m, leave only past 300 m (no flapping)", () => {
    const f = [fence("job")];
    let s = { inside: {} as Record<string, number> };
    let r = step(s, north(400), f, NOW);
    expect(r.events).toEqual([]);
    r = step(r.state, north(ENTER_M - 10), f, NOW + 1000);
    expect(r.events.map((e) => e.type)).toEqual(["arrive"]);
    r = step(r.state, north(220), f, NOW + 2000);
    expect(r.events).toEqual([]); // jitter between the radii
    r = step(r.state, north(350), f, NOW + 600_000);
    expect(r.events).toMatchObject([{ type: "leave", stayedMs: 599_000 }]);
    s = r.state;
    expect(s.inside).toEqual({});
  });

  it("ignores inaccurate fixes", () => {
    expect(step({ inside: {} }, { ...north(0), accuracyM: 500 }, [fence("job")], NOW).events).toEqual([]);
  });

  it("job / booking arrival shows details; leaving an audition after a real visit offers to log it", () => {
    expect(reminderFor({ type: "arrive", fence: fence("job") })?.kind).toBe("details");
    expect(reminderFor({ type: "arrive", fence: fence("booking") })?.kind).toBe("details");
    expect(reminderFor({ type: "arrive", fence: fence("audition") })).toBeNull();
    expect(reminderFor({ type: "leave", fence: fence("audition"), stayedMs: 20 * 60_000 })?.kind).toBe("log");
    expect(reminderFor({ type: "leave", fence: fence("audition"), stayedMs: 60_000 })).toBeNull(); // drove past
    expect(reminderFor({ type: "leave", fence: fence("job"), stayedMs: 3600_000 })).toBeNull();
  });

  it("watches only trips around now with a place", () => {
    const t = (id: string, startMs: number, place: Trip["place"]) => ({ event: { id, title: id, kind: "job", startMs, endMs: null, locationText: "", source: "c" }, place }) as unknown as Trip;
    const fs = fencesFrom([t("now", NOW + 3600_000, { ...STUDIO, label: "x" }), t("tomorrow", NOW + 24 * 3600_000, { ...STUDIO, label: "x" }), t("noplace", NOW, null)], NOW);
    expect(fs.map((f) => f.id)).toEqual(["now"]);
  });
});
