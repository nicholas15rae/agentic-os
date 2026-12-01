/** The Brainstorm page's pure view rules (kept import-free so they test without the voice engines). */

interface Searchable {
  title: string;
  rawText: string;
  organized?: { tags?: string[] };
}

/** Notes matching the search, in the gateway's order (newest first). */
export function filterNotes<T extends Searchable>(items: readonly T[], q: string): T[] {
  const needle = q.trim().toLowerCase();
  return items.filter((n) => !needle || `${n.title} ${n.rawText} ${(n.organized?.tags ?? []).join(" ")}`.toLowerCase().includes(needle));
}

/** The note on screen: the live session's while one runs, else the picked one, else the newest. */
export function activeNoteId(o: { liveId: string | null; selected: string | null; firstId: string | null }): string | null {
  return o.liveId ?? o.selected ?? o.firstId;
}
