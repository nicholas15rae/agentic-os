/**
 * Section 17.3: "Generate" makes a new wallpaper with ComfyUI, as a background job through the
 * GPU baton. It reuses the Director's ComfyUI queue (comfy.rs) as is: the job is a `scene-still`
 * (SDXL Turbo, 1024 × 576) in a Director project called "Wallpapers", so it waits for the same
 * admission (idle / overnight / Run now, never mid-conversation), unloads Tony and puts him back
 * exactly like a Director render. When it's done, the image joins the wallpaper library (and the
 * shared library on the gateway) on the next look at the queue.
 *
 * The prompt is built from Nic's wallpaper look (editable, with Reset), the scene he picks, the
 * current weather and time, and the colour look he signs off most in the Director (style memory).
 * Reference images (his E46, Toronto photos) aren't used yet: the img2img template only takes an
 * image inside the project, see the report.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Atmosphere, TimePhase } from "@/features/weather/weather-store";
import type { ComfyJob, StyleProfile } from "@/features/director/contract";

export const WALLPAPER_PROJECT_TITLE = "Wallpapers";
export const WALLPAPER_SIZE = { width: 1024, height: 576 } as const; // multiples of 64, ≤ 1024 (comfy_templates.rs)

export const DEFAULT_WALLPAPER_STYLE =
  "cinematic wide wallpaper, moody atmospheric light, deep shadows with warm amber and teal accents, soft film grain, shallow haze, no text, no people in focus, clean negative space";

export interface WallpaperScene {
  id: string;
  label: string;
  prompt: string;
}

export const WALLPAPER_SCENES: WallpaperScene[] = [
  { id: "toronto-skyline", label: "Toronto skyline", prompt: "the Toronto skyline with the CN Tower seen across Lake Ontario" },
  { id: "toronto-street", label: "Toronto street", prompt: "a quiet downtown Toronto street with streetcar tracks and reflections" },
  { id: "e46-road", label: "E46 Touring", prompt: "a dark grey 2004 BMW E46 325i Touring wagon parked on an empty coastal road" },
  { id: "e46-garage", label: "E46 in the city", prompt: "a 2004 BMW E46 Touring wagon under city lights in an empty parking lot, Toronto in the distance" },
  { id: "forest", label: "Pine forest", prompt: "a misty pine forest with a winding road" },
];

const ATMOSPHERE_WORDS: Record<Atmosphere, string> = {
  clear: "clear sky",
  autumn: "autumn colours, falling leaves",
  rain: "rain, wet reflective pavement",
  snow: "falling snow, snow on the ground",
  fog: "thick fog",
  midnight: "deep night, starry sky",
};

/** The colour look Nic signs off most in the Director (style memory), or null. Pure. */
export function topColorLook(profile: StyleProfile | null | undefined): string | null {
  const counts = new Map<string, number>();
  for (const e of profile?.entries ?? []) {
    const c = (e.color || "").trim();
    if (c && c !== "none") counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [c, n] of counts) if (!best || n > counts.get(best)!) best = c;
  return best;
}

/** The ComfyUI prompt for one wallpaper (≤ 2000 chars, comfy_templates.rs). Pure. */
export function wallpaperPrompt(o: { scene: string; style: string; atmosphere?: Atmosphere | null; phase?: TimePhase | null; colorLook?: string | null }): string {
  const parts = [
    o.scene.trim(),
    o.atmosphere ? ATMOSPHERE_WORDS[o.atmosphere] : "",
    o.phase ? `${o.phase} light` : "",
    (o.style.trim() || DEFAULT_WALLPAPER_STYLE).replace(/\s+/g, " "),
    o.colorLook ? `${o.colorLook} colour grade` : "",
  ].filter(Boolean);
  return parts.join(", ").slice(0, 2000);
}

/**
 * Pending jobs that finished with an image, and the ones that ended without one. Pure.
 * `complete`: `jobs` is the whole queue file (comfy_queue_get). The queue never prunes an
 * unfinished job (comfy.rs prune), so a pending id missing from it was cleared or pruned: ended.
 * A partial list (one queue event) can't tell, so a missing id is left pending.
 */
export function finishedJobs(
  pending: readonly string[],
  jobs: readonly Pick<ComfyJob, "id" | "status" | "outputs">[],
  complete = false,
): { done: Pick<ComfyJob, "id" | "status" | "outputs">[]; ended: string[] } {
  const done: Pick<ComfyJob, "id" | "status" | "outputs">[] = [];
  const ended: string[] = [];
  for (const id of pending) {
    const j = jobs.find((x) => x.id === id);
    if (!j) {
      if (complete) ended.push(id);
      continue;
    }
    if (j.status === "done" && j.outputs.some((o) => o.kind === "image")) done.push(j);
    else if (j.status === "done" || j.status === "failed" || j.status === "cancelled") ended.push(id);
  }
  return { done, ended };
}

