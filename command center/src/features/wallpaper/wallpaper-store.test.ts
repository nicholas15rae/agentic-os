import { beforeEach, describe, expect, it, vi } from "vitest";

// localStorage stand-in for the persisted stores (the test environment is node).
vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> }).localStorage ??= {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
});

// IndexedDB stand-in: the device's offline cache.
const idb = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: async (k: string) => idb.get(k),
  set: async (k: string, v: unknown) => void idb.set(k, v),
  del: async (k: string) => void idb.delete(k),
}));

const api = vi.hoisted(() => ({ list: vi.fn(), upload: vi.fn(), blob: vi.fn() }));
vi.mock("./wallpaper-sync", async (orig) => ({ ...(await orig<typeof import("./wallpaper-sync")>()), wallpaperApi: api }));

const director = vi.hoisted(() => ({ comfyQueue: vi.fn() }));
vi.mock("@/features/director/api", () => ({ api: director, fileSrc: (p: string) => `asset://${p}` }));

import { GatewayError } from "@/lib/gateway";
import { shareMessage, useWallpapers, type Wallpaper } from "./wallpaper-store";
import { importFinished, useWallpaperGen } from "./wallpaper-generate";

const R1 = "1".repeat(32);
const R2 = "2".repeat(32);
const remote = (id: string, sha256: string) => ({ id, name: `remote ${id.slice(0, 2)}`, mime: "image/png", size: 3, sha256, created: 0 });
const png = (text: string, name = "a.png", type = "image/png") => new File([text], name, { type });
const uploads = () => useWallpapers.getState().items.filter((i) => !i.builtin);

/** Put one local upload in the store and the cache, like one from before the shared library. */
async function seedLocal(id: string, blob: Blob, extra: Partial<Wallpaper> = {}) {
  idb.set(`wallpaper:${id}`, blob);
  useWallpapers.setState((s) => ({ items: [...s.items, { id, name: id, builtin: false, enabled: true, tags: { atmospheres: [], phases: [] }, surfaces: ["home"], src: "blob:x", ...extra }] }));
}

beforeEach(() => {
  idb.clear();
  vi.clearAllMocks();
  useWallpapers.setState({ items: useWallpapers.getState().items.filter((i) => i.builtin), dismissedRemote: [], hydrated: true, sync: { status: "idle", at: null, message: null } });
  useWallpaperGen.setState({ pending: [], slug: null, note: null });
});

describe("syncLibrary (17.2)", () => {
  it("offline: status says so and nothing on this device changes", async () => {
    await seedLocal("u-1", png("one"));
    const before = useWallpapers.getState().items;
    api.list.mockRejectedValue(new GatewayError("Gateway unreachable"));
    await useWallpapers.getState().syncLibrary();
    const s = useWallpapers.getState();
    expect(s.sync.status).toBe("offline");
    expect(s.items.map((i) => i.id)).toEqual(before.map((i) => i.id));
    expect(idb.has("wallpaper:u-1")).toBe(true);
  });

  it("downloads what's missing as a g- item into the cache, links the same bytes, skips removed ones", async () => {
    await seedLocal("u-1", png("one"));
    const local = await crypto.subtle.digest("SHA-256", await png("one").arrayBuffer());
    const sha = Array.from(new Uint8Array(local), (b) => b.toString(16).padStart(2, "0")).join("");
    useWallpapers.setState({ dismissedRemote: ["3".repeat(32)] });
    api.list.mockResolvedValue({ items: [remote(R1, sha), remote(R2, "other"), remote("3".repeat(32), "gone")] });
    api.blob.mockResolvedValue(new Blob(["two"], { type: "image/png" }));
    await useWallpapers.getState().syncLibrary();
    const s = useWallpapers.getState();
    expect(s.sync.status).toBe("ok");
    expect(api.blob).toHaveBeenCalledTimes(1);
    expect(api.blob).toHaveBeenCalledWith(R2);
    expect(s.items.find((i) => i.id === "u-1")?.remoteId).toBe(R1);
    const g = s.items.find((i) => i.remoteId === R2)!;
    expect(g.id.startsWith("g-")).toBe(true);
    expect(idb.has(`wallpaper:${g.id}`)).toBe(true);
  });
});

describe("shareLocal (17.2)", () => {
  it("sends local-only uploads and keeps the local copies", async () => {
    await seedLocal("u-1", png("one"));
    api.upload.mockResolvedValue({ ...remote(R1, "s"), existing: false });
    const r = await useWallpapers.getState().shareLocal();
    expect(r).toEqual({ uploaded: 1, failed: 0, skipped: 0, error: null });
    expect(uploads()[0].remoteId).toBe(R1);
    expect(idb.has("wallpaper:u-1")).toBe(true);
  });

  it("a type the gateway refuses (by type or by a 415) becomes device-only, never retried; other failures are reported", async () => {
    await seedLocal("u-svg", png("<svg/>", "x.svg", "image/svg+xml"));
    await seedLocal("u-heic", png("heic", "x.png"));
    await seedLocal("u-off", png("off", "y.png"));
    api.upload.mockImplementation(async (blob: Blob) => {
      if ((await blob.text()) === "heic") throw new GatewayError("Not a supported image", 415);
      throw new GatewayError("Gateway unreachable");
    });
    const r = await useWallpapers.getState().shareLocal();
    expect(r).toEqual({ uploaded: 0, failed: 1, skipped: 2, error: "Gateway unreachable" });
    expect(uploads().filter((i) => i.shareable === false).map((i) => i.id).sort()).toEqual(["u-heic", "u-svg"]);
    expect(idb.size).toBe(3);
    expect(shareMessage(r)).toContain("1 not sent");
    expect(shareMessage(r)).toContain("2 stay on this device only");
  });
});

describe("upload (17.2)", () => {
  it("records the sha256 at once and reports the automatic send", async () => {
    api.upload.mockRejectedValue(new GatewayError("Gateway unreachable"));
    const r = await useWallpapers.getState().upload([png("one"), png("<svg/>", "s.svg", "image/svg+xml")]);
    expect(r.added).toBe(2);
    const [a, b] = uploads();
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(b.shareable).toBe(false);
    expect(await r.shared).toEqual({ uploaded: 0, failed: 1, skipped: 1, error: "Gateway unreachable" });
    expect(api.upload).toHaveBeenCalledTimes(1);
  });
});

describe("importFinished (17.3)", () => {
  it("two calls at once import a finished render once", async () => {
    useWallpaperGen.setState({ pending: ["job-1"] });
    director.comfyQueue.mockResolvedValue({ jobs: [{ id: "job-1", status: "done", outputs: [{ path: "C:\\p\\a.png", kind: "image" }] }] });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Blob(["img"], { type: "image/png" }))));
    api.upload.mockResolvedValue({ ...remote(R1, "s"), existing: false });
    try {
      const [a, b] = await Promise.all([importFinished(), importFinished()]);
      expect(a).toBe(1);
      expect(b).toBe(1); // the second call shares the first run
      expect(uploads()).toHaveLength(1);
      expect(useWallpaperGen.getState().pending).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a pending job no longer in the queue is dropped", async () => {
    useWallpaperGen.setState({ pending: ["gone"] });
    director.comfyQueue.mockResolvedValue({ jobs: [] });
    expect(await importFinished()).toBe(0);
    expect(useWallpaperGen.getState().pending).toEqual([]);
  });
});
