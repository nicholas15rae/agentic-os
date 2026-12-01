import { create } from "zustand";
import { useMemo } from "react";
import { useCollection } from "@/lib/cc-api";
import { useBrainstorm, type BrainstormNote } from "@/features/brainstorm/capture";
import { useTalk } from "@/features/brainstorm/talk";
import type { IntakeNote } from "@/features/buildhub/compile";
import { activeNoteId, filterNotes } from "./view-logic";

/**
 * The Brainstorm page's shared view state (its panels are separate on the shared layout, so the
 * selection, search and multi-select can't be local state).
 */
export const useBrainstormView = create<{
  selected: string | null;
  q: string;
  selecting: boolean;
  picked: Set<string>;
  intake: IntakeNote[] | null;
  setSelected: (id: string | null) => void;
  setQ: (q: string) => void;
  setSelecting: (on: boolean) => void;
  togglePick: (id: string) => void;
  setIntake: (n: IntakeNote[] | null) => void;
}>((set) => ({
  selected: null,
  q: "",
  selecting: false,
  picked: new Set(),
  intake: null,
  setSelected: (selected) => set({ selected }),
  setQ: (q) => set({ q }),
  setSelecting: (selecting) => set({ selecting, picked: new Set() }),
  togglePick: (id) =>
    set((s) => {
      const picked = new Set(s.picked);
      if (picked.has(id)) picked.delete(id);
      else picked.add(id);
      return { picked };
    }),
  setIntake: (intake) => set({ intake }),
}));

export function useBrainstormNotes() {
  const col = useCollection<BrainstormNote>("notes");
  const q = useBrainstormView((s) => s.q);
  const selected = useBrainstormView((s) => s.selected);
  const listenId = useBrainstorm((s) => (s.listening ? s.noteId : null));
  const talkId = useTalk((s) => (s.active ? s.noteId : null));
  const notes = useMemo(() => filterNotes(col.items, q), [col.items, q]);
  const activeId = activeNoteId({ liveId: talkId ?? listenId, selected, firstId: notes[0]?.id ?? null });
  const note = col.items.find((n) => n.id === activeId) ?? null;
  return { ...col, notes, activeId, note };
}
