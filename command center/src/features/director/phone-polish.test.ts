/**
 * The phone's Director, after the S22 test (12-02):
 *  1. Thumbnails: the PC's bin thumbnails reach the phone through the adapter, once per asset,
 *     at most THUMB_CONCURRENCY at a time, cached, dropped when the thumbnail changes, the icon
 *     on any failure. The PC keeps reading its own files (nothing is asked).
 *  2. PC-only controls are hidden on the phone: the inbox path + Reveal, Drive…, Open folder,
 *     the Drive upload on a render, the voiceover recorder. The PC keeps them all.
 *  3. Back in front / back online: one debounced re-check of READS only (readiness, a project
 *     or list that failed to load for a connection reason). Never a write. Nothing on the PC.
 * Host calls are mocked; the adapter is a fake.
 */
import ReactNS, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectorAdapter, DirectorRemote } from "./adapter";
import type { Deliverable, MediaAsset, VerifiedRender } from "./contract";

let phone = true;
let localSrc = "";
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: vi.fn() }) } }));
vi.mock("@/lib/platform", () => ({ onNativeEvent: vi.fn(async () => () => undefined), isTauri: () => true, isAndroidApp: () => phone }));
vi.mock("@/stores/nav", () => ({ useNav: Object.assign(() => () => undefined, { getState: () => ({ go: () => undefined }) }) }));
vi.mock("@/features/cloud/DrivePickerModal", () => ({ DrivePickerModal: () => null }));
vi.mock("@/features/cloud/RenderCloudActions", () => ({ RenderCloudActions: () => createElement("span", null, "DRIVE-UPLOAD") }));
vi.mock("@/features/cloud/cloud-store", () => ({ useCloud: Object.assign((sel: (s: unknown) => unknown) => sel({}), { getState: () => ({}) }) }));
vi.mock("./remote", () => ({ directorViaDesktop: () => phone, viaDesktop: vi.fn() }));
vi.mock("./bizops", () => ({ sendRenderToBizOps: vi.fn() }));
vi.mock("./api", () => ({
  api: { projectGet: vi.fn(), projects: vi.fn(), chatLog: vi.fn(async () => []), reviewGet: vi.fn(async () => null), deliverablesGet: vi.fn(async () => []), intakeStatus: vi.fn(), readiness: vi.fn(), reveal: vi.fn() },
  fileSrc: (p: string | null | undefined) => (p && localSrc ? `${localSrc}${p}` : ""),
  ingestFile: vi.fn(),
  onDirectorEvent: vi.fn(async () => () => undefined),
}));

const { registerDirectorAdapter } = await import("./adapter");
const { createThumbCache, remoteThumbs, thumbKey, THUMB_CONCURRENCY } = await import("./remote-thumbs");
const { Thumb, StagingBin } = await import("./StagingBin");
const { IntakeStatusView, INBOX_ELSEWHERE_LINE } = await import("./IntakeStatus");
const { DeliverablesList } = await import("./Deliverables");
const { VerifiedShelf } = await import("./VerifiedShelf");
const { recheckReads, startDirectorRecheck, RECHECK_DEBOUNCE_MS } = await import("./recheck");
const store = await import("./director-store");

const JPEG = "data:image/jpeg;base64,/9j/4AAQ";
const asset = (id: string, thumbPath: string | null = `G:/p/working/thumbs/${id}.jpg`, project = "self-tape"): MediaAsset =>
  ({ id, project, kind: "video", role: "clip", name: `${id}.mp4`, path: `G:/p/raw/${id}.mp4`, readOnly: true, sizeBytes: 1, durationSec: 2, width: 1920, height: 1080, thumbPath, addedAt: "t", tags: [], moments: [], flags: [], transcript: null, slotId: null }) as unknown as MediaAsset;

/** A deferred promise the test settles. */
function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

function fakeRemote(over: Partial<DirectorRemote> = {}): DirectorRemote {
  return {
    active: () => phone,
    thumbnail: vi.fn(async () => JPEG),
    onReconnect: vi.fn(() => () => undefined),
    isConnectionError: (m: string) => m.startsWith("Couldn't confirm") || m.startsWith("Couldn't reach"),
    ...over,
  };
}
const fakeAdapter = (remote?: DirectorRemote) => ({ media: {}, storage: {}, model: {}, briefAssistant: {}, notify: vi.fn(), remote }) as unknown as DirectorAdapter;

