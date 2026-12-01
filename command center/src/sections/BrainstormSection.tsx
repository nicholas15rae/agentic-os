import { useState } from "react";
import { BellPlus, CheckSquare, Clapperboard, ClipboardCheck, FlaskConical, Hand, Loader2, Mic, Play, Plus, RotateCcw, Scissors, Search, Send, Sparkles, Square, Trash2 } from "lucide-react";
import { Card, Empty, Input } from "@/components/ui";
import { collections, type Item } from "@/lib/cc-api";
import { GatewayNotice } from "@/components/GatewayNotice";
import { useBrainstorm, type BrainstormNote } from "@/features/brainstorm/capture";
import { useTalk } from "@/features/brainstorm/talk";
import { useBrainSession, useSessionMode } from "@/features/brainstorm/session";
import { SessionModeSwitch } from "@/features/brainstorm/SessionModeSwitch";
import { WrapUpCard } from "@/features/brainstorm/WrapUpCard";
import { rawTextOf } from "@/features/brainstorm/talk-turn";
import { VoiceOrb } from "@/features/voice/VoiceOrb";
import type { VoiceState } from "@/features/voice/voice-store";
import { parseWhen } from "@/features/reminders/when";
import type { Reminder } from "@/features/reminders/types";
import { useSettings, type ListenProfile } from "@/stores/settings";
import { isTauri } from "@/lib/platform";
import { IntakeModal } from "@/features/buildhub/IntakeModal";
import { noteToIntake } from "@/features/buildhub/notes";
import { brainstormHandoff, sendToDirector } from "@/features/director/handoff";
import { LayoutSurface } from "@/core/widgets/LayoutSurface";
import { useBrainstormLayout } from "./brainstorm/panels";
import { useBrainstormNotes, useBrainstormView } from "./brainstorm/view-store";

const LISTEN_PROFILE_OPTIONS: { id: ListenProfile; label: string }[] = [
  { id: "snappy", label: "Snappy 1s" },
  { id: "relaxed", label: "Relaxed 3s" },
  { id: "continuous", label: "Continuous (push-to-talk)" },
];

/**
 * Brainstorming Mode: a voice scratchpad. Listen captures only; Talk it through has Tony talk
 * back as a partner (no tools run). The raw transcript is always kept; the wrap-up turns it into
 * items you approve one by one. Notes live in the shared store, so a brain-dump on the phone
 * appears here within seconds (and vice versa). Its panels sit on the shared layout system.
 */
export function BrainstormSection() {
  return <LayoutSurface store={useBrainstormLayout} label="Brainstorm" />;
}

