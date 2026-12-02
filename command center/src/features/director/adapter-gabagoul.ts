/**
 * Gabagoul's implementation of the Director adapter (adapter.ts). The ONLY Director file allowed to
 * reach Gabagoul itself for the "Talk it through" feature: native commands, the phone → PC inbox
 * path, Gabagoul's Settings store and its speech-to-text. A standalone Scene Reader replaces this
 * file with its own; nothing else in the Director changes (adapter-boundary.test.ts holds the line).
 *
 *  - briefAssistant: `director_brief_turn` (director_brief.rs). On the desktop a native command; on
 *    the phone the same command runs on the PC through the Director inbox (remote.ts, allowlisted
 *    in Python / Rust / TS), so the Gemini key never leaves the PC.
 *  - model: the Director's own turn (director-chat.ts → director_turn).
 *  - storage: the Director store's project / manifest calls; the shot list goes through
 *    `applyDirectorActions` with a `populate_shot_list`, the exact path a Director reply takes.
 *  - media: the app's tap-to-record mic (Language Hub recorder, mic gate included) and Whisper
 *    (`transcribeWav`: the PC's Whisper, the gateway's on the phone). Never Tony's turn path.
 *    `uploadForStaging` (the phone's Staging Bin): the file goes to the gateway on the PC over the
 *    paired, token-carrying connection (/api/director/uploads, director_upload_api.py) in 8 MiB
 *    pieces with byte progress and resumes after a drop; then `media_ingest_upload` (through the
 *    Director inbox) moves it into the project's raw/ on the PC.
 */
import { useState } from "react";
import { xcmd } from "@/lib/native-ext";
import { useSettings } from "@/stores/settings";
import { authHeader, PAIR_PHONE_MESSAGE, requestToken } from "@/lib/gateway";
import { phoneTokenReady } from "@/features/lifecycle/phone-token";
import { transcribeWav } from "@/features/voice/engines";
import { useRecorder } from "@/features/language/audio";
import { registerDirectorAdapter, type Dictation, type DirectorAdapter } from "./adapter";
import type { BriefProvider, BriefTurnRequest, BriefTurnResult } from "./brief-contract";
import type { AssetRole, MediaAsset } from "./contract";
import { HARD_LOCKED_MESSAGE, NO_DESKTOP_MESSAGE, SLOW_MESSAGE, UNREACHABLE_MESSAGE, UNSURE_MESSAGE, directorViaDesktop, viaDesktop } from "./remote";
import { applyDirectorActions, createProject, editManifest, flushSave, updateProject, useDirector } from "./director-store";
import { sendDirectorTurn } from "./director-chat";
import { withTimeout } from "./with-timeout";
import { useToasts } from "@/features/reminders/notify";
import { onGatewayBack } from "@/features/lifecycle/health-store";

/** Attach limits: the PC sends up to 4 MB to Gemini; the phone's inbox payload caps far lower. */
export const DESKTOP_ATTACH_BYTES = 4 * 1024 * 1024;
export const PHONE_ATTACH_BYTES = 150 * 1024;

export const briefProviderSetting = (): BriefProvider => (useSettings.getState().director?.briefAssistant === "local" ? "local" : "gemini");

function briefTurn(req: BriefTurnRequest): Promise<BriefTurnResult> {
  if (directorViaDesktop()) return viaDesktop<BriefTurnResult>("director_brief_turn", { req: req as unknown as Record<string, unknown> });
  return xcmd("director_brief_turn", { req });
}

/** How long the panel waits for Whisper on one clip (the recorder caps a clip at 90 s). */
export const TRANSCRIBE_TIMEOUT_MS = 45_000;
export const TRANSCRIBE_TIMEOUT_MESSAGE = "Speech-to-text took too long. Try again, or type it.";

function useGabagoulDictation(onAutoStop?: (text: string | null) => void): Dictation {
  const [transcribing, setTranscribing] = useState(false);
  const toText = async (wav: Uint8Array | null): Promise<string | null> => {
    if (!wav) return null;
    setTranscribing(true);
    try {
      return (await withTimeout(transcribeWav(wav), TRANSCRIBE_TIMEOUT_MS, TRANSCRIBE_TIMEOUT_MESSAGE)).trim() || null;
    } finally {
      setTranscribing(false);
    }
  };
  // The recorder's 90 s safety cap ends a forgotten recording itself: transcribe that clip too.
  const rec = useRecorder((wav) => {
    toText(wav)
      .then((t) => onAutoStop?.(t))
      .catch(() => onAutoStop?.(null));
  });
  return {
    state: transcribing ? "transcribing" : rec.state,
    level: rec.level,
    start: rec.start,
    stop: async () => toText(await rec.stop()),
  };
}

