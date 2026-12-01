/// <reference lib="webworker" />
/**
 * Phone / browser gateway heartbeat, in a Web Worker so the probe loop never runs on the UI
 * thread (the desktop's heartbeat is Rust's `lifecycle::health_loop`). Messages:
 *   in:  { base, token, everyMs, failEveryMs, timeoutMs } (start / reconfigure)
 *        "now" (probe now), "pause" (app hidden: no probes), "resume" (visible again: probe now),
 *        "online" (the device got its network back: forget the backoff, probe now)
 *        "stop" (no gateway address, an unpaired phone: forget the config, probe nothing)
 *   out: Probe ({ ok, latencyMs } | { ok: false, timeout, detail })
 * After a miss the next probe backs off with jitter (5, 10, 20, 40 s, capped at 60 s).
 */
import { backoffMs, type Probe } from "./health";

/** `failEveryMs` is kept for older callers; misses now follow `backoffMs` (5 s first). */
export type HealthCfg = { base: string; token: string; everyMs: number; failEveryMs?: number; timeoutMs: number };
export type HealthMsg = HealthCfg | "now" | "pause" | "resume" | "online" | "stop";

export interface LoopDeps {
  fetch: typeof fetch;
  post: (p: Probe) => void;
  now: () => number;
  rand?: () => number;
}

/** The probe loop, free of the worker globals so it can be tested with fake timers. */
export function createHealthLoop(deps: LoopDeps) {
  let cfg: HealthCfg | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let paused = false;
  let failures = 0;
  let inFlight = false;

  const schedule = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!cfg || paused) return;
    timer = setTimeout(() => void probe(), backoffMs(failures, cfg.everyMs, deps.rand?.()));
  };

  async function probe(): Promise<void> {
    if (!cfg || inFlight) return;
    const c = cfg;
    inFlight = true;
    clearTimeout(timer);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), c.timeoutMs);
    const t0 = deps.now();
    try {
      const headers: Record<string, string> = c.token.trim() ? { Authorization: `Bearer ${c.token.trim()}` } : {};
      let r = await deps.fetch(`${c.base}/api/ping`, { signal: ctrl.signal, headers, cache: "no-store" });
      if (r.status === 404) r = await deps.fetch(`${c.base}/api/status`, { signal: ctrl.signal, headers, cache: "no-store" });
      if (r.ok) {
        failures = 0;
        deps.post({ ok: true, latencyMs: Math.round(deps.now() - t0) });
      } else {
        failures++;
        deps.post({ ok: false, timeout: false, detail: `HTTP ${r.status}` });
      }
    } catch (e) {
      failures++;
      const timeout = e instanceof DOMException ? e.name === "AbortError" : (e as { name?: string })?.name === "AbortError";
      deps.post({ ok: false, timeout, detail: timeout ? "no answer" : "unreachable" });
    } finally {
      clearTimeout(t);
      inFlight = false;
    }
    schedule();
  }

  return {
    onMessage(m: HealthMsg) {
      // No gateway to probe (an unpaired phone): forget the config; nothing runs until a new one.
      if (m === "stop") {
        clearTimeout(timer);
        timer = undefined;
        cfg = null;
        failures = 0;
        return;
      }
      if (m === "now") return void probe();
      if (m === "pause") {
        paused = true;
        clearTimeout(timer);
        timer = undefined;
        return;
      }
      if (m === "resume") {
        if (!paused) return;
        paused = false;
        return void probe();
      }
      if (m === "online") {
        failures = 0;
        if (paused) return;
        return void probe();
      }
      cfg = m;
      if (!paused) void probe();
    },
    /** Test hooks. */
    state: () => ({ failures, paused, scheduled: timer !== undefined }),
    stop() {
      clearTimeout(timer);
      timer = undefined;
      cfg = null;
    },
  };
}

// Only bind when running as a worker (the tests import the loop directly).
if (typeof WorkerGlobalScope !== "undefined" && typeof self !== "undefined" && self instanceof WorkerGlobalScope) {
  const loop = createHealthLoop({ fetch: (...a) => fetch(...a), post: (p) => postMessage(p), now: () => performance.now() });
  self.onmessage = (e: MessageEvent<HealthMsg>) => loop.onMessage(e.data);
}
