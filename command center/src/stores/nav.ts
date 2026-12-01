import { create } from "zustand";
import type { LucideIcon } from "lucide-react";
import { Briefcase, CandlestickChart, Clapperboard, Cpu, FlaskConical, Gauge, Image, Languages, Lightbulb, MessagesSquare, Phone, Receipt, Search, Settings2 } from "lucide-react";

/** "app" is a mounted MY APPS page (`#/app/<id>`), not one of the fixed SECTIONS. */
export type Section = "command" | "agents" | "playplace" | "director" | "comms" | "brainstorm" | "finance" | "operations" | "trading" | "language" | "vault" | "wallpapers" | "memorymap" | "settings" | "app";
export type FixedSection = Exclude<Section, "app">;

export const SECTIONS: { id: FixedSection; label: string; icon: LucideIcon; mobile: boolean }[] = [
  { id: "command", label: "Command", icon: Gauge, mobile: true },
  { id: "agents", label: "Agents", icon: MessagesSquare, mobile: true },
  { id: "playplace", label: "Play Place", icon: FlaskConical, mobile: false },
  { id: "director", label: "Director Suite", icon: Clapperboard, mobile: false },
  { id: "comms", label: "Comms", icon: Phone, mobile: true },
  { id: "brainstorm", label: "Brainstorm", icon: Lightbulb, mobile: true },
  { id: "finance", label: "Finance", icon: Receipt, mobile: true },
  { id: "operations", label: "Operations", icon: Briefcase, mobile: false },
  { id: "trading", label: "Trading", icon: CandlestickChart, mobile: false },
  { id: "language", label: "Language Hub", icon: Languages, mobile: false },
  { id: "vault", label: "Vault", icon: Search, mobile: false },
  { id: "wallpapers", label: "Wallpapers", icon: Image, mobile: false },
  { id: "memorymap", label: "System Map", icon: Cpu, mobile: false },
  { id: "settings", label: "Settings", icon: Settings2, mobile: false },
];

/** Section (and mounted app id) from a hash like `#/playplace` or `#/app/build-b-123`. Pure. */
export function parseHash(hash: string): { section: Section; appId: string | null } {
  const [head, ...rest] = hash.replace(/^#\/?/, "").split("/");
  if (head === "app" && rest[0]) return { section: "app", appId: decodeURIComponent(rest.join("/")) };
  return { section: SECTIONS.some((s) => s.id === head) ? (head as FixedSection) : "command", appId: null };
}

/** One place in the app: a section, or a mounted app. */
export interface NavEntry {
  section: Section;
  appId: string | null;
}

/** The back stack keeps this many places (oldest dropped first). */
export const BACK_STACK_MAX = 20;

const sameEntry = (a: NavEntry, b: NavEntry) => a.section === b.section && (a.section !== "app" || a.appId === b.appId);

/**
 * The stack after leaving `from` for `to`: `from` is pushed (unless it is where we already are or
 * equals the last entry), capped at BACK_STACK_MAX. Pure.
 */
export function pushBack(stack: readonly NavEntry[], from: NavEntry, to: NavEntry, max = BACK_STACK_MAX): NavEntry[] {
  if (sameEntry(from, to)) return [...stack];
  const last = stack.at(-1);
  const next = last && sameEntry(last, from) ? [...stack] : [...stack, { section: from.section, appId: from.section === "app" ? from.appId : null }];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Pop the newest entry that is not `here` (entries equal to `here` are dropped on the way). Pure. */
export function popBack(stack: readonly NavEntry[], here: NavEntry): { to: NavEntry | null; stack: NavEntry[] } {
  const next = [...stack];
  while (next.length) {
    const e = next.pop()!;
    if (!sameEntry(e, here)) return { to: e, stack: next };
  }
  return { to: null, stack: next };
}

const hashOf = (e: NavEntry) => (e.section === "app" && e.appId ? `#/app/${encodeURIComponent(e.appId)}` : `#/${e.section === "app" ? "command" : e.section}`);

interface NavState {
  section: Section;
  /** The mounted app shown when `section` is "app". */
  appId: string | null;
  /** Where Android back goes (UI redesign Phase 1). In memory only; the URL keeps replaceState. */
  stack: NavEntry[];
  go: (s: FixedSection) => void;
  openApp: (id: string) => void;
  /** Go to the previous place. False when the stack is empty (nothing happens). */
  goBack: () => boolean;
}

export const useNav = create<NavState>((set, get) => ({
  ...parseHash(location.hash),
  stack: [],
  go: (section) => {
    const s = get();
    const to: NavEntry = { section, appId: null };
    history.replaceState(null, "", `#/${section}`);
    set({ section, appId: null, stack: pushBack(s.stack, s, to) });
  },
  openApp: (id) => {
    const s = get();
    const to: NavEntry = { section: "app", appId: id };
    history.replaceState(null, "", `#/app/${encodeURIComponent(id)}`);
    set({ section: "app", appId: id, stack: pushBack(s.stack, s, to) });
  },
  goBack: () => {
    const s = get();
    const { to, stack } = popBack(s.stack, s);
    if (!to) {
      if (stack.length !== s.stack.length) set({ stack });
      return false;
    }
    history.replaceState(null, "", hashOf(to));
    set({ section: to.section, appId: to.section === "app" ? to.appId : null, stack });
    return true;
  },
}));

window.addEventListener("hashchange", () => useNav.setState(parseHash(location.hash)));