interface GenState {
  /** Nic's wallpaper look (Reset restores DEFAULT_WALLPAPER_STYLE). */
  style: string;
  /** The Director project the renders go to (created on the first Generate). */
  slug: string | null;
  /** Queued jobs whose image hasn't joined the library yet. */
  pending: string[];
  note: string | null;
  setStyle: (s: string) => void;
  resetStyle: () => void;
  setNote: (n: string | null) => void;
}

export const useWallpaperGen = create<GenState>()(
  persist(
    (set) => ({
      style: DEFAULT_WALLPAPER_STYLE,
      slug: null,
      pending: [],
      note: null,
      setStyle: (style) => set({ style: style.slice(0, 600) }),
      resetStyle: () => set({ style: DEFAULT_WALLPAPER_STYLE }),
      setNote: (note) => set({ note }),
    }),
    { name: "cc.wallpaper-gen", partialize: ({ style, slug, pending }) => ({ style, slug, pending }) },
  ),
);

/** The "Wallpapers" Director project's slug, made once. Desktop only. */
async function ensureProject(): Promise<string> {
  const { api } = await import("@/features/director/api");
  const saved = useWallpaperGen.getState().slug;
  const projects = await api.projects();
  const found = projects.find((p) => p.slug === saved) ?? projects.find((p) => p.title === WALLPAPER_PROJECT_TITLE && p.source.from === "suite");
  const slug = found?.slug ?? (await api.projectCreate({ title: WALLPAPER_PROJECT_TITLE })).slug;
  useWallpaperGen.setState({ slug });
  return slug;
}

/** Queue one wallpaper render (Nic's Generate click only). Returns the job. */
export async function generateWallpaper(o: { scene: string; atmosphere?: Atmosphere | null; phase?: TimePhase | null }): Promise<ComfyJob> {
  const { api } = await import("@/features/director/api");
  const slug = await ensureProject();
  const colorLook = topColorLook(await api.styleGet().catch(() => null));
  const prompt = wallpaperPrompt({ ...o, style: useWallpaperGen.getState().style, colorLook });
  const job = await api.comfyEnqueue({ slug, template: "scene-still", params: { prompt, aspect: "16:9", ...WALLPAPER_SIZE } });
  useWallpaperGen.setState((s) => ({ pending: [...s.pending, job.id] }));
  return job;
}

/** The import running now, and whether another call came in while it ran. */
let importing: Promise<number> | null = null;
let importAgain = false;

/**
 * Bring finished renders into the wallpaper library (Home). Reads the queue; the images are read
 * from the project folder through the asset protocol. Safe to call repeatedly and concurrently:
 * one import runs at a time (a call during it gets that run, plus one follow-up run so a job that
 * finished meanwhile isn't missed), so the same render is never added twice.
 */
export function importFinished(jobs?: readonly ComfyJob[]): Promise<number> {
  if (importing) {
    importAgain = true;
    return importing;
  }
  const run = async (): Promise<number> => {
    let total = 0;
    try {
      let list = jobs;
      do {
        importAgain = false;
        total += await importOnce(list);
        list = undefined; // a follow-up reads the whole queue again
      } while (importAgain);
      return total;
    } finally {
      importing = null;
      importAgain = false;
    }
  };
  importing = run();
  return importing;
}

async function importOnce(jobs?: readonly ComfyJob[]): Promise<number> {
  const pending = useWallpaperGen.getState().pending;
  if (!pending.length) return 0;
  const { api, fileSrc } = await import("@/features/director/api");
  const list = jobs ?? (await api.comfyQueue()).jobs;
  const { done, ended } = finishedJobs(pending, list, !jobs);
  const { useWallpapers } = await import("./wallpaper-store");
  let added = 0;
  const imported: string[] = [];
  for (const j of done) {
    const files: File[] = [];
    for (const out of j.outputs.filter((o) => o.kind === "image")) {
      const res = await fetch(fileSrc(out.path)).catch(() => null);
      if (!res?.ok) continue;
      const blob = await res.blob();
      files.push(new File([blob], `Generated ${new Date().toISOString().slice(0, 10)} ${j.id.slice(-4)}.png`, { type: blob.type || "image/png" }));
    }
    if (!files.length) continue; // try again next time (the file may not be readable yet)
    added += (await useWallpapers.getState().upload(files, ["home"])).added;
    imported.push(j.id);
  }
  const gone = new Set([...imported, ...ended]);
  if (gone.size) useWallpaperGen.setState((s) => ({ pending: s.pending.filter((id) => !gone.has(id)) }));
  return added;
}
