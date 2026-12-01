import { useState } from "react";
import { Plus, RotateCcw, Sparkles, Trash2, Undo2 } from "lucide-react";
import { Card, Field, Input } from "@/components/ui";
import { useCollection } from "@/lib/cc-api";
import { LEARNED_CUES_DEFAULTS, STYLE_LIBRARY_DEFAULTS, useSettings } from "@/stores/settings";
import type { CueWidget } from "@/features/cues/types";
import { acceptSuggestion, clearLearning, currentSuggestion, dismissSuggestion, readLog, readStats, resetStats, useLearnedCues } from "@/features/voice/learned-cues-live";
import { actionLabel, cleanEntries, formatSaved, MIN_REPEATS_CEIL, MIN_REPEATS_FLOOR, parseMinRepeats, suggestionLine } from "@/features/voice/learned-cues";
import { popStyleUndo, pushStyleUndo, useStyleUndoDepth } from "@/features/voice/style-undo";
import { REPLY_STYLE_MAX } from "@/features/voice/reply-style";

type Entry = { says: string; means: string };
type Library = { slang: Entry[]; nicknames: Entry[]; replyStyle: string };

/**
 * Settings → Voice & Triggers → Learned cues (section pass). What Tony has learned (a local log of
 * phrase → what followed), the "want that instant?" suggestion, the stats (turns answered by cues
 * and the time saved), and Nic's style library: slang, nicknames and a preferred reply style, with
 * Undo and Reset. Learned cues themselves are listed with the fast cues (tagged "learned").
 */
export function LearnedCuesCard() {
  useLearnedCues();
  const lc = useSettings((s) => s.learnedCues) ?? LEARNED_CUES_DEFAULTS;
  const lib: Library = useSettings((s) => s.styleLibrary) ?? STYLE_LIBRARY_DEFAULTS;
  const { items } = useCollection<CueWidget>("cues");
  // The Undo stack lives outside the card (style-undo.ts): it survives switching Settings tabs.
  const undoDepth = useStyleUndoDepth();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setLc = (p: Partial<typeof lc>) => useSettings.getState().set({ learnedCues: { ...lc, ...p } });
  const setLib = (next: Library) => {
    pushStyleUndo(lib);
    useSettings.getState().set({ styleLibrary: { slang: cleanEntries(next.slang), nicknames: cleanEntries(next.nicknames), replyStyle: next.replyStyle.slice(0, REPLY_STYLE_MAX) } });
  };
  const doUndo = () => {
    const prev = popStyleUndo();
    if (prev) useSettings.getState().set({ styleLibrary: prev });
  };
  const doReset = () => {
    const empty = !lib.slang.length && !lib.nicknames.length && !lib.replyStyle.trim();
    if (empty || !confirm("Reset the style library? This clears your slang, nicknames and reply style (Undo can bring them back).")) return;
    setLib({ ...STYLE_LIBRARY_DEFAULTS, slang: [], nicknames: [] });
  };

  const learnedCount = items.filter((c) => c.fast?.learned).length;
  const stats = readStats();
  const log = readLog();
  const sug = currentSuggestion();
  const cueTurns = stats.builtin + stats.user + stats.learned;

  const accept = async () => {
    if (!sug) return;
    setBusy(true);
    const r = await acceptSuggestion(sug);
    setBusy(false);
    setMsg(r.text);
  };

  return (
    <Card
      title="Learned cues & style library"
      hint="Tony notices phrases you keep saying before the same thing (opening a section, picking a mode) and offers to make them instant. Logged on this device only: the phrase and what followed, never a reply, a message or anything secret-looking."
    >
      <section aria-label="Learned cues" className="space-y-2">
        <div className="flex flex-wrap items-center gap-3 text-xs text-ink-2">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" className="accent-teal" checked={lc.learn} onChange={(e) => setLc({ learn: e.target.checked })} aria-label="Learn my phrases" /> Learn my phrases
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" className="accent-teal" checked={lc.suggest} onChange={(e) => setLc({ suggest: e.target.checked })} aria-label="Suggest instant cues" /> Suggest making them instant
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" className="accent-teal" checked={lc.fuzzy} onChange={(e) => setLc({ fuzzy: e.target.checked })} aria-label="Match variations" /> Match close variations
          </label>
          <MinRepeats value={lc.minRepeats} onSave={(minRepeats) => setLc({ minRepeats })} />
          <button onClick={() => useSettings.getState().set({ learnedCues: { ...LEARNED_CUES_DEFAULTS } })} className="pill-glass ml-auto !h-7 text-xs" aria-label="Reset learned cue switches">
            <RotateCcw size={11} /> Reset
          </button>
        </div>
        {sug ? (
          <div className="flex flex-wrap items-center gap-2 r-10 border border-teal/30 px-3 py-2 text-sm text-ink">
            <Sparkles size={13} className="text-teal" />
            <span>{suggestionLine(sug)}</span>
            <span className="text-xs text-ink-3">({sug.count}× → {actionLabel(sug.action)})</span>
            <button disabled={busy} onClick={() => void accept()} className="pill-primary ml-auto !h-7 text-xs disabled:opacity-50">
              Make it instant
            </button>
            <button onClick={() => dismissSuggestion(sug.phrase)} className="pill-glass !h-7 text-xs">
              No thanks
            </button>
          </div>
        ) : (
          <p className="text-xs text-ink-3">No suggestion yet — a phrase needs {lc.minRepeats} repeats, on two different days, before Tony offers.</p>
        )}
        {msg && <p className="text-xs text-ink-2" aria-live="polite">{msg}</p>}
        <div className="flex flex-wrap items-center gap-3 text-xs text-ink-3">
          <span>{log.length} pattern{log.length === 1 ? "" : "s"} logged</span>
          <span>{learnedCount} learned cue{learnedCount === 1 ? "" : "s"} (listed with your fast cues)</span>
          <button onClick={() => confirm("Forget the learned patterns and the suggestions you said no to? Your saved cues stay.") && clearLearning()} className="pill-glass !h-7 text-xs">
            Forget patterns
          </button>
        </div>
      </section>

      <section aria-label="Cue stats" className="mt-4 r-10 border border-white/[0.06] px-3 py-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span className="text-ink">
            <b>{cueTurns}</b> turn{cueTurns === 1 ? "" : "s"} answered by cues
          </span>
          <span className="text-xs text-ink-3">
            built-in {stats.builtin} · mine {stats.user} · learned {stats.learned}
          </span>
          <span className="text-ink">
            ~<b>{formatSaved(stats.savedMs)}</b> saved
          </span>
          <button onClick={() => confirm("Reset the cue stats?") && resetStats()} className="pill-glass ml-auto !h-7 text-xs">
            <RotateCcw size={11} /> Reset stats
          </button>
        </div>
        <p className="mt-1 fs-11 text-ink-3">
          Time saved is an estimate: a model turn's first word {stats.modelSamples ? `averages ${formatSaved(stats.modelAvgMs)} here (${stats.modelSamples} turns)` : `is taken as ${formatSaved(stats.modelAvgMs)} until one is measured`}, minus the cue's own time.
        </p>
      </section>

      <section aria-label="Style library" className="mt-4 space-y-3">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-ink">Style library</span>
          <button onClick={doUndo} disabled={!undoDepth} className="pill-glass ml-auto !h-7 text-xs disabled:opacity-40" aria-label="Undo style library change">
            <Undo2 size={11} /> Undo
          </button>
          <button onClick={doReset} className="pill-glass !h-7 text-xs" aria-label="Reset style library">
            <RotateCcw size={11} /> Reset
          </button>
        </div>
        <EntryList
          title="Slang"
          hint="What you say → the plain words. Cues and built-ins match after the swap."
          says="the sky"
          means="the weather"
          entries={lib.slang}
          onChange={(slang) => setLib({ ...lib, slang })}
        />
        <EntryList title="Nicknames" hint="Names you use for people and things → who or what they are." says="ma" means="mom" entries={lib.nicknames} onChange={(nicknames) => setLib({ ...lib, nicknames })} />
        <ReplyStyle value={lib.replyStyle} onSave={(replyStyle) => setLib({ ...lib, replyStyle })} />
      </section>
    </Card>
  );
}

