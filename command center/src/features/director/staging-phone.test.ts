/**
 * The phone's Staging Bin: "Add" is a file input (the PC can't read the phone's files), each file
 * goes to the PC through the Director adapter with its own progress row (percent, Cancel, Retry
 * after a stop), and the bin is re-read afterwards (the phone gets no PC events). The desktop
 * keeps its dialog and drop paths. Host calls are mocked; the adapter is a fake.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetRole, MediaAsset } from "./contract";
import type { DirectorAdapter } from "./adapter";

let phone = true;
const pushToast = vi.fn();
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: pushToast }) } }));
vi.mock("@/lib/platform", () => ({ onNativeEvent: vi.fn(async () => () => undefined), isTauri: () => true, isAndroidApp: () => phone }));
vi.mock("@/stores/nav", () => ({ useNav: Object.assign(() => () => undefined, { getState: () => ({ go: () => undefined }) }) }));
vi.mock("@/features/cloud/DrivePickerModal", () => ({ DrivePickerModal: () => null }));
vi.mock("./remote", () => ({ directorViaDesktop: () => phone, viaDesktop: vi.fn() }));
const ingestFile = vi.fn();
vi.mock("./api", () => ({
  api: { projectGet: vi.fn(), intakeStatus: vi.fn(async () => ({ pending: 0, processing: null, lastError: null })) },
  fileSrc: () => "",
  ingestFile,
  onDirectorEvent: vi.fn(async () => () => undefined),
}));

const { api } = await import("./api");
const store = await import("./director-store");
const dnd = await import("./dnd");
const { StagingBin, UploadRowView, PHONE_PICK_ACCEPT } = await import("./StagingBin");
const { registerDirectorAdapter } = await import("./adapter");

const asset = (id: string, name: string): MediaAsset => ({ id, project: "p", kind: "video", role: "clip", name, path: `G:/x/${id}`, readOnly: true, sizeBytes: 10, addedAt: "2026-12-02T00:00:00Z", tags: [], moments: [], flags: [] }) as unknown as MediaAsset;
const file = (name: string, bytes = 100, type = "video/mp4") => new File([new Uint8Array(bytes)], name, { type, lastModified: 1 });

const drop = vi.fn(async (_slug: string, _f: File) => undefined);
type Upload = (slug: string, f: File, role: AssetRole, onProgress?: (s: number, t: number) => void, signal?: AbortSignal) => Promise<MediaAsset>;
function fakeAdapter(upload: Upload): DirectorAdapter {
  return {
    briefAssistant: { provider: () => "gemini", turn: vi.fn(), maxAttachBytes: () => 0 },
    model: { turn: vi.fn() },
    storage: { createProject: vi.fn(), saveManifest: vi.fn(), saveBrief: vi.fn(), fillShotList: vi.fn() },
    media: { useDictation: vi.fn(), uploadForStaging: vi.fn(upload), dropUploadForStaging: drop },
    notify: vi.fn(),
  } as unknown as DirectorAdapter;
}

beforeEach(() => {
  vi.clearAllMocks();
  phone = true;
  store.useDirector.setState({ slug: "self-tape", assets: [], uploads: {} });
  vi.mocked(api.projectGet).mockImplementation((async () => ({ project: {}, assets: store.useDirector.getState().assets, manifest: {}, renders: [] })) as never);
});

const html = () => renderToStaticMarkup(createElement(StagingBin));

describe("Staging Bin on the phone", () => {
  it("Add is a hidden multi-file input for video, photos and audio (not the PC's dialog)", () => {
    const h = html();
    expect(h).toContain('type="file"');
    expect(h).toContain("multiple");
    expect(h).toContain(`accept="${PHONE_PICK_ACCEPT}"`);
    expect(PHONE_PICK_ACCEPT).toBe("video/*,image/*,audio/*");
    expect(h).toContain("Send files from this phone");
    phone = false;
    expect(html()).not.toContain('type="file"');
  });

  it("shows each file's progress with a percent and Cancel, and Retry with the reason after a stop", () => {
    // (The bin maps the store's uploads onto these rows; a server render reads the store's first state.)
    const rows = {
      a: { name: "take 1.mp4", received: 25, total: 100, phone: true },
      b: { name: "take 2.mp4", received: 60, total: 100, phone: true, error: "Lost the connection to the PC. Tap Retry to carry on from where it stopped." },
    };
    const h = Object.entries(rows)
      .map(([id, u]) => renderToStaticMarkup(createElement(UploadRowView, { id, u, onCancel: vi.fn(), onRetry: vi.fn() })))
      .join("");
    expect(h).toContain("take 1.mp4");
    expect(h).toContain("25%");
    expect(h).toContain('aria-valuenow="25"');
    expect(h).toContain("Cancel take 1.mp4");
    expect(h).not.toContain("Retry take 1.mp4");
    expect(h).toContain("60%");
    expect(h).toContain("Retry take 2.mp4");
    expect(h).toContain("Tap Retry to carry on");
    // The desktop's own rows: a bar, no percent / Cancel / Retry.
    const desk = renderToStaticMarkup(createElement(UploadRowView, { id: "d", u: { name: "drop.mp4", received: 1, total: 2 }, onCancel: vi.fn(), onRetry: vi.fn() }));
    expect(desk).toContain("drop.mp4");
    expect(desk).not.toContain("Cancel");
    expect(desk).not.toContain("%<");
  });

  it("sends each picked file through the adapter with progress, then re-reads the bin", async () => {
    const seen: Record<string, unknown>[] = [];
    const upload = vi.fn<Upload>(async (_slug, f, _role, onProgress) => {
      onProgress?.(f.size / 2, f.size);
      seen.push({ ...store.useDirector.getState().uploads });
      onProgress?.(f.size, f.size);
      const a = asset(`a-${f.name}`, f.name);
      store.useDirector.setState({ assets: [...store.useDirector.getState().assets, a] }); // the PC has it now
      return a;
    });
    registerDirectorAdapter(fakeAdapter(upload));
    const out = await dnd.stageFromPhone("self-tape", [file("a.mp4"), file("notes.txt", 5, "text/plain"), file("song.mp3", 10, "audio/mpeg")], "clip");
    expect(out.map((a) => a.name)).toEqual(["a.mp4", "song.mp3"]);
    expect(upload.mock.calls.map((c) => [c[0], c[1].name, c[2]])).toEqual([
      ["self-tape", "a.mp4", "clip"],
      ["self-tape", "song.mp3", "music"], // the role fitted to the kind, like the PC's drop
    ]);
    expect(Object.values(seen[0]).some((u) => (u as { received: number; phone?: boolean }).received === 50 && (u as { phone?: boolean }).phone)).toBe(true);
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Skipped" }));
    expect(store.useDirector.getState().uploads).toEqual({});
    expect(store.useDirector.getState().assets.map((a) => a.name)).toEqual(["a.mp4", "song.mp3"]);
    expect(api.projectGet).toHaveBeenCalledWith({ slug: "self-tape" });
    expect(ingestFile).not.toHaveBeenCalled();
  });

  it("a drop on the phone goes the same way (never the PC's own upload)", async () => {
    const upload = vi.fn<Upload>(async (_s, f) => asset("d", f.name));
    registerDirectorAdapter(fakeAdapter(upload));
    await dnd.ingestDropped("self-tape", [file("drop.mov", 10, "video/quicktime")], "clip");
    expect(upload).toHaveBeenCalledTimes(1);
    expect(ingestFile).not.toHaveBeenCalled();
  });

  it("a stopped upload keeps its row and reason; Retry resumes it; Cancel drops it", async () => {
    let fail = true;
    const signals: AbortSignal[] = [];
    const upload = vi.fn<Upload>(async (_s, f, _r, onProgress, signal) => {
      signals.push(signal!);
      onProgress?.(40, f.size);
      if (fail) throw new Error("Lost the connection to the PC. Tap Retry to carry on from where it stopped.");
      return asset("r", f.name);
    });
    registerDirectorAdapter(fakeAdapter(upload));
    expect(await dnd.stageFromPhone("self-tape", [file("big.mp4")], "clip")).toEqual([]);
    const [key, row] = Object.entries(store.useDirector.getState().uploads)[0];
    expect(row).toMatchObject({ name: "big.mp4", received: 40, total: 100, phone: true, error: expect.stringContaining("Tap Retry") });
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Couldn't stage big.mp4", tone: "error" }));
    fail = false;
    const a = await dnd.retryPhoneUpload(key);
    expect(a?.name).toBe("big.mp4");
    expect(store.useDirector.getState().uploads).toEqual({});
    expect(upload).toHaveBeenCalledTimes(2);
    expect(signals[1]).not.toBe(signals[0]);

    // Cancel mid-upload: the signal aborts and the row goes, with no error toast.
    pushToast.mockClear();
    let release: () => void = () => undefined;
    const slow = vi.fn<Upload>(
      (_s, _f, _r, _p, signal) =>
        new Promise((_res, rej) => {
          release = () => rej(new Error("Upload cancelled."));
          signal?.addEventListener("abort", () => release());
        }),
    );
    registerDirectorAdapter(fakeAdapter(slow));
    const run = dnd.stageFromPhone("self-tape", [file("long.mp4")], "clip");
    await Promise.resolve();
    const k2 = Object.keys(store.useDirector.getState().uploads)[0];
    dnd.cancelPhoneUpload(k2);
    expect(await run).toEqual([]);
    expect(store.useDirector.getState().uploads).toEqual({});
    expect(pushToast).not.toHaveBeenCalled();
    // Mid-upload the abort itself drops the PC's copy (the adapter's job), not a second call.
    expect(drop).not.toHaveBeenCalled();
  });

  it("Cancel on a stopped upload drops the half-sent file on the PC", async () => {
    const upload = vi.fn<Upload>(async () => {
      throw new Error("Lost the connection to the PC. Tap Retry to carry on from where it stopped.");
    });
    registerDirectorAdapter(fakeAdapter(upload));
    const f = file("stopped.mp4");
    await dnd.stageFromPhone("self-tape", [f], "clip");
    const [key] = Object.keys(store.useDirector.getState().uploads);
    dnd.cancelPhoneUpload(key);
    expect(store.useDirector.getState().uploads).toEqual({});
    expect(drop).toHaveBeenCalledTimes(1);
    expect(drop).toHaveBeenCalledWith("self-tape", f);
  });

  it("the desktop's drop path is unchanged", async () => {
    phone = false;
    ingestFile.mockResolvedValue(asset("p", "pc.mp4"));
    await dnd.ingestDropped("self-tape", [file("pc.mp4")], "clip");
    expect(ingestFile).toHaveBeenCalledTimes(1);
  });
});
