import { create } from "zustand";
import type { ChartSlotId, Viewport } from "./workspace";

/**
 * The time window (scroll / zoom) of the workspace charts. Linked charts share one window, so they
 * scroll and zoom together like carbon copies; an unlinked chart has its own. Each window belongs to
 * a view key (ticker | interval | range): a new ticker or range starts zoomed out. Not persisted.
 */
interface Held {
  key: string;
  vp: Viewport | null;
}

interface ViewportState {
  linked: Held;
  local: Partial<Record<ChartSlotId, Held>>;
  set: (scope: "linked" | ChartSlotId, key: string, vp: Viewport | null) => void;
}

export const useViewports = create<ViewportState>()((set) => ({
  linked: { key: "", vp: null },
  local: {},
  set: (scope, key, vp) => set((s) => (scope === "linked" ? { linked: { key, vp } } : { local: { ...s.local, [scope]: { key, vp } } })),
}));

/** The window for a chart: the shared one while linked, else its own; null when it belongs to another view. */
export function pickViewport(s: Pick<ViewportState, "linked" | "local">, slot: ChartSlotId, linked: boolean, key: string): Viewport | null {
  const held = linked ? s.linked : s.local[slot];
  return held && held.key === key ? held.vp : null;
}