function EntryList({ title, hint, says, means, entries, onChange }: { title: string; hint: string; says: string; means: string; entries: Entry[]; onChange: (e: Entry[]) => void }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const add = () => {
    if (!a.trim() || !b.trim()) return;
    onChange([...entries.filter((e) => e.says.toLowerCase() !== a.trim().toLowerCase()), { says: a.trim(), means: b.trim() }]);
    setA("");
    setB("");
  };
  return (
    <div aria-label={title}>
      <p className="text-xs text-ink-2">
        {title} <span className="text-ink-3">— {hint}</span>
      </p>
      {entries.length > 0 && (
        <ul className="mt-1 space-y-1">
          {entries.map((e) => (
            <li key={e.says} className="flex items-center gap-2 r-10 border border-white/[0.06] px-3 py-1 text-sm">
              <span className="font-mono fs-12 text-ink">“{e.says}”</span>
              <span className="text-xs text-ink-3">→ {e.means}</span>
              <button onClick={() => onChange(entries.filter((x) => x.says !== e.says))} aria-label={`Remove ${e.says}`} className="pill-glass ml-auto !h-6 !w-6 !p-0">
                <Trash2 size={10} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-1 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <Input value={a} maxLength={60} onChange={(e) => setA(e.target.value)} placeholder={says} aria-label={`${title}: you say`} />
        <Input value={b} maxLength={80} onChange={(e) => setB(e.target.value)} placeholder={means} aria-label={`${title}: it means`} onKeyDown={(e) => e.key === "Enter" && add()} />
        <button onClick={add} disabled={!a.trim() || !b.trim()} className="pill-glass !h-8 text-xs disabled:opacity-40">
          <Plus size={12} /> Add
        </button>
      </div>
    </div>
  );
}

/** "After N times": a draft while typing (it can be cleared), clamped on blur or Enter. */
function MinRepeats({ value, onSave }: { value: number; onSave: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setV(String(value));
  }
  const commit = () => {
    const n = parseMinRepeats(v);
    if (n === null) setV(String(value));
    else {
      setV(String(n));
      if (n !== value) onSave(n);
    }
  };
  return (
    <label className="flex items-center gap-1.5">
      After
      <input
        type="number"
        min={MIN_REPEATS_FLOOR}
        max={MIN_REPEATS_CEIL}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        aria-label="Times before a suggestion"
        className="w-12 r-10 border border-white/10 bg-transparent px-1.5 py-0.5 text-ink"
      />
      times
    </label>
  );
}

function ReplyStyle({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setV(value);
  }
  return (
    <Field label="Preferred reply style (added to Tony's prompt for gateway / phone turns)">
      <div className="flex gap-2">
        <Input value={v} maxLength={REPLY_STYLE_MAX} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} placeholder="short and blunt, one line, no small talk" aria-label="Preferred reply style" />
      </div>
    </Field>
  );
}
