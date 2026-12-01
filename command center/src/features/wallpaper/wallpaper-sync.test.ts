import { describe, expect, it } from "vitest";
import { isShareableType, localIdFor, localOnly, planSync, sha256Hex, type RemoteWallpaper, type SyncedFields } from "./wallpaper-sync";

const remote = (id: string, sha256: string): RemoteWallpaper => ({ id, name: id, mime: "image/png", size: 1, sha256, created: 0 });

describe("wallpaper sync plan (17.2)", () => {
  it("downloads what this device doesn't have", () => {
    const local: SyncedFields[] = [{ id: "drift-fog", builtin: true }];
    const r = [remote("a".repeat(32), "s1"), remote("b".repeat(32), "s2")];
    expect(planSync(local, r, []).download.map((d) => d.id)).toEqual(r.map((x) => x.id));
  });

  it("skips ones already linked, already downloaded, or removed on this device", () => {
    const a = "a".repeat(32);
    const b = "b".repeat(32);
    const c = "c".repeat(32);
    const local: SyncedFields[] = [
      { id: "u-1", builtin: false, remoteId: a },
      { id: localIdFor(b), builtin: false },
    ];
    expect(planSync(local, [remote(a, "s1"), remote(b, "s2"), remote(c, "s3")], [c])).toEqual({ link: [], download: [] });
  });

  it("links a local-only upload with the same bytes instead of downloading a duplicate", () => {
    const a = "a".repeat(32);
    const local: SyncedFields[] = [{ id: "u-old", builtin: false, sha256: "same" }];
    expect(planSync(local, [remote(a, "same")], [])).toEqual({ link: [{ localId: "u-old", remoteId: a }], download: [] });
  });

  it("a removed wallpaper still links to a local copy with the same bytes", () => {
    const a = "a".repeat(32);
    expect(planSync([{ id: "u-old", builtin: false, sha256: "same" }], [remote(a, "same")], [a]).link).toHaveLength(1);
  });

  it("never matches builtins and links each local copy at most once", () => {
    const local: SyncedFields[] = [
      { id: "skyline", builtin: true, sha256: "x" },
      { id: "u-1", builtin: false, sha256: "x" },
    ];
    const plan = planSync(local, [remote("a".repeat(32), "x"), remote("b".repeat(32), "x")], []);
    expect(plan.link).toEqual([{ localId: "u-1", remoteId: "a".repeat(32) }]);
    expect(plan.download.map((d) => d.id)).toEqual(["b".repeat(32)]);
  });

  it("local-only = uploads with no gateway id", () => {
    const items: SyncedFields[] = [
      { id: "drift-fog", builtin: true },
      { id: "u-1", builtin: false },
      { id: "u-2", builtin: false, remoteId: "r" },
    ];
    expect(localOnly(items).map((i) => i.id)).toEqual(["u-1"]);
  });

  it("local-only skips device-only types the shared library refuses", () => {
    expect(localOnly([{ id: "u-svg", builtin: false, shareable: false }, { id: "u-1", builtin: false }]).map((i) => i.id)).toEqual(["u-1"]);
  });

  it("shareable types match the gateway's sniff_image list", () => {
    for (const t of ["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "IMAGE/PNG"]) expect(isShareableType(t)).toBe(true);
    for (const t of ["image/svg+xml", "image/heic", "image/bmp", "image/tiff", "", "text/html"]) expect(isShareableType(t)).toBe(false);
  });

  it("hashes a blob as hex sha256", async () => {
    const hex = await sha256Hex(new Blob(["abc"]));
    // Where WebCrypto is missing the hash is simply unknown (no linking), never wrong.
    if (hex !== undefined) expect(hex).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
