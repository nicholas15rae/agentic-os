import { useEffect, useRef } from "react";
import { useSettings } from "@/stores/settings";
import { useNav } from "@/stores/nav";
import { useBubble, useVoice } from "@/features/voice/voice-store";
import { STATE_DOT } from "@/features/voice/VoiceParts";
import { pillLabel, pillSubtitle, pressIsStop, type PillLabel } from "@/features/voice/voice-status";
import { JUST_LISTENING_LABEL } from "@/features/voice/just-listen";
import { useModes } from "@/features/modes/modes-store";
import { statusWithMode } from "@/widgets/mantra/mantra-lines";
import { lockMicFromPill, pillSingleTap, pillTap } from "@/features/voice/voice-launch";
import { createPillTaps, type PillTaps } from "@/features/voice/pill-taps";
import { MicLockBadgeView, useMicIndicator } from "@/features/voice/MicLockBadge";
import { isMicOff, type MicIndicator } from "@/features/voice/mic-indicator";
import { DRAG_THRESHOLD, isDragNotTap } from "@/features/voice/bubble";
import { requestSettingsTab } from "@/sections/settings/settings-tab";
import { useOsName } from "@/features/os/os-store";
import { safety } from "@/lib/safety";

/**
 * The top-left status pill (UI Phase 1 item 3), on every page of the main app.
 *
 *   Tap         Tony busy: the stop, at once (never delayed). Tony resting: after the ~250 ms
 *               double-tap window: a closed bubble comes back at its last edge and the mic arms
 *               (unlocked first if locked, then listening); else a locked mic unlocks (the Mic
 *               switch's own path, no listen yet) and an unlocked one is an orb tap (talk). Only a
 *               trusted tap on the pill itself does this (pillSingleTap checks the event); a busy
 *               tap is only the stop and leaves a closed bubble closed.
 *   Double-tap  locks the mic off, from any state (a busy first tap has already stopped Tony).
 *   Long-press  ~500 ms: Settings → Voice & Triggers. It never touches the mic, and the click that
 *               follows it is swallowed. Moving the finger cancels it. Only while Tony rests
 *               (idle / error): while he is busy a press of any length is the tap (the stop).
 *
 * It carries the tony-stop mark (it is the stop while the bubble is closed), is at least 44 px
 * tall, and shows its word (Mic off / Standby / Listening / Thinking…) at every width.
 */

export const LONG_PRESS_MS = 500;

/** "late": a stop press released after Tony went to rest. Nothing to stop and never a talk, but
 * it can still be the second tap of a double-tap (the lock). */
export type PressResult = "tap" | "long" | "late" | "none";

export interface LongPress {
  down: (x: number, y: number) => void;
  move: (x: number, y: number) => void;
  /** The gesture ended: a tap, a long-press that already fired, a late stop press, or nothing (moved / cancelled). */
  up: () => PressResult;
  cancel: () => void;
  /** Is the press in progress armed for a long-press (Tony at rest)? A stop press is not. */
  isArmed: () => boolean;
}

/**
 * A long-press detector: fires `onLongPress` after `ms` unless the pointer moves `tolerance` px first.
 * `canArm` is read on each press, and again on each move and at the timer: when it says no (Tony
 * busy, the press is a stop), the press never arms (or disarms), is not cancelled by movement, and a
 * press of any length is a tap on release. A press that was a stop but finds Tony at rest again on
 * release is "late": there is no longer anything to stop, and it must never open the mic (it may
 * only complete a double-tap).
 */
