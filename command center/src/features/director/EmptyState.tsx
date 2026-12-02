import { useState, type ReactNode } from "react";
import { Clapperboard, Film, Images, ListChecks, Loader2, MessagesSquare, Scissors } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Card, Empty } from "@/components/ui";
import { QUICK_STARTS, type QuickStart } from "./manifest";
import { LAUNCHER_PRESETS, type LauncherPresetId } from "./presets";
import { withTimeout } from "./with-timeout";
import { shownText } from "@/lib/plain-words";
import type { DirectorAdapter } from "./adapter";
import { TalkItThrough } from "./TalkItThrough";

export const GREETING = "Hey Nic, what do you want to create today?";

const ICON: Record<QuickStart, LucideIcon> = { edit: Film, series: ListChecks, photo: Images, stitch: Scissors };

type Pick = { kind: "quick"; id: QuickStart } | { kind: "preset"; id: LauncherPresetId };
const same = (a: Pick | null, b: Pick) => !!a && a.kind === b.kind && a.id === b.id;

/** How long Start waits for the project to open before saying so (the phone's calls go to the PC). */
export const START_TIMEOUT_MS = 90_000;
export const START_TIMEOUT_MESSAGE = "Starting the project is taking too long. Check that Gabagoul is running on the PC, then try again.";
/** Start resolved `false`: the project didn't open (a toast may say why). */
export const START_FAILED_MESSAGE = "Couldn't start the project. Try again.";
export const START_NATIVE_MESSAGE = "Couldn't start the project: its files couldn't be made on the PC. Check that Gabagoul is running there, then try again.";

/** The sentence Start shows for a failure (pure): plain words, never a raw native-command error. */
export function startErrorText(e: unknown): string {
  const msg = (e instanceof Error ? e.message : typeof e === "string" ? e : "").trim();
  if (!msg) return START_FAILED_MESSAGE;
  // Tauri / OS errors ("create G:\…: Read-only file system (os error 30)") mean nothing to Nic.
  if (/os error \d+|^create |native command|desktop-only/i.test(msg)) return START_NATIVE_MESSAGE;
  // A whole sentence already (the phone's remote.ts messages) reads as is.
  if (/^[A-Z].*[.!?]$/.test(msg)) return msg;
  return `Couldn't start the project: ${msg}.`;
}

/** Run one Start (a quick start or a preset) with the timeout (pure but for `start`): null when the
 * project opened, else the sentence to show under the form. Never throws. */
export async function runStart(start: () => Promise<unknown>, ms = START_TIMEOUT_MS): Promise<string | null> {
  try {
    const ok = await withTimeout(Promise.resolve().then(start), ms, START_TIMEOUT_MESSAGE);
    return ok === false ? START_FAILED_MESSAGE : null;
  } catch (e) {
    return e instanceof Error && e.message === START_TIMEOUT_MESSAGE ? START_TIMEOUT_MESSAGE : startErrorText(e);
  }
}

/** One start card: click to open the inline title prompt, Start submits. `note` sits under the form;
 * `error` replaces it (role=alert) and turns Start into Retry; `busy` shows "Starting…". */
export function StartCard({ label, hint, icon: Icon, open, busy, title, note, error, onToggle, onTitle, onSubmit }: { label: string; hint: string; icon?: LucideIcon; open: boolean; busy: boolean; title: string; note?: string; error?: string | null; onToggle: () => void; onTitle: (t: string) => void; onSubmit: () => void }) {
  return (
    <div className={`r-16 border p-4 transition-colors ${open ? "border-amber/50 bg-amber/10" : "border-white/[0.08] bg-white/[0.02] hover:border-white/20"}`}>
      <button type="button" onClick={onToggle} className="flex w-full items-start gap-3 text-left" aria-expanded={open}>
        {Icon && <Icon size={18} className="mt-0.5 shrink-0 text-amber-soft" />}
        <span>
          <span className="block fs-14 font-medium text-ink">{label}</span>
          <span className="mt-0.5 block text-xs text-ink-3">{hint}</span>
        </span>
      </button>
      {open && (
        <>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              onSubmit();
            }}
          >
            <input autoFocus value={title} onChange={(e) => onTitle(e.target.value)} placeholder="Give it a title" className="field !h-9 !py-0 fs-13" aria-label={`${label} title`} />
            <button type="submit" disabled={!title.trim() || busy} aria-busy={busy} className="pill-primary !h-9 shrink-0 !px-3 text-xs disabled:opacity-50">
              {busy ? (
                <>
                  <Loader2 size={12} className="animate-spin" /> Starting…
                </>
              ) : error ? (
                "Retry"
              ) : (
                "Start"
              )}
            </button>
          </form>
          {error && (
            <p role="alert" className="mt-2 fs-12 leading-snug text-alert">
              {error}
            </p>
          )}
          {note && !error && <p className="mt-2 fs-11 leading-snug text-ink-3">{note}</p>}
        </>
      )}
    </div>
  );
}

