import { create } from "zustand";
import { gateway } from "@/lib/gateway";
import { cmd } from "@/lib/platform";
import { isDesktopApp, useSettings } from "@/stores/settings";
import { useHealth } from "@/features/lifecycle/health-store";
import { useVoice } from "@/features/voice/voice-store";
import { desktopExtras, newestUnseen, tone, tonyText, watchReach, type ReconnectWatch, type SystemReport } from "./report";

/**
 * What-happened reports on this device: the history from the gateway, the first-screen notice,
 * Tony's first message and the reconnect watcher. Read-only: nothing here starts, restarts or
 * reconnects a service. The only "reconnect" is the gateway's own second health check.
 */
interface ReportsStore {
  reports: SystemReport[];
  loaded: boolean;
  error: string | null;
  /** The report the first-screen notice shows (null = none). */
  notice: string | null;
  load: () => Promise<void>;
  dismiss: (id: string) => Promise<void>;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ── Dismissed here, not yet confirmed by the gateway (it was down) ─────────
// Kept on this device and applied to every load until the gateway says `seen`, so a dismissed
// notice never comes back because the POST failed.

const DISMISSED_KEY = "gabagoul.systemReports.dismissed";

function readIds(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeIds(key: string, ids: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(ids.slice(0, 50)));
  } catch {
    /* private window: kept for this session only (the store state) */
  }
}

const postSeen = (id: string) => gateway(`/api/snapshots/reports/${encodeURIComponent(id)}/seen`, { method: "POST" });

/** Pure: the gateway's list with this device's pending dismissals applied, and the ids still pending. */
export function applyDismissed(reports: SystemReport[], pending: string[]): { reports: SystemReport[]; pending: string[] } {
  const confirmed = new Set(reports.filter((r) => r.seen).map((r) => r.id));
  const still = pending.filter((id) => !confirmed.has(id));
  const set = new Set(still);
  return { reports: reports.map((r) => (set.has(r.id) ? { ...r, seen: true } : r)), pending: still };
}

export const useReports = create<ReportsStore>((set, get) => ({
  reports: [],
  loaded: false,
  error: null,
  notice: null,
  load: async () => {
    try {
      const { reports } = await gateway<{ reports: SystemReport[] }>("/api/snapshots/reports?limit=30", { timeoutMs: 6000 });
      const { reports: shown, pending } = applyDismissed(reports, readIds(DISMISSED_KEY));
      writeIds(DISMISSED_KEY, pending);
      set({ reports: shown, loaded: true, error: null });
      // The gateway is back: tell it about dismissals it missed (it answers ok:false for a repeat).
      for (const id of pending) if (reports.some((r) => r.id === id)) void postSeen(id).then(() => writeIds(DISMISSED_KEY, readIds(DISMISSED_KEY).filter((x) => x !== id)), () => undefined);
    } catch (e) {
      set({ loaded: true, error: errText(e) });
    }
  },
  dismiss: async (id) => {
    writeIds(DISMISSED_KEY, [id, ...readIds(DISMISSED_KEY).filter((x) => x !== id)]);
    set({ reports: get().reports.map((r) => (r.id === id ? { ...r, seen: true } : r)), notice: get().notice === id ? null : get().notice });
    try {
      await postSeen(id);
      writeIds(DISMISSED_KEY, readIds(DISMISSED_KEY).filter((x) => x !== id));
    } catch {
      /* gateway down: stays pending here and is applied to every load until the gateway confirms */
    }
  },
}));

// ── Tony's message: once per report per device ──────────────────────────────

const TOLD_KEY = "gabagoul.systemReports.told";

const told = () => readIds(TOLD_KEY);
/* A private window can't store it: Tony may repeat it once, nothing breaks. */
const markTold = (id: string) => writeIds(TOLD_KEY, [id, ...told().filter((x) => x !== id)]);

/** Which device posts a report as Tony's message: the desktop app posts every one except the phone's
 * own reconnect, which the phone posts itself (the chats mirror each other), so a report is never
 * said twice. */
export function postsTonyMessage(r: Pick<SystemReport, "kind" | "source">, desktop: boolean): boolean {
  const phoneReconnect = r.kind === "reconnect" && r.source === "phone";
  return desktop ? !phoneReconnect : phoneReconnect;
}

/** Show a report: the first-screen notice (unless dismissed / turned off) and Tony's message (once per device). */
export function surface(r: SystemReport | null): void {
  if (!r) return;
  const s = useSettings.getState().systemReports;
  if (s.showOnLogin && !r.seen) useReports.setState({ notice: r.id });
  if (s.tonyMessage && postsTonyMessage(r, isDesktopApp()) && !told().includes(r.id)) {
    markTold(r.id);
    const t = tone(r);
    useVoice.getState().pushTurn({ who: "agent", from: "os", role: "general", thread: "general", text: tonyText(r), meta: "System report", tone: t === "ok" ? "ok" : "warn" });
  }
}

// ── Reconnect watcher ───────────────────────────────────────────────────────

async function extras() {
  if (!isDesktopApp()) return [];
  const [gmail, ig] = await Promise.all([cmd("gmail_status").catch(() => null), cmd("instagram_status", {}).catch(() => null)]);
  return desktopExtras(gmail, ig);
}

async function fileReconnect(downSince: number): Promise<void> {
  try {
    const connectors = await extras();
    const r = await gateway<SystemReport>("/api/snapshots/reconnect", {
      method: "POST",
      body: JSON.stringify({ source: isDesktopApp() ? "app" : "phone", downSince, connectors }),
      timeoutMs: 30_000,
    });
    useReports.setState({ reports: [r, ...useReports.getState().reports.filter((x) => x.id !== r.id)] });
    surface(r.seen ? null : r);
  } catch {
    /* an older gateway (404) or a fresh drop: the next reconnect tries again */
  }
}

let started = false;
/** How often the history is re-read (one small GET). */
export const REFRESH_MS = 120_000;

/** Start once after unlock (MainApp): load the history, surface the newest unseen report, watch for reconnects. */
export function startSystemReports(): () => void {
  if (started) return () => undefined;
  started = true;
  const refresh = () => useReports.getState().load().then(() => surface(newestUnseen(useReports.getState().reports)));
  void refresh();
  // The gateway files its start report a minute after it starts (often after this device did), so
  // look again now and then; `surface` never repeats Tony's message or a dismissed notice.
  const poll = setInterval(() => void refresh(), REFRESH_MS);
  let watch: ReconnectWatch = { offlineSince: null };
  const unsub = useHealth.subscribe((s, p) => {
    if (s.health.state === p.health.state) return;
    const afterMs = Math.max(10, useSettings.getState().systemReports.reconnectAfterSec) * 1000;
    const { next, fire } = watchReach(watch, s.health.state, Date.now(), afterMs);
    watch = next;
    if (fire != null) void fileReconnect(fire);
  });
  return () => {
    unsub();
    clearInterval(poll);
    started = false;
  };
}
