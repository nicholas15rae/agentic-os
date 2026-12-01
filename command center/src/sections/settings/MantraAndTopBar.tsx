import { useEffect, useState } from "react";
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { Card } from "@/components/ui";
import { useSettings } from "@/stores/settings";
import { useModes } from "@/features/modes/modes-store";
import { DEFAULT_MANTRA_SETS, DEFAULT_MODE_MANTRAS, ROTATE_MAX_SEC, ROTATE_MIN_SEC, formatMantraLine, parseMantraLine, rotateSeconds, type MantraFollow, type MantraLines } from "@/widgets/mantra/mantra-lines";
import { TOP_BAR_CHIP_DEFAULTS, TOP_BAR_CHIP_IDS, TOP_BAR_CHIP_LABELS } from "@/shell/top-bar-chips";

const FOLLOW: Record<MantraFollow, string> = { fixed: "Fixed", rotate: "Rotate", mode: "Follow Tony's mode" };

/**
 * Section 23.5: the mantra stays fixed, rotates through your own sets, or follows Tony's mode, and
 * the top bar's status line can name the mode. Every set is "line 1 / line 2 / line 3".
 */
export function MantraModeCard() {
  const m = useSettings((s) => s.mantra);
  const set = useSettings((s) => s.set);
  const modes = useModes((s) => s.modes);
  const patch = (p: Partial<typeof m>) => set({ mantra: { ...m, ...p } });
  const changed =
    m.follow !== "fixed" || m.statusFollowsMode || m.rotateSec !== 60 || JSON.stringify(m.sets) !== JSON.stringify(DEFAULT_MANTRA_SETS) || JSON.stringify(m.byMode) !== JSON.stringify(DEFAULT_MODE_MANTRAS);
  return (
    <Card
      title="Mantra and status line"
      hint="The mantra can stay as written above, rotate through more sets, or show each of Tony's modes its own lines. Write a set as three lines split by “/”."
      action={
        <button
          className="pill-glass !h-8 !px-3 fs-12"
          disabled={!changed}
          onClick={() => patch({ follow: "fixed", rotateSec: 60, statusFollowsMode: false, sets: DEFAULT_MANTRA_SETS.map((l) => [...l] as MantraLines), byMode: { ...DEFAULT_MODE_MANTRAS } })}
          title="Fixed mantra, default sets and mode lines, status line without the mode"
        >
          <RotateCcw size={12} /> Reset to default
        </button>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="label-caps text-ink-3">Mantra</span>
        <div role="group" aria-label="How the mantra changes" className="flex flex-wrap gap-1.5">
          {(Object.keys(FOLLOW) as MantraFollow[]).map((f) => (
            <button
              key={f}
              className={`rounded-full border px-2.5 py-1 fs-11 ${m.follow === f ? "border-teal/60 bg-teal/15 text-teal" : "border-white/10 text-ink-2 hover:text-ink"}`}
              aria-pressed={m.follow === f}
              onClick={() => patch({ follow: f })}
            >
              {FOLLOW[f]}
            </button>
          ))}
        </div>
      </div>

      {m.follow === "rotate" && (
        <div className="mt-3 space-y-2">
          <label className="flex items-center gap-2 fs-12 text-ink-2">
            Change every
            <SecondsInput value={m.rotateSec} onCommit={(rotateSec) => patch({ rotateSec })} />
            seconds
          </label>
          <p className="fs-11 text-ink-3">First the three lines above, then:</p>
          {m.sets.map((l, i) => (
            <div key={i} className="flex items-center gap-2">
              <LinesInput value={l} label={`Mantra set ${i + 2}`} onCommit={(v) => patch({ sets: m.sets.map((x, j) => (j === i ? v : x)) })} />
              <button className="grid size-7 shrink-0 place-items-center text-ink-3 hover:text-alert" aria-label={`Remove mantra set ${i + 2}`} onClick={() => patch({ sets: m.sets.filter((_, j) => j !== i) })}>
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {m.sets.length < 12 && (
            <button className="pill-glass !h-8 !px-3 fs-12" onClick={() => patch({ sets: [...m.sets, ["NEW", "MANTRA", "SET"]] })}>
              <Plus size={12} /> Add a set
            </button>
          )}
        </div>
      )}

      {m.follow === "mode" && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] sm:items-center">
          {modes.map((mode) => (
            <ModeRow key={mode.id} id={mode.id} name={mode.name} value={m.byMode[mode.id] ?? null} fallback={m.lines} onCommit={(v) => patch({ byMode: { ...m.byMode, [mode.id]: v } })} />
          ))}
        </div>
      )}

      <label className="mt-4 flex items-center gap-3 fs-13 text-ink-2">
        <input type="checkbox" className="accent-teal" checked={m.statusFollowsMode} onChange={(e) => patch({ statusFollowsMode: e.target.checked })} />
        Status line names Tony's mode (“TONY ACTIVE · BUILDER”)
      </label>
    </Card>
  );
}

function ModeRow({ id, name, value, fallback, onCommit }: { id: string; name: string; value: MantraLines | null; fallback: MantraLines; onCommit: (v: MantraLines) => void }) {
  return (
    <>
      <span className="truncate fs-12 text-ink-2" title={id}>
        {name}
      </span>
      <LinesInput value={value ?? fallback} label={`Mantra for ${name}`} onCommit={onCommit} />
    </>
  );
}

/**
 * Seconds per set: typed freely, clamped and saved on blur / Enter (clamping each keystroke turned
 * "3" on the way to "30" into 10). An empty or non-number draft goes back to the saved value.
 */
function SecondsInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = draft.trim() === "" ? Number.NaN : Number(draft);
    if (!Number.isFinite(n)) return setDraft(String(value));
    const v = rotateSeconds(n);
    setDraft(String(v));
    if (v !== value) onCommit(v);
  };
  return (
    <input
      type="number"
      min={ROTATE_MIN_SEC}
      max={ROTATE_MAX_SEC}
      className="field !h-8 !w-24 !py-0 fs-12"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      aria-label="Seconds per mantra set"
    />
  );
}

