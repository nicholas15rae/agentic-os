import { ArrowDown, ArrowUp, Loader2, Plus, Send, Trash2 } from "lucide-react";
import type { Aspect, Framing } from "./contract";
import { BRIEF_FORMATS, FORMAT_DEFAULTS, FORMAT_LABEL, MAX_BRIEF_SHOTS, type BriefFormat, type BriefPlan, type BriefShot } from "./brief-contract";
import { ASPECTS, FRAMINGS } from "./manifest";

export const FRAMING_LABEL: Record<Framing, string> = { wide: "Wide", medium: "Medium", mcu: "Medium close-up", closeup: "Close-up", insert: "Insert", overhead: "Overhead", pov: "POV" };

// ── Pure edits (tested) ──────────────────────────────────────────────────────

/** A new format takes its default aspect and captions (Nic can change them after). */
export const withFormat = (b: BriefPlan, format: BriefFormat): BriefPlan => ({ ...b, format, aspect: FORMAT_DEFAULTS[format].aspect, captions: FORMAT_DEFAULTS[format].captions });
export const withShot = (b: BriefPlan, i: number, patch: Partial<BriefShot>): BriefPlan => ({ ...b, shots: b.shots.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
export const addShotRow = (b: BriefPlan): BriefPlan => (b.shots.length >= MAX_BRIEF_SHOTS ? b : { ...b, shots: [...b.shots, { label: `Shot ${b.shots.length + 1}`, framing: null, action: "", targetSec: null }] });
export const removeShotRow = (b: BriefPlan, i: number): BriefPlan => ({ ...b, shots: b.shots.filter((_, j) => j !== i) });
export function moveShotRow(b: BriefPlan, from: number, to: number): BriefPlan {
  if (to < 0 || to >= b.shots.length || from === to) return b;
  const shots = [...b.shots];
  const [s] = shots.splice(from, 1);
  shots.splice(to, 0, s);
  return { ...b, shots };
}
/** Why Send is off (pure): null when the brief can go. */
export function briefProblem(b: BriefPlan): string | null {
  if (!b.title.trim()) return "Give it a title.";
  if (!b.shots.length) return "Add at least one shot.";
  if (b.shots.some((s) => !s.label.trim())) return "Every shot needs a name.";
  return null;
}
const secs = (v: string): number | null => {
  const n = Number(v);
  return v.trim() && Number.isFinite(n) && n > 0 ? Math.min(600, Math.round(n * 10) / 10) : null;
};

/** The one-screen brief: format and aspect, length, tone, the shot list (add, remove, reorder),
 * captions and music / style notes, then "Send to Director". Props only. */
export function BriefEditor({ brief, onChange, onSend, busy = false, error = null }: { brief: BriefPlan; onChange: (b: BriefPlan) => void; onSend: () => void; busy?: boolean; error?: string | null }) {
  const problem = briefProblem(brief);
  const set = (p: Partial<BriefPlan>) => onChange({ ...brief, ...p });
  return (
    <form
      aria-label="Brief"
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem && !busy) onSend();
      }}
    >
      <label className="block">
        <span className="label-caps text-ink-3">Title</span>
        <input value={brief.title} onChange={(e) => set({ title: e.target.value })} className="field mt-1 !h-9 !py-0 fs-13" aria-label="Brief title" maxLength={80} />
      </label>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="col-span-2 block sm:col-span-1">
          <span className="label-caps text-ink-3">Format</span>
          <select value={brief.format} onChange={(e) => onChange(withFormat(brief, e.target.value as BriefFormat))} className="field mt-1 !h-9 !py-0 fs-13" aria-label="Format">
            {BRIEF_FORMATS.map((f) => (
              <option key={f} value={f}>
                {FORMAT_LABEL[f]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label-caps text-ink-3">Aspect</span>
          <select value={brief.aspect} onChange={(e) => set({ aspect: e.target.value as Aspect })} className="field mt-1 !h-9 !py-0 fs-13" aria-label="Aspect ratio">
            {ASPECTS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label-caps text-ink-3">Length (s)</span>
          <input type="number" min={5} max={600} value={brief.lengthSec} onChange={(e) => set({ lengthSec: secs(e.target.value) ?? brief.lengthSec })} className="field mt-1 !h-9 !py-0 fs-13" aria-label="Length in seconds" />
        </label>
        <label className="col-span-2 block sm:col-span-1">
          <span className="label-caps text-ink-3">Tone</span>
          <input value={brief.tone} onChange={(e) => set({ tone: e.target.value })} className="field mt-1 !h-9 !py-0 fs-13" aria-label="Tone" maxLength={120} />
        </label>
      </div>

      <fieldset>
        <legend className="label-caps text-ink-3">Shot list</legend>
        <ol className="mt-1 space-y-2" aria-label="Shots">
          {brief.shots.map((s, i) => (
            <li key={i} className="r-12 border border-white/[0.08] bg-white/[0.02] p-2">
              <div className="flex items-center gap-1.5">
                <span className="w-5 shrink-0 text-center fs-12 text-ink-3">{i + 1}</span>
                <input value={s.label} onChange={(e) => onChange(withShot(brief, i, { label: e.target.value }))} className="field !h-8 min-w-0 flex-1 !py-0 fs-13" aria-label={`Shot ${i + 1} name`} maxLength={80} />
                <button type="button" onClick={() => onChange(moveShotRow(brief, i, i - 1))} disabled={i === 0} aria-label={`Move shot ${i + 1} up`} className="pill-glass !h-8 !w-8 shrink-0 !p-0 disabled:opacity-40">
                  <ArrowUp size={13} />
                </button>
                <button type="button" onClick={() => onChange(moveShotRow(brief, i, i + 1))} disabled={i === brief.shots.length - 1} aria-label={`Move shot ${i + 1} down`} className="pill-glass !h-8 !w-8 shrink-0 !p-0 disabled:opacity-40">
                  <ArrowDown size={13} />
                </button>
                <button type="button" onClick={() => onChange(removeShotRow(brief, i))} aria-label={`Remove shot ${i + 1}`} className="pill-glass !h-8 !w-8 shrink-0 !p-0">
                  <Trash2 size={13} />
                </button>
              </div>
              <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_5rem] gap-1.5 pl-6 sm:grid-cols-[10rem_minmax(0,1fr)_5rem]">
                <select value={s.framing ?? ""} onChange={(e) => onChange(withShot(brief, i, { framing: (e.target.value || null) as Framing | null }))} className="field !h-8 !py-0 fs-12" aria-label={`Shot ${i + 1} framing`}>
                  <option value="">Any framing</option>
                  {FRAMINGS.map((f) => (
                    <option key={f} value={f}>
                      {FRAMING_LABEL[f]}
                    </option>
                  ))}
                </select>
                <input value={s.action} onChange={(e) => onChange(withShot(brief, i, { action: e.target.value }))} placeholder="What happens" className="field col-span-2 row-start-2 !h-8 !py-0 fs-12 sm:col-span-1 sm:row-start-auto" aria-label={`Shot ${i + 1} action`} maxLength={500} />
                <input type="number" min={0.5} step={0.5} value={s.targetSec ?? ""} onChange={(e) => onChange(withShot(brief, i, { targetSec: secs(e.target.value) }))} placeholder="sec" className="field !h-8 !py-0 fs-12" aria-label={`Shot ${i + 1} seconds`} />
              </div>
            </li>
          ))}
        </ol>
        <button type="button" onClick={() => onChange(addShotRow(brief))} disabled={brief.shots.length >= MAX_BRIEF_SHOTS} className="pill-glass mt-2 !h-8 !px-3 text-xs disabled:opacity-40">
          <Plus size={12} /> Add shot
        </button>
      </fieldset>

      <label className="flex items-center gap-2 fs-13 text-ink">
        <input type="checkbox" checked={brief.captions} onChange={(e) => set({ captions: e.target.checked })} aria-label="Captions" />
        Captions
      </label>
      <label className="block">
        <span className="label-caps text-ink-3">Music / style notes</span>
        <input value={brief.notes} onChange={(e) => set({ notes: e.target.value })} className="field mt-1 !h-9 !py-0 fs-13" aria-label="Music or style notes" maxLength={300} />
      </label>

      {error && (
        <p role="alert" className="fs-12 leading-snug text-alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!!problem || busy} aria-busy={busy} className="pill-primary !h-9 !px-4 text-xs disabled:opacity-50">
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} {busy ? "Sending…" : "Send to Director"}
        </button>
        {problem && <span className="fs-11 text-ink-3">{problem}</span>}
      </div>
    </form>
  );
}
