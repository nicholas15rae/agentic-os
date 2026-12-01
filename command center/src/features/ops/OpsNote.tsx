import type { ReactNode } from "react";

/**
 * A short line of Operations copy or status on its own dark card (mobile pass 12-01, item 4):
 * Operations' panels are transparent, so loose text sat straight on the wallpaper. `glass` reads
 * the shared card tokens (--cc-card-bg, edge, blur: Settings → Appearance), like Finance's cards.
 */
export function OpsNote({ children, tone = "ink", center = false, role }: { children: ReactNode; tone?: "ink" | "muted" | "alert"; center?: boolean; role?: "status" | "alert" }) {
  const color = tone === "alert" ? "text-alert" : tone === "muted" ? "text-ink-2" : "text-ink";
  return (
    <div role={role} className={`glass r-16 px-4 py-3 text-sm font-medium leading-relaxed ${color} ${center ? "text-center" : ""}`}>
      {children}
    </div>
  );
}
