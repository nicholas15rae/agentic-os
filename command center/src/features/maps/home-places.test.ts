import { describe, expect, it } from "vitest";
import { blankPlace, homeSourceLine, PLACES_MAX, placeKey, placesProblem } from "./home-places";

const sp = (name: string, address: string) => ({ name, address, kind: "studio" });

describe("home + saved places (21.6)", () => {
  it("matches names the way Maps does", () => {
    expect(placeKey("  The   Studio ")).toBe("studio");
    expect(placeKey("my studio")).toBe("studio");
    expect(placeKey("Pinewood")).toBe("pinewood");
  });

  it("finds the first problem in a draft", () => {
    expect(placesProblem({ home: "", places: [] })).toBeNull();
    expect(placesProblem({ home: "12 Queen St W", places: [sp("Studio", "100 King St"), sp("Pinewood job site", "43.5,-79.6")] })).toBeNull();
    expect(placesProblem({ home: "", places: [blankPlace()] })).toMatch(/needs a name and an address/);
    expect(placesProblem({ home: "", places: [sp("Studio", "a"), sp("the studio", "b")] })).toMatch(/Two saved places/);
    expect(placesProblem({ home: "", places: [sp("Home", "a")] })).toMatch(/already means/);
    expect(placesProblem({ home: "", places: [sp("My place", "a")] })).toMatch(/already means/);
    expect(placesProblem({ home: "x".repeat(201), places: [] })).toMatch(/longer than 200/);
    expect(placesProblem({ home: "", places: Array.from({ length: PLACES_MAX + 1 }, (_, i) => sp(`p${i}`, "a")) })).toMatch(/At most/);
  });

  it("says where home comes from", () => {
    expect(homeSourceLine({ homeSet: true, homeSource: "settings" })).toBe("Home is set here.");
    expect(homeSourceLine({ homeSet: true, homeSource: "env" })).toMatch(/MAP_HOME/);
    // An older Rust without homeSource: homeSet alone still reads right.
    expect(homeSourceLine({ homeSet: true })).toMatch(/MAP_HOME/);
    expect(homeSourceLine(null)).toMatch(/Toronto city centre/);
  });
});