// ── Staging from the phone: resumable upload to the PC's gateway ─────────────────

export const UPLOAD_PATH = "/api/director/uploads";
/** Piece size: the gateway's chunkBytes (8 MiB; it takes up to 9). */
export const CHUNK_BYTES_PHONE = 8 * 1024 * 1024;
/** One piece's wait (8 MiB over a slow mobile link). */
export const CHUNK_TIMEOUT_MS = 120_000;
/** How long a dropped connection is retried before asking for a tap on Retry. */
export const RETRY_WINDOW_MS = 120_000;
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];

export const LOST_CONNECTION_MESSAGE = "Lost the connection to the PC. Tap Retry to carry on from where it stopped.";
export const CANCELLED_MESSAGE = "Upload cancelled.";
export const NOT_ACCEPTED_MESSAGE = "The PC didn't accept this phone. Check the pairing in Settings, then try again.";
export const NO_UPLOADS_ON_GATEWAY_MESSAGE = "The gateway on the PC needs a restart before the phone can send files.";
export const NO_ROOM_ON_PC_MESSAGE = "The PC is low on disk space, so it can't take this file right now.";
export const TOO_BIG_TO_SEND_MESSAGE = "That file is too big to send from the phone. Copy it to the PC and add it there.";
export const REFUSED_FILE_MESSAGE = "The PC refused that file.";
export const PC_TROUBLE_MESSAGE = "The PC had trouble taking that file. Try again in a moment.";
export const PC_ONLY_UPLOAD_MESSAGE = "Sending a file to the PC is for the phone. On the PC, use Add or drop the file.";

/** Stopped by a Cancel tap: never retried. */
export class UploadCancelled extends Error {
  constructor() {
    super(CANCELLED_MESSAGE);
    this.name = "UploadCancelled";
  }
}

/** What one request came back with: an HTTP answer, or no answer at all. */
type Answer = { status: number; body: Record<string, unknown> | null };
type Reply = Answer | { failed: "network" | "timeout" };

export interface UploadDeps {
  /** A new XMLHttpRequest (tests pass a fake). */
  xhr: () => XMLHttpRequest;
  /** Gateway base URL and the token, read when the upload starts. */
  base: () => Promise<{ base: string; token: string }>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  /** Runs `media_ingest_upload` on the PC (the phone's Director inbox path). */
  stage: (args: { slug: string; uploadId: string; role: AssetRole }) => Promise<MediaAsset>;
  /** clientKey → uploadId memory (localStorage; null when it isn't there). */
  store: { get(k: string): string | null; set(k: string, v: string): void; del(k: string): void };
}

