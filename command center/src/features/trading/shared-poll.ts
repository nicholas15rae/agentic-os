import { useCallback, useRef, useSyncExternalStore } from "react";

/**
 * One poller per key, shared by every component that asks for it: three linked charts on the same
 * ticker make ONE IBKR bars request per refresh, not three (IBKR paces identical historical requests).
 * Paused while the page is hidden; stops when the last subscriber goes.
 */
export interface SharedState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

interface Entry<T> {
  state: SharedState<T>;
  subs: Set<() => void>;
  fn: () => Promise<T>;
  ms: number;
  timer: ReturnType<typeof setTimeout> | null;
  inflight: Promise<void> | null;
}

const entries = new Map<string, Entry<unknown>>();
const IDLE: SharedState<never> = { data: null, error: null, loading: false };

async function run<T>(key: string, e: Entry<T>): Promise<void> {
  if (e.inflight) return e.inflight;
  e.state = { ...e.state, loading: true };
  e.subs.forEach((f) => f());
  e.inflight = (async () => {
    try {
      const data = await e.fn();
      e.state = { data, error: null, loading: false };
    } catch (err) {
      e.state = { data: e.state.data, error: err instanceof Error ? err.message : String(err), loading: false };
    } finally {
      e.inflight = null;
      if (entries.get(key) === e) e.subs.forEach((f) => f());
    }
  })();
  return e.inflight;
}

function schedule<T>(key: string, e: Entry<T>) {
  if (e.timer) clearTimeout(e.timer);
  e.timer = setTimeout(async () => {
    if (!e.subs.size) return;
    if (typeof document === "undefined" || !document.hidden) await run(key, e);
    if (e.subs.size) schedule(key, e);
  }, e.ms);
}

export function subscribeShared<T>(key: string, fn: () => Promise<T>, ms: number, notify: () => void): () => void {
  let e = entries.get(key) as Entry<T> | undefined;
  if (!e) {
    e = { state: { data: null, error: null, loading: true }, subs: new Set(), fn, ms, timer: null, inflight: null };
    entries.set(key, e as Entry<unknown>);
    void run(key, e);
  } else if (!e.subs.size) {
    // Revived from the cache (e.g. ticker A → B → A): show the cached data at once and refetch now,
    // rather than leaving it stale until the next timer tick (minutes for daily bars).
    e.fn = fn;
    void run(key, e);
  }
  e.fn = fn;
  e.subs.add(notify);
  if (!e.timer) schedule(key, e);
  const entry = e;
  return () => {
    entry.subs.delete(notify);
    if (!entry.subs.size) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      // Keep the last data a while so flipping back is instant; a resubscribe shows it and refetches.
      setTimeout(() => {
        if (!entry.subs.size && entries.get(key) === entry) entries.delete(key);
      }, 60_000);
    }
  };
}

/** Poll `fn` every `ms` under `key` (null = off), shared across components. */
export function useSharedPoll<T>(key: string | null, fn: () => Promise<T>, ms: number): SharedState<T> & { refresh: () => void } {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const sub = useCallback((notify: () => void) => (key ? subscribeShared<T>(key, () => fnRef.current(), ms, notify) : () => {}), [key, ms]);
  const snap = useCallback(() => (key ? ((entries.get(key)?.state as SharedState<T> | undefined) ?? IDLE) : IDLE), [key]);
  const state = useSyncExternalStore(sub, snap, snap);
  const refresh = useCallback(() => {
    const e = key ? (entries.get(key) as Entry<T> | undefined) : undefined;
    if (e) void run(key!, e);
  }, [key]);
  return { ...state, refresh };
}

/** The current state under a key (idle when nobody polls it). */
export const sharedState = <T>(key: string): SharedState<T> => (entries.get(key)?.state as SharedState<T> | undefined) ?? IDLE;

/** Tests only. */
export function _resetSharedPolls() {
  for (const e of entries.values()) if (e.timer) clearTimeout(e.timer);
  entries.clear();
}
