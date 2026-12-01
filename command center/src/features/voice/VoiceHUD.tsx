import { useEffect, useState } from "react";
import { useSettings } from "@/stores/settings";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, MicOff, Play, Send, Square, X } from "lucide-react";
import { VoiceOrb } from "./VoiceOrb";
import { useNav } from "@/stores/nav";
import { isTauri, onNativeEvent } from "@/lib/platform";
import { STATE_LABEL, useVoice } from "./voice-store";
import { lockedToggleStops } from "./voice-status";
import { Waveform } from "./Waveform";
import { resumeHold, sendJustListen, startListening, stopJustListen, stopVoice, toggleListening, voiceCaps } from "./voice-controller";
import { JUST_LISTENING_LABEL, justListenCaption, timeLeftLabel } from "./just-listen";
import { CommandInput, MicButton, STATE_DOT, Transcript, useTonyThread } from "./VoiceParts";
import { ListenControls } from "./ListenControls";
import { useOsName } from "@/features/os/os-store";
import { useToasts } from "@/features/reminders/notify";
import { MIC_LOCKED_MSG, hydrateMic, micEnabled } from "./mic-gate";
import { MicLockBadge, flashMicLock, useMicIndicator } from "./MicLockBadge";
import { isMicOff } from "./mic-indicator";
import { safety } from "@/lib/safety";

/**
 * Persistent floating voice HUD (Gemini/Claude-style bubble), rendered once at
 * the app root so a session survives navigation. It steps aside while the
 * Voice Console widget is on screen. That widget is the same HUD, docked.
 *
 * Launchers: Ctrl+Shift+Space (system-wide on desktop via Rust), Ctrl+K
 * (typed), Esc (stop/cancel), and `?voice=1` (PWA home-screen shortcut).
 */
