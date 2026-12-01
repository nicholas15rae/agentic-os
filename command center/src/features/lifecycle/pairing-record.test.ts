import { describe, expect, it } from "vitest";
import { encodePairing, migratePairing, PAIRING_FORMAT, reconcilePairing, usableGatewayUrl } from "./pairing-record";

const URL = "https://100.84.84.1:8443";

describe("pairing record (pairing never expires)", () => {
  it("accepts every format ever stored and drops nothing usable", () => {
    expect(migratePairing(URL, 7)).toEqual({ v: PAIRING_FORMAT, url: URL, pairedAt: 7 });
    expect(migratePairing({ gatewayUrl: URL + "/" }, 7)).toEqual({ v: 1, url: URL, pairedAt: 7 });
    expect(migratePairing(JSON.stringify({ v: 1, url: URL, pairedAt: 3 }), 7)).toEqual({ v: 1, url: URL, pairedAt: 3 });
    // A record from a newer build (then rolled back): its address is kept.
    expect(migratePairing(JSON.stringify({ v: 9, url: URL, extra: { x: 1 } }), 7)).toEqual({ v: 1, url: URL, pairedAt: 7 });
  });

  it("refuses junk and the phone's own loopback", () => {
    for (const bad of [null, "", "{bad json", "http://127.0.0.1:8080", "not a url", { url: 5 }, 42]) expect(migratePairing(bad)).toBeNull();
    expect(usableGatewayUrl(" https://100.84.1.2:8443/ ")).toBe("https://100.84.1.2:8443");
  });

  it("launch: settings win when usable, otherwise the record restores them", () => {
    const rec = encodePairing({ v: 1, url: URL, pairedAt: 3 });
    expect(reconcilePairing("", rec)).toEqual({ url: URL, save: null });
    expect(reconcilePairing(URL, rec)).toEqual({ url: URL, save: null });
    const moved = reconcilePairing("https://100.84.9.9:8443", rec, 10);
    expect(moved.url).toBe("https://100.84.9.9:8443");
    expect(JSON.parse(moved.save!)).toEqual({ v: 1, url: "https://100.84.9.9:8443", pairedAt: 10 });
    expect(reconcilePairing("", null)).toEqual({ url: null, save: null });
    // An old unversioned record is rewritten in the current format.
    expect(JSON.parse(reconcilePairing("", JSON.stringify({ gatewayUrl: URL }), 4).save!)).toEqual({ v: 1, url: URL, pairedAt: 4 });
  });
});