export function createLongPress({ onLongPress, ms = LONG_PRESS_MS, tolerance = DRAG_THRESHOLD, canArm = () => true }: { onLongPress: () => void; ms?: number; tolerance?: number; canArm?: () => boolean }): LongPress {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start: { x: number; y: number } | null = null;
  let fired = false;
  let armed = false;
  // The press is (or became) a stop: Tony was busy at some point during it.
  let stopPress = false;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const disarm = () => {
    armed = false;
    stopPress = true;
    clear();
  };
  return {
    down(x, y) {
      clear();
      start = { x, y };
      fired = false;
      armed = canArm();
      stopPress = !armed;
      if (!armed) return;
      timer = setTimeout(() => {
        timer = null;
        // Tony got busy during the hold: the press stays a tap (a stop) instead.
        if (!canArm()) return disarm();
        fired = true;
        onLongPress();
      }, ms);
    },
    move(x, y) {
      if (!start || fired || !armed) return;
      // Tony got busy during the hold: the press goes back to being a tap (a stop), however shaky.
      if (!canArm()) return disarm();
      if (isDragNotTap(x - start.x, y - start.y, tolerance)) {
        clear();
        start = null;
      }
    },
    up() {
      clear();
      let r: PressResult = fired ? "long" : start ? "tap" : "none";
      // A stop press released with Tony at rest again: nothing to stop, and never a talk.
      if (r === "tap" && stopPress && canArm()) r = "late";
      start = null;
      fired = false;
      armed = false;
      stopPress = false;
      return r;
    },
    cancel() {
      clear();
      start = null;
      fired = false;
      armed = false;
      stopPress = false;
    },
    isArmed: () => armed && !!start && !fired,
  };
}

/**
 * The pill's press: a long-press opens Settings → Voice & Triggers, armed only while Tony rests;
 * while he is busy any press is the tap (the stop). StatusPill uses exactly this (and so do the tests).
 */
export const createPillPress = (): LongPress => createLongPress({ onLongPress: openVoiceSettings, canArm: () => !pressIsStop(useVoice.getState().state) });

/** The pill's tap sequencer: a busy tap stops at once, a resting one waits for a double-tap.
 * StatusPill uses exactly this (and so do the tests). */
export const createPillTapper = (): PillTaps<Event> =>
  createPillTaps<Event>({ isBusy: () => pressIsStop(useVoice.getState().state), onStop: pillTap, onSingle: pillSingleTap, onDouble: lockMicFromPill });

/** The long-press: open Settings on the Voice & Triggers tab. */
export function openVoiceSettings(): void {
  requestSettingsTab("voice");
  useNav.getState().go("settings");
}

export interface StatusPillViewProps {
  callsign: string;
  subtitle: string;
  /** The state word, or "Just listening" during a just-listen session. */
  label: PillLabel | typeof JUST_LISTENING_LABEL;
  mic: MicIndicator;
  dotClass: string;
  name: string;
}