export function VoiceHUD() {
  const osLabel = useOsName();
  const { state, expanded, partial, error, consoleVisible, setExpanded, justListen } = useVoice();
  // Tony's own thread (Auto, or his Agents tab) — where voice writes; never a sub-agent's.
  const tonyThread = useTonyThread();
  const micOff = isMicOff(useMicIndicator());
  useVoiceLaunchers();

  // Minimised: the floating orb. It hides only while the docked Voice Console
  // widget is on screen AND nothing is happening (the widget already shows it).
  if (!expanded) return consoleVisible && state === "idle" ? null : createPortal(<FloatingOrb />, document.body);

  const body = (
      <div
        role="region"
        aria-label="Voice assistant"
        className={[
          "glass fixed left-1/2 z-50 -translate-x-1/2 r-22",
          "bottom-[calc(env(safe-area-inset-bottom)+5rem)] md:bottom-24",
          "w-[min(760px,calc(100vw-2rem))]",
          "origin-bottom animate-[hud-in_260ms_cubic-bezier(0.23,1,0.32,1)]",
        ].join(" ")}
      >
        <style>{`@keyframes hud-in{from{opacity:0;transform:translateY(8px) scale(.97)}to{opacity:1;transform:none}}`}</style>
        <div className="flex items-center gap-3 px-4 pt-3">
          <span className={`size-2 rounded-full ${STATE_DOT[state]}`} />
          <span className="label-caps text-ink">{osLabel} voice</span>
          <span className="label-caps rounded-full border border-amber/30 px-2 py-0.5 text-amber-soft">{justListen ? JUST_LISTENING_LABEL : STATE_LABEL[state]}</span>
          <MicLockBadge variant="chip" onlyWhenOff />
          <div className="ml-auto flex items-center gap-1">
            <IconBtn label={expanded ? "Collapse" : "Expand"} onClick={() => setExpanded(!expanded)}>
              {expanded ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
            </IconBtn>
            <IconBtn
              label="Close voice"
              onClick={() => {
                stopVoice();
                setExpanded(false);
              }}
            >
              <X size={16} />
            </IconBtn>
          </div>
        </div>

        <div className="flex items-center gap-3 px-4 py-2">
          <MicButton />
          <Waveform state={state} height={expanded ? 84 : 52} className="flex-1" locked={micOff && state !== "speaking" && state !== "thinking"} />
        </div>

        <ListenControls />

        <HoldBar />

        <JustListenBar />

        {(partial || error) && <p className={`px-4 pb-2 text-sm ${error ? "text-alert" : "italic text-ink-2"}`}>{error ?? `“${partial}”`}</p>}

        {expanded ? (
          <>
            <Transcript thread={tonyThread} className="max-h-56 border-t border-white/5 px-4 py-3" />
            <div className="px-4 pb-3 pt-1">
              <CommandInput thread={tonyThread} autoFocus />
            </div>
            <p className="flex items-center gap-2 px-4 pb-3 font-mono fs-10 text-ink-3">
              {!voiceCaps.stt && <MicOff size={11} />}
              STT: {voiceCaps.sttName} · TTS: {voiceCaps.ttsName}
            </p>
          </>
        ) : (
          <LastReply />
        )}
      </div>
    );

  return createPortal(body, document.body);
}

/**
 * The minimised voice UI: a transparent orb anchored bottom-centre. Tap to
 * talk (tap again to finish), the chevron reopens the full panel. A one-line
 * caption floats above it while something is being heard or said.
 */
function FloatingOrb() {
  const name = useOsName();
  const state = useVoice((s) => s.state);
  const partial = useVoice((s) => s.partial);
  const error = useVoice((s) => s.error);
  const lastAgent = useVoice((s) => s.turns.filter((t) => t.who === "agent").at(-1)?.text);
  const setExpanded = useVoice((s) => s.setExpanded);
  const held = useVoice((s) => s.held);
  const justListen = useVoice((s) => s.justListen);
  // Sit above the wallpaper reel on the Command board; elsewhere hug the bottom edge.
  const hasDock = useNav((s) => s.section === "command");
  const caption =
    error ??
    (partial ? `“${partial}”` : justListen ? justListenCaption(justListen.parts) : held?.length ? `Holding · “${held.join(" ")}”` : state === "speaking" ? lastAgent : state !== "idle" ? STATE_LABEL[state] : null);

  return (
    <div className={`pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-50 flex flex-col items-center gap-2 ${hasDock ? "md:bottom-[5.25rem]" : "md:bottom-3"}`}>
      {caption && (
        <p
          aria-live="polite"
          className={`glass-thin max-w-[min(520px,calc(100vw-2rem))] truncate rounded-full px-4 py-1.5 text-sm ${error ? "text-alert" : "text-ink"} animate-[cap-in_200ms_ease-out]`}
        >
          <style>{`@keyframes cap-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}`}</style>
          {caption}
        </p>
      )}
      <div className="pointer-events-auto flex items-center">
        <button
          {...safety("tony-stop")}
          onClick={launchToggle}
          aria-label={state === "listening" ? "Finish speaking" : state === "speaking" ? "Stop speaking" : `Talk to ${name} (Ctrl+Shift+Space)`}
          title={`Talk to ${name} · Ctrl+Shift+Space`}
          className="relative grid size-16 place-items-center rounded-full transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] hover:scale-105 active:scale-95"
        >
          <VoiceOrb state={state} size={64} />
          {/* Phase 2 Part D: the mic is locked off (a static red lock; the orb still opens the panel). */}
          <MicLockBadge variant="dot" onlyWhenOff className="absolute right-1 top-1" />
        </button>
        <button
          onClick={() => setExpanded(true)}
          aria-label="Open voice panel"
          title="Open voice panel · Ctrl+K"
          className="glass-thin -ml-1 grid size-7 place-items-center rounded-full text-ink-2 hover:text-ink"
        >
          <ChevronUp size={14} />
        </button>
        {held && (
          <button onClick={resumeHold} aria-label={held.length ? "Send what's held" : "Resume"} title="Resume (or say “keep going”)" className="glass-thin ml-1 flex h-7 items-center gap-1 rounded-full px-2.5 text-xs text-amber-soft hover:text-ink">
            <Play size={11} /> {held.length ? "Send" : "Resume"}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Hold mode (Phase 2): what you've said since the hold ("whoa" / "madone" / "aspetta"), live, and a Resume button —
 * the typed/tap equivalent of "keep going" (sends what's held, or resumes Tony if nothing is).
 */
function HoldBar() {
  const held = useVoice((s) => s.held);
  if (!held) return null;
  return (
    <div className="mx-4 mb-2 flex items-start gap-3 r-14 border border-amber/25 bg-amber/[0.06] px-3 py-2">
      <div className="min-w-0 flex-1" aria-live="polite">
        <p className="label-caps text-amber-soft">Holding — say “keep going” or “go ahead”</p>
        {held.length ? (
          <p className="mt-1 text-sm text-ink">{held.join(" ")}</p>
        ) : (
          <p className="mt-1 text-sm italic text-ink-3">Paused. Add your thought…</p>
        )}
      </div>
      <button onClick={resumeHold} className="pill-glass !h-8 shrink-0 text-xs" aria-label={held.length ? "Send what's held" : "Resume"}>
        <Play size={12} /> {held.length ? "Send" : "Resume"}
      </button>
    </div>
  );
}

/**
 * "Just listen" (fix list 3b): what you've said so far, the end cue to say, the time left before
 * the safety cap, and Send / Stop (Stop is Tony's stop for this mode: nothing is sent).
 */
function JustListenBar() {
  const jl = useVoice((s) => s.justListen);
  const cue = useSettings((s) => s.justListen?.endCues?.[0] ?? "go ahead");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!jl) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [jl]);
  if (!jl) return null;
  return (
    <div className="mx-4 mb-2 flex items-start gap-3 r-14 border border-teal/25 bg-teal/[0.06] px-3 py-2">
      <div className="min-w-0 flex-1" aria-live="polite">
        <p className="label-caps text-teal">
          {JUST_LISTENING_LABEL} — say “{cue}” when you're done · {timeLeftLabel(jl.endsAt - now)} left
        </p>
        {jl.parts.length ? <p className="mt-1 max-h-32 overflow-y-auto text-sm text-ink">{jl.parts.join(" ")}</p> : <p className="mt-1 text-sm italic text-ink-3">Go on, I'm listening…</p>}
      </div>
      <div className="flex shrink-0 flex-col gap-1">
        <button onClick={sendJustListen} className="pill-glass !h-8 text-xs" aria-label="Send what you've said to Tony">
          <Send size={12} /> Send
        </button>
        <button {...safety("tony-stop")} onClick={stopJustListen} className="pill-glass !h-8 text-xs" aria-label="Stop listening, send nothing">
          <Square size={12} /> Stop
        </button>
      </div>
    </div>
  );
}

function LastReply() {
  const name = useOsName();
  const last = useVoice((s) => s.turns.filter((t) => t.who === "agent").at(-1));
  if (!last) return null;
  return (
    <p className="line-clamp-1 px-4 pb-3 text-sm text-ink-2">
      <span className="label-caps mr-2 text-teal">{name}</span>
      {last.text}
    </p>
  );
}

/** Phase 2 Part B: a launcher pressed while the mic is locked off says so instead of opening it. */
function micLockedToast() {
  flashMicLock();
  useToasts.getState().push({ title: MIC_LOCKED_MSG, body: "Unlock it with the Mic switch to talk to Tony.", tone: "info" });
}

/** A launcher press: while locked off, one that would OPEN the mic only toasts; stopping Tony
 * (speaking / thinking) still works, it never opens anything. */
function launchToggle() {
  if (!micEnabled() && !lockedToggleStops(useVoice.getState().state)) return micLockedToast();
  toggleListening();
}

/** Hotkeys, the desktop global shortcut, and the PWA `?voice=1` launch. */
function useVoiceLaunchers() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // On desktop the Rust global shortcut owns Ctrl+Shift+Space.
      if (!isTauri() && (e.ctrlKey || e.metaKey) && e.shiftKey && e.code === "Space") {
        e.preventDefault();
        launchToggle();
      } else if (e.key === "Escape" && useVoice.getState().state !== "idle" && !useVoice.getState().pending) stopVoice();
    };
    window.addEventListener("keydown", onKey);
    let unlisten: (() => void) | undefined;
    let unlistenLocked: (() => void) | undefined;
    void onNativeEvent("voice-toggle", launchToggle).then((u) => (unlisten = u));
    // Rust sends this instead of `voice-toggle` when the hotkey is pressed while locked off. It
    // still stops Tony speaking / a turn in flight; from rest it only toasts (never listens).
    void onNativeEvent("mic-locked", launchToggle).then((u) => (unlistenLocked = u));

    // Home-screen shortcut / hardware-button launch: /?voice=1
    const url = new URL(location.href);
    if (url.searchParams.get("voice") === "1") {
      url.searchParams.delete("voice");
      history.replaceState(null, "", url.pathname + url.search + url.hash);
      // Mic needs a user gesture on some browsers; if blocked, the HUD shows a tap-to-talk prompt.
      // Waits for the mic state (it starts locked until read): a locked mic only toasts.
      void hydrateMic().then(() => (micEnabled() ? startListening() : micLockedToast()));
    }
    return () => {
      window.removeEventListener("keydown", onKey);
      unlisten?.();
      unlistenLocked?.();
    };
  }, []);
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button aria-label={label} title={label} onClick={onClick} className="grid size-8 place-items-center rounded-full text-ink-2 hover:bg-white/5 hover:text-ink">
      {children}
    </button>
  );
}
