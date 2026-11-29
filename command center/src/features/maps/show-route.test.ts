import { describe, expect, it } from "vitest";

import { handoffBody } from "./nav";

const wp = (lat: number, lng: number, label: string) => ({ lat, lng, label });

describe("send a route to the phone", () => {
  it("destination plus the stops in between (not the start)", () => {
    expect(handoffBody({ waypoints: [wp(43.6, -79.4, "Home"), wp(43.65, -79.38, "Gas"), wp(43.7, -79.39, "Elgin Theatre")] })).toEqual({
      lat: 43.7,
      lng: -79.39,
      label: "Elgin Theatre",
      mode: "navigate",
      stops: [{ lat: 43.65, lng: -79.38, label: "Gas" }],
    });
    expect(handoffBody({ waypoints: [wp(43.6, -79.4, "Home"), wp(43.7, -79.39, "Elgin")] })).not.toHaveProperty("stops");
  });

  it("nothing to send without a real destination", () => {
    expect(handoffBody({ waypoints: [] })).toBeNull();
    expect(handoffBody({ waypoints: [wp(999, 0, "x")] })).toBeNull();
  });
});
