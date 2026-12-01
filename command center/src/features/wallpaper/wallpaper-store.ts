import { create } from "zustand";
import { persist } from "zustand/middleware";
import { del, get as idbGet, set as idbSet } from "idb-keyval";
import type { Atmosphere, TimePhase } from "@/features/weather/weather-store";
import { GatewayError } from "@/lib/gateway";
import { surfacesOf, toggleSurface, type Surface } from "./backdrop-model";
import { isShareableType, localIdFor, localOnly, planSync, sha256Hex, SHAREABLE_LABEL, wallpaperApi } from "./wallpaper-sync";

/**
 * Wallpapers = built-in files in /public/wallpapers + user uploads.
 * Uploads live as Blobs in IndexedDB (works identically in the Tauri webview
 * and the PWA, survives reloads, no filesystem permission needed).
 * Only metadata is in localStorage; object URLs are rebuilt on load.
 *
 * Section 17.2: uploads also go to the shared library on the gateway (wallpaper-sync.ts), and
 * every device downloads what it hasn't got into the same IndexedDB cache, so the library is the
 * same on the desktop, laptop and phone and still works offline. Tags, surfaces and on / off stay
 * per device.
 */
export interface Wallpaper {
  id: string;
  name: string;
  builtin: boolean;
  enabled: boolean;
  /** Runtime-only object URL or public path. */
  src?: string;
  /** Conditions this scene suits. Empty = generic (used when nothing matches). */
  tags: WallpaperTags;
  /** Surfaces whose rolling pool it joins (v1 records: Home only). */
  surfaces: Surface[];
  /** The shared library's id (gateway) once it is there; absent = only on this device. */
  remoteId?: string;
  /** sha256 of the image (hex), when known: matches a local upload to the same image on the gateway. */
  sha256?: string;
  /** false: a type the shared library refuses (SVG, HEIC, BMP …), so it stays on this device only. */
  shareable?: boolean;
}

/** What sending local uploads to the shared library did. */
export interface ShareResult {
  uploaded: number;
  failed: number;
  /** Types the shared library refuses: marked device-only, not retried. */
  skipped: number;
  error: string | null;
}

