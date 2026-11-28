/**
 * Section 27.6, battery and data saver. On mobile data or a low battery the app pauses its heavy
 * parts: 3D views, live captions (partial transcripts while you talk), animated wallpapers and
 * wallpaper auto-downloads, and every animation runs calm. Voice and messages keep working.
 *
 * Auto by default (Settings → Appearance → Battery and data saver); can be forced on or off.
 * Reads the WebView's Network Information and Battery Status APIs where they exist (Android
 * WebView has both); elsewhere it only follows the manual setting.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { MotionLevel } from "./motion";

export type SaverMode = "auto" | "on" | "off";

export interface SaverInputs {
  mode: SaverMode;
  /** Low-battery threshold, 5–50 %. */
  batteryPct: number;
  /** Auto turns on over mobile data. */
  onMobileData: boolean;
  battery?: { level: number; charging: boolean } | null;
  net?: { type?: string; effectiveType?: string; saveData?: boolean } | null;
}

export type SaverReason = "manual" | "battery" | "mobile-data" | "data-saver" | "slow-network";

/** Whether the saver is on, and why (pure). */
export function resolveSaver(i: SaverInputs): { active: boolean; reasons: SaverReason[] } {
  if (i.mode === "off") return { active: false, reasons: [] };
  if (i.mode === "on") return { active: true, reasons: ["manual"] };
  const reasons: SaverReason[] = [];
  const pct = Math.min(50, Math.max(5, i.batteryPct));
  if (i.battery && !i.battery.charging && i.battery.level * 100 <= pct) reasons.push("battery");
  if (i.net?.saveData) reasons.push("data-saver");
  if (i.onMobileData && i.net?.type === "cellular") reasons.push("mobile-data");
  if (i.net?.effectiveType && /^(slow-2g|2g)$/.test(i.net.effectiveType)) reasons.push("slow-network");
  return { active: reasons.length > 0, reasons };
}

export const REASON_TEXT: Record<SaverReason, string> = {
  manual: "turned on",
  battery: "low battery",
  "mobile-data": "on mobile data",
  "data-saver": "Android data saver",
  "slow-network": "slow network",
};

/** The saver caps motion at calm (animations slow to a crawl; "off" stays off). Pure. */
export const saverMotion = <P extends "full" | "reduced" | "off" | undefined>(pref: P, active: boolean): P | "reduced" =>
  active && (pref === undefined || pref === "full") ? "reduced" : pref;

export type { MotionLevel };

interface SaverState {
  mode: SaverMode;
  batteryPct: number;
  onMobileData: boolean;
  battery: SaverInputs["battery"];
  net: SaverInputs["net"];
  /** Heavy views Nic chose to show anyway this session ("Show anyway"). */
  allowed: string[];
  setMode: (m: SaverMode) => void;
  setBatteryPct: (n: number) => void;
  setOnMobileData: (on: boolean) => void;
  allow: (what: string) => void;
}

export const useSaver = create<SaverState>()(
  persist(
    (set) => ({
      mode: "auto",
      batteryPct: 20,
      onMobileData: true,
      battery: null,
      net: null,
      allowed: [],
      setMode: (mode) => set({ mode }),
      setBatteryPct: (n) => set({ batteryPct: Math.min(50, Math.max(5, Math.round(n))) }),
      setOnMobileData: (onMobileData) => set({ onMobileData }),
      allow: (what) => set((s) => ({ allowed: [...new Set([...s.allowed, what])] })),
    }),
    { name: "cc.saver", partialize: ({ mode, batteryPct, onMobileData }) => ({ mode, batteryPct, onMobileData }) },
  ),
);

export const saverState = (s: Pick<SaverState, "mode" | "batteryPct" | "onMobileData" | "battery" | "net"> = useSaver.getState()) => resolveSaver(s);
/** Hook: { active, reasons } (re-renders when it changes). */
export function useSaverActive(): boolean {
  return useSaver((s) => resolveSaver(s).active);
}

type NetInfo = { type?: string; effectiveType?: string; saveData?: boolean; addEventListener?: (e: string, f: () => void) => void };
type BatteryInfo = { level: number; charging: boolean; addEventListener: (e: string, f: () => void) => void };

/** Start following the battery and the network (once, at startup). */
export function installSaver(): () => void {
  const offs: (() => void)[] = [];
  const nav = navigator as Navigator & { connection?: NetInfo; getBattery?: () => Promise<BatteryInfo> };
  const c = nav.connection;
  if (c) {
    const read = () => useSaver.setState({ net: { type: c.type, effectiveType: c.effectiveType, saveData: c.saveData } });
    read();
    c.addEventListener?.("change", read);
  }
  let alive = true;
  void nav
    .getBattery?.()
    .then((b) => {
      if (!alive) return;
      const read = () => useSaver.setState({ battery: { level: b.level, charging: b.charging } });
      read();
      b.addEventListener("levelchange", read);
      b.addEventListener("chargingchange", read);
    })
    .catch(() => undefined);
  offs.push(() => (alive = false));
  // Reflect it on <html> for CSS (and for anyone debugging).
  const mark = () => {
    const on = resolveSaver(useSaver.getState()).active;
    if (on) document.documentElement.dataset.saver = "on";
    else delete document.documentElement.dataset.saver;
  };
  mark();
  offs.push(useSaver.subscribe(mark));
  return () => offs.forEach((f) => f());
}
