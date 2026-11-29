import { lazy, Suspense, useEffect, useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { native } from "@/lib/platform";
import { isAndroidApp } from "@/stores/settings";
import { useMapRoute } from "./map-store";
import { fmtDistance, fmtDuration, shortLabel } from "./map-geo";

const MapCanvas = lazy(() => import("@/widgets/map/MapCanvas"));

/** Settings → Appearance → Floating map (off by default). Saved on this device. */
export const useFloatingMap = create<{ on: boolean; set: (on: boolean) => void }>()(
  persist((set) => ({ on: false, set: (on) => set({ on }) }), { name: "cc.floating-map" }),
);

/** Arm picture-in-picture only while it would show something: the switch is on and a route is up. */
export const shouldArm = (on: boolean, hasRoute: boolean) => on && hasRoute;

/**
 * Floating map (Android): leaving the app with a route showing and the switch on shrinks it into
 * Android's picture-in-picture window (move, resize, tap to reopen, swipe away: all Android's own).
 * While it's in that window, this draws only the map and the ETA over everything else.
 */
export function FloatingMap() {
  const on = useFloatingMap((s) => s.on);
  const route = useMapRoute((s) => s.route);
  const [inPip, setInPip] = useState(false);

  useEffect(() => {
    if (!isAndroidApp()) return;
    void native<boolean>("pip_set", { enabled: shouldArm(on, !!route) }).catch(() => undefined);
  }, [on, route]);

  // Entering / leaving the floating window resizes the page: ask Android which it is.
  useEffect(() => {
    if (!isAndroidApp()) return;
    const check = () => void native<{ inPip: boolean }>("pip_state").then((s) => setInPip(!!s.inPip)).catch(() => undefined);
    window.addEventListener("resize", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("resize", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  if (!inPip || !route) return null;
  const dst = route.waypoints[route.waypoints.length - 1];
  return (
    <div className="fixed inset-0 z-[86] flex flex-col bg-canvas" data-floating-map>
      <Suspense fallback={null}>
        <MapCanvas className="!rounded-none !border-0" />
      </Suspense>
      <p className="truncate bg-canvas/90 px-2 py-1 fs-11 text-ink">
        ~{fmtDuration(route.durationS)} · {fmtDistance(route.distanceM)}
        {dst ? ` to ${shortLabel(dst.label)}` : ""} <span className="text-ink-3">(estimate)</span>
      </p>
    </div>
  );
}

/** Settings card. */
export function FloatingMapSetting() {
  const on = useFloatingMap((s) => s.on);
  const set = useFloatingMap((s) => s.set);
  return (
    <label className="flex items-center gap-2 text-sm text-ink-2">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      Phone: when I leave the app with a route showing, keep the map in a small floating window (move it, resize it, tap to reopen, swipe away)
    </label>
  );
}