/** One line for Nic about a send to the shared library, or "" when there's nothing to say. Pure. */
export function shareMessage(r: ShareResult): string {
  return [
    r.failed ? `${r.failed} not sent to the shared library yet${r.error ? ` (${r.error})` : ""}; "Send" tries again.` : "",
    r.skipped ? `${r.skipped} stay${r.skipped > 1 ? "" : "s"} on this device only: the shared library takes ${SHAREABLE_LABEL}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The shared library's last sync on this device. */
export interface WallpaperSync {
  status: "idle" | "syncing" | "ok" | "offline";
  at: number | null;
  message: string | null;
}

export interface WallpaperTags {
  atmospheres: Atmosphere[];
  phases: TimePhase[];
}

/** Base-relative so the same build works at / (Tauri) and /cc/ (gateway-served PWA). */
const asset = (p: string) => import.meta.env.BASE_URL + p;

const tag = (atmospheres: Atmosphere[], phases: TimePhase[]): WallpaperTags => ({ atmospheres, phases });

const BUILTINS: Wallpaper[] = [
  { id: "drift-fog", name: "Drift Fog", builtin: true, enabled: true, surfaces: ["home"], src: asset("wallpapers/01-drift-fog.jpg"), tags: tag(["fog", "rain"], ["night"]) },
  { id: "skyline", name: "Skyline", builtin: true, enabled: true, surfaces: ["home"], src: asset("wallpapers/02-skyline.jpg"), tags: tag(["midnight", "clear", "autumn"], ["night"]) },
  { id: "pine-mist", name: "Pine Mist", builtin: true, enabled: true, surfaces: ["home"], src: asset("wallpapers/03-pine-mist.jpg"), tags: tag(["fog", "rain"], ["day"]) },
  { id: "milky-way", name: "Milky Way", builtin: true, enabled: true, surfaces: ["home"], src: asset("wallpapers/04-milky-way.jpg"), tags: tag(["midnight", "clear"], ["night"]) },
  { id: "golden-pch", name: "Golden PCH", builtin: true, enabled: true, surfaces: ["home"], src: asset("wallpapers/05-golden-pch.jpg"), tags: tag(["clear", "autumn"], ["golden", "day"]) },
  { id: "rain-district", name: "Rain District", builtin: true, enabled: true, surfaces: ["home"], src: asset("wallpapers/06-rain-district.jpg"), tags: tag(["rain"], ["night"]) },
];

/**
 * Wallpapers that best fit the current conditions. Score: weather match 2,
 * time-of-day match 1. Returns the top-scoring set, or every enabled
 * wallpaper when nothing is tagged for these conditions (e.g. snow with no
 * snow scenes uploaded yet).
 */
export function matchingWallpapers(items: Wallpaper[], atmosphere: Atmosphere, phase: TimePhase): Wallpaper[] {
  const pool = items.filter((i) => i.enabled && i.src);
  if (!pool.length) return [];
  const score = (w: Wallpaper) => (w.tags.atmospheres.includes(atmosphere) ? 2 : 0) + (w.tags.phases.includes(phase) ? 1 : 0);
  const best = Math.max(0, ...pool.map(score));
  return best > 0 ? pool.filter((w) => score(w) === best) : pool;
}

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const idbKey = (id: string) => `wallpaper:${id}`;

interface WallpaperState {
  items: Wallpaper[];
  currentId: string;
  playing: boolean;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  /** `allowed` limits rotation to these ids (weather/time sync). */
  next: (dir?: 1 | -1, shuffle?: boolean, allowed?: string[]) => void;
  setTags: (id: string, tags: WallpaperTags) => void;
  select: (id: string) => void;
  setPlaying: (v: boolean) => void;
  toggleEnabled: (id: string) => void;
  /** Add / remove a wallpaper from one surface's rolling pool. */
  toggleSurface: (id: string, surface: Surface) => void;
  /** New uploads join `surfaces` (default: Home). */
  /** `shared` settles when the automatic send to the shared library has finished (never rejects). */
  upload: (files: FileList | File[], surfaces?: Surface[]) => Promise<{ added: number; rejected: string[]; ids: string[]; shared: Promise<ShareResult> }>;
  /** Removes it from this device; a shared one stays on the gateway (and on the other devices). */
  remove: (id: string) => Promise<void>;
  /** Gateway ids removed on this device: a sync never brings them back here. */
  dismissedRemote: string[];
  sync: WallpaperSync;
  /** Download what the shared library has and this device hasn't (the IndexedDB cache). */
  syncLibrary: () => Promise<void>;
  /** Send local-only uploads (all, or `ids`) to the shared library. Local copies always stay. */
  shareLocal: (ids?: string[]) => Promise<ShareResult>;
}

let syncing = false;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const extOf = (mime: string) => (mime.split("/")[1] || "img").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "img";

export const useWallpapers = create<WallpaperState>()(
  persist(
    (set, get) => ({
      items: BUILTINS,
      currentId: BUILTINS[0].id,
      playing: true,
      hydrated: false,

      hydrate: async () => {
        // Merge persisted metadata with builtins (new builtins appear automatically),
        // then rebuild object URLs for uploads.
        const persisted = get().items;
        const merged: Wallpaper[] = BUILTINS.map((b) => {
          const p = persisted.find((x) => x.id === b.id);
          return { ...b, enabled: p?.enabled ?? true, tags: p?.tags ?? b.tags, surfaces: p ? surfacesOf(p) : b.surfaces };
        });
        for (const p of persisted.filter((x) => !x.builtin)) {
          // A re-hydrate (StrictMode, HMR) must not leak the previous object URL.
          if (p.src?.startsWith("blob:")) URL.revokeObjectURL(p.src);
          const blob = await idbGet<Blob>(idbKey(p.id)).catch(() => undefined);
          if (blob) merged.push({ ...p, tags: p.tags ?? tag([], []), surfaces: surfacesOf(p), src: URL.createObjectURL(blob) });
        }
        const currentId = merged.some((m) => m.id === get().currentId) ? get().currentId : merged[0].id;
        set({ items: merged, currentId, hydrated: true });
        // The local cache shows first; the shared library fills in behind it (offline: nothing changes).
        void get().syncLibrary();
      },

      dismissedRemote: [],
      sync: { status: "idle", at: null, message: null },

      syncLibrary: async () => {
        if (syncing || !get().hydrated) return;
        syncing = true;
        const patch = (id: string, p: Partial<Wallpaper>) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...p } : i)) }));
        set((s) => ({ sync: { ...s.sync, status: "syncing" } }));
        try {
          // Fingerprint local-only uploads so one already on the gateway is linked, not downloaded twice.
          for (const w of localOnly(get().items).filter((w) => !w.sha256)) {
            const blob = await idbGet<Blob>(idbKey(w.id)).catch(() => undefined);
            const sha256 = blob ? await sha256Hex(blob) : undefined;
            if (sha256) patch(w.id, { sha256 });
          }
          const { items: remote } = await wallpaperApi.list();
          const plan = planSync(get().items, remote, get().dismissedRemote);
          for (const l of plan.link) patch(l.localId, { remoteId: l.remoteId });
          let added = 0;
          let failed = 0;
          for (const r of plan.download) {
            try {
              const blob = await wallpaperApi.blob(r.id);
              const id = localIdFor(r.id);
              await idbSet(idbKey(id), blob);
              const item: Wallpaper = { id, name: r.name.slice(0, 40), builtin: false, enabled: true, src: URL.createObjectURL(blob), tags: tag([], []), surfaces: ["home"], remoteId: r.id, sha256: r.sha256 };
              set((s) => (s.items.some((i) => i.id === id) ? s : { items: [...s.items, item] }));
              added++;
            } catch {
              failed++;
            }
          }
          const message = [added ? `${added} new from the shared library.` : "", failed ? `${failed} couldn't be downloaded (next sync tries again).` : ""].filter(Boolean).join(" ") || null;
          set({ sync: { status: "ok", at: Date.now(), message } });
        } catch (e) {
          set((s) => ({ sync: { status: "offline", at: s.sync.at, message: `Shared library not reachable (${errText(e)}); showing this device's copies.` } }));
        } finally {
          syncing = false;
        }
      },

      shareLocal: async (ids) => {
        const targets = localOnly(get().items).filter((w) => !ids || ids.includes(w.id));
        let uploaded = 0;
        let failed = 0;
        let skipped = 0;
        let error: string | null = null;
        for (const w of targets) {
          const blob = await idbGet<Blob>(idbKey(w.id)).catch(() => undefined);
          if (!blob) {
            failed++;
            continue;
          }
          // An older upload of a type the gateway refuses: mark it device-only instead of failing every time.
          if (blob.type && !isShareableType(blob.type)) {
            set((s) => ({ items: s.items.map((i) => (i.id === w.id ? { ...i, shareable: false } : i)) }));
            skipped++;
            continue;
          }
          try {
            const r = await wallpaperApi.upload(blob, `${w.name}.${extOf(blob.type)}`);
            set((s) => ({ items: s.items.map((i) => (i.id === w.id ? { ...i, remoteId: r.id, sha256: r.sha256 } : i)) }));
            uploaded++;
          } catch (e) {
            // 415: the bytes aren't a type the gateway takes (whatever the file said): device-only too.
            if (e instanceof GatewayError && e.status === 415) {
              set((s) => ({ items: s.items.map((i) => (i.id === w.id ? { ...i, shareable: false } : i)) }));
              skipped++;
              continue;
            }
            failed++;
            error = errText(e);
          }
        }
        return { uploaded, failed, skipped, error };
      },

      next: (dir = 1, shuffle = false, allowed) => {
        const pool = get().items.filter((i) => i.enabled && i.src && (!allowed || allowed.includes(i.id)));
        if (!pool.length) return;
        const idx = pool.findIndex((i) => i.id === get().currentId);
        // Conditions changed and the current scene no longer fits: jump into the pool.
        if (idx < 0) return set({ currentId: pool[shuffle ? Math.floor(Math.random() * pool.length) : 0].id });
        if (pool.length < 2) return;
        let nextIdx: number;
        if (shuffle) {
          do nextIdx = Math.floor(Math.random() * pool.length);
          while (nextIdx === idx);
        } else nextIdx = (idx + dir + pool.length) % pool.length;
        set({ currentId: pool[nextIdx].id });
      },

      select: (currentId) => set({ currentId }),
      setTags: (id, tags) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, tags } : i)) })),
      setPlaying: (playing) => set({ playing }),
      toggleEnabled: (id) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, enabled: !i.enabled } : i)) })),
      toggleSurface: (id, surface) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, surfaces: toggleSurface(surfacesOf(i), surface) } : i)) })),

      upload: async (files, surfaces = ["home"]) => {
        const rejected: string[] = [];
        const added: Wallpaper[] = [];
        for (const file of Array.from(files)) {
          if (!file.type.startsWith("image/")) {
            rejected.push(`${file.name}: not an image`);
            continue;
          }
          if (file.size > MAX_UPLOAD_BYTES) {
            rejected.push(`${file.name}: larger than 25 MB`);
            continue;
          }
          const id = `u-${crypto.randomUUID().slice(0, 8)}`;
          // Fingerprint now, so a sync running while this one is being sent links it instead of
          // downloading the gateway's copy as a second wallpaper.
          const sha256 = await sha256Hex(file);
          await idbSet(idbKey(id), file);
          added.push({
            id,
            name: file.name.replace(/\.[^.]+$/, "").slice(0, 40),
            builtin: false,
            enabled: true,
            src: URL.createObjectURL(file),
            tags: tag([], []),
            surfaces: [...surfaces],
            ...(sha256 ? { sha256 } : {}),
            ...(isShareableType(file.type) ? {} : { shareable: false }),
          });
        }
        // Only a Home upload jumps the Home slideshow to it.
        if (added.length) set((s) => ({ items: [...s.items, ...added], currentId: surfaces.includes("home") ? added[0].id : s.currentId }));
        // New uploads go to the shared library too; offline they stay local and can be sent later.
        const deviceOnly = added.filter((a) => a.shareable === false).length;
        const toShare = added.filter((a) => a.shareable !== false).map((a) => a.id);
        const empty: ShareResult = { uploaded: 0, failed: 0, skipped: 0, error: null };
        const shared = (toShare.length ? get().shareLocal(toShare) : Promise.resolve(empty))
          .catch((e): ShareResult => ({ ...empty, failed: toShare.length, error: errText(e) }))
          .then((r) => ({ ...r, skipped: r.skipped + deviceOnly }));
        return { added: added.length, rejected, ids: added.map((a) => a.id), shared };
      },

      remove: async (id) => {
        const item = get().items.find((i) => i.id === id);
        if (!item || item.builtin) return;
        await del(idbKey(id));
        if (item.src) URL.revokeObjectURL(item.src);
        set((s) => {
          const items = s.items.filter((i) => i.id !== id);
          const dismissedRemote = item.remoteId && !s.dismissedRemote.includes(item.remoteId) ? [...s.dismissedRemote, item.remoteId] : s.dismissedRemote;
          return { items, currentId: s.currentId === id ? items[0].id : s.currentId, dismissedRemote };
        });
      },
    }),
    {
      name: "cc.wallpapers",
      version: 2,
      // v1 → v2: every existing wallpaper (built-in or uploaded) stays on Home only.
      migrate: (persisted, from) => {
        const p = (persisted ?? {}) as { items?: Partial<Wallpaper>[] };
        if (from < 2 && Array.isArray(p.items)) p.items = p.items.map((i) => ({ ...i, surfaces: surfacesOf(i) }));
        return p as never;
      },
      // Never persist object URLs â€” they die with the page.
      partialize: (s) => ({
        items: s.items.map(({ src: _src, ...rest }) => rest),
        currentId: s.currentId,
        playing: s.playing,
        dismissedRemote: s.dismissedRemote,
      }),
    },
  ),
);
