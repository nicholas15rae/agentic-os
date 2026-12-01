import { useEffect, useRef } from "react";
import { create } from "zustand";

/**
 * UI redesign Phase 1 (Android back): every open popover, sheet, drawer or editor registers here,
 * so the back button closes the topmost one first. Opening order is the stack order (the last
 * registered is on top). The ConfirmCard never registers: back leaves a pending confirmation
 * alone (lib/android-back.ts), it is never approved or cancelled from here.
 */
export interface OverlayEntry {
  id: string;
  close: () => void;
}

interface OverlaysState {
  stack: OverlayEntry[];
  /** Add (or move to the top) an overlay. Returns its unregister. */
  register: (id: string, close: () => void) => () => void;
  unregister: (id: string) => void;
  /** Close the topmost overlay. False when none is open. */
  closeTop: () => boolean;
}

export const useOverlays = create<OverlaysState>((set, get) => ({
  stack: [],
  register: (id, close) => {
    set((s) => ({ stack: [...s.stack.filter((o) => o.id !== id), { id, close }] }));
    return () => get().unregister(id);
  },
  unregister: (id) => set((s) => (s.stack.some((o) => o.id === id) ? { stack: s.stack.filter((o) => o.id !== id) } : s)),
  closeTop: () => {
    const top = get().stack.at(-1);
    if (!top) return false;
    // Drop it first: a close() that throws must not leave a dead entry that eats every back press.
    get().unregister(top.id);
    try {
      top.close();
    } catch {
      /* the overlay is gone from the stack either way */
    }
    return true;
  },
}));

let seq = 0;

/**
 * Register an overlay while `open` is true. `close` may change every render (the latest one is
 * used). Safe to call from any component; it never re-registers on a re-render.
 */
export function useOverlay(open: boolean, close: () => void, name = "overlay"): void {
  const idRef = useRef<string | null>(null);
  if (idRef.current === null) idRef.current = `${name}-${++seq}`;
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    return useOverlays.getState().register(idRef.current!, () => latest.current());
  }, [open]);
}
