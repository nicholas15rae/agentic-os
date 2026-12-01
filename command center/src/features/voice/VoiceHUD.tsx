import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useShallow } from "zustand/react/shallow";
import { ChevronDown, ChevronUp, MicOff, Play, X } from "lucide-react";
import { VoiceOrb } from "./VoiceOrb";
import { useNav } from "@/stores/nav";
import { isTauri, onNativeEvent } from "@/lib/platform";
import { STATE_LABEL, useBubble, useVoice, voiceLabel } from "./voice-store";
import { Waveform } from "./Waveform";
import { resumeHold, startListening, stopVoice, voiceCaps } from "./voice-controller";
import { JUST_LISTENING_LABEL } from "./just-listen";
import { JustListenBar } from "./JustListenBar";
import { CommandInput, MicButton, STATE_DOT, Transcript, useTonyThread } from "./VoiceParts";
import { ListenControls } from "./ListenControls";
import { useOsName } from "@/features/os/os-store";
import { useToasts } from "@/features/reminders/notify";
import { hydrateMic, micEnabled } from "./mic-gate";
import { MicLockBadge, useMicIndicator } from "./MicLockBadge";
import { isMicOff } from "./mic-indicator";
import { safety } from "@/lib/safety";
import { haptic } from "@/lib/haptics";
import { launchToggle, micLockedToast } from "./voice-launch";
import { bubbleCaption, justListenBubbleCaption } from "./caption-guard";
import { createBubbleGesture, type BubbleGesture } from "./bubble-gesture";
import {
  bubbleBox,
  bubbleToPx,
  bubbleUnmounted,
  canCloseBubble,
  canMoveBubble,
  captionPlacement,
  clampBubble,
  isSwipeOff,
  measuredBottomGap,
  orbSize,
  pxToBubble,
  snapToEdge,
  type Insets,
  type Pt,
  type Rect,
  type Size,
} from "./bubble";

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
  const bubbleHidden = useBubble((s) => s.hidden);
  const pillOnScreen = useBubble((s) => s.pills > 0);
  useVoiceLaunchers();

  // Minimised: the floating bubble. It steps aside while the docked Voice Console widget is on
  // screen AND nothing is happening (the widget already shows it). Closed by the user, it is
  // unmounted (never CSS-hidden), and only while the status pill is on screen as Tony's stop.
  if (!expanded) return (consoleVisible && state === "idle") || bubbleUnmounted(bubbleHidden, pillOnScreen) ? null : createPortal(<FloatingOrb />, document.body);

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
          <span className="label-caps rounded-full border border-amber/30 px-2 py-0.5 text-amber-soft">{voiceLabel({ state, justListen })}</span>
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

/** What the bubble steers around when it snaps: safety controls, navigation, the top bar, the dock. */
const BUBBLE_AVOID = "[data-safety],nav,header,[data-char-avoid]";

/** Real bottom-anchored bars only (the phone's section nav, the desktop wallpaper reel). */
const BOTTOM_BAR = "[data-bottom-bar]";

const bottomBars = (self: Element | null): Rect[] => bubbleObstacles(self, BOTTOM_BAR);

function bubbleObstacles(self: Element | null, selector = BUBBLE_AVOID): Rect[] {
  const out: Rect[] = [];
  for (const el of document.querySelectorAll(selector)) {
    if (self && (self.contains(el) || el.contains(self))) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.push({ x: r.left, y: r.top, w: r.width, h: r.height });
  }
  return out;
}

