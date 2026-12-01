import { useEffect, useRef, useState } from "react";
import { Cloud, Eye, EyeOff, Pin, PinOff, RefreshCw, RotateCcw, Sparkles, Tags, Trash2, Upload, UploadCloud } from "lucide-react";
import { shareMessage, useWallpapers, type WallpaperTags } from "@/features/wallpaper/wallpaper-store";
import { localOnly } from "@/features/wallpaper/wallpaper-sync";
import { generateWallpaper, importFinished, useWallpaperGen, WALLPAPER_SCENES } from "@/features/wallpaper/wallpaper-generate";
import { isTauri } from "@/lib/platform";
import { PHASES, useAtmosphere, useTimePhase, type Atmosphere } from "@/features/weather/weather-store";
import { SURFACE_LABEL, SURFACE_SHORT, SURFACES, surfacePool, surfacesOf, type Surface } from "@/features/wallpaper/backdrop-model";
import { patchSurface, useBackdrops, useSurfaceConfig, type ManagerTab } from "@/features/wallpaper/backdrop-store";
import { LayoutSurface } from "@/core/widgets/LayoutSurface";
import { revealPanel } from "@/core/widgets/reveal";
import type { WidgetProps } from "@/core/widgets/types";
import { useWallpapersLayout } from "./wallpapers/panels";
import { useWallpaperUploadMsg } from "./wallpapers/upload-store";
import { useWallpaperReveal } from "@/features/wallpaper/reveal-request";

const TABS: readonly { id: ManagerTab; label: string }[] = [
  { id: "home", label: "Home" },
  { id: "flowchart", label: "Schematic Flowchart" },
  { id: "orbital", label: "Orbital Ecosystem" },
  { id: "all", label: "All Library" },
];

/** The surface the open tab edits ("All Library" uploads go to Home). */
const useTabSurface = (): Surface => {
  const tab = useBackdrops((s) => s.tab);
  return tab === "all" ? "home" : tab;
};

/**
 * Wallpaper manager → Multi-Surface Backdrop Engine, on the shared layout system (AGENTS.md,
 * "Everything Is Customizable"). One library (built-ins + IndexedDB uploads), three surfaces
 * (Home, Schematic Flowchart, Orbital Ecosystem) with their own pool, rotation, weather / time
 * sync and — for the System Map pages — a Clean Minimal / Custom switch and a readability blend
 * strip. Each card's Home / Flowchart / Orbital badges add or remove it from that surface's pool in
 * one click. The tabs, rotation controls, uploads and gallery are panels.
 */
export function WallpapersSection() {
  // The System Map gear ("open the manager on this surface") shows the rotation and upload
  // controls even if they were hidden or are icons; upload first, so the phone column lands on
  // the rotation controls the gear was opened for.
  useEffect(() => {
    const reveal = () => {
      if (!useWallpaperReveal.getState().consume()) return;
      revealPanel(useWallpapersLayout, "wp-upload", "Wallpapers");
      revealPanel(useWallpapersLayout, "wp-rotation", "Wallpapers");
    };
    reveal();
    return useWallpaperReveal.subscribe((s) => s.pending && reveal());
  }, []);
  return <LayoutSurface store={useWallpapersLayout} label="Wallpapers" />;
}

/** Upload `files` to the open tab's surface; the first images for a System Map page switch its backdrop on. */
function useUploadHandler() {
  const items = useWallpapers((s) => s.items);
  const upload = useWallpapers((s) => s.upload);
  const tab = useBackdrops((s) => s.tab);
  const atmosphere = useAtmosphere();
  const phase = useTimePhase();
  const setMsg = useWallpaperUploadMsg((s) => s.set);
  return async (files: FileList | null) => {
    if (!files?.length) return;
    const target: Surface = tab === "all" ? "home" : tab;
    const poolBefore = surfacePool(items, target, { syncWeatherTime: false, pinnedWallpaperId: null }, atmosphere, phase).length;
    const r = await upload(files, [target]);
    // First images for a System Map page: switch its backdrop on.
    let note = "";
    if (r.added && target !== "home" && poolBefore === 0 && !useBackdrops.getState().configs[target].enabled) {
      patchSurface(target, { enabled: true });
      note = ` ${SURFACE_LABEL[target]} backdrop switched on.`;
    }
    const text = [r.added ? `Added ${r.added} wallpaper${r.added > 1 ? "s" : ""} to ${SURFACE_LABEL[target]}.${note}` : "", ...r.rejected].filter(Boolean).join(" ");
    setMsg(text);
    // The send to the shared library finishes later: say so when it didn't go (offline, refused type).
    const shared = shareMessage(await r.shared);
    if (shared) setMsg([text, shared].filter(Boolean).join(" "));
  };
}