const KEY_PREFIX = "director-upload:";
const localStore: UploadDeps["store"] = {
  get: (k) => {
    try {
      return localStorage.getItem(KEY_PREFIX + k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(KEY_PREFIX + k, v);
    } catch {
      /* no storage here: the gateway still finds the upload by its clientKey */
    }
  },
  del: (k) => {
    try {
      localStorage.removeItem(KEY_PREFIX + k);
    } catch {
      /* as above */
    }
  },
};

const defaultDeps: UploadDeps = {
  xhr: () => new XMLHttpRequest(),
  base: async () => {
    await phoneTokenReady();
    return { base: useSettings.getState().gatewayUrl.trim().replace(/\/+$/, ""), token: requestToken() };
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  stage: (args) => viaDesktop<MediaAsset>("media_ingest_upload", args),
  store: localStore,
};

/** A stable key for one picked file (the same file picked again gives the same key). Pure. */
export function uploadClientKey(slug: string, f: Pick<File, "name" | "size" | "lastModified">): string {
  let h = 5381;
  for (const ch of `${slug}/${f.name}`) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return `k1-${f.size}-${f.lastModified || 0}-${h.toString(16)}`;
}

/** The extensions the PC stages (director_upload_api.py / media.rs lists). */
const STAGEABLE_EXT = new Set(["mp4", "mov", "m4v", "mkv", "webm", "avi", "mts", "jpg", "jpeg", "png", "webp", "bmp", "tif", "wav", "mp3", "m4a", "aac", "ogg", "opus", "flac", "wma"]);
const EXT_FOR_MIME: Record<string, string> = {
  "video/mp4": "mp4", "video/quicktime": "mov", "video/x-m4v": "m4v", "video/x-matroska": "mkv", "video/webm": "webm", "video/x-msvideo": "avi", "video/mp2t": "mts",
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/bmp": "bmp", "image/tiff": "tif",
  "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/ogg": "ogg", "audio/opus": "opus", "audio/flac": "flac", "audio/x-flac": "flac",
};

/** The name the PC gets: a phone picker can hand over a file named without its extension (a
 * gallery id such as "1000012345"); the PC goes by the extension, so add the one its type says. Pure. */
export function uploadName(f: Pick<File, "name" | "type">): string {
  const name = f.name.trim() || "media";
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (STAGEABLE_EXT.has(ext)) return name;
  const fromType = EXT_FOR_MIME[(f.type || "").split(";")[0].trim().toLowerCase()];
  return fromType ? `${name}.${fromType}` : name;
}

/** A refusal from the gateway in plain words (the gateway's own sentence when it gave one). Pure. */
export function uploadErrorMessage(status: number, body: Record<string, unknown> | null): string {
  const detail = body?.detail;
  const said = typeof detail === "string" ? detail : detail && typeof detail === "object" && typeof (detail as { message?: unknown }).message === "string" ? (detail as { message: string }).message : null;
  if (status === 401) return NOT_ACCEPTED_MESSAGE;
  if (status === 403) return said ?? NOT_ACCEPTED_MESSAGE;
  if (status === 423) return said ?? HARD_LOCKED_MESSAGE;
  if (status === 507) return said ?? NO_ROOM_ON_PC_MESSAGE;
  if (status === 413) return said ?? TOO_BIG_TO_SEND_MESSAGE;
  if (status === 404 || status === 405) return said ?? NO_UPLOADS_ON_GATEWAY_MESSAGE;
  if (status >= 400 && status < 500) return said ?? REFUSED_FILE_MESSAGE;
  return PC_TROUBLE_MESSAGE;
}

function send(deps: UploadDeps, method: string, url: string, token: string, body: Blob | string | null, opts: { timeoutMs: number; signal?: AbortSignal; onProgress?: (loaded: number) => void }): Promise<Reply> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new UploadCancelled());
    const x = deps.xhr();
    const onAbort = () => x.abort();
    const done = (r: Reply | Error) => {
      opts.signal?.removeEventListener("abort", onAbort);
      if (r instanceof Error) reject(r);
      else resolve(r);
    };
    x.open(method, url);
    x.timeout = opts.timeoutMs;
    for (const [k, v] of Object.entries(authHeader(token))) x.setRequestHeader(k, v);
    if (typeof body === "string") x.setRequestHeader("Content-Type", "application/json");
    else if (body) x.setRequestHeader("Content-Type", "application/octet-stream");
    if (opts.onProgress && x.upload) x.upload.onprogress = (e: ProgressEvent) => opts.onProgress?.(e.loaded);
    x.onload = () => {
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = x.responseText ? (JSON.parse(x.responseText) as Record<string, unknown>) : null;
      } catch {
        parsed = null;
      }
      done({ status: x.status, body: parsed });
    };
    x.onerror = () => done({ failed: "network" });
    x.ontimeout = () => done({ failed: "timeout" });
    x.onabort = () => done(new UploadCancelled());
    opts.signal?.addEventListener("abort", onAbort);
    x.send(body);
  });
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const receivedOf = (b: Record<string, unknown> | null): number | null => num(b?.received) ?? num((b?.detail as { received?: unknown } | undefined)?.received);
/** An answer worth retrying like a dropped connection (the gateway restarting or busy). */
const transient = (status: number) => status === 0 || status === 502 || status === 503 || status === 504;
const UPLOAD_ID = /^[0-9a-f]{32}$/;

/**
 * Send one file to the PC and stage it into the project (the phone's Staging Bin). Resumes: the
 * gateway knows the same file by its clientKey; a dropped piece is retried for up to
 * RETRY_WINDOW_MS (asking the gateway how much it has, then carrying on from there); a 409 means
 * "carry on from `received`". Throws a plain sentence. Cancel throws UploadCancelled and drops the
 * half-sent file on the PC.
 */