/** Presentational pill (renders under `renderToStaticMarkup`); the container wires the gestures. */
export function StatusPillView({ callsign, subtitle, label, mic, dotClass, name, handlers, buttonRef }: StatusPillViewProps & { handlers?: React.ButtonHTMLAttributes<HTMLButtonElement>; buttonRef?: React.Ref<HTMLButtonElement> }) {
  const off = isMicOff(mic);
  return (
    <button
      ref={buttonRef}
      {...safety("tony-stop")}
      {...handlers}
      type="button"
      data-status-pill
      aria-label={`${label}. ${off ? "Tap to unlock the mic" : `Tap to talk to ${name} or stop`}. Double-tap to lock the mic. Hold for voice settings.`}
      title={`${label} · ${off ? "tap to unlock the mic" : "tap to talk or stop"} · double-tap to lock · hold for voice settings`}
      style={{ WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none", touchAction: "manipulation" }}
      // Phones (below sm): the callsign steps aside and the pill never shrinks, so the state word
      // always shows whole ("MIC OFF", "JUST LISTENING"); the clock gives way instead (TopBar,
      // TopBarClock). shell/top-bar-fit.test.ts checks every word against the 360 px header.
      className="glass-thin flex h-11 min-h-11 min-w-0 shrink items-center overflow-hidden gap-3 rounded-full px-4 text-left transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] max-sm:shrink-0 max-sm:gap-1 max-sm:px-2"
    >
      {off ? <MicLockBadgeView kind={mic} variant="dot" /> : <span aria-hidden className={`size-2 shrink-0 rounded-full ${dotClass}`} />}
      <span data-callsign className="min-w-0 truncate font-mono fs-13 font-semibold tracking-wider text-ink max-sm:hidden">
        {callsign}
      </span>
      {subtitle && (
        <>
          <span aria-hidden className="hidden h-4 w-px shrink-0 bg-white/15 sm:block" />
          <span className="label-caps hidden truncate text-teal sm:block">{subtitle}</span>
        </>
      )}
      <span data-pill-label className={`label-caps shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 max-sm:border-0 max-sm:px-0 ${off ? "border-alert/50 text-alert" : "border-teal/30 text-ink-2"}`}>
        {label}
      </span>
    </button>
  );
}

export function StatusPill() {
  const identity = useSettings((s) => s.identity);
  const state = useVoice((s) => s.state);
  const justListen = useVoice((s) => !!s.justListen);
  const mic = useMicIndicator();
  // Section 23.5: the status line can name Tony's mode.
  const statusFollowsMode = useSettings((s) => s.mantra.statusFollowsMode);
  const modeName = useModes((s) => s.effective.name);
  const name = useOsName();
  const ref = useRef<HTMLButtonElement>(null);
  const press = useRef<LongPress | null>(null);
  // While Tony is busy the pill is a stop: no long-press arms, any press is the tap on release.
  press.current ??= createPillPress();
  const taps = useRef<PillTaps<Event> | null>(null);
  taps.current ??= createPillTapper();

  // While this pill is on screen, a closed bubble may unmount (the pill is then Tony's stop).
  useEffect(() => useBubble.getState().pillMounted(), []);
  useEffect(
    () => () => {
      press.current?.cancel();
      taps.current?.cancel();
    },
    [],
  );

  // Android's long-press text selection and callout: a non-passive touchstart (React's own is passive).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const block = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault();
    };
    el.addEventListener("touchstart", block, { passive: false });
    return () => el.removeEventListener("touchstart", block);
  }, []);

  const handlers: React.ButtonHTMLAttributes<HTMLButtonElement> = {
    onPointerDown: (e) => {
      if (e.button !== 0) return;
      // Keep the press's pointer: a busy press (a stop) that slides off the pill still ends here.
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* not capturable (synthetic pointer): the press still works */
      }
      press.current?.down(e.clientX, e.clientY);
      taps.current?.press();
    },
    onPointerMove: (e) => press.current?.move(e.clientX, e.clientY),
    onPointerUp: (e) => {
      const r = press.current?.up();
      // The release's own event rides with the tap: only a trusted press on this pill may bring
      // a closed orb back and arm the mic (pillSingleTap checks it).
      if (r === "tap") taps.current?.tap(e.nativeEvent);
      else if (r === "late") taps.current?.lateTap();
      // A long-press opened Settings: a single tap still waiting must not follow it.
      else if (r === "long") taps.current?.cancel();
      else taps.current?.drop();
    },
    onPointerCancel: () => {
      press.current?.cancel();
      taps.current?.drop();
    },
    // Leaving cancels only an armed long-press; a stop press is never dropped.
    onPointerLeave: () => {
      if (press.current?.isArmed()) press.current.cancel();
    },
    onContextMenu: (e) => e.preventDefault(),
    // Pointer taps are handled on pointerup (touch never sends a click here); a keyboard
    // Enter / Space click (detail 0) is a tap, with no double-tap wait: the stop while Tony is
    // busy, else the single tap (unlock / talk). A click after a long-press is swallowed.
    onClick: (e) => {
      if (e.detail !== 0) return;
      if (pressIsStop(useVoice.getState().state)) pillTap();
      else pillSingleTap(e.nativeEvent);
    },
  };

  return (
    <StatusPillView
      buttonRef={ref}
      handlers={handlers}
      callsign={identity.callsign}
      subtitle={statusWithMode(pillSubtitle(identity.subtitle), modeName, statusFollowsMode).replace(/^ · /, "")}
      // A locked mic still wins over everything; a just-listen session names itself.
      label={!isMicOff(mic) && justListen ? JUST_LISTENING_LABEL : pillLabel(state, isMicOff(mic))}
      mic={mic}
      dotClass={STATE_DOT[state]}
      name={name}
    />
  );
}