beforeEach(() => {
  phone = true;
  localSrc = "";
  remoteThumbs.clear();
  registerDirectorAdapter(fakeAdapter(fakeRemote()));
});
afterEach(() => {
  vi.useRealTimers();
  registerDirectorAdapter(null);
});

// ── 1. Thumbnails ────────────────────────────────────────────────────────────

describe("phone thumbnails: the cache", () => {
  it("asks once per asset however often it's requested, and keeps the answer", async () => {
    const fetch = vi.fn(async () => JPEG);
    const c = createThumbCache(fetch);
    const a = asset("a-1");
    for (let i = 0; i < 5; i++) c.request(a);
    await flush();
    c.request(a);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("self-tape", "a-1");
    expect(c.peek(thumbKey(a))).toBe(JPEG);
  });

  it("runs at most THUMB_CONCURRENCY requests at a time and the rest wait their turn", async () => {
    const calls: ReturnType<typeof later<string | null>>[] = [];
    const fetch = vi.fn(() => {
      const d = later<string | null>();
      calls.push(d);
      return d.promise;
    });
    const c = createThumbCache(fetch);
    for (let i = 0; i < 6; i++) c.request(asset(`a-${i}`));
    expect(THUMB_CONCURRENCY).toBe(2);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(c.pending()).toEqual({ running: 2, queued: 4 });
    calls[0].resolve(JPEG);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(3);
    for (const d of calls) d.resolve(JPEG);
    await flush();
    for (const d of calls) d.resolve(JPEG);
    await flush();
    for (const d of calls) d.resolve(JPEG);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(c.pending()).toEqual({ running: 0, queued: 0 });
  });

  it("a failure shows the icon (null) and isn't asked again until retryFailed", async () => {
    const fetch = vi.fn(async () => {
      throw new Error("Couldn't reach the PC.");
    });
    const c = createThumbCache(fetch);
    const a = asset("a-1");
    c.request(a);
    await flush();
    c.request(a);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(c.peek(thumbKey(a))).toBeNull();
    fetch.mockResolvedValueOnce(JPEG as never);
    c.retryFailed();
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(c.peek(thumbKey(a))).toBe(JPEG);
    // A thumbnail that arrived is never asked again by a retry.
    c.retryFailed();
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("'no thumbnail' and anything but an image data: URL are kept as none (not retried)", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce("http://x/y.jpg");
    const c = createThumbCache(fetch);
    c.request(asset("a-1"));
    c.request(asset("a-2"));
    await flush();
    expect(c.peek(thumbKey(asset("a-1")))).toBeNull();
    expect(c.peek(thumbKey(asset("a-2")))).toBeNull();
    c.retryFailed();
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("a changed thumbnail is a new entry and the old one is dropped", async () => {
    const fetch = vi.fn(async () => JPEG);
    const c = createThumbCache(fetch);
    const v1 = asset("a-1", "G:/p/working/thumbs/a-1.jpg");
    const v2 = asset("a-1", "G:/p/working/thumbs/a-1.png");
    c.request(v1);
    await flush();
    c.request(v2);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(c.peek(thumbKey(v1))).toBeNull();
    expect(c.peek(thumbKey(v2))).toBe(JPEG);
  });

  it("asks nothing for an asset without a thumbnail, and keeps the cache bounded", async () => {
    const fetch = vi.fn(async () => JPEG);
    const c = createThumbCache(fetch, { max: 3 });
    c.request(asset("a-0", null));
    expect(fetch).not.toHaveBeenCalled();
    for (let i = 1; i <= 5; i++) {
      c.request(asset(`a-${i}`));
      await flush();
    }
    expect([1, 2, 3, 4, 5].filter((i) => c.peek(thumbKey(asset(`a-${i}`))) !== null)).toEqual([3, 4, 5]);
  });

  it("never evicts a thumbnail that is on screen (held); it goes once let go", async () => {
    const fetch = vi.fn(async () => JPEG);
    const c = createThumbCache(fetch, { max: 2 });
    const k1 = thumbKey(asset("a-1"));
    const release = c.hold(k1);
    const again = c.hold(k1);
    c.request(asset("a-1"));
    await flush();
    for (let i = 2; i <= 5; i++) {
      c.request(asset(`a-${i}`));
      await flush();
    }
    // a-1 is still shown (and never asked again); the unheld oldest went instead.
    expect(c.peek(k1)).toBe(JPEG);
    expect(fetch).toHaveBeenCalledTimes(5);
    expect([2, 3, 4, 5].filter((i) => c.peek(thumbKey(asset(`a-${i}`))) !== null)).toEqual([5]);
    release();
    release(); // a second release by the same holder is ignored
    expect(c.peek(k1)).toBe(JPEG); // the other holder still shows it
    again();
    expect(c.peek(k1)).toBe(JPEG); // let go, but the cache isn't over its bound
    c.request(asset("a-6"));
    await flush();
    expect(c.peek(k1)).toBeNull(); // now it is the oldest settled one, and goes first
  });

  it("a fetch that throws synchronously is a failure, not a crash", async () => {
    const c = createThumbCache(() => {
      throw new Error("boom");
    });
    expect(() => c.request(asset("a-1"))).not.toThrow();
    await flush();
    expect(c.pending()).toEqual({ running: 0, queued: 0 });
  });
});

describe("phone thumbnails: the Thumb", () => {
  const html = (a: MediaAsset) => renderToStaticMarkup(createElement(Thumb, { asset: a }));

  it("on the phone shows the PC's thumbnail once it arrived, the icon before", async () => {
    const a = asset("a-1");
    expect(html(a)).not.toContain("<img");
    remoteThumbs.request(a);
    await flush();
    expect(html(a)).toContain(`src="${JPEG}"`);
  });

  it("falls back to the icon when the PC couldn't send it", async () => {
    registerDirectorAdapter(fakeAdapter(fakeRemote({ thumbnail: vi.fn(async () => Promise.reject(new Error("Couldn't reach the PC."))) })));
    const a = asset("a-1");
    remoteThumbs.request(a);
    await flush();
    expect(html(a)).not.toContain("<img");
    expect(html(a)).toContain("<svg");
  });

  it("on the PC reads its own file and asks nothing", async () => {
    phone = false;
    localSrc = "asset://";
    const thumbnail = vi.fn(async () => JPEG);
    registerDirectorAdapter(fakeAdapter(fakeRemote({ thumbnail })));
    const a = asset("a-1");
    expect(html(a)).toContain(`src="asset://G:/p/working/thumbs/a-1.jpg"`);
    expect(thumbnail).not.toHaveBeenCalled();
  });
});

// ── 2. PC-only controls ──────────────────────────────────────────────────────

describe("PC-only controls on the phone", () => {
  const info = { inbox: "G:\\ai-hub\\media\\projects\\self-tape\\inbox", pending: 1, processing: null, lastError: null };
  const noop = () => undefined;

  it("the inbox line: no PC folder path and no Reveal on the phone, one plain line instead", () => {
    const h = renderToStaticMarkup(createElement(IntakeStatusView, { info, error: null, autoMatch: false, onReveal: noop, onAutoMatch: noop, elsewhere: true }));
    expect(h).not.toContain("ai-hub");
    expect(h).not.toContain("Reveal");
    expect(h).toContain(INBOX_ELSEWHERE_LINE.replace(/'/g, "&#x27;"));
    expect(h).toContain("1 waiting");
    expect(h).toContain("Auto-match");
  });

  it("the inbox line on the PC is unchanged (path + Reveal)", () => {
    const h = renderToStaticMarkup(createElement(IntakeStatusView, { info, error: null, autoMatch: false, onReveal: noop, onAutoMatch: noop }));
    expect(h).toContain("ai-hub");
    expect(h).toContain("Reveal");
    expect(h).not.toContain(INBOX_ELSEWHERE_LINE.replace(/'/g, "&#x27;"));
  });

  it("the Staging Bin: no Drive… on the phone (Drive import runs in the PC's own Rust); the PC keeps it", () => {
    store.useDirector.setState({ slug: "self-tape", assets: [], uploads: {} });
    const bin = () => renderToStaticMarkup(createElement(StagingBin));
    expect(bin()).not.toContain("Drive…");
    expect(bin()).toContain("Use Add to send clips");
    phone = false;
    expect(bin()).toContain("Drive…");
    expect(bin()).toContain("Drop clips, photos or audio here");
  });

  const render = { id: "r-1", project: "self-tape", planId: "p", path: "G:\\ai-hub\\media\\projects\\self-tape\\renders\\cut_v1.mp4", durationSec: 30, width: 1920, height: 1080, sizeBytes: 1_048_576, loudnessLufs: -14, verify: { ok: true, checks: [] }, createdAt: "t" } as VerifiedRender;
  const final: Deliverable = { platform: "reels", renderId: "r-1", path: "G:\\ai-hub\\media\\projects\\self-tape\\renders\\final\\reels\\cut_v1.mp4", captionPath: null, thumbPath: null };

  it("the Verified shelf: no Open folder and no Drive upload on the phone; Approve final stays", () => {
    store.useDirector.setState({ slug: "self-tape", renders: [render], deliverables: [], assets: [], project: null });
    // A server render reads a zustand store's initial state: read the live one for this render.
    const R = ReactNS as unknown as { useSyncExternalStore: (s: unknown, g: () => unknown, gs?: () => unknown) => unknown };
    const real = R.useSyncExternalStore;
    const shelf = () => {
      R.useSyncExternalStore = (s, g) => real(s, g, g);
      try {
        return renderToStaticMarkup(createElement(VerifiedShelf));
      } finally {
        R.useSyncExternalStore = real;
      }
    };
    expect(shelf()).not.toContain("Open folder");
    expect(shelf()).not.toContain("DRIVE-UPLOAD");
    expect(shelf()).toContain("cut_v1.mp4");
    expect(shelf()).toContain("Approve final");
    phone = false;
    expect(shelf()).toContain("Open folder");
    expect(shelf()).toContain("DRIVE-UPLOAD");
  });

  it("Deliverables: no folder path or Open folder on the phone; Send to Biz Ops stays", () => {
    const list = () => renderToStaticMarkup(createElement(DeliverablesList, { deliverables: [final], renders: [render], hashtags: "", done: true }));
    expect(list()).not.toContain("ai-hub");
    expect(list()).not.toContain("Open folder");
    expect(list()).toContain("cut_v1.mp4");
    expect(list()).toContain("Send to Biz Ops");
    phone = false;
    expect(list()).toContain("Open folder");
    expect(list()).toContain("ai-hub");
  });

  it("a host without the remote part keeps every PC control", () => {
    registerDirectorAdapter(fakeAdapter(undefined));
    const list = renderToStaticMarkup(createElement(DeliverablesList, { deliverables: [final], renders: [render], hashtags: "", done: true }));
    expect(list).toContain("Open folder");
  });
});

// ── 3. Re-check on return ────────────────────────────────────────────────────

describe("re-check on return: which reads", () => {
  const conn = (m: string) => m === "Couldn't confirm the PC got that. Check the Director on the PC before trying again.";
  const UNSURE = "Couldn't confirm the PC got that. Check the Director on the PC before trying again.";

  it("reloads a project that never loaded for a connection reason", () => {
    expect(recheckReads({ slug: "s", loading: false, manifest: null, error: UNSURE }, conn)).toEqual({ project: "s", projects: false });
  });
  it("never reloads over a loaded project (nothing on screen is thrown away), nor while loading", () => {
    expect(recheckReads({ slug: "s", loading: false, manifest: {}, error: UNSURE }, conn).project).toBeNull();
    expect(recheckReads({ slug: "s", loading: true, manifest: null, error: UNSURE }, conn).project).toBeNull();
  });
  it("leaves a real refusal alone (the work failed, not the connection)", () => {
    expect(recheckReads({ slug: "s", loading: false, manifest: null, error: "no media project \"s\"" }, conn)).toEqual({ project: null, projects: false });
  });
  it("reloads the project list when its own read failed so, project open or not", () => {
    expect(recheckReads({ slug: null, loading: false, manifest: null, error: UNSURE, projectsError: UNSURE }, conn)).toEqual({ project: null, projects: true });
    expect(recheckReads({ slug: "s", loading: false, manifest: {}, error: null, projectsError: UNSURE }, conn)).toEqual({ project: null, projects: true });
    expect(recheckReads({ slug: null, loading: false, manifest: null, error: null, projectsError: null }, conn)).toEqual({ project: null, projects: false });
    expect(recheckReads({ slug: null, loading: false, manifest: null, error: null, projectsError: "media root is not a folder" }, conn).projects).toBe(false);
    // The shared error alone (a project's) never re-reads the list.
    expect(recheckReads({ slug: null, loading: false, manifest: null, error: UNSURE }, conn).projects).toBe(false);
  });
});

describe("re-check on return: when", () => {
  const UNSURE = "Couldn't confirm the PC got that. Check the Director on the PC before trying again.";
  function fakeDoc() {
    const handlers = new Set<() => void>();
    return {
      hidden: false,
      addEventListener: (_: string, fn: () => void) => void handlers.add(fn),
      removeEventListener: (_: string, fn: () => void) => void handlers.delete(fn),
      fire() {
        for (const fn of handlers) fn();
      },
      handlers,
    };
  }
  function setup(remoteOver: Partial<DirectorRemote> = {}) {
    let back: (() => void) | null = null;
    const off = vi.fn();
    const remote = fakeRemote({ onReconnect: vi.fn((fn: () => void) => ((back = fn), off)), ...remoteOver });
    registerDirectorAdapter(fakeAdapter(remote));
    const doc = fakeDoc();
    const deps = { readiness: vi.fn(), openProject: vi.fn(async () => undefined), loadProjects: vi.fn(async () => undefined), retryThumbs: vi.fn(), doc: doc as unknown as Document };
    const stop = startDirectorRecheck(deps);
    return { deps, doc, stop, off, back: () => back?.() };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    store.useDirector.setState({ slug: "self-tape", loading: false, manifest: null, error: UNSURE, projectsError: null });
  });

  it("back in front: readiness at once (after the debounce), thumbnails retried, the failed project reloaded", () => {
    const { deps, doc } = setup();
    doc.hidden = true;
    doc.fire();
    vi.advanceTimersByTime(RECHECK_DEBOUNCE_MS * 2);
    expect(deps.readiness).not.toHaveBeenCalled();
    doc.hidden = false;
    doc.fire();
    vi.advanceTimersByTime(RECHECK_DEBOUNCE_MS);
    expect(deps.readiness).toHaveBeenCalledTimes(1);
    expect(deps.retryThumbs).toHaveBeenCalledTimes(1);
    expect(deps.openProject).toHaveBeenCalledWith("self-tape");
    expect(deps.loadProjects).not.toHaveBeenCalled();
  });

  it("a flurry (visible, online, gateway back) is one re-check", () => {
    const { deps, doc, back } = setup();
    doc.fire();
    back();
    doc.fire();
    vi.advanceTimersByTime(RECHECK_DEBOUNCE_MS - 1);
    back();
    vi.advanceTimersByTime(RECHECK_DEBOUNCE_MS);
    expect(deps.readiness).toHaveBeenCalledTimes(1);
    expect(deps.openProject).toHaveBeenCalledTimes(1);
  });

  it("the connection coming back re-checks too, but not while the app is hidden", () => {
    const { deps, doc, back } = setup();
    doc.hidden = true;
    back();
    vi.advanceTimersByTime(RECHECK_DEBOUNCE_MS);
    expect(deps.readiness).not.toHaveBeenCalled();
    doc.hidden = false;
    back();
    vi.advanceTimersByTime(RECHECK_DEBOUNCE_MS);
    expect(deps.readiness).toHaveBeenCalledTimes(1);
  });

  it("a loaded project is never reloaded; only readiness is re-read", () => {
    store.useDirector.setState({ manifest: {} as never, error: UNSURE });
    const { deps, doc } = setup();
    doc.fire();
    vi.advanceTimersByTime(RECHECK_DEBOUNCE_MS);
    expect(deps.readiness).toHaveBeenCalledTimes(1);
    expect(deps.openProject).not.toHaveBeenCalled();
  });

  it("the project list reloads when it failed so on the board", () => {
    store.useDirector.setState({ slug: null, error: UNSURE, projectsError: UNSURE });
    const { deps, doc } = setup();
    doc.fire();
    vi.advanceTimersByTime(RECHECK_DEBOUNCE_MS);
    expect(deps.loadProjects).toHaveBeenCalledTimes(1);
    expect(deps.openProject).not.toHaveBeenCalled();
  });

  it("on the PC nothing runs", () => {
    phone = false;
    const { deps, doc, back } = setup();
    doc.fire();
    back();
    vi.advanceTimersByTime(RECHECK_DEBOUNCE_MS * 2);
    expect(deps.readiness).not.toHaveBeenCalled();
    expect(deps.openProject).not.toHaveBeenCalled();
  });

  it("a host without the remote part: a no-op that listens to nothing", () => {
    registerDirectorAdapter(fakeAdapter(undefined));
    const doc = fakeDoc();
    const readiness = vi.fn();
    startDirectorRecheck({ readiness, doc: doc as unknown as Document })();
    expect(doc.handlers.size).toBe(0);
  });

  it("stop removes the listeners and the pending re-check", () => {
    const { deps, doc, stop, off } = setup();
    doc.fire();
    stop();
    vi.advanceTimersByTime(RECHECK_DEBOUNCE_MS * 2);
    expect(deps.readiness).not.toHaveBeenCalled();
    expect(doc.handlers.size).toBe(0);
    expect(off).toHaveBeenCalledTimes(1);
  });
});
