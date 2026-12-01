import { create } from "zustand";
import { persist } from "zustand/middleware";
import { SECTIONS, type FixedSection } from "./nav";

/**
 * Which sections show and in what order: one list shared by the side rail, the phone's More sheet
 * and the hold-to-switch list, so they always match. Saved per device. Settings can't be hidden
 * (it's the way back to un-hide the rest).
 *
 * Section 17.1: favourites pinned to the top, named groups (the rail draws a divider between
 * them), drag-and-drop reorder (the up / down buttons stay as the keyboard way) and labels on
 * hover / always / never.
 */
export const NEVER_HIDDEN: FixedSection[] = ["settings"];

export type NavLabels = "hover" | "always" | "never";
export interface NavGroup {
  id: string;
  name: string;
}

export interface NavPrefs {
  /** Saved order (ids not listed keep their default place after the listed ones). */
  order: FixedSection[];
  hidden: FixedSection[];
  /** Favourites, shown first (in the saved order). */
  pinned: FixedSection[];
  /** Named groups, in the order they show (after the pinned and ungrouped sections). */
  groups: NavGroup[];
  /** Section → group id (absent = ungrouped). A pinned section shows with the pinned ones. */
  groupOf: Partial<Record<FixedSection, string>>;
  /** Side rail labels: on hover (tooltip), always (under the icon) or never. */
  labels: NavLabels;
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

export const DEFAULT_NAV_PREFS: NavPrefs = { order: [], hidden: [], pinned: [], groups: [], groupOf: {}, labels: "hover", pages: true, hold: true, haptics: true, backExit: "twice" };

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

type LayoutPrefs = Pick<NavPrefs, "order" | "hidden"> & Partial<Pick<NavPrefs, "pinned" | "groups" | "groupOf">>;

/** One block of the rail: the pinned favourites, the ungrouped sections, or a named group. */
export interface NavBlock {
  /** "pinned", "" (ungrouped) or a group id. */
  id: string;
  /** Group name (null for pinned / ungrouped). */
  name: string | null;
  items: Sec[];
}

export const isHidden = (p: Pick<NavPrefs, "hidden">, id: FixedSection) => !NEVER_HIDDEN.includes(id) && p.hidden.includes(id);

/**
 * The rail's blocks, in order: pinned, ungrouped, then each group. Empty blocks are dropped; a
 * group id that no longer exists counts as ungrouped. `includeHidden` for Settings' list. Pure.
 */
export function navLayout(p: LayoutPrefs, all: readonly Sec[] = SECTIONS, includeHidden = false): NavBlock[] {
  const pinned = p.pinned ?? [];
  const groups = p.groups ?? [];
  const groupOf = p.groupOf ?? {};
  const known = new Set(groups.map((g) => g.id));
  const blocks: NavBlock[] = [
    { id: "pinned", name: null, items: [] },
    { id: "", name: null, items: [] },
    ...groups.map((g) => ({ id: g.id, name: g.name, items: [] as Sec[] })),
  ];
  for (const s of orderAll(p.order, all)) {
    if (!includeHidden && isHidden(p, s.id)) continue;
    const g = groupOf[s.id];
    const blockId = pinned.includes(s.id) ? "pinned" : g && known.has(g) ? g : "";
    blocks.find((b) => b.id === blockId)!.items.push(s);
  }
  return blocks.filter((b) => b.items.length > 0);
}

/** The visible sections, in rail order (pinned, ungrouped, groups). Pure. */
export function orderedSections(p: LayoutPrefs, all: readonly Sec[] = SECTIONS): Sec[] {
  return navLayout(p, all).flatMap((b) => b.items);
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

/** Put `id` just before / after `target` in the full order (a drop). Pure. */
export function moveTo(order: readonly string[], id: FixedSection, target: FixedSection, place: "before" | "after", all: readonly Sec[] = SECTIONS): FixedSection[] {
  const ids = orderAll(order, all).map((s) => s.id);
  if (id === target || !ids.includes(id) || !ids.includes(target)) return ids;
  const rest = ids.filter((x) => x !== id);
  const t = rest.indexOf(target);
  rest.splice(place === "before" ? t : t + 1, 0, id);
  return rest;
}

/** The block (pinned / ungrouped / group) a section is shown in. Pure. */
export function blockOf(p: LayoutPrefs, id: FixedSection): string {
  if ((p.pinned ?? []).includes(id)) return "pinned";
  const g = (p.groupOf ?? {})[id];
  return g && (p.groups ?? []).some((x) => x.id === g) ? g : "";
}

/**
 * Drop `id` onto `target`: it moves next to it and joins the target's block (pinned, ungrouped or
 * that group), so dragging between groups regroups. Pure.
 */
export function dropOn(p: NavPrefs, id: FixedSection, target: FixedSection, place: "before" | "after"): Pick<NavPrefs, "order" | "pinned" | "groupOf"> {
  const order = moveTo(p.order, id, target, place);
  const block = blockOf(p, target);
  const pinned = block === "pinned" ? (p.pinned.includes(id) ? p.pinned : [...p.pinned, id]) : p.pinned.filter((x) => x !== id);
  const groupOf = { ...p.groupOf };
  // Dropped among the pinned ones: it keeps its group for when it's unpinned.
  if (block !== "pinned") {
    if (block) groupOf[id] = block;
    else delete groupOf[id];
  }
  return { order, pinned, groupOf };
}

/** Up / down inside its block (the keyboard way to reorder). null at the block's edge. Pure. */
export function stepInBlock(p: NavPrefs, id: FixedSection, dir: -1 | 1): FixedSection[] | null {
  const block = navLayout(p, SECTIONS, true).find((b) => b.items.some((s) => s.id === id));
  if (!block) return null;
  const i = block.items.findIndex((s) => s.id === id);
  const n = block.items[i + dir];
  return n ? moveTo(p.order, id, n.id, dir < 0 ? "before" : "after") : null;
}

/** A new group id that isn't taken. Pure. */
export function newGroupId(groups: readonly NavGroup[]): string {
  let n = groups.length + 1;
  while (groups.some((g) => g.id === `g${n}`)) n++;
  return `g${n}`;
}

interface NavPrefsStore extends NavPrefs {
  move: (id: FixedSection, dir: -1 | 1) => void;
  /** Drag-and-drop: next to `target`, in the target's block. */
  drop: (id: FixedSection, target: FixedSection, place: "before" | "after") => void;
  toggleHidden: (id: FixedSection) => void;
  togglePinned: (id: FixedSection) => void;
  /** null = ungrouped. */
  setGroup: (id: FixedSection, group: string | null) => void;
  addGroup: (name: string) => string;
  renameGroup: (id: string, name: string) => void;
  /** Its sections become ungrouped (nothing is hidden or lost). */
  removeGroup: (id: string) => void;
  setLabels: (labels: NavLabels) => void;
  setPages: (on: boolean) => void;
  setHold: (on: boolean) => void;
  setHaptics: (on: boolean) => void;
  setBackExit: (v: BackExit) => void;
  reset: () => void;
}

const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, 32);

export const useNavPrefs = create<NavPrefsStore>()(
  persist(
    (set, get) => ({
      ...DEFAULT_NAV_PREFS,
      move: (id, dir) =>
        set((s) => {
          const order = stepInBlock(s, id, dir);
          return order ? { order } : s;
        }),
      drop: (id, target, place) => set((s) => dropOn(s, id, target, place)),
      toggleHidden: (id) =>
        set((s) => (NEVER_HIDDEN.includes(id) ? s : { hidden: s.hidden.includes(id) ? s.hidden.filter((h) => h !== id) : [...s.hidden, id] })),
      togglePinned: (id) => set((s) => ({ pinned: s.pinned.includes(id) ? s.pinned.filter((x) => x !== id) : [...s.pinned, id] })),
      setGroup: (id, group) =>
        set((s) => {
          const groupOf = { ...s.groupOf };
          if (group && s.groups.some((g) => g.id === group)) groupOf[id] = group;
          else delete groupOf[id];
          return { groupOf };
        }),
      addGroup: (name) => {
        const id = newGroupId(get().groups);
        set((s) => ({ groups: [...s.groups, { id, name: cleanName(name) || `Group ${s.groups.length + 1}` }] }));
        return id;
      },
      renameGroup: (id, name) => set((s) => ({ groups: s.groups.map((g) => (g.id === id ? { ...g, name: cleanName(name) || g.name } : g)) })),
      removeGroup: (id) =>
        set((s) => ({
          groups: s.groups.filter((g) => g.id !== id),
          groupOf: Object.fromEntries(Object.entries(s.groupOf).filter(([, g]) => g !== id)) as NavPrefs["groupOf"],
        })),
      setLabels: (labels) => set({ labels }),
      setPages: (pages) => set({ pages }),
      setHold: (hold) => set({ hold }),
      setHaptics: (haptics) => set({ haptics }),
      setBackExit: (backExit) => set(BACK_EXITS.includes(backExit) ? { backExit } : {}),
      reset: () => set({ ...DEFAULT_NAV_PREFS }),
    }),
    {
      name: "cc.nav-prefs",
      partialize: ({ order, hidden, pinned, groups, groupOf, labels, pages, hold, haptics, backExit }) => ({ order, hidden, pinned, groups, groupOf, labels, pages, hold, haptics, backExit }),
      // Saved before backExit existed, or holding a bad value: the default.
      merge: (saved, current) => {
        const s = (saved ?? {}) as Partial<NavPrefs>;
        return { ...current, ...s, backExit: BACK_EXITS.includes(s.backExit as BackExit) ? (s.backExit as BackExit) : current.backExit };
      },
    },
  ),
);
