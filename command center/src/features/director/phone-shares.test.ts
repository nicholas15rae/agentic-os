import { describe, expect, it } from "vitest";
import { phoneShares, sharedKind, type SharedDoc } from "./phone-shares";

const doc = (p: Partial<SharedDoc>): SharedDoc => ({ id: "x", title: "clip.mp4", kind: "media", for: "director", fileId: "f1", mime: "video/mp4", size: 10, source: "phone-share", _created: 100, ...p });

describe("Section 27.1: the Director's From your phone list", () => {
  it("only phone shares for the Director, with a file, newest first", () => {
    const rows = [
      doc({ id: "old", _created: 1 }),
      doc({ id: "new", _created: 5 }),
      doc({ id: "script", for: "scene-reader", kind: "script" }),
      doc({ id: "typed", source: undefined }),
      doc({ id: "gone", _deleted: true }),
      doc({ id: "nofile", fileId: undefined }),
      { id: "other", title: "Passport scan" },
    ];
    expect(phoneShares(rows).map((d) => d.id)).toEqual(["new", "old"]);
    expect(phoneShares(rows, "scene-reader").map((d) => d.id)).toEqual(["script"]);
  });

  it("kind from the type", () => {
    expect(sharedKind("video/mp4")).toBe("video");
    expect(sharedKind("IMAGE/JPEG")).toBe("image");
    expect(sharedKind("audio/wav")).toBe("audio");
    expect(sharedKind(undefined)).toBe("file");
  });
});