/** Notes panel: search, new, multi-select → Play Place / Director Suite. */
export function BrainstormNotesPanel() {
  const { items, notes, activeId, error } = useBrainstormNotes();
  const { q, setQ, selecting, setSelecting, picked, togglePick, setSelected, intake, setIntake } = useBrainstormView();
  return (
    <aside className="glass flex h-full min-h-0 flex-col r-20 p-3">
      <div className="mb-2 flex gap-2">
        <div className="relative flex-1">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ideas" className="!h-9 !py-1 !pl-8 fs-13" aria-label="Search notes" />
        </div>
        <button
          aria-label="New brainstorm"
          title="New brainstorm"
          onClick={async () => {
            const n = await collections.create<BrainstormNote>("notes", { title: "Untitled brainstorm", rawText: "", segments: [] });
            setSelected(n.id);
          }}
          className="pill-glass !h-9 !w-9 shrink-0 !p-0"
        >
          <Plus size={15} />
        </button>
      </div>
      <GatewayNotice error={error} hasData={items.length > 0} label="Gateway" className="mb-2" />
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setSelecting(!selecting)}
          aria-pressed={selecting}
          className={`pill-glass !h-8 !px-2.5 fs-11 ${selecting ? "!border-amber/50 text-amber-soft" : ""}`}
          title="Pick one or many entries (across sessions) to turn into one build"
        >
          <CheckSquare size={12} /> {selecting ? "Done" : "Select"}
        </button>
        {selecting && (
          <button
            type="button"
            disabled={!picked.size || !isTauri()}
            onClick={() => setIntake(items.filter((n) => picked.has(n.id)).map(noteToIntake))}
            className="pill-primary !h-8 flex-1 !px-2.5 fs-11 disabled:opacity-50"
            title={isTauri() ? "The Prompter interviews you first, then the build is staged in the Play Place" : "Staging builds needs the desktop app"}
          >
            <FlaskConical size={12} /> Push to Play Place{picked.size ? ` (${picked.size})` : ""}
          </button>
        )}
        {selecting && (
          <button
            type="button"
            disabled={!picked.size || !isTauri()}
            onClick={() => void sendToDirector(brainstormHandoff(items.filter((n) => picked.has(n.id))))}
            className="pill-glass !h-8 !px-2.5 fs-11 disabled:opacity-50"
            title={isTauri() ? "Open a Director Suite project with these notes as its brief" : "The Director Suite needs the desktop app"}
          >
            <Clapperboard size={12} /> Send to Director Suite
          </button>
        )}
      </div>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
        {notes.map((n) => (
          <li key={n.id} className="flex items-center gap-1.5">
            {selecting && <input type="checkbox" checked={picked.has(n.id)} onChange={() => togglePick(n.id)} className="ml-1 shrink-0 accent-amber" aria-label={`Select ${n.title}`} />}
            <button
              onClick={() => (selecting ? togglePick(n.id) : setSelected(n.id))}
              className={`w-full min-w-0 r-12 px-3 py-2 text-left ${(selecting ? picked.has(n.id) : n.id === activeId) ? "bg-amber/12 border border-amber/40" : "border border-transparent hover:bg-white/5"}`}
            >
              <p className="truncate fs-13 text-ink">{n.title}</p>
              <p className="truncate font-mono fs-10.5 text-ink-3">
                {new Date(n._updated * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {n.segments?.length ?? 0} segments
                {n.organized ? " · organized" : ""}
                {n.wrapup ? " · wrapped up" : ""}
              </p>
            </button>
          </li>
        ))}
        {!notes.length && <li className="px-2 py-6 text-center text-xs text-ink-3">No ideas yet. Hit Listen and think out loud.</li>}
      </ul>
      {intake && (
        <IntakeModal
          notes={intake}
          onClose={() => {
            setIntake(null);
            setSelecting(false);
          }}
        />
      )}
    </aside>
  );
}

function orbState(mode: "idle" | "listen" | "talk", listenPhase: string, talkPhase: string, held: boolean): VoiceState {
  if (mode === "listen") return listenPhase === "transcribing" ? "transcribing" : "listening";
  if (mode === "talk") {
    if (held) return "holding";
    if (talkPhase === "thinking") return "thinking";
    if (talkPhase === "speaking") return "speaking";
    return talkPhase === "transcribing" ? "transcribing" : "listening";
  }
  return "idle";
}

/** Session panel: Start / Stop, the one-tap Listen / Talk switch, Talk's cut / hold, wrap-up. */
export function BrainstormSessionPanel() {
  const { note } = useBrainstormNotes();
  const selected = useBrainstormView((s) => s.selected);
  const cap = useBrainstorm();
  const talk = useTalk();
  const session = useBrainSession();
  const mode = useSessionMode();
  const brainstorm = useSettings((s) => s.brainstorm);
  const setSettings = useSettings((s) => s.set);
  const { autoOrganizeEvery: every, listenProfile: profile, startMode } = brainstorm;
  const [typed, setTyped] = useState("");
  const live = mode !== "idle";
  const liveNote = mode === "talk" ? talk.noteId : mode === "listen" ? cap.noteId : null;
  const wrapTarget = liveNote ?? note?.id ?? null;
  const error = session.error ?? (mode === "talk" || startMode === "talk" ? talk.error : cap.error);

  const status = (() => {
    if (mode === "listen") {
      if (cap.phase === "transcribing") return "Transcribing that thought…";
      if (cap.phase === "speech") return "Hearing you…";
      if (profile === "continuous") return "Recording until you press Stop.";
      return profile === "snappy" ? "Listening. A short pause ends each thought." : "Listening. Pause between thoughts; each one is saved as you go.";
    }
    if (mode === "talk") {
      if (talk.held) return "Holding. Your lines are still captured; Tony stays quiet until you resume.";
      if (talk.phase === "thinking") return "Tony's thinking…";
      if (talk.phase === "speaking") return "Tony's talking. Tap Cut to stop him.";
      if (talk.phase === "transcribing") return "Transcribing…";
      return "Talk it through. Say “wrap it up” to finish, or “Tony, end talk”.";
    }
    return startMode === "talk" ? "Talk it through with Tony. He asks, builds and pushes back; nothing is run." : "Think out loud. Nothing is sent as a command — it's just captured, then organized.";
  })();

  return (
    <Card className="h-full">
      <div className="flex flex-wrap items-center gap-4">
        <button
          onClick={() => (live ? void session.end() : void session.start(startMode, note && selected ? note.id : undefined))}
          aria-pressed={live}
          disabled={session.switching}
          className={`relative grid size-20 shrink-0 place-items-center rounded-full ${live ? "" : "border border-white/10"}`}
          aria-label={live ? "Stop the brainstorm session" : startMode === "talk" ? "Start talking it through" : "Start brainstorm listening"}
        >
          <VoiceOrb state={orbState(mode, cap.phase, talk.phase, talk.held)} size={72} />
          <span className="absolute inset-0 grid place-items-center text-ink">{live ? <Square size={18} fill="currentColor" /> : <Mic size={22} />}</span>
        </button>
        <div className="flex-1">
          <SessionModeSwitch
            mode={mode}
            value={startMode}
            disabled={session.switching}
            onSwitch={(m) => {
              setSettings({ brainstorm: { ...brainstorm, startMode: m } });
              if (live) void session.switchTo(m);
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mode === "talk" && (
            <>
              <button type="button" onClick={() => talk.cut()} className="pill-glass !h-8 !px-2.5 fs-12" title="Stop Tony's reply now">
                <Scissors size={12} /> Cut
              </button>
              <button type="button" onClick={() => talk.hold(!talk.held)} aria-pressed={talk.held} className="pill-glass !h-8 !px-2.5 fs-12" title={talk.held ? "Tony answers again" : "Keep capturing; Tony stays quiet"}>
                {talk.held ? <Play size={12} /> : <Hand size={12} />} {talk.held ? "Resume" : "Hold"}
              </button>
            </>
          )}
          <button
            type="button"
            disabled={!wrapTarget || session.wrapping}
            onClick={() => wrapTarget && void session.wrapUp(wrapTarget)}
            className="pill-primary !h-8 !px-2.5 fs-12 disabled:opacity-50"
            title="Summarise the session into ideas, decisions and next steps you approve one by one"
          >
            {session.wrapping ? <Loader2 size={12} className="animate-spin" /> : <ClipboardCheck size={12} />} {live ? "End & wrap up" : "Wrap up"}
          </button>
        </div>
      </div>
      {/* Full width under the orb / mode / Wrap up row: squeezed between them it broke into 1–2 word lines at 360 px. */}
      <div className="mt-3 min-w-0">
        <p className="text-sm leading-relaxed text-ink-2 [text-wrap:pretty]">{session.switching ? "Switching…" : status}</p>
        {error && <p className="mt-1 text-xs text-alert">{error}</p>}
        {session.wrapNotice && <p className="mt-1 text-xs text-amber-soft">{session.wrapNotice}</p>}
      </div>
      {mode === "talk" && (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const t = typed.trim();
            if (!t) return;
            setTyped("");
            void talk.sayTyped(t);
          }}
        >
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type to Tony…" className="!h-9 !py-1 fs-13" aria-label="Type a line to Tony" />
          <button className="pill-glass !h-9 shrink-0 text-xs" disabled={!typed.trim()}>
            <Send size={12} /> Say
          </button>
        </form>
      )}
      {mode !== "talk" && startMode === "listen" && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Dictation profile">
            {LISTEN_PROFILE_OPTIONS.map(({ id, label }) => (
              <button
                key={id}
                role="tab"
                aria-selected={profile === id}
                onClick={() => {
                  if (profile === id) return;
                  setSettings({ brainstorm: { ...brainstorm, listenProfile: id } });
                  // Changing it mid-listen restarts the loop so the new pause/cap applies right away.
                  if (cap.listening) cap.restartProfile();
                }}
                className={`flex h-8 items-center rounded-full border px-3 fs-12 transition-colors ${
                  profile === id ? "border-amber/60 bg-amber/15 text-ink" : "border-white/10 bg-[rgba(11,13,17,0.45)] text-ink-2 backdrop-blur-md hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="ml-auto flex items-center gap-2 text-xs text-ink-2">
            Organize every
            <input type="number" min={0} max={50} value={every} onChange={(e) => setSettings({ brainstorm: { ...brainstorm, autoOrganizeEvery: Number(e.target.value) } })} className="field !h-8 !w-16 !py-1 font-mono fs-12" aria-label="Auto-organize every N segments" />
            thoughts
          </label>
        </div>
      )}
    </Card>
  );
}

/** Note panel: the open note. */
export function BrainstormNotePanel() {
  const { note, remove, update } = useBrainstormNotes();
  const setSelected = useBrainstormView((s) => s.setSelected);
  if (!note)
    return (
      <Card className="h-full">
        <Empty>No note open. Start a session or pick a brainstorm.</Empty>
      </Card>
    );
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto">
      <NoteView note={note} onDelete={() => void remove(note.id).then(() => setSelected(null))} onRename={(title) => void update(note.id, { title, titleLocked: true })} />
    </div>
  );
}

/** Wrap-up panel: the open note's wrap-up items, each approved on its own. */
export function BrainstormWrapUpPanel() {
  const { note } = useBrainstormNotes();
  const session = useBrainSession();
  const w = note?.wrapup;
  return (
    <Card
      className="h-full overflow-y-auto"
      title="Wrap-up"
      action={
        note && w ? (
          <button type="button" disabled={session.wrapping} onClick={() => void session.wrapUp(note.id)} className="pill-glass !h-8 !px-2.5 fs-11" title="Run the wrap-up again (items you already sent, skipped or picked a place for are kept)">
            {session.wrapping ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} {w.engine === "fallback" ? "Retry" : "Re-run"}
          </button>
        ) : undefined
      }
    >
      {note && w ? (
        <WrapUpCard noteId={note.id} wrapup={w} />
      ) : (
        <p className="text-sm text-ink-3">{note ? "Not wrapped up yet. End & wrap up turns this session into ideas, decisions and next steps. Nothing is sent without your yes, one item at a time." : "Pick a brainstorm."}</p>
      )}
    </Card>
  );
}

const speakerLabel = (s: BrainstormNote["segments"][number], osName: string) => (s.speaker === "tony" ? osName : s.speaker === "nic" ? "Nic" : null);

function NoteView({ note, onDelete, onRename }: { note: Item<BrainstormNote>; onDelete: () => void; onRename: (t: string) => void }) {
  const cap = useBrainstorm();
  const osName = useSettings((s) => s.osName) || "Tony";
  const [add, setAdd] = useState("");
  const [done, setDone] = useState<Set<number>>(new Set());
  const o = note.organized;

  const addText = async () => {
    const text = add.trim();
    if (!text) return;
    const segments = [...(note.segments ?? []), { t: Date.now(), text, device: "typed" }];
    await collections.update<BrainstormNote>("notes", note.id, { segments, rawText: rawTextOf(segments, osName) });
    setAdd("");
  };

  const toReminder = async (i: number, text: string, due?: string | null) => {
    const when = due ? parseWhen(due) ?? parseWhen(`on ${due}`) : null;
    await collections.create<Reminder>("reminders", { title: text, kind: "reminder", dueAt: when?.at.getTime() ?? Date.now() + 86_400_000, repeat: "none", source: "local" });
    setDone(new Set(done).add(i));
  };

  return (
    <>
      <Card
        action={
          <div className="flex gap-2">
            <button onClick={() => void cap.organize(note.id)} disabled={cap.organizing || !note.rawText} className="pill-primary !h-8 text-xs">
              {cap.organizing ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Organize
            </button>
            <button onClick={onDelete} aria-label="Delete note" className="pill-glass !h-8 !w-8 !p-0 hover:!border-alert/50">
              <Trash2 size={13} />
            </button>
          </div>
        }
      >
        <input
          key={note.id}
          defaultValue={note.title}
          onBlur={(e) => e.target.value !== note.title && onRename(e.target.value)}
          className="w-full bg-transparent text-xl font-semibold text-ink outline-none focus:ring-0"
          aria-label="Note title"
        />
        {o?.summary && <p className="mt-2 fs-15 leading-relaxed text-ink-2">{o.summary}</p>}
        {!!o?.tags?.length && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {o.tags.map((t) => (
              <span key={t} className="rounded-full border border-teal/40 px-2 py-0.5 font-mono fs-11 text-teal">
                #{t}
              </span>
            ))}
          </div>
        )}
      </Card>

      {o && (
        <div className="grid gap-4 lg:grid-cols-2">
          {(o.categories ?? []).map((c) => (
            <Card key={c.name} title={c.name}>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink">
                {c.bullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </Card>
          ))}
          {!!o.actions?.length && (
            <Card title="Action items">
              <ul className="space-y-2">
                {o.actions.map((a, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber" />
                    <span className="flex-1 text-ink">
                      {a.text}
                      {a.due && <span className="ml-1 font-mono fs-11 text-ink-3">({a.due})</span>}
                    </span>
                    <button onClick={() => void toReminder(i, a.text, a.due)} disabled={done.has(i)} className="pill-glass !h-7 shrink-0 !px-2 fs-11" title="Turn into a reminder">
                      <BellPlus size={12} /> {done.has(i) ? "Added" : "Remind"}
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}

      <Card title="Raw transcript" hint="Always kept exactly as captured. Organizing and wrap-ups never overwrite it.">
        <div className="max-h-80 space-y-2 overflow-y-auto">
          {(note.segments ?? []).map((s, i) => {
            const who = speakerLabel(s, osName);
            return (
              <p key={i} className={`text-sm leading-relaxed ${s.speaker === "tony" ? "text-ink-2" : "text-ink"}`}>
                <span className="mr-2 font-mono fs-10.5 text-ink-3">
                  {new Date(s.t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · {s.device}
                  {who ? ` · ${who}` : ""}
                  {s.unspoken === true ? " · not voiced" : s.unspoken === "partial" ? " · cut off" : ""}
                </span>
                {s.text}
              </p>
            );
          })}
          {!note.segments?.length && <p className="text-sm text-ink-3">Nothing captured yet.</p>}
        </div>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void addText();
          }}
        >
          <Input value={add} onChange={(e) => setAdd(e.target.value)} placeholder="Or type a thought…" className="!h-9 !py-1 fs-13" aria-label="Add a thought" />
          <button className="pill-glass !h-9 shrink-0 text-xs" disabled={!add.trim()}>
            Add
          </button>
        </form>
      </Card>
    </>
  );
}
