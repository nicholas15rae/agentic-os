import { create } from "zustand";
import { persist } from "zustand/middleware";
import { SECTIONS, type FixedSection } from "./nav";

/**
 * Which sections show and in what order: one list shared by the side rail, the phone's More sheet
 * and the hold-to-switch list, so they always match. Saved per device. Settings can't be hidden
 * (it's the way back to un-hide the rest).
 */
export const NEVER_HIDDEN: FixedSection[] = ["settings"];

export interface NavPrefs {
  /** Saved order (ids not listed keep their default place after the listed ones). */
  order: FixedSection[];
  hidden: FixedSection[];
  /** Hold-to-switch also lists the home page's named pages. */
  pages: boolean;
  /** Hold-and-slide on the phone's bottom bar (the tap list stays available either way). */
  hold: boolean;
  /** Haptic ticks while sliding and a firmer one on landing (the phone's own setting also applies). */
  haptics: boolean;
  /** Android back on the home page: "twice" = press again within 2 s to leave the app; "never" = back does nothing there. */
  backExit: BackExit;
}

export type BackExit = "twice" | "never";
export const BACK_EXITS: readonly BackExit[] = ["twice", "never"];

export const DEFAULT_NAV_PREFS: NavPrefs = { order: [], hidden: [], pages: true, hold: true, haptics: true, backExit: "twice" };

type Sec = (typeof SECTIONS)[number];

/** Every section in the saved order (unknown ids dropped, new ones appended in default order). Pure. */
export function orderAll(order: readonly string[], all: readonly Sec[] = SECTIONS): Sec[] {
  const byId = new Map(all.map((s) => [s.id as string, s]));
  const seen = new Set<string>();
  const out: Sec[] = [];
  for (const id of order) {
    const s = byId.get(id);
    if (s && !seen.has(id)) {
      seen.add(id);
      out.push(s);
    }
  }
  for (const s of all) if (!seen.has(s.id)) out.push(s);
  return out;
}

/** The visible sections, in order. Pure. */
export function orderedSections(p: Pick<NavPrefs, "order" | "hidden">, all: readonly Sec[] = SECTIONS): Sec[] {
  return orderAll(p.order, all).filter((s) => NEVER_HIDDEN.includes(s.id) || !p.hidden.includes(s.id));
}

/** Move `id` one place up (-1) or down (+1) in the full order. Pure. */
export function moveInOrder(order: readonly string[], id: FixedSection, dir: -1 | 1, all: readonly Sec[] = SECTIONS): FixedSection[] {
  const ids = orderAll(order, all).map((s) => s.id);
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return ids;
}

interface NavPrefsStore extends NavPrefs {
  move: (id: FixedSection, dir: -1 | 1) => void;
  toggleHidden: (id: FixedSection) => void;
  setPages: (on: boolean) => void;
  setHold: (on: boolean) => void;
  setHaptics: (on: boolean) => void;
  setBackExit: (v: BackExit) => void;
  reset: () => void;
}

export const useNavPrefs = create<NavPrefsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_NAV_PREFS,
      move: (id, dir) => set((s) => ({ order: moveInOrder(s.order, id, dir) })),
      toggleHidden: (id) =>
        set((s) => (NEVER_HIDDEN.includes(id) ? s : { hidden: s.hidden.includes(id) ? s.hidden.filter((h) => h !== id) : [...s.hidden, id] })),
      setPages: (pages) => set({ pages }),
      setHold: (hold) => set({ hold }),
      setHaptics: (haptics) => set({ haptics }),
      setBackExit: (backExit) => set(BACK_EXITS.includes(backExit) ? { backExit } : {}),
      reset: () => set({ ...DEFAULT_NAV_PREFS }),
    }),
    {
      name: "cc.nav-prefs",
      partialize: ({ order, hidden, pages, hold, haptics, backExit }) => ({ order, hidden, pages, hold, haptics, backExit }),
      // Saved before backExit existed, or holding a bad value: the default.
      merge: (saved, current) => {
        const s = (saved ?? {}) as Partial<NavPrefs>;
        return { ...current, ...s, backExit: BACK_EXITS.includes(s.backExit as BackExit) ? (s.backExit as BackExit) : current.backExit };
      },
    },
  ),
);
