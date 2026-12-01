/**
 * The style library's Undo stack (Settings → Learned cues). It lives outside the card so it
 * survives the card unmounting (switching Settings tabs, leaving Settings), and is mirrored to
 * sessionStorage (try/catch: blocked storage just means a module-only stack) so a reload in the
 * same session keeps it too. Capped by `pushUndo`.
 */
import { useSyncExternalStore } from "react";
import { pushUndo } from "./learned-cues";

export type StyleEntry = { says: string; means: string };
export type StyleSnapshot = { slang: StyleEntry[]; nicknames: StyleEntry[]; replyStyle: string };

const KEY = "cc.styleLibrary.undo";

const isEntry = (e: unknown): e is StyleEntry => !!e && typeof (e as StyleEntry).says === "string" && typeof (e as StyleEntry).means === "string";
const isSnap = (s: unknown): s is StyleSnapshot => {
  const x = s as StyleSnapshot;
  return !!x && Array.isArray(x.slang) && x.slang.every(isEntry) && Array.isArray(x.nicknames) && x.nicknames.every(isEntry) && typeof x.replyStyle === "string";
};

function load(): StyleSnapshot[] {
  try {
    const raw = globalThis.sessionStorage?.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter(isSnap) : [];
  } catch {
    return [];
  }
}

let stack: StyleSnapshot[] | null = null;
const listeners = new Set<() => void>();
const current = () => (stack ??= load());
function save(next: StyleSnapshot[]) {
  stack = next;
  try {
    globalThis.sessionStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: the module stack still works */
  }
  for (const l of listeners) l();
}

/** Remember `snap` (the library before a change). */
export const pushStyleUndo = (snap: StyleSnapshot): void => save(pushUndo(current(), snap));

/** Take the newest snapshot off the stack, or null when there is nothing to undo. */
export function popStyleUndo(): StyleSnapshot | null {
  const s = current();
  const prev = s.at(-1) ?? null;
  if (prev) save(s.slice(0, -1));
  return prev;
}

/** How many steps can be undone (re-renders on change). */
export function useStyleUndoDepth(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current().length,
    () => current().length,
  );
}

/** Tests: forget the stack (module and session). */
export function clearStyleUndo(): void {
  save([]);
}