/** The viewport size, kept current on resize / rotation. */
function useViewport(): Size {
  const read = () => ({ w: window.innerWidth, h: window.innerHeight });
  const [vp, setVp] = useState<Size>(read);
  useEffect(() => {
    const on = () => setVp(read());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return vp;
}

/** The safe-area insets (notch, gesture bar) in px, read once from a hidden probe. */
let safeCache: Insets | null = null;
function readSafeArea(): Insets {
  if (safeCache) return safeCache;
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  safeCache = { top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0, bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0 };
  probe.remove();
  return safeCache;
}

function busyToast(name: string) {
  useToasts.getState().push({ title: `${name} is busy`, body: `Stop ${name} first (tap the orb or the status pill), then close the bubble.`, tone: "info" });
}

/**
 * The minimised voice UI, a floating bubble (UI Phase 1 item 4). It starts bottom-centre where the
 * orb always sat. Drag it and it snaps to the nearer side edge, clear of the safety controls, the
 * navigation, the top bar and the dock (a haptic tick on snap); pinch it smaller or larger (its
 * tap target never under 44 px). A tap is still exactly `launchToggle` (talk / finish / stop).
 * Swipe it off an edge, or tap its X, to close it: only while Tony is at rest, and only while
 * the status pill is on screen to take over as the stop (VoiceHUD then unmounts it). A one-line
 * caption follows it, flipping side near the edges; Vault, ID and Finance lines never show.
 */
function FloatingOrb() {
  const name = useOsName();
  const state = useVoice((s) => s.state);
  const partial = useVoice((s) => s.partial);
  const error = useVoice((s) => s.error);
  const lastAgent = useVoice((s) => s.turns.filter((t) => t.who === "agent").at(-1));
  const setExpanded = useVoice((s) => s.setExpanded);
  const held = useVoice((s) => s.held);
  const justListen = useVoice((s) => s.justListen);
  const section = useNav((s) => s.section);
  const prefs = useBubble(useShallow((s) => ({ x: s.x, y: s.y, side: s.side, scale: s.scale })));
  const pills = useBubble((s) => s.pills);
  const vp = useViewport();
  const safe = readSafeArea();
  const self = useRef<HTMLDivElement>(null);

  // Live gesture state: a drag position and a pinch scale, committed to the store on release.
  const [drag, setDrag] = useState<Pt | null>(null);
  const [liveScale, setLiveScale] = useState<number | null>(null);

  const scale = liveScale ?? prefs.scale;
  const box = bubbleBox(scale);
  const orb = orbSize(scale);
  // Sit above the bottom nav on the phone, above the wallpaper reel on the desktop Command board:
  // measured from those bars ([data-bottom-bar] only, never a page's own header or tab row) when
  // they are on screen, else the old fixed gaps. Keyed on the saved size, not each pinch frame.
  const fallbackGap = vp.w >= 768 ? (section === "command" ? 84 : 12) : 72;
  const restBox = bubbleBox(prefs.scale);
  const [measuredGap, setMeasuredGap] = useState<number | null>(null);
  useLayoutEffect(() => {
    const measure = () => setMeasuredGap(measuredBottomGap(bottomBars(self.current), restBox, vp, safe, -1));
    measure();
    // Lazily mounted bars (the dock, a page's nav) land a moment later.
    const t = setTimeout(measure, 400);
    return () => clearTimeout(t);
  }, [vp.w, vp.h, section, restBox]);
  const bottomGap = measuredGap != null && measuredGap >= 0 ? measuredGap : fallbackGap;
  const pos = drag ?? bubbleToPx(prefs, box, vp, safe, bottomGap);
  const side = prefs.side === "right" ? "right" : "left";
  const place = captionPlacement(pos, box, vp);
  const closable = canCloseBubble(state) && pills > 0;

  // Every caption goes through the privacy guard, a just-listen one too.
  const caption = justListen
    ? justListenBubbleCaption({ error, partial, held, state, stateLabel: JUST_LISTENING_LABEL, lastAgent, section, label: JUST_LISTENING_LABEL, parts: justListen.parts })
    : bubbleCaption({ error, partial, held, state, stateLabel: STATE_LABEL[state], lastAgent, section });

  // Refs mirror the live values for the window listeners (they outlive a render).
  const dragRef = useRef<Pt | null>(null);
  const liveScaleRef = useRef<number | null>(null);
  dragRef.current = drag;
  liveScaleRef.current = liveScale;

  const finish = (kind: "drag" | "pinch") => {
    if (kind === "pinch") {
      if (liveScaleRef.current != null) useBubble.getState().setScale(liveScaleRef.current);
      setLiveScale(null);
      return;
    }
    const at = dragRef.current ?? pos;
    setDrag(null);
    if (isSwipeOff(at, box, vp)) {
      if (useBubble.getState().close()) {
        haptic("land");
        return;
      }
      busyToast(name);
    }
    const snapped = snapToEdge(at, box, vp, safe, bubbleObstacles(self.current));
    useBubble.getState().place({ ...pxToBubble(snapped, vp), side: snapped.side });
    haptic("tick");
  };

  // The gesture outlives a render: its hooks read the latest values through this ref.
  const live = useRef({ finish, pos, scale: prefs.scale, box, vp, safe });
  live.current = { finish, pos, scale: prefs.scale, box, vp, safe };
  const gesture = useRef<BubbleGesture | null>(null);
  gesture.current ??= createBubbleGesture({
    // While Tony is busy a press on the orb is a stop (on pointerup), never a drag or a pinch.
    isBusy: () => !canMoveBubble(useVoice.getState().state),
    origin: () => live.current.pos,
    scale: () => live.current.scale,
    // Free sideways (so it can be swiped off an edge); never above or below the screen.
    onDrag: (at) => setDrag({ x: at.x, y: clampBubble({ x: 0, y: at.y }, live.current.box, live.current.vp, live.current.safe).y }),
    onPinchStart: () => setDrag(null),
    onPinch: setLiveScale,
    onFinish: (kind) => live.current.finish(kind),
    onStop: launchToggle,
  });

  const onPointerDown = (e: React.PointerEvent) => {
    const g = gesture.current!;
    const onOrb = e.target instanceof Element && !!e.target.closest("[data-bubble-orb]");
    if (!g.down(e.pointerId, { x: e.clientX, y: e.clientY }, onOrb)) return;
    const onMove = (ev: PointerEvent) => g.move(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    const end = (ev: PointerEvent, cancelled: boolean) => {
      if (!g.up(ev.pointerId, cancelled)) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
    const onUp = (ev: PointerEvent) => end(ev, false);
    const onCancel = (ev: PointerEvent) => end(ev, true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  // A drag, a pinch or a busy stop (already run on pointerup) may end with a pointer click on the
  // orb: swallow it, so moving Tony never toggles him and a stop counts once. A keyboard
  // Enter / Space click (detail 0) always reaches the orb's onClick.
  const onClickCapture = (e: React.MouseEvent) => {
    if (!gesture.current!.click(e.detail)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const close = () => {
    if (useBubble.getState().close()) haptic("land");
    else busyToast(name);
  };

  return (
    <div
      ref={self}
      data-voice-bubble
      onPointerDown={onPointerDown}
      onClickCapture={onClickCapture}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos.x, top: pos.y, width: box, height: box, touchAction: "none", WebkitUserSelect: "none", userSelect: "none", WebkitTouchCallout: "none" }}
      className={`fixed z-50 ${drag || liveScale != null ? "" : "transition-[left,top] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"}`}
    >
      {caption && !drag && (
        <p
          aria-live="polite"
          className={[
            "glass-thin pointer-events-none absolute w-max max-w-[min(520px,calc(100vw-2rem))] truncate rounded-full px-4 py-1.5 text-sm animate-[cap-in_200ms_ease-out]",
            error ? "text-alert" : "text-ink",
            place.below ? "top-full mt-2" : "bottom-full mb-2",
            place.align === "start" ? "left-0" : place.align === "end" ? "right-0" : "left-1/2 -translate-x-1/2",
          ].join(" ")}
        >
          <style>{`@keyframes cap-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}`}</style>
          {caption}
        </p>
      )}
      <button
        {...safety("tony-stop")}
        data-bubble-orb
        onClick={launchToggle}
        aria-label={state === "listening" ? "Finish speaking" : state === "speaking" ? "Stop speaking" : `Talk to ${name} (Ctrl+Shift+Space)`}
        title={`Talk to ${name} · Ctrl+Shift+Space · drag to move`}
        style={{ width: box, height: box }}
        className="relative grid place-items-center rounded-full transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] hover:scale-105 active:scale-95"
      >
        <VoiceOrb state={state} size={orb} />
        {/* Phase 2 Part D: the mic is locked off (a static red lock; the orb still opens the panel). */}
        <MicLockBadge variant="dot" onlyWhenOff className="absolute right-1 top-1" />
      </button>
      <div className={`absolute top-1/2 flex -translate-y-1/2 items-center gap-1 ${side === "right" ? "right-full mr-1 flex-row-reverse" : "left-full -ml-1"}`}>
        <button
          onClick={() => setExpanded(true)}
          aria-label="Open voice panel"
          title="Open voice panel · Ctrl+K"
          className="glass-thin relative grid size-7 place-items-center rounded-full text-ink-2 after:absolute after:-inset-2 hover:text-ink"
        >
          <ChevronUp size={14} />
        </button>
        {held && (
          <button onClick={resumeHold} aria-label={held.length ? "Send what's held" : "Resume"} title="Resume (or say “keep going”)" className="glass-thin flex h-7 items-center gap-1 rounded-full px-2.5 text-xs text-amber-soft hover:text-ink">
            <Play size={11} /> {held.length ? "Send" : "Resume"}
          </button>
        )}
        {closable && !held && (
          <button
            onClick={close}
            aria-label="Close the bubble (the status pill stays as the stop)"
            title="Close the bubble · tap the status pill to bring it back"
            className="glass-thin relative grid size-6 place-items-center rounded-full text-ink-3 after:absolute after:-inset-2.5 hover:text-ink"
          >
            <X size={12} />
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
