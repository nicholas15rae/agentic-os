/**
 * Bin thumbnails where the projects live on another machine (the phone: the PC made the
 * thumbnail, and the phone can't read the PC's files). Each one is asked for once through the
 * adapter (`remote.thumbnail`), kept here as a `data:` URL, and shared by every place that shows
 * that asset (Staging Bin, shot slots, timeline, generate panel). At most THUMB_CONCURRENCY
 * requests run at a time; nothing waits on them (the icon shows until one lands, and stays on any
 * failure). A thumbnail that changes (a new thumbPath) is a new entry; the old one is dropped.
 * A failed request is not repeated on its own: only `retryFailed()` (the connection came back, or
 * the app is in front again) asks once more. On the PC nothing here runs.
 *
 * Pure of the host: the adapter is the only way out.
 */
import { useEffect, useSyncExternalStore } from "react";
import { directorAdapter } from "./adapter";
import type { MediaAsset } from "./contract";

export const THUMB_CONCURRENCY = 2;
/** Entries kept (a ~15 KB thumbnail each: a few MB at most). The oldest settled ones go first, but
 * never one that is on screen (held): a mounted Thumb never drops back to the icon. */
export const THUMB_CACHE_MAX = 300;

type Fetch = (slug: string, assetId: string) => Promise<string | null>;
type Entry = { slug: string; assetId: string; state: "queued" | "loading" | "done" | "failed"; url: string | null };

/** One asset's thumbnail as it is now (a new thumbPath is a new key). Pure. */
export const thumbKey = (a: Pick<MediaAsset, "project" | "id" | "thumbPath">): string => `${a.project}\n${a.id}\n${a.thumbPath ?? ""}`;
const assetPrefix = (slug: string, assetId: string) => `${slug}\n${assetId}\n`;

export interface ThumbCache {
  /** The data: URL for this key once it arrived; null before, after a failure, or when there is none. */
  peek(key: string): string | null;
  /** Ask for it once (no-op when it is known, queued or on its way). */
  request(a: Pick<MediaAsset, "project" | "id" | "thumbPath">): void;
  /** Queue every failed entry once more. */
  retryFailed(): void;
  /** On screen: this key is never evicted until every holder lets go (returns the release). */
  hold(key: string): () => void;
  subscribe(fn: () => void): () => void;
  /** Tests: how many requests are running / waiting. */
  pending(): { running: number; queued: number };
  clear(): void;
}

export function createThumbCache(fetchThumb: Fetch, opts: { concurrency?: number; max?: number } = {}): ThumbCache {
  const concurrency = Math.max(1, opts.concurrency ?? THUMB_CONCURRENCY);
  const max = Math.max(1, opts.max ?? THUMB_CACHE_MAX);
  const entries = new Map<string, Entry>();
  const queue: string[] = [];
  const listeners = new Set<() => void>();
  const held = new Map<string, number>();
  let running = 0;

  const emit = () => {
    for (const fn of [...listeners]) {
      try {
        fn();
      } catch {
        /* one listener never blocks the others */
      }
    }
  };

  const evict = () => {
    if (entries.size <= max) return;
    for (const [k, e] of entries) {
      if (entries.size <= max) break;
      if ((e.state === "done" || e.state === "failed") && !held.get(k)) entries.delete(k);
    }
  };

  const pump = () => {
    while (running < concurrency && queue.length) {
      const key = queue.shift()!;
      const e = entries.get(key);
      if (!e || e.state !== "queued") continue;
      e.state = "loading";
      running += 1;
      let p: Promise<string | null>;
      try {
        p = Promise.resolve(fetchThumb(e.slug, e.assetId));
      } catch (err) {
        p = Promise.reject(err);
      }
      p.then(
        (url) => {
          const now = entries.get(key);
          if (now === e) {
            e.state = "done";
            e.url = typeof url === "string" && url.startsWith("data:image/") ? url : null;
          }
        },
        () => {
          const now = entries.get(key);
          if (now === e) {
            e.state = "failed";
            e.url = null;
          }
        },
      ).finally(() => {
        running -= 1;
        evict();
        emit();
        pump();
      });
    }
  };

  return {
    peek: (key) => entries.get(key)?.url ?? null,
    request: (a) => {
      if (!a.project || !a.id || !a.thumbPath) return;
      const key = thumbKey(a);
      if (entries.has(key)) return;
      // The thumbnail changed: forget the old one for this asset.
      const prefix = assetPrefix(a.project, a.id);
      for (const k of [...entries.keys()]) if (k.startsWith(prefix)) entries.delete(k);
      entries.set(key, { slug: a.project, assetId: a.id, state: "queued", url: null });
      queue.push(key);
      evict();
      pump();
    },
    retryFailed: () => {
      let any = false;
      for (const [k, e] of entries) {
        if (e.state !== "failed") continue;
        e.state = "queued";
        queue.push(k);
        any = true;
      }
      if (any) pump();
    },
    hold: (key) => {
      held.set(key, (held.get(key) ?? 0) + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const n = (held.get(key) ?? 1) - 1;
        if (n > 0) held.set(key, n);
        else held.delete(key);
        evict();
      };
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    pending: () => ({ running, queued: queue.filter((k) => entries.get(k)?.state === "queued").length }),
    clear: () => {
      entries.clear();
      queue.length = 0;
      emit();
    },
  };
}

/** True when the projects live on another machine (the phone): its files can't be read here. */
export const projectsElsewhere = (): boolean => {
  try {
    return directorAdapter()?.remote?.active() === true;
  } catch {
    return false;
  }
};

/** The app's one cache: asks the registered adapter (null when there is none). */
export const remoteThumbs = createThumbCache((slug, assetId) => {
  const r = directorAdapter()?.remote;
  return r ? r.thumbnail(slug, assetId) : Promise.resolve(null);
});

/**
 * React: this asset's thumbnail from the other machine, or null (show the icon). `wanted` false
 * (the PC, or the file is readable here) asks for nothing. One request per asset, not per render.
 */
export function useRemoteThumb(asset: Pick<MediaAsset, "project" | "id" | "thumbPath">, wanted: boolean): string | null {
  const key = wanted && asset.thumbPath ? thumbKey(asset) : null;
  const url = useSyncExternalStore(
    remoteThumbs.subscribe,
    () => (key ? remoteThumbs.peek(key) : null),
    () => (key ? remoteThumbs.peek(key) : null),
  );
  useEffect(() => {
    if (!key) return;
    const release = remoteThumbs.hold(key);
    remoteThumbs.request(asset);
    return release;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return url;
}