/** One set as "A / B / C": edited as text, saved on blur / Enter when it is three parts. */
function LinesInput({ value, label, onCommit }: { value: MantraLines; label: string; onCommit: (v: MantraLines) => void }) {
  const shown = formatMantraLine(value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const bad = parseMantraLine(draft) === null;
  const commit = () => {
    const v = parseMantraLine(draft);
    if (v) onCommit(v);
    else setDraft(shown);
  };
  return (
    <input
      className={`field !h-8 min-w-0 flex-1 !py-0 font-mono fs-12 ${bad ? "!border-amber/60" : ""}`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      aria-label={label}
      aria-invalid={bad}
      title={bad ? "Three lines split by “/”, e.g. BUILD / TEST / SHIP" : undefined}
    />
  );
}

/**
 * Section 23.6: which status chips the top bar shows. The kill switch and Lock now are safety /
 * security controls and always show (AGENTS.md); a hidden shield comes back during a lockdown.
 */
export function TopBarChipsCard() {
  const chips = useSettings((s) => s.topBarChips);
  const set = useSettings((s) => s.set);
  const allOn = TOP_BAR_CHIP_IDS.every((c) => chips[c] !== false);
  return (
    <Card
      title="Top bar"
      hint="Choose which status chips show in the top bar (wide windows). The kill switch and Lock now always show."
      action={
        <button className="pill-glass !h-8 !px-3 fs-12" disabled={allOn} onClick={() => set({ topBarChips: { ...TOP_BAR_CHIP_DEFAULTS } })}>
          <RotateCcw size={12} /> Reset to default
        </button>
      }
    >
      <div className="grid gap-2 sm:grid-cols-2">
        {TOP_BAR_CHIP_IDS.map((c) => (
          <label key={c} className="flex items-center gap-3 fs-13 text-ink-2" title={TOP_BAR_CHIP_LABELS[c].hint}>
            <input type="checkbox" className="accent-teal" checked={chips[c] !== false} onChange={(e) => set({ topBarChips: { ...chips, [c]: e.target.checked } })} />
            <span className="text-ink">{TOP_BAR_CHIP_LABELS[c].label}</span>
            <span className="truncate fs-11 text-ink-3">{TOP_BAR_CHIP_LABELS[c].hint}</span>
          </label>
        ))}
        <label className="flex items-center gap-3 fs-13 text-ink-3" title="Safety control: always shown">
          <input type="checkbox" checked disabled /> Kill switch and Lock now (always shown)
        </label>
      </div>
    </Card>
  );
}
