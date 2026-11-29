import { describe, expect, it } from "vitest";
import { blocked, defaultDest, destsFor, ideaTitle, scanKindFor, UPLOAD_MAX, VIDEO_MAX, type SharedItem } from "./share-route";

const file = (name: string, mime: string, size = 1000): SharedItem => ({ path: `/cache/shared/${name}`, name, mime, size });

describe("share to Tony: where things go", () => {
  it("a photo goes to Tony first (he looks), a receipt to the Finance scan (Section 33)", () => {
    expect(defaultDest(file("IMG_2041.jpg", "image/jpeg"))).toBe("tony");
    expect(destsFor(file("IMG_2041.jpg", "image/jpeg"))).toEqual(["tony", "finance", "director", "ideas"]);
    expect(defaultDest(file("receipt-costco.png", "image/png"))).toBe("finance");
    expect(destsFor(file("receipt-costco.png", "image/png"))).toContain("tony");
    expect(destsFor(file("Sides - Scene 12.pdf", "application/pdf"))).not.toContain("tony");
  });

  it("scripts go to Scene Reader, bills stay Finance", () => {
    expect(defaultDest(file("Sides - Scene 12.pdf", "application/pdf"))).toBe("scene-reader");
    expect(defaultDest(file("hydro-bill-nov.pdf", "application/pdf"))).toBe("finance");
    expect(defaultDest(file("pilot.fountain", "application/octet-stream"))).toBe("scene-reader");
    expect(defaultDest(file("notes.txt", "text/plain"))).toBe("scene-reader");
  });

  it("videos go to the Director only", () => {
    expect(destsFor(file("take3.mp4", "video/mp4"))).toEqual(["director"]);
  });

  it("links and text go to the idea board", () => {
    expect(destsFor({ name: "", mime: "text/plain", size: 0, text: "https://example.com/a" })).toEqual(["ideas"]);
    expect(destsFor({ name: "", mime: "text/plain", size: 0, text: "  " })).toEqual([]);
  });

  it("unknown files aren't taken", () => {
    expect(destsFor(file("app.apk", "application/vnd.android.package-archive"))).toEqual([]);
  });

  it("checks size and type against the gateway", () => {
    expect(blocked(file("a.jpg", "image/jpeg"), "finance")).toBeNull();
    expect(blocked(file("a.jpg", "image/jpeg", UPLOAD_MAX + 1), "finance")).toMatch(/Too big/);
    expect(blocked(file("t.mp4", "video/mp4", UPLOAD_MAX + 1), "director")).toBeNull();
    expect(blocked(file("t.mp4", "video/mp4", VIDEO_MAX + 1), "director")).toMatch(/Too big/);
    expect(blocked(file("t.mp4", "video/mp4"), "finance")).toMatch(/Not something/);
    expect(blocked(file("pilot.fdx", "application/xml"), "scene-reader")).toMatch(/can't be uploaded/);
  });

  it("titles ideas and picks a scan kind", () => {
    expect(ideaTitle("https://www.youtube.com/watch?v=x")).toBe("youtube.com/watch");
    expect(ideaTitle("Clock widget idea\nwith an E46 face")).toBe("Clock widget idea");
    expect(scanKindFor("Pay stub Oct.pdf")).toBe("paystub");
    expect(scanKindFor("Interac e-Transfer.png")).toBe("etransfer");
    expect(scanKindFor("hydro bill.pdf")).toBe("invoice");
    expect(scanKindFor("IMG_1.jpg")).toBe("receipt");
  });
});
