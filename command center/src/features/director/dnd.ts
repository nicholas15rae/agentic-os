/**
 * HTML5 drag-and-drop + ingest helpers shared by the bin, the shot list and the timeline.
 * (Native OS file drop stays off app-wide: dropped files arrive as HTML5 `File`s.)
 */
import type { DragEvent } from "react";
import { useToasts } from "@/features/reminders/notify";
import type { AssetRole, MediaAsset, MediaKind } from "./contract";
import { ingestFile } from "./api";
import { addAssets, refreshAssets, setUpload, useDirector } from "./director-store";
import { roleForKind } from "./manifest";
import { directorAdapter } from "./adapter";
import { directorViaDesktop } from "./remote";

export const ASSET_MIME = "application/x-director-asset";
export const CLIP_MIME = "application/x-director-clip";

export const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
export const hasType = (e: DragEvent, t: string) => Array.from(e.dataTransfer.types).includes(t);

const EXT: Record<MediaKind, string[]> = {
  video: ["mp4", "mov", "m4v", "mkv", "webm", "avi"],
  image: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
  audio: ["mp3", "wav", "m4a", "aac", "ogg", "opus", "flac"],
};

export const DIALOG_FILTERS = [
  { name: "Media", extensions: [...EXT.video, ...EXT.image, ...EXT.audio] },
  { name: "Video", extensions: EXT.video },
  { name: "Images", extensions: EXT.image },
  { name: "Audio", extensions: EXT.audio },
];

export function kindOfFile(f: Pick<File, "name" | "type">): MediaKind | null {
  if (f.type.startsWith("video/")) return "video";
  if (f.type.startsWith("image/")) return "image";
  if (f.type.startsWith("audio/")) return "audio";
  const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
  return (Object.keys(EXT) as MediaKind[]).find((k) => EXT[k].includes(ext)) ?? null;
}

// ── The phone: send each file to the PC through the adapter, then the PC stages it ──────────

interface PhoneJob {
  slug: string;
  file: File;
  role: AssetRole;
  ctrl: AbortController;
  /** Sending right now (Cancel aborts it); false while queued or after a stop. */
  running?: boolean;
}
const phoneJobs = new Map<string, PhoneJob>();
let phoneSeq = 0;

export const NOT_CONNECTED_MESSAGE = "The Director can't send files to the PC from this app.";

/** One phone upload, start to staged. Its row stays with the reason (and Retry) when it stops. */
async function runPhoneJob(key: string): Promise<MediaAsset | null> {
  const job = phoneJobs.get(key);
  if (!job) return null;
  const { slug, file, role, ctrl } = job;
  const adapter = directorAdapter();
  setUpload(key, { name: file.name, received: useDirector.getState().uploads[key]?.received ?? 0, total: file.size, phone: true });
  job.running = true;
  try {
    if (!adapter) throw new Error(NOT_CONNECTED_MESSAGE);
    const a = await adapter.media.uploadForStaging(slug, file, role, (sent, total) => {
      if (phoneJobs.get(key) === job) setUpload(key, { name: file.name, received: sent, total, phone: true });
    }, ctrl.signal);
    phoneJobs.delete(key);
    setUpload(key, null);
    addAssets([a]);
    return a;
  } catch (e) {
    if (ctrl.signal.aborted || phoneJobs.get(key) !== job) {
      setUpload(key, null);
      return null;
    }
    const msg = e instanceof Error ? e.message : String(e);
    const cur = useDirector.getState().uploads[key];
    setUpload(key, { name: file.name, received: cur?.received ?? 0, total: file.size, phone: true, error: msg });
    useToasts.getState().push({ title: `Couldn't stage ${file.name}`, body: msg, tone: "error" });
    return null;
  } finally {
    job.running = false;
  }
}

/** The phone: send picked or dropped files to the PC one after another, each with its own
 * progress row (Cancel / Retry), then re-read the bin (the phone gets no PC events). */
export async function stageFromPhone(slug: string, files: File[], role: AssetRole): Promise<MediaAsset[]> {
  const keys: string[] = [];
  for (const f of files) {
    const kind = kindOfFile(f);
    if (!kind) {
      useToasts.getState().push({ title: "Skipped", body: `${f.name} isn't a video, image or audio file.`, tone: "warn" });
      continue;
    }
    const key = `phone-${++phoneSeq}-${f.name}`;
    phoneJobs.set(key, { slug, file: f, role: roleForKind(kind, role), ctrl: new AbortController() });
    setUpload(key, { name: f.name, received: 0, total: f.size, phone: true });
    keys.push(key);
  }
  const out: MediaAsset[] = [];
  for (const key of keys) {
    const a = await runPhoneJob(key);
    if (a) out.push(a);
  }
  if (out.length) await refreshAssets(slug);
  return out;
}

/** Cancel tap: stop sending and drop the half-sent file on the PC. */
export function cancelPhoneUpload(key: string): void {
  const job = phoneJobs.get(key);
  phoneJobs.delete(key);
  job?.ctrl.abort();
  setUpload(key, null);
  // Stopped earlier (a lost connection, a refusal): nothing is sending, so the abort reaches no
  // one. Drop the half-sent file the PC still holds for it.
  if (job && !job.running) void directorAdapter()?.media.dropUploadForStaging(job.slug, job.file).catch(() => undefined);
}

/** Retry tap: carry on from what the PC already has. */
export async function retryPhoneUpload(key: string): Promise<MediaAsset | null> {
  const job = phoneJobs.get(key);
  if (!job) return null;
  phoneJobs.set(key, { ...job, ctrl: new AbortController() });
  const a = await runPhoneJob(key);
  if (a) await refreshAssets(job.slug);
  return a;
}

/** Stream dropped files into raw/ one after another (progress in the store). Returns the new assets.
 * On the phone the files go to the PC instead (`stageFromPhone`). */
export async function ingestDropped(slug: string, files: File[], role: AssetRole): Promise<MediaAsset[]> {
  if (directorViaDesktop()) return stageFromPhone(slug, files, role);
  const out: MediaAsset[] = [];
  for (const f of files) {
    const kind = kindOfFile(f);
    if (!kind) {
      useToasts.getState().push({ title: "Skipped", body: `${f.name} isn't a video, image or audio file.`, tone: "warn" });
      continue;
    }
    const key = `drop-${f.name}-${f.size}-${Date.now()}`;
    setUpload(key, { name: f.name, received: 0, total: f.size });
    try {
      const a = await ingestFile(slug, f, roleForKind(kind, role), (received, total) => setUpload(key, { name: f.name, received, total }));
      out.push(a);
      addAssets([a]);
    } catch (e) {
      useToasts.getState().push({ title: `Couldn't stage ${f.name}`, body: e instanceof Error ? e.message : String(e), tone: "error" });
    } finally {
      setUpload(key, null);
    }
  }
  return out;
}

/** The asset dragged from the bin (by id), if it belongs to the open project. */
export function draggedAsset(e: DragEvent): MediaAsset | null {
  const id = e.dataTransfer.getData(ASSET_MIME);
  return id ? (useDirector.getState().assets.find((a) => a.id === id) ?? null) : null;
}