/** Home / Schematic Flowchart / Orbital Ecosystem / All Library. */
export function WallpaperTabs() {
  const tab = useBackdrops((s) => s.tab);
  const setTab = useBackdrops((s) => s.setTab);
  return (
    <nav aria-label="Backdrop surface" className="flex flex-wrap gap-1.5">
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          aria-current={tab === t.id ? "page" : undefined}
          onClick={() => setTab(t.id)}
          className={`flex h-9 items-center rounded-full border px-3.5 font-mono fs-12 transition-colors ${
            tab === t.id ? "border-amber/70 bg-amber/10 text-ink" : "border-white/10 bg-[rgba(11,13,17,0.4)] text-ink-2 backdrop-blur-md hover:border-white/25 hover:text-ink"
          }`}
        >
          {t.label}
        </button>
      ))}
    </nav>
  );
}

/** The open surface's backdrop mode, rotation, shuffle, weather & time sync, pin and blend strip. */
export function WallpaperRotation({ setBadge }: WidgetProps) {
  const items = useWallpapers((s) => s.items);
  const tab = useBackdrops((s) => s.tab);
  const surface = useTabSurface();
  const cfg = useSurfaceConfig(surface);
  const atmosphere = useAtmosphere();
  const phase = useTimePhase();
  const mapSurface = surface !== "home";
  // The icon's badge: the rotate interval while rotation is on.
  const badge = tab !== "all" && cfg.rotateEnabled ? `${cfg.rotateIntervalSec}s` : null;
  useEffect(() => setBadge?.(badge), [badge, setBadge]);
  return (
    <div className="glass space-y-3 r-20 p-4">
      {mapSurface && (
        <div role="radiogroup" aria-label={`${SURFACE_LABEL[surface]} backdrop mode`} className="well inline-flex rounded-full p-0.5">
          {[
            { on: false, label: "Clean Minimal (Off)" },
            { on: true, label: "Custom Rolling Backdrop (On)" },
          ].map((o) => (
            <button
              key={String(o.on)}
              role="radio"
              aria-checked={cfg.enabled === o.on}
              onClick={() => patchSurface(surface, { enabled: o.on })}
              className={`h-8 rounded-full px-3 text-xs transition-colors ${cfg.enabled === o.on ? "bg-amber/25 text-amber-light" : "text-ink-2 hover:text-ink"}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-4">
        {tab !== "all" && (
          <>
            <label className="flex items-center gap-2 text-sm text-ink-2">
              <input type="checkbox" checked={cfg.rotateEnabled} onChange={(e) => patchSurface(surface, { rotateEnabled: e.target.checked })} className="accent-amber" />
              Rotate every
              <input
                type="range"
                min={10}
                max={300}
                step={5}
                value={cfg.rotateIntervalSec}
                disabled={!cfg.rotateEnabled}
                onChange={(e) => patchSurface(surface, { rotateIntervalSec: Number(e.target.value) })}
                className="accent-amber"
              />
              <span className="w-12 font-mono text-ink tabular">{cfg.rotateIntervalSec}s</span>
            </label>
            <label className="flex items-center gap-2 text-sm text-ink-2">
              <input type="checkbox" checked={cfg.shuffle} onChange={(e) => patchSurface(surface, { shuffle: e.target.checked })} className="accent-amber" />
              Shuffle
            </label>
            <label className="flex items-center gap-2 text-sm text-ink-2">
              <input type="checkbox" checked={cfg.syncWeatherTime} onChange={(e) => patchSurface(surface, { syncWeatherTime: e.target.checked })} className="accent-amber" />
              Sync to weather &amp; time
            </label>
            {cfg.pinnedWallpaperId && (
              <button className="pill-glass !h-8 text-xs" onClick={() => patchSurface(surface, { pinnedWallpaperId: null })}>
                <PinOff size={12} /> Unpin “{items.find((i) => i.id === cfg.pinnedWallpaperId)?.name ?? "?"}”
              </button>
            )}
          </>
        )}
        <span className="label-caps ml-auto text-ink-3">
          Now: <span className="text-teal">{atmosphere}</span> · <span className="text-amber-soft">{phase}</span>
        </span>
      </div>
      {mapSurface && cfg.enabled && <BlendStrip surface={surface} />}
      {tab === "all" && <p className="text-xs text-ink-3">The whole library. Rotation is set per surface: pick Home, Schematic Flowchart or Orbital Ecosystem.</p>}
    </div>
  );
}

/** The upload button (to the open surface), the last upload result and how uploads work. */
export function WallpaperUpload() {
  const tab = useBackdrops((s) => s.tab);
  const surface = useTabSurface();
  const msg = useWallpaperUploadMsg((s) => s.msg);
  const handle = useUploadHandler();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="glass space-y-3 r-20 p-4">
      <button className="pill-primary" onClick={() => input.current?.click()}>
        <Upload size={15} /> Upload wallpapers{tab !== "all" && tab !== "home" ? ` to ${SURFACE_SHORT[surface]}` : ""}
      </button>
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => void handle(e.target.files)} />
      {tab === "all" && <p className="text-xs text-ink-3">The whole library. Uploads here go to Home; use the badges on each card to share a wallpaper with the System Map pages.</p>}
      {msg && (
        <p className="w-full text-xs text-ink-2" data-no-hold>
          {msg}
        </p>
      )}
      <SharedLibrary />
      <p className="text-xs text-ink-3">
        Drop images anywhere on the gallery. Uploads go to the shared library on the gateway, so the desktop, laptop and phone see the same
        wallpapers; each device keeps its own copy, so they work offline. Tag each scene with the weather and time it suits — with sync on, a
        snowy December evening rotates through your snow + night scenes.
      </p>
    </div>
  );
}

/**
 * Generate (17.3): a ComfyUI wallpaper render queued on the Director's GPU-baton queue. It runs
 * when the PC is idle (or on the Director's Run now) and the image joins the library afterwards.
 */
export function WallpaperGenerate() {
  const style = useWallpaperGen((s) => s.style);
  const setStyle = useWallpaperGen((s) => s.setStyle);
  const resetStyle = useWallpaperGen((s) => s.resetStyle);
  const pending = useWallpaperGen((s) => s.pending);
  const note = useWallpaperGen((s) => s.note);
  const setNote = useWallpaperGen((s) => s.setNote);
  const atmosphere = useAtmosphere();
  const phase = useTimePhase();
  const [scene, setScene] = useState(WALLPAPER_SCENES[0].id);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const desktop = isTauri();

  useEffect(() => {
    if (!desktop) return;
    const pull = () =>
      void importFinished()
        .then((n) => n && setNote(`Added ${n} generated wallpaper${n > 1 ? "s" : ""} to Home.`))
        .catch(() => undefined);
    pull();
    let off: (() => void) | null = null;
    let live = true;
    void import("@/features/director/api").then(({ onDirectorEvent }) =>
      onDirectorEvent("comfy-queue", (job) => {
        if (useWallpaperGen.getState().pending.includes(job.id) && ["done", "failed", "cancelled"].includes(job.status)) pull();
      }).then((u) => (live ? (off = u) : u())),
    );
    return () => {
      live = false;
      off?.();
    };
  }, [desktop, setNote]);

  if (!desktop)
    return (
      <div className="glass r-20 p-4 text-xs text-ink-3">
        Generate runs in the desktop app (ComfyUI on the PC&apos;s GPU). Wallpapers it makes show up here through the shared library.
      </div>
    );

  const go = async () => {
    setBusy(true);
    try {
      const text = custom.trim() || WALLPAPER_SCENES.find((s) => s.id === scene)!.prompt;
      const job = await generateWallpaper({ scene: text, atmosphere, phase });
      setNote(job.status === "waiting" ? `Queued, but waiting: ${job.error ?? "a model file is missing"}.` : "Queued. It renders when the PC is idle (Director → Render queue → Run now to start sooner).");
    } catch (e) {
      setNote(`Couldn't queue it: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="glass h-full min-h-0 space-y-3 overflow-y-auto r-20 p-4" data-no-hold>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Scene">
        {WALLPAPER_SCENES.map((s) => (
          <button
            key={s.id}
            role="radio"
            aria-checked={!custom.trim() && scene === s.id}
            onClick={() => {
              setScene(s.id);
              setCustom("");
            }}
            className={`rounded-full border px-2.5 py-1 fs-11 transition-colors ${!custom.trim() && scene === s.id ? "border-amber bg-amber/20 text-ink" : "border-white/15 text-ink-2 hover:text-ink"}`}
          >
            {s.label}
          </button>
        ))}
      </div>
      <input className="well h-9 w-full r-10 bg-transparent px-3 text-sm text-ink" value={custom} maxLength={300} placeholder="Or describe a scene" aria-label="Custom scene" onChange={(e) => setCustom(e.target.value)} />
      <label className="block space-y-1">
        <span className="label-caps text-ink-3">My look</span>
        <textarea className="well min-h-16 w-full r-10 bg-transparent p-2 fs-12 text-ink-2" value={style} onChange={(e) => setStyle(e.target.value)} aria-label="Wallpaper look" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button className="pill-primary" disabled={busy} onClick={() => void go()}>
          <Sparkles size={15} /> {busy ? "Queuing…" : "Generate"}
        </button>
        <button className="pill-glass !h-8 text-xs" onClick={resetStyle}>
          <RotateCcw size={12} /> Reset look
        </button>
        {pending.length > 0 && <span className="text-xs text-ink-3">{pending.length} waiting to render</span>}
      </div>
      <p className="text-xs text-ink-3">
        Adds today&apos;s weather ({atmosphere}) and time ({phase}). A background job through the GPU baton: Tony is put back after.
      </p>
      {note && (
        <p className="text-xs text-ink-2" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

/** Shared library status: last sync, Sync now, and sending older local-only uploads up (on demand). */
function SharedLibrary() {
  const items = useWallpapers((s) => s.items);
  const sync = useWallpapers((s) => s.sync);
  const syncLibrary = useWallpapers((s) => s.syncLibrary);
  const shareLocal = useWallpapers((s) => s.shareLocal);
  const setMsg = useWallpaperUploadMsg((s) => s.set);
  const [busy, setBusy] = useState(false);
  const local = localOnly(items).length;
  const send = async () => {
    setBusy(true);
    try {
      const r = await shareLocal();
      setMsg([r.uploaded ? `Sent ${r.uploaded} to the shared library (your copies stay on this device).` : "", shareMessage(r)].filter(Boolean).join(" "));
    } finally {
      setBusy(false);
    }
  };
  const status =
    sync.status === "syncing" ? "Syncing…" : sync.status === "offline" ? "Offline: showing this device's copies" : sync.at ? `Synced ${new Date(sync.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Not synced yet";
  return (
    <div className="well space-y-2 r-12 p-3" data-no-hold>
      <div className="flex flex-wrap items-center gap-2">
        <Cloud size={14} className={sync.status === "offline" ? "text-ink-3" : "text-teal"} aria-hidden />
        <span className="text-xs text-ink-2" role="status">
          Shared library · {status}
        </span>
        <button className="pill-glass !h-7 ml-auto fs-11" disabled={sync.status === "syncing"} onClick={() => void syncLibrary()}>
          <RefreshCw size={11} /> Sync now
        </button>
      </div>
      {sync.message && <p className="text-xs text-ink-3">{sync.message}</p>}
      {local > 0 && (
        <button className="pill-glass !h-8 text-xs" disabled={busy} onClick={() => void send()} title="Uploads from before the shared library, or made offline. Your copies on this device stay.">
          <UploadCloud size={13} /> {busy ? "Sending…" : `Send ${local} wallpaper${local > 1 ? "s" : ""} only on this device to the shared library`}
        </button>
      )}
    </div>
  );
}

/** Every wallpaper as a card; drop images anywhere on it to upload them to the open surface. */
export function WallpaperGallery({ setBadge }: WidgetProps) {
  const { items, currentId, select, toggleEnabled, toggleSurface, remove } = useWallpapers();
  const tab = useBackdrops((s) => s.tab);
  const surfaceCurrent = useBackdrops((s) => s.current);
  const surface = useTabSurface();
  const cfg = useSurfaceConfig(surface);
  const atmosphere = useAtmosphere();
  const phase = useTimePhase();
  const fitsNow = new Set(surfacePool(items, surface, { syncWeatherTime: true, pinnedWallpaperId: null }, atmosphere, phase).map((w) => w.id));
  const [tagging, setTagging] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const handle = useUploadHandler();

  // The icon's badge: how many wallpapers are in the open surface's pool (the whole library on All).
  const count = tab === "all" ? items.length : items.filter((w) => surfacesOf(w).includes(surface)).length;
  useEffect(() => setBadge?.(String(count)), [count, setBadge]);

  const isCurrent = (id: string) => (surface === "home" ? id === currentId : surfaceCurrent[surface] === id);
  const pick = (id: string, member: boolean) => {
    if (surface === "home") return select(id);
    if (member) useBackdrops.getState().setCurrent(surface, id);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        void handle(e.dataTransfer.files);
      }}
      className={`@container h-full min-h-0 overflow-y-auto r-20 transition-shadow ${dragOver ? "ring-2 ring-teal" : ""}`}
      data-no-hold
    >
      {items.length === 0 && <p className="glass r-20 p-4 text-sm text-ink-3">No wallpapers yet. Upload some, or drop images here.</p>}
      <div className="grid grid-cols-2 gap-3 @xl:grid-cols-3 @4xl:grid-cols-4">
        {items.map((w) => {
          const on = surfacesOf(w);
          const member = tab === "all" || on.includes(surface);
          const pinned = cfg.pinnedWallpaperId === w.id && tab !== "all";
          return (
            <figure key={w.id} className={`group relative overflow-hidden r-14 border ${tab !== "all" && isCurrent(w.id) ? "border-amber/70 glow-amber" : "border-white/10"}`}>
              <button onClick={() => pick(w.id, member)} className="block w-full" aria-label={`Show ${w.name}`}>
                {w.src ? (
                  <img src={w.src} alt="" loading="lazy" className={`aspect-video w-full object-cover transition-opacity ${w.enabled && member ? "" : "opacity-35"}`} />
                ) : (
                  <div className="aspect-video w-full animate-pulse bg-white/5" />
                )}
              </button>
              {tab !== "all" && cfg.syncWeatherTime && fitsNow.has(w.id) && w.enabled && member && (
                <span className="label-caps absolute left-2 top-2 rounded-full bg-teal/90 px-2 py-0.5 text-canvas">Fits now</span>
              )}
              {pinned && <span className="label-caps absolute left-2 top-2 rounded-full bg-amber/90 px-2 py-0.5 text-canvas">Pinned</span>}
              <div className="absolute right-2 top-2 flex gap-1" role="group" aria-label={`Surfaces for ${w.name}`}>
                {SURFACES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={on.includes(s)}
                    onClick={() => toggleSurface(w.id, s)}
                    title={on.includes(s) ? `In the ${SURFACE_LABEL[s]} rotation — click to remove` : `Add to the ${SURFACE_LABEL[s]} rotation`}
                    className={`rounded-full border px-1.5 py-0.5 font-mono fs-9.5 uppercase tracking-wider backdrop-blur-sm transition-colors ${
                      on.includes(s) ? "border-amber bg-amber/30 text-ink" : "border-white/20 bg-black/50 text-ink-3 hover:text-ink"
                    }`}
                  >
                    {SURFACE_SHORT[s]}
                  </button>
                ))}
              </div>
              {tagging === w.id && <TagEditor id={w.id} tags={w.tags} />}
              <figcaption className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/85 to-transparent px-3 pb-2 pt-6">
                <span className="truncate fs-13 text-ink">{w.name}</span>
                <button
                  onClick={() => setTagging(tagging === w.id ? null : w.id)}
                  aria-label={`Edit conditions for ${w.name}`}
                  aria-expanded={tagging === w.id}
                  title="Weather & time tags"
                  className={`ml-auto grid size-7 place-items-center rounded-full hover:bg-white/10 ${tagging === w.id ? "text-amber" : "text-ink-2 hover:text-ink"}`}
                >
                  <Tags size={14} />
                </button>
                {tab !== "all" && member && (
                  <button
                    onClick={() => patchSurface(surface, { pinnedWallpaperId: pinned ? null : w.id })}
                    aria-label={pinned ? `Unpin ${w.name}` : `Pin ${w.name} on ${SURFACE_LABEL[surface]}`}
                    title={pinned ? "Unpin (rotate again)" : `Pin: always show this on ${SURFACE_LABEL[surface]}`}
                    className={`grid size-7 place-items-center rounded-full hover:bg-white/10 ${pinned ? "text-amber" : "text-ink-2 hover:text-ink"}`}
                  >
                    <Pin size={14} />
                  </button>
                )}
                <button
                  onClick={() => toggleEnabled(w.id)}
                  aria-label={w.enabled ? `Exclude ${w.name} from rotation` : `Include ${w.name} in rotation`}
                  title={w.enabled ? "In rotation (every surface)" : "Excluded everywhere"}
                  className="grid size-7 place-items-center rounded-full text-ink-2 hover:bg-white/10 hover:text-ink"
                >
                  {w.enabled ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
                {!w.builtin && (
                  <button
                    onClick={() => void remove(w.id)}
                    aria-label={w.remoteId ? `Remove ${w.name} from this device` : `Delete ${w.name}`}
                    title={w.remoteId ? "Remove from this device (it stays in the shared library and on your other devices)" : "Delete (only on this device)"}
                    className="grid size-7 place-items-center rounded-full text-ink-2 hover:bg-white/10 hover:text-alert">
                    <Trash2 size={14} />
                  </button>
                )}
              </figcaption>
            </figure>
          );
        })}
      </div>
    </div>
  );
}

/** Readability controls for a System Map backdrop. */
function BlendStrip({ surface }: { surface: Exclude<Surface, "home"> }) {
  const cfg = useSurfaceConfig(surface);
  const reset = useBackdrops((s) => s.reset);
  const slider = (label: string, value: number, min: number, max: number, unit: string, key: "opacity" | "dimmer" | "blurPx") => (
    <label className="flex items-center gap-2 text-xs text-ink-2">
      {label}
      <input type="range" min={min} max={max} step={1} value={value} onChange={(e) => patchSurface(surface, { [key]: Number(e.target.value) })} className="w-24 accent-amber" />
      <span className="w-10 font-mono text-ink tabular">
        {value}
        {unit}
      </span>
    </label>
  );
  return (
    <div className="flex flex-wrap items-center gap-4 r-12 border border-white/[0.07] bg-black/20 px-3 py-2">
      <span className="label-caps text-ink-3">Blend</span>
      {slider("Opacity", cfg.opacity, 0, 100, "%", "opacity")}
      {slider("Dark scrim", cfg.dimmer, 0, 85, "%", "dimmer")}
      {slider("Blur", cfg.blurPx, 0, 16, "px", "blurPx")}
      <label className="flex items-center gap-2 text-xs text-ink-2">
        <input type="checkbox" checked={cfg.vignette} onChange={(e) => patchSurface(surface, { vignette: e.target.checked })} className="accent-amber" />
        Vignette
      </label>
      <button className="pill-glass !h-7 ml-auto fs-11" onClick={() => reset(surface)}>
        <RotateCcw size={11} /> Reset defaults
      </button>
    </div>
  );
}

const ATMOS: Atmosphere[] = ["clear", "autumn", "rain", "snow", "fog", "midnight"];

function TagEditor({ id, tags }: { id: string; tags: WallpaperTags }) {
  const setTags = useWallpapers((s) => s.setTags);
  const toggle = <T extends string>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const chip = (on: boolean) =>
    `rounded-full border px-2 py-0.5 font-mono fs-10 uppercase tracking-wider transition-colors ${
      on ? "border-amber bg-amber/25 text-ink" : "border-white/15 bg-black/40 text-ink-2 hover:text-ink"
    }`;
  return (
    <div className="absolute inset-x-0 top-0 z-10 space-y-1.5 bg-black/80 p-2 backdrop-blur-sm">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Weather">
        {ATMOS.map((a) => (
          <button key={a} aria-pressed={tags.atmospheres.includes(a)} className={chip(tags.atmospheres.includes(a))} onClick={() => setTags(id, { ...tags, atmospheres: toggle(tags.atmospheres, a) })}>
            {a}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Time of day">
        {PHASES.map((p) => (
          <button key={p} aria-pressed={tags.phases.includes(p)} className={chip(tags.phases.includes(p))} onClick={() => setTags(id, { ...tags, phases: toggle(tags.phases, p) })}>
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}