export async function phoneUploadForStaging(slug: string, file: File, role: AssetRole, onProgress?: (sent: number, total: number) => void, signal?: AbortSignal, deps: UploadDeps = defaultDeps): Promise<MediaAsset> {
  const { base, token } = await deps.base();
  if (!base) throw new Error(PAIR_PHONE_MESSAGE);
  const clientKey = uploadClientKey(slug, file);
  const total = file.size;
  let uploadId: string | null = null;
  let lostSince: number | null = null;
  let tries = 0;

  /** No answer: wait and retry, until the retry window is used up. */
  const backoff = async () => {
    lostSince ??= deps.now();
    if (deps.now() - lostSince >= RETRY_WINDOW_MS) throw new Error(LOST_CONNECTION_MESSAGE);
    await deps.sleep(BACKOFF_MS[Math.min(tries, BACKOFF_MS.length - 1)]);
    tries += 1;
    if (signal?.aborted) throw new UploadCancelled();
  };
  const answered = () => {
    lostSince = null;
    tries = 0;
  };
  /** One JSON call, retried through dropped connections; a status `ok` refuses is thrown in plain words. */
  const call = async (method: string, path: string, body: unknown, ok: (status: number) => boolean): Promise<Answer> => {
    for (;;) {
      const r = await send(deps, method, `${base}${path}`, token, body === undefined ? null : JSON.stringify(body), { timeoutMs: 30_000, signal });
      if ("failed" in r || transient(r.status)) {
        await backoff();
        continue;
      }
      answered();
      if (!ok(r.status)) {
        if (r.status === 404) deps.store.del(clientKey);
        throw new Error(uploadErrorMessage(r.status, r.body));
      }
      return r;
    }
  };

  try {
    let received = 0;
    let complete = false;
    // Resume an upload this phone remembers; else begin (the gateway also finds it by clientKey).
    const known = deps.store.get(clientKey);
    if (known && UPLOAD_ID.test(known)) {
      const r = await call("GET", `${UPLOAD_PATH}/${known}`, undefined, (s) => s === 200 || s === 404);
      if (r.status === 200 && num(r.body?.total) === total) {
        uploadId = known;
        received = receivedOf(r.body) ?? 0;
        complete = r.body?.state === "complete";
      } else deps.store.del(clientKey);
    }
    if (!uploadId) {
      const r = await call("POST", UPLOAD_PATH, { slug, name: uploadName(file), size: total, mime: file.type || "", role, clientKey }, (s) => s === 200);
      const id = r.body?.uploadId;
      if (typeof id !== "string" || !UPLOAD_ID.test(id)) throw new Error(PC_TROUBLE_MESSAGE);
      uploadId = id;
      received = receivedOf(r.body) ?? 0;
      complete = r.body?.state === "complete";
      deps.store.set(clientKey, id);
    }
    const id = uploadId;
    onProgress?.(complete ? total : received, total);

    while (!complete) {
      while (received < total) {
        const from = received;
        const r = await send(deps, "PUT", `${base}${UPLOAD_PATH}/${id}?offset=${from}`, token, file.slice(from, Math.min(total, from + CHUNK_BYTES_PHONE)), {
          timeoutMs: CHUNK_TIMEOUT_MS,
          signal,
          onProgress: (loaded) => onProgress?.(Math.min(total, from + loaded), total),
        });
        if ("failed" in r || transient(r.status)) {
          await backoff();
          // Ask how much arrived before the drop, and carry on from there.
          const lost: number | null = lostSince;
          const t = tries;
          const st = await call("GET", `${UPLOAD_PATH}/${id}`, undefined, (s) => s === 200);
          const got = receivedOf(st.body) ?? received;
          // The status answered but no piece got through: the retry window keeps running, or a
          // piece that never arrives (too slow a link, a busy gateway) would be retried forever.
          if (got <= from) {
            lostSince = lost;
            tries = t;
          }
          received = got;
          onProgress?.(received, total);
          continue;
        }
        answered();
        if (r.status === 200 || r.status === 409) {
          const got = receivedOf(r.body);
          if (got == null) throw new Error(PC_TROUBLE_MESSAGE);
          received = got;
          onProgress?.(received, total);
          continue;
        }
        if (r.status === 404) deps.store.del(clientKey);
        throw new Error(uploadErrorMessage(r.status, r.body));
      }
      const f = await call("POST", `${UPLOAD_PATH}/${id}/finish`, undefined, (s) => s === 200 || s === 409);
      if (f.status === 409) {
        // The PC has less than this phone thought: send the rest.
        received = receivedOf(f.body) ?? 0;
        continue;
      }
      complete = true;
    }
    onProgress?.(total, total);
    const asset = await deps.stage({ slug, uploadId: id, role });
    deps.store.del(clientKey);
    return asset;
  } catch (e) {
    if (e instanceof UploadCancelled || signal?.aborted) {
      deps.store.del(clientKey);
      // Best effort: drop the half-sent file on the PC (no signal: the cancel itself must go).
      if (uploadId) void send(deps, "DELETE", `${base}${UPLOAD_PATH}/${uploadId}`, token, null, { timeoutMs: 15_000 }).catch(() => undefined);
      throw e instanceof UploadCancelled ? e : new UploadCancelled();
    }
    throw e;
  }
}