/** No project open: greeting, the four quick starts and the six launcher presets (inline title
 * prompt each), then the projects board (passed in as `board`). A preset's Start also sends its
 * first Director line, shown under the form before the click. Props only. */
/** `dev`: Dev mode shows the exact line sent (with its action id); otherwise it reads in plain words.
 * `talkAdapter` given = the "Talk it through" button shows next to the presets; it is the Director
 * adapter the brief panel talks through (null: none registered, the panel shows the fallback). */
export function EmptyStateView({ onQuickStart, onPreset, board, dev = false, talkAdapter }: { onQuickStart: (q: QuickStart, title: string) => Promise<unknown>; onPreset?: (id: LauncherPresetId, title: string) => Promise<unknown>; board: ReactNode; dev?: boolean; talkAdapter?: DirectorAdapter | null }) {
  const [pick, setPick] = useState<Pick | null>(null);
  const [title, setTitle] = useState("");
  const [talking, setTalking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!pick || !title.trim() || busy) return;
    setBusy(true);
    setError(null);
    const p = pick;
    const name = title.trim();
    const failed = await runStart(() => (p.kind === "quick" ? onQuickStart(p.id, name) : (onPreset?.(p.id, name) ?? Promise.resolve(false))));
    setBusy(false);
    if (failed) {
      setError(failed);
      return;
    }
    setPick(null);
    setTitle("");
  };
  const card = (p: Pick, label: string, hint: string, icon?: LucideIcon, note?: string) => (
    <StartCard
      key={`${p.kind}-${p.id}`}
      label={label}
      hint={hint}
      icon={icon}
      note={note}
      open={same(pick, p)}
      busy={busy && same(pick, p)}
      error={same(pick, p) ? error : null}
      title={title}
      onTitle={setTitle}
      onToggle={() => {
        if (busy) return;
        setError(null);
        setPick(same(pick, p) ? null : p);
      }}
      onSubmit={() => void submit()}
    />
  );
  return (
    <div className="space-y-4">
      <section className="glass r-20 p-6">
        <Clapperboard size={22} className="text-amber-soft" />
        <h2 className="mt-3 text-2xl font-semibold text-ink">{GREETING}</h2>
        <p className="mt-1 text-sm text-ink-3">Pick a starting point. The Director plans, you approve, and renders run on the CPU.</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{QUICK_STARTS.map((q) => card({ kind: "quick", id: q.id }, q.label, q.hint, ICON[q.id]))}</div>
        {talkAdapter !== undefined && talking && (
          <div className="mt-5">
            <TalkItThrough
              adapter={talkAdapter}
              onClose={() => setTalking(false)}
              onFallback={(preset, t) => {
                // The typed flow: the matching preset (else the first) opens with the brief's title.
                setTalking(false);
                setError(null);
                if (onPreset) setPick({ kind: "preset", id: preset ?? LAUNCHER_PRESETS[0].id });
                setTitle(t);
              }}
            />
          </div>
        )}
        {onPreset && (
          <div className="mt-5" role="group" aria-label="Presets">
            <div className="flex flex-wrap items-center gap-2">
              <p className="label-caps text-ink-3">Presets</p>
              {talkAdapter !== undefined && (
                <button type="button" onClick={() => !busy && setTalking((v) => !v)} aria-expanded={talking} className="pill-glass ml-auto !h-8 !px-3 text-xs">
                  <MessagesSquare size={13} /> Talk it through
                </button>
              )}
            </div>
            <div className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{LAUNCHER_PRESETS.map((p) => card({ kind: "preset", id: p.id }, p.label, p.hint, undefined, `Start sends the Director: "${shownText(p.firstLine, dev)}"`))}</div>
          </div>
        )}
      </section>
      {board}
    </div>
  );
}

/** Phone / browser PWA: the studio needs local files, ffmpeg and the desktop's IPC. */
export function DesktopOnlyView() {
  return (
    <div className="mx-auto h-full w-full max-w-7xl overflow-y-auto px-4 pb-8 md:px-6">
      <Card title="Director Suite">
        <Empty>Director Suite runs on the desktop app.</Empty>
      </Card>
    </div>
  );
}
