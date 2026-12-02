/**
 * The phone's Staging Bin upload (adapter-gabagoul.ts `phoneUploadForStaging`): 8 MiB pieces over
 * XHR with byte progress, a dropped piece resumed by asking the gateway how much it has, a 409
 * answered by carrying on from `received`, plain error sentences, Cancel, and the stage call on
 * the PC at the end. The gateway here is a fake XHR; no host is reached.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const viaDesktop = vi.fn();
vi.mock("@/lib/native-ext", () => ({ xcmd: vi.fn() }));
vi.mock("@/stores/settings", () => ({ useSettings: { getState: () => ({ gatewayUrl: "https://pc.test:8443/" }) } }));
vi.mock("@/lib/gateway", () => ({
  requestToken: () => "tok",
  authHeader: (t: string) => (t ? { Authorization: `Bearer ${t}` } : {}),
  PAIR_PHONE_MESSAGE: "Pair this phone first.",
}));
vi.mock("@/features/lifecycle/phone-token", () => ({ phoneTokenReady: async () => undefined }));
vi.mock("@/features/voice/engines", () => ({ transcribeWav: vi.fn() }));
vi.mock("@/features/language/audio", () => ({ useRecorder: () => ({ state: "idle", level: 0, start: vi.fn(), stop: vi.fn() }) }));
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: vi.fn() }) } }));
vi.mock("./remote", () => ({ directorViaDesktop: () => true, viaDesktop, HARD_LOCKED_MESSAGE: "The PC is locked by the remote failsafe." }));
vi.mock("./director-chat", () => ({ sendDirectorTurn: vi.fn() }));
vi.mock("./director-store", () => ({ useDirector: { getState: () => ({}) } }));

const up = await import("./adapter-gabagoul");
const { phoneUploadForStaging, uploadErrorMessage, uploadClientKey, UploadCancelled, CHUNK_BYTES_PHONE, LOST_CONNECTION_MESSAGE, RETRY_WINDOW_MS, NOT_ACCEPTED_MESSAGE, NO_ROOM_ON_PC_MESSAGE, PC_ONLY_UPLOAD_MESSAGE } = up;

const MB = CHUNK_BYTES_PHONE;
const ID = "0123456789abcdef0123456789abcdef";
const ASSET = { id: "a1", name: "take.mp4", kind: "video", role: "clip" };

type Out = { status: number; body?: unknown; progress?: number[] } | "network" | "timeout";
interface Req {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A scripted gateway: `handle` answers each request. */
function fakeXhr(handle: (r: Req) => Out | Promise<Out>, log: Req[]) {
  return class FakeXhr {
    status = 0;
    responseText = "";
    timeout = 0;
    upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    onabort: (() => void) | null = null;
    private req: Req = { method: "", url: "", headers: {}, body: null };
    private aborted = false;
    open(method: string, url: string) {
      this.req = { method, url, headers: {}, body: null };
    }
    setRequestHeader(k: string, v: string) {
      this.req.headers[k] = v;
    }
    abort() {
      this.aborted = true;
      this.onabort?.();
    }
    send(body: unknown) {
      this.req.body = body;
      log.push(this.req);
      void Promise.resolve(handle(this.req)).then((o) => {
        if (this.aborted) return;
        if (o === "network") return this.onerror?.();
        if (o === "timeout") return this.ontimeout?.();
        for (const p of o.progress ?? []) this.upload.onprogress?.({ loaded: p } as ProgressEvent);
        this.status = o.status;
        this.responseText = o.body === undefined ? "" : JSON.stringify(o.body);
        this.onload?.();
      });
    }
  };
}

/** A fake gateway that keeps `received` like director_upload_api.py. */
function gateway(total: number) {
  const s = { received: 0, state: "open", finished: 0, deleted: 0 };
  const size = (b: unknown) => (b instanceof Blob ? b.size : 0);
  const handle = (r: Req): Out => {
    const path = r.url.replace("https://pc.test:8443", "");
    if (r.method === "POST" && path === "/api/director/uploads") return { status: 200, body: { uploadId: ID, received: s.received, total, state: s.state, chunkBytes: MB } };
    if (r.method === "GET") return { status: 200, body: { uploadId: ID, received: s.received, total, state: s.state } };
    if (r.method === "PUT") {
      const off = Number(new URL(r.url).searchParams.get("offset"));
      if (off !== s.received) return { status: 409, body: { detail: { message: "x" }, received: s.received } };
      s.received += size(r.body);
      return { status: 200, body: { received: s.received, total }, progress: [Math.floor(size(r.body) / 2), size(r.body)] };
    }
    if (r.method === "POST" && path.endsWith("/finish")) {
      s.finished += 1;
      s.state = "complete";
      return { status: 200, body: { uploadId: ID, received: s.received, total, state: "complete" } };
    }
    if (r.method === "DELETE") {
      s.deleted += 1;
      return { status: 200, body: { ok: true } };
    }
    return { status: 404 };
  };
  return { s, handle };
}