/**
 * Cancel tapped on an upload that already stopped (nothing is sending, so no signal to abort):
 * drop the half-sent file the PC still holds for it and forget it here. Best effort; never throws.
 */
export async function phoneDropUpload(slug: string, file: File, deps: UploadDeps = defaultDeps): Promise<void> {
  const clientKey = uploadClientKey(slug, file);
  const id = deps.store.get(clientKey);
  deps.store.del(clientKey);
  if (!id || !UPLOAD_ID.test(id)) return;
  try {
    const { base, token } = await deps.base();
    if (base) await send(deps, "DELETE", `${base}${UPLOAD_PATH}/${id}`, token, null, { timeoutMs: 15_000 });
  } catch {
    /* the PC drops an abandoned upload by itself after two days */
  }
}

/** The phone's way to stage a file (the PC stages through its own Rust: dialog paths and drops). */
function uploadForStaging(slug: string, file: File, role: AssetRole, onProgress?: (sent: number, total: number) => void, signal?: AbortSignal): Promise<MediaAsset> {
  if (!directorViaDesktop()) return Promise.reject(new Error(PC_ONLY_UPLOAD_MESSAGE));
  return phoneUploadForStaging(slug, file, role, onProgress, signal);
}

function dropUploadForStaging(slug: string, file: File): Promise<void> {
  return directorViaDesktop() ? phoneDropUpload(slug, file) : Promise.resolve();
}

// ── The phone: the projects live on the PC ─────────────────────────────────────

/** The phone's Director failures that are about the connection to the PC, not the work. */
export const connectionMessages = (): readonly string[] => [UNSURE_MESSAGE, UNREACHABLE_MESSAGE, SLOW_MESSAGE, NO_DESKTOP_MESSAGE];
export const isConnectionMessage = (message: string): boolean => connectionMessages().includes(message.trim());

/** A bin thumbnail from the PC (`media_thumb_data`: read-only, the project's own working/thumbs
 * only). On the PC the webview reads the file itself, so nothing is asked here. */
function remoteThumbnail(slug: string, assetId: string): Promise<string | null> {
  if (!directorViaDesktop()) return Promise.resolve(null);
  return viaDesktop<string | null>("media_thumb_data", { slug, assetId }).then((v) => (typeof v === "string" && v.startsWith("data:image/") ? v : null));
}

export const gabagoulDirectorAdapter: DirectorAdapter = {
  briefAssistant: {
    provider: briefProviderSetting,
    turn: briefTurn,
    maxAttachBytes: () => (directorViaDesktop() ? PHONE_ATTACH_BYTES : DESKTOP_ATTACH_BYTES),
  },
  model: {
    turn: async (text) => {
      await sendDirectorTurn(text);
    },
  },
  storage: {
    createProject: async (title, quick) => {
      const p = await createProject(title, quick);
      return useDirector.getState().slug === p.slug ? p.slug : null;
    },
    saveManifest: async (edit) => {
      if (!useDirector.getState().manifest) return false;
      editManifest(edit);
      return flushSave();
    },
    saveBrief: (brief) => updateProject({ brief }),
    fillShotList: async (slots) => {
      const slug = useDirector.getState().slug;
      if (!slug || !useDirector.getState().manifest) return false;
      await applyDirectorActions([{ type: "populate_shot_list", slots }], slug);
      return flushSave();
    },
  },
  media: { useDictation: useGabagoulDictation, uploadForStaging, dropUploadForStaging },
  notify: (message) => useToasts.getState().push({ title: "Talk it through", body: message, tone: "error" }),
  remote: {
    active: directorViaDesktop,
    thumbnail: remoteThumbnail,
    // The app's own "back online" signal (health-store: the gateway answers again after an outage,
    // debounced): the same one that ends the phone's lost-connection state.
    onReconnect: onGatewayBack,
    isConnectionError: isConnectionMessage,
  },
};

/** Called once by the host when the Director page loads. */
export function registerGabagoulDirectorAdapter(): void {
  registerDirectorAdapter(gabagoulDirectorAdapter);
}
