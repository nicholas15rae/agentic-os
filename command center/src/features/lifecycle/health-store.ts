import { create } from "zustand";
import { onExtEvent, xcmd } from "@/lib/native-ext";
import { isDesktopApp, needsPairing, useSettings } from "@/stores/settings";
import type { HealthMsg } from "./health-worker";
import { phoneTokenReady } from "./phone-token";
import { foldProbe, RESET_AFTER, UNKNOWN_HEALTH, type HealthSnapshot, type Probe, type WebviewReach } from "./health";

/**
 * Gateway heartbeat state. Desktop: Rust probes (`lifecycle::health_loop`) and pushes
 * `gateway-health`; this store only listens. Phone/browser: a Web Worker probes and posts results.
 * Either way no polling runs on the UI thread, and nothing here touches audio.
 */
interface HealthStore {
  health: HealthSnapshot;
  /** The window's own last gateway request (null until a view has called it). */
  webview: WebviewReach | null;
  /** `navigator.onLine`, kept live by the online / offline events. */
  browserOnline: boolean;
  set: (h: HealthSnapshot) => void;
}

const navOnline = (): boolean => (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean" ? true : navigator.onLine);

export const useHealth = create<HealthStore>((set) => ({
  health: UNKNOWN_HEALTH,
  webview: null,
  browserOnline: navOnline(),
  set: (health) => {
    const wasDown = isGatewayDown();
    set({ health });
    if (wasDown && !isGatewayDown()) scheduleBackOnline();
  },
}));

/** Record a gateway request's network outcome (`ok` = an HTTP response came back, whatever its
 * status). Writes only on a change or every 5 s, so busy views don't re-render the rail. */
export function noteWebviewReach(ok: boolean, detail?: string): void {
  const prev = useHealth.getState().webview;
  const now = Date.now();
  if (prev && prev.ok === ok && now - prev.at < 5000) return;
  const origin = typeof location !== "undefined" ? location.origin : "?";
  useHealth.setState({ webview: { ok, at: now, origin, detail } });
}

/** Rust says the gateway is up: a network failure in this window is then a block, not an outage. */
export const gatewayUpPerHeartbeat = (): boolean => ["online", "slow"].includes(useHealth.getState().health.state);

/** A window request answered this recently overrides a heartbeat that says down. */
const REACH_FRESH_MS = 15_000;

/** The PC's gateway is not answering (two misses in a row, or this phone / browser is offline), and no
 * request from this window got an answer in the last 15 s. Background pollers skip their tick
 * while this is true; approve / deny / stop calls are never gated on it. */
export function isGatewayDown(): boolean {
  const { health: h, browserOnline, webview } = useHealth.getState();
  // The desktop app's gateway is loopback: no network (navigator.onLine false) never makes it down.
  if (!browserOnline && !isDesktopApp()) return true;
  const failing = (h.state === "offline" || h.state === "timed_out") && h.consecutiveFailures >= RESET_AFTER;
  if (!failing) return false;
  return !(webview?.ok && Date.now() - webview.at < REACH_FRESH_MS);
}

// ── Back online: a debounced resync for anything that skipped while down ──

const backListeners = new Set<() => void>();
let backTimer: ReturnType<typeof setTimeout> | undefined;
export const BACK_ONLINE_DEBOUNCE_MS = 1500;

/** Run `fn` once the gateway answers again after an outage (debounced, so a flapping link
 * resyncs once). Returns the unsubscribe function. */
export function onGatewayBack(fn: () => void): () => void {
  backListeners.add(fn);
  return () => void backListeners.delete(fn);
}

function scheduleBackOnline() {
  clearTimeout(backTimer);
  backTimer = setTimeout(() => {
    backTimer = undefined;
    if (isGatewayDown()) return;
    for (const fn of [...backListeners]) {
      try {
        fn();
      } catch {
        /* one listener never blocks the others */
      }
    }
  }, BACK_ONLINE_DEBOUNCE_MS);
}

/** The online / offline and visibility events: kept in the store and forwarded to the worker
 * (no probes while hidden; a probe right away when the app comes back or the network returns). */
export function onBrowserOnline(online: boolean): void {
  const wasDown = isGatewayDown();
  useHealth.setState({ browserOnline: online });
  if (online) worker?.postMessage("online");
  if (wasDown && !isGatewayDown()) scheduleBackOnline();
}

export function onVisibility(hidden: boolean): void {
  worker?.postMessage(hidden ? "pause" : "resume");
}

/** What the phone's heartbeat worker is told for a gateway address: its probe config, or "stop"
 * when there is no address yet (an unpaired phone never probes an empty, relative base). Pure. */
export function healthWorkerConfig(gatewayUrl: string, token: string): HealthMsg {
  if (needsPairing(gatewayUrl)) return "stop";
  return { base: gatewayUrl.trim().replace(/\/+$/, ""), token, everyMs: 10_000, failEveryMs: 5_000, timeoutMs: 3_000 };
}

let started = false;
let worker: Worker | null = null;

function listenBrowser() {
  if (typeof window === "undefined") return;
  window.addEventListener("online", () => onBrowserOnline(true));
  window.addEventListener("offline", () => onBrowserOnline(false));
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => onVisibility(document.hidden));
}

/** Idempotent: the rail and the connection pill both call it. */
export function startHealth(): void {
  if (started) return;
  started = true;
  // Android: the gateway token comes back from the Keystore-encrypted store (and is saved on change).
  void phoneTokenReady();
  listenBrowser();
  if (isDesktopApp()) {
    void xcmd("gateway_health")
      .then((h) => h.checkedAt && useHealth.getState().set(h))
      .catch(() => undefined);
    void onExtEvent<HealthSnapshot>("gateway-health", (h) => useHealth.getState().set(h));
    return;
  }
  if (typeof Worker === "undefined") return;
  worker = new Worker(new URL("./health-worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<Probe>) => useHealth.getState().set(foldProbe(useHealth.getState().health, e.data, Date.now()));
  const configure = () => {
    const { gatewayUrl, gatewayToken } = useSettings.getState();
    const msg = healthWorkerConfig(gatewayUrl, gatewayToken);
    // Unpaired: forget any earlier probe results, so the pill says "Pair this phone", not offline.
    if (msg === "stop") useHealth.setState({ health: UNKNOWN_HEALTH });
    worker?.postMessage(msg);
  };
  configure();
  if (typeof document !== "undefined" && document.hidden) worker.postMessage("pause");
  useSettings.subscribe((s, p) => {
    if (s.gatewayUrl !== p.gatewayUrl || s.gatewayToken !== p.gatewayToken) configure();
  });
}

/** One-click Master Reset / Reconnect: Rust re-probes and relaunches the gateway if it is down;
 * the phone just re-probes now. The caller soft-refreshes the views afterwards. */
export async function reconnectGateway(): Promise<HealthSnapshot> {
  if (isDesktopApp()) {
    useHealth.getState().set({ ...useHealth.getState().health, reconnecting: true });
    const h = await xcmd("gateway_reconnect");
    useHealth.getState().set(h);
    return h;
  }
  worker?.postMessage("now");
  return useHealth.getState().health;
}