function deps(handle: (r: Req) => Out | Promise<Out>, extra: Partial<Parameters<typeof phoneUploadForStaging>[5]> = {}) {
  const log: Req[] = [];
  const mem = new Map<string, string>();
  let clock = 0;
  const sleeps: number[] = [];
  const d = {
    xhr: () => new (fakeXhr(handle, log))() as unknown as XMLHttpRequest,
    base: async () => ({ base: "https://pc.test:8443", token: "tok" }),
    sleep: async (ms: number) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    stage: vi.fn(async () => ASSET as never),
    store: { get: (k: string) => mem.get(k) ?? null, set: (k: string, v: string) => void mem.set(k, v), del: (k: string) => void mem.delete(k) },
    ...extra,
  };
  return { d, log, mem, sleeps };
}

const file = (bytes: number, name = "take.mp4") => new File([new Uint8Array(bytes)], name, { type: "video/mp4", lastModified: 1700 });
const puts = (log: Req[]) => log.filter((r) => r.method === "PUT").map((r) => Number(new URL(r.url).searchParams.get("offset")));

beforeEach(() => vi.clearAllMocks());

describe("phone upload for staging", () => {
  it("sends 8 MiB pieces with byte progress, finishes, then stages on the PC", async () => {
    const f = file(2 * MB + 5);
    const g = gateway(f.size);
    const { d, log, mem } = deps(g.handle);
    const seen: number[] = [];
    const a = await phoneUploadForStaging("self-tape", f, "clip", (sent, total) => {
      expect(total).toBe(f.size);
      seen.push(sent);
    }, undefined, d);
    expect(a).toEqual(ASSET);
    expect(puts(log)).toEqual([0, MB, 2 * MB]);
    expect(log.every((r) => r.headers.Authorization === "Bearer tok")).toBe(true);
    expect(log[0]).toMatchObject({ method: "POST", url: "https://pc.test:8443/api/director/uploads" });
    expect(JSON.parse(log[0].body as string)).toMatchObject({ slug: "self-tape", name: "take.mp4", size: f.size, mime: "video/mp4", role: "clip" });
    expect(log.find((r) => r.method === "PUT")!.headers["Content-Type"]).toBe("application/octet-stream");
    // Byte progress inside each piece, never backwards, ending at the whole file.
    expect(seen).toContain(MB / 2);
    expect(seen.every((v, i) => i === 0 || v >= seen[i - 1])).toBe(true);
    expect(seen.at(-1)).toBe(f.size);
    expect(g.s.finished).toBe(1);
    expect(d.stage).toHaveBeenCalledWith({ slug: "self-tape", uploadId: ID, role: "clip" });
    expect(mem.size).toBe(0);
  });

  it("a dropped piece is resumed from what the gateway says it has", async () => {
    const f = file(3 * MB);
    const g = gateway(f.size);
    let n = 0;
    const handle = (r: Req): Out => {
      // The 2nd piece reaches the PC, but its answer is lost on the way back.
      if (r.method === "PUT" && ++n === 2) {
        g.handle(r);
        return "network";
      }
      // ... and the 1st status probe fails too (still no signal).
      if (r.method === "GET" && n === 2 && !(g.s as { probed?: boolean }).probed) {
        (g.s as { probed?: boolean }).probed = true;
        return "timeout";
      }
      return g.handle(r);
    };
    const { d, log, sleeps } = deps(handle);
    await phoneUploadForStaging("self-tape", f, "clip", undefined, undefined, d);
    expect(puts(log)).toEqual([0, MB, 2 * MB]);
    expect(log.filter((r) => r.method === "GET")).toHaveLength(2);
    expect(sleeps).toEqual([1000, 2000]);
    expect(d.stage).toHaveBeenCalledTimes(1);
  });

  it("a 409 seeks to the gateway's received", async () => {
    const f = file(2 * MB);
    const g = gateway(f.size);
    g.s.received = MB; // the PC already has the first piece, but begin said 0 (an older answer)
    const handle = (r: Req): Out => (r.method === "POST" && !r.url.endsWith("finish") ? { status: 200, body: { uploadId: ID, received: 0, total: f.size, state: "open" } } : g.handle(r));
    const { d, log } = deps(handle);
    await phoneUploadForStaging("self-tape", f, "clip", undefined, undefined, d);
    expect(puts(log)).toEqual([0, MB]);
    expect(g.s.received).toBe(f.size);
  });

  it("gives up after the retry window with a plain Retry sentence and remembers the upload", async () => {
    const f = file(MB + 1);
    const g = gateway(f.size);
    const { d, mem, sleeps } = deps((r) => (r.method === "PUT" || r.method === "GET" ? "network" : g.handle(r)));
    await expect(phoneUploadForStaging("self-tape", f, "clip", undefined, undefined, d)).rejects.toThrow(LOST_CONNECTION_MESSAGE);
    expect(sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(RETRY_WINDOW_MS - 15_000);
    expect(mem.get(uploadClientKey("self-tape", f))).toBe(ID);
    expect(d.stage).not.toHaveBeenCalled();
  });

  it("a piece that never gets through ends with the Retry sentence even though the status answers", async () => {
    // A link too slow for a piece (or a gateway that keeps saying busy): every PUT times out,
    // every status probe answers with no progress. The retry window must still run out.
    const f = file(MB + 1);
    const g = gateway(f.size);
    let putCount = 0;
    const { d, sleeps } = deps((r) => {
      if (r.method === "PUT") return ++putCount > 200 ? { status: 500 } : "timeout";
      return g.handle(r);
    });
    await expect(phoneUploadForStaging("self-tape", f, "clip", undefined, undefined, d)).rejects.toThrow(LOST_CONNECTION_MESSAGE);
    expect(putCount).toBeLessThan(20);
    expect(sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(RETRY_WINDOW_MS - 15_000);
  });

  it("a status probe that shows progress starts the retry window again", async () => {
    // Every other piece's answer is lost, but each one arrives: the upload must carry on.
    const f = file(6 * MB);
    const g = gateway(f.size);
    let n = 0;
    const { d, log } = deps((r) => {
      if (r.method === "PUT" && ++n % 2 === 0) {
        g.handle(r);
        return "timeout";
      }
      return g.handle(r);
    }, { sleep: async () => undefined, now: (() => { let t = 0; return () => (t += 50_000); })() });
    await phoneUploadForStaging("self-tape", f, "clip", undefined, undefined, d);
    expect(puts(log)).toEqual([0, MB, 2 * MB, 3 * MB, 4 * MB, 5 * MB]);
    expect(d.stage).toHaveBeenCalledTimes(1);
  });

  it("a picked file with no extension gets the one its type says", async () => {
    expect(up.uploadName({ name: "1000012345", type: "video/mp4" })).toBe("1000012345.mp4");
    expect(up.uploadName({ name: "IMG_1", type: "image/jpeg" })).toBe("IMG_1.jpg");
    expect(up.uploadName({ name: "take.MOV", type: "video/quicktime" })).toBe("take.MOV");
    expect(up.uploadName({ name: "notes", type: "" })).toBe("notes");
    const f = new File([new Uint8Array(10)], "1000012345", { type: "video/quicktime", lastModified: 1 });
    const g = gateway(f.size);
    const { d, log } = deps(g.handle);
    await phoneUploadForStaging("self-tape", f, "clip", undefined, undefined, d);
    expect(JSON.parse(log[0].body as string).name).toBe("1000012345.mov");
  });

  it("Cancel on a stopped upload drops the remembered upload on the PC", async () => {
    const f = file(10);
    const g = gateway(f.size);
    const { d, log, mem } = deps(g.handle);
    mem.set(uploadClientKey("self-tape", f), ID);
    await up.phoneDropUpload("self-tape", f, d);
    expect(log.map((r) => [r.method, r.url])).toEqual([["DELETE", `https://pc.test:8443/api/director/uploads/${ID}`]]);
    expect(mem.size).toBe(0);
    // Nothing remembered: nothing sent; a dead connection never throws.
    await up.phoneDropUpload("self-tape", f, d);
    expect(log).toHaveLength(1);
    mem.set(uploadClientKey("self-tape", f), ID);
    const dead = deps(() => "network", { store: d.store });
    await expect(up.phoneDropUpload("self-tape", f, dead.d)).resolves.toBeUndefined();
    expect((dead.log as Req[]).map((r) => r.method)).toEqual(["DELETE"]);
    expect(mem.size).toBe(0);
  });

  it("Retry (or picking the same file again) resumes the remembered upload", async () => {
    const f = file(2 * MB);
    const g = gateway(f.size);
    g.s.received = MB;
    const { d, log, mem } = deps(g.handle);
    mem.set(uploadClientKey("self-tape", f), ID);
    await phoneUploadForStaging("self-tape", f, "clip", undefined, undefined, d);
    expect(log[0]).toMatchObject({ method: "GET", url: `https://pc.test:8443/api/director/uploads/${ID}` });
    expect(log.some((r) => r.method === "POST" && r.url.endsWith("/uploads"))).toBe(false);
    expect(puts(log)).toEqual([MB]);
  });

  it("a finished upload whose staging failed only stages again", async () => {
    const f = file(10);
    const g = gateway(f.size);
    g.s.received = 10;
    g.s.state = "complete";
    const { d, log } = deps(g.handle);
    await phoneUploadForStaging("self-tape", f, "clip", undefined, undefined, d);
    expect(puts(log)).toEqual([]);
    expect(d.stage).toHaveBeenCalledTimes(1);
  });

  it("refusals come back as plain sentences", async () => {
    expect(uploadErrorMessage(401, { detail: "Gateway token required", code: "TOKEN_UNKNOWN" })).toBe(NOT_ACCEPTED_MESSAGE);
    expect(uploadErrorMessage(423, null)).toBe("The PC is locked by the remote failsafe.");
    expect(uploadErrorMessage(507, null)).toBe(NO_ROOM_ON_PC_MESSAGE);
    expect(uploadErrorMessage(400, { detail: { message: "notes.exe isn't a video, photo or audio file the Director can use." } })).toContain("notes.exe");
    expect(uploadErrorMessage(413, null)).toContain("too big");
    const f = file(10);
    for (const [status, body, msg] of [
      [507, { detail: { message: "The PC is low on disk space, so it can't take this file right now." } }, "low on disk space"],
      [423, { detail: { code: "HARD_LOCKED", message: "The PC is locked by the remote failsafe, so nothing was sent." } }, "remote failsafe"],
      [401, { detail: "x", code: "TOKEN_MISSING" }, NOT_ACCEPTED_MESSAGE],
      [400, { detail: { message: "That role isn't one the Director knows." } }, "role"],
    ] as const) {
      const { d } = deps(() => ({ status, body }));
      await expect(phoneUploadForStaging("self-tape", f, "clip", undefined, undefined, d)).rejects.toThrow(msg);
    }
  });

  it("Cancel stops sending and drops the half-sent file on the PC", async () => {
    const f = file(3 * MB);
    const g = gateway(f.size);
    const ctrl = new AbortController();
    let n = 0;
    const handle = (r: Req): Out | Promise<Out> => {
      if (r.method === "PUT" && ++n === 2) {
        ctrl.abort();
        return new Promise(() => undefined); // never answers: the abort ends it
      }
      return g.handle(r);
    };
    const { d, mem } = deps(handle);
    await expect(phoneUploadForStaging("self-tape", f, "clip", undefined, ctrl.signal, d)).rejects.toBeInstanceOf(UploadCancelled);
    await new Promise((r) => setTimeout(r, 0));
    expect(g.s.deleted).toBe(1);
    expect(mem.size).toBe(0);
    expect(d.stage).not.toHaveBeenCalled();
  });

  it("is the phone's path through the adapter, never the PC's", async () => {
    expect(typeof up.gabagoulDirectorAdapter.media.uploadForStaging).toBe("function");
    expect(uploadClientKey("a", { name: "x y.mp4", size: 3, lastModified: 9 })).toMatch(/^[A-Za-z0-9._:-]{1,200}$/);
    expect(uploadClientKey("a", { name: "x.mp4", size: 3, lastModified: 9 })).not.toBe(uploadClientKey("b", { name: "x.mp4", size: 3, lastModified: 9 }));
    expect(PC_ONLY_UPLOAD_MESSAGE).toMatch(/PC/);
  });
});
