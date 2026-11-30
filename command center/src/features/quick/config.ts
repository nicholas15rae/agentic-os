import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * Lock-screen quick launch settings (Settings → Appearance → Lock-screen quick launch). Two
 * gestures, each set on its own: "single" is the "Tony quick 1" launcher entry, "double" is
 * "Tony quick 2" (the phone's side key and Good Lock back-tap each open one of them). The native
 * picker shows `picker`, in that order. Saved per device and copied to the Android side
 * (QuickLaunch.kt reads it before the webview starts).
 */
export type QuickAction = "tony" | "vision" | "translate" | "picker" | "off";
export type PickerOption = "tony" | "vision" | "translate";

export const ACTIONS: { id: QuickAction; label: string }[] = [
  { id: "tony", label: "Tony voice" },
  { id: "vision", label: "Tony Vision" },
  { id: "translate", label: "Language Hub live translate" },
  { id: "picker", label: "Three-option picker" },
  { id: "off", label: "Off" },
];
export const PICKABLE: { id: PickerOption; label: string }[] = [
  { id: "tony", label: "Talk to Tony" },
  { id: "vision", label: "Tony Vision" },
  { id: "translate", label: "Live translate" },
];

export interface QuickConfig {
  single: QuickAction;
  double: QuickAction;
  /** Shown options in order (a subset of PICKABLE, at least one). */
  picker: PickerOption[];
}

export const DEFAULT_QUICK: QuickConfig = { single: "tony", double: "picker", picker: ["tony", "vision", "translate"] };

const isAction = (a: unknown): a is QuickAction => ACTIONS.some((x) => x.id === a);
const isPick = (a: unknown): a is PickerOption => PICKABLE.some((x) => x.id === a);

/** A config Rust accepts (`quick_launch::clean_config`): unknowns fall back to the defaults. Pure. */
export function cleanQuick(c: Partial<QuickConfig> | null | undefined): QuickConfig {
  const picker = [...new Set((Array.isArray(c?.picker) ? c.picker : []).filter(isPick))];
  return {
    single: isAction(c?.single) ? c.single : DEFAULT_QUICK.single,
    double: isAction(c?.double) ? c.double : DEFAULT_QUICK.double,
    picker: picker.length ? picker : [...DEFAULT_QUICK.picker],
  };
}

/** Move a picker option one place (-1 up, +1 down) in the full order, hidden ones kept at the end. Pure. */
export function movePick(picker: PickerOption[], id: PickerOption, dir: -1 | 1): PickerOption[] {
  const out = [...picker];
  const i = out.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= out.length) return out;
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Show or hide one picker option (the last shown one stays). Pure. */
export function togglePick(picker: PickerOption[], id: PickerOption): PickerOption[] {
  if (picker.includes(id)) return picker.length > 1 ? picker.filter((p) => p !== id) : picker;
  return [...picker, id];
}

interface QuickStore extends QuickConfig {
  setSingle: (a: QuickAction) => void;
  setDouble: (a: QuickAction) => void;
  move: (id: PickerOption, dir: -1 | 1) => void;
  toggle: (id: PickerOption) => void;
  reset: () => void;
}

export const useQuickConfig = create<QuickStore>()(
  persist(
    (set) => ({
      ...DEFAULT_QUICK,
      setSingle: (single) => set({ single }),
      setDouble: (double) => set({ double }),
      move: (id, dir) => set((s) => ({ picker: movePick(s.picker, id, dir) })),
      toggle: (id) => set((s) => ({ picker: togglePick(s.picker, id) })),
      reset: () => set({ ...DEFAULT_QUICK, picker: [...DEFAULT_QUICK.picker] }),
    }),
    {
      name: "cc.quick-launch",
      partialize: ({ single, double, picker }) => ({ single, double, picker }),
      merge: (saved, cur) => ({ ...cur, ...cleanQuick(saved as Partial<QuickConfig>) }),
    },
  ),
);

/** The theme's accent as #rrggbb for the native picker (from `--cc-accent2-rgb`), else undefined. */
export function accentHex(): string | undefined {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue("--cc-accent2-rgb").trim();
    const n = raw.split(",").map((v) => Number(v.trim()));
    if (n.length !== 3 || n.some((v) => !Number.isFinite(v) || v < 0 || v > 255)) return undefined;
    return "#" + n.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}
