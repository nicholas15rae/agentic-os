import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type MouseEvent as RMouseEvent } from "react";
import { createPortal } from "react-dom";
import { LayoutGrid } from "lucide-react";
import { SECTIONS, useNav } from "@/stores/nav";
import { orderedSections, useNavPrefs } from "@/stores/nav-prefs";
import { useOverlay } from "@/stores/overlays";
import { useLayout } from "@/core/widgets/layout-store";
import { haptic } from "@/lib/haptics";
import { HOLD_MS, MOVE_CANCEL_PX, WHEEL_ROW, anchorFor, buildTargets, currentIndex, edgeSpeed, posIndex, scrubPos, wheelTop, type SwitchTarget } from "./quick-switch";

type Mode = "hold" | "tap";

/** Where the list may sit: between the top bar and the bottom bar. */
interface Bounds {
  top: number;
  bottom: number;
}

/** Hold mode, per frame: the fractional item under the thumb, and the thumb. */
interface Wheel {
  pos: number;
  x: number;
  y: number;
}

const TOP_SAFE = 64;
const EDGE_ZONE = 50;
/** Edge auto-scroll top speed (items / s). */
const EDGE_MAX = 7;

const stopNative = (e: TouchEvent) => {
  if (e.cancelable) e.preventDefault();
};

/**
 * Hold-to-switch on the phone's bottom bar (Section 7 follow-up). Spread `barProps` on the bar;
 * render `overlay`; `openList()` opens the same list as plain taps (the accessible way).
 *
 * Hold mode is a wheel: the item under the thumb is enlarged and shown big in a magnifier above
 * it, the list follows the thumb (faster for a fast thumb), holding near the top or bottom keeps
 * it rolling, and letting go lands there. A light haptic tick per item, a firmer one on landing.
 */
export function useQuickSwitch() {
  const section = useNav((s) => s.section);
  const prefs = useNavPrefs();
  const pages = useLayout((s) => s.pages);
  const activePage = useLayout((s) => s.activePage);
  const targets = useMemo(
    () => buildTargets(orderedSections(prefs), pages.map((p) => ({ id: p.id, name: p.name })), prefs.pages),
    [prefs, pages],
  );
  const [mode, setMode] = useState<Mode | null>(null);
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const [hi, setHi] = useState<number | null>(null);
  const [wheel, setWheel] = useState<Wheel | null>(null);
  const live = useRef({
    hi: null as number | null,
    mode: null as Mode | null,
    bounds: null as Bounds | null,
    targets,
    wheel: null as (Wheel & { lastY: number; lastT: number; startY: number; moved: boolean; leftBottom: boolean }) | null,
    raf: 0,
  });
  live.current.targets = targets;
  const press = useRef<{ x: number; y: number; id: number; el: HTMLElement; timer: number } | null>(null);
  /** The current finger on the bar (for a plain tap). */
  const down = useRef<{ x: number; y: number; target: HTMLElement; moved: boolean; touch: boolean } | null>(null);
  const barEl = useRef<HTMLElement | null>(null);
  const nativeBlocked = useRef(false);

  const setHigh = (i: number | null) => {
    if (live.current.hi === i) return;
    live.current.hi = i;
    setHi(i);
    if (i != null && live.current.mode === "hold") haptic("tick");
  };

  /** Hold mode: re-derive the highlight from the wheel and draw a frame. */
  const pushWheel = () => {
    const w = live.current.wheel;
    if (!w) return;
    setHigh(posIndex(w.pos, live.current.targets.length));
    setWheel({ pos: w.pos, x: w.x, y: w.y });
  };

  const stopRoll = () => {
    if (live.current.raf) cancelAnimationFrame(live.current.raf);
    live.current.raf = 0;
  };

  /** Edge auto-scroll while the thumb rests near the top (or, once it has left it, the bottom). */
  const roll = () => {
    stopRoll();
    let last = performance.now();
    const step = (now: number) => {
      const w = live.current.wheel;
      const b = live.current.bounds;
      if (!w || !b || live.current.mode !== "hold") return;
      const dt = Math.min(64, now - last);
      last = now;
      const min = b.top + WHEEL_ROW / 2;
      const max = b.bottom - WHEEL_ROW / 2;
      // Resting near the top keeps moving forward; near the bottom, back (only once the thumb has
      // been up: it starts down there).
      let v = -edgeSpeed(w.y, min, max, EDGE_ZONE, EDGE_MAX);
      if (v < 0 && !w.leftBottom) v = 0;
      if (v) {
        const n = live.current.targets.length;
        w.pos = Math.min(n - 1, Math.max(0, w.pos + (v * dt) / 1000));
        pushWheel();
      }
      live.current.raf = requestAnimationFrame(step);
    };
    live.current.raf = requestAnimationFrame(step);
  };

  const open = useCallback((m: Mode, barTop: number, thumb?: { x: number; y: number }) => {
    const b = { top: TOP_SAFE, bottom: barTop - 8 };
    live.current.mode = m;
    live.current.bounds = b;
    window.getSelection()?.removeAllRanges();
    setBounds(b);
    setMode(m);
    const cur = currentIndex(live.current.targets, useNav.getState().section, useLayout.getState().activePage);
    const start = cur >= 0 ? cur : 0;
    if (m === "hold" && thumb) {
      live.current.wheel = { pos: start, x: thumb.x, y: thumb.y, lastY: thumb.y, lastT: performance.now(), startY: thumb.y, moved: false, leftBottom: false };
      live.current.hi = start;
      setHi(start);
      setWheel({ pos: start, x: thumb.x, y: thumb.y });
      haptic("open");
      roll();
    } else {
      live.current.wheel = null;
      live.current.hi = cur >= 0 ? cur : null;
      setHi(live.current.hi);
      setWheel(null);
    }
  }, []);

  const close = useCallback(() => {
    stopRoll();
    document.documentElement.classList.remove("qs-holding");
    live.current.mode = null;
    live.current.hi = null;
    live.current.wheel = null;
    setMode(null);
    setHi(null);
    setWheel(null);
  }, []);

  const land = useCallback(
    (t: SwitchTarget) => {
      useNav.getState().go(t.section);
      if (t.pageId) useLayout.getState().setActivePage(t.pageId);
      close();
    },
    [close],
  );

  const clearPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  /** While a hold is armed or the list is up: no text selection, copy menu or callout anywhere. */
  const quiet = (on: boolean) => document.documentElement.classList.toggle("qs-holding", on);

  const toTap = () => {
    stopRoll();
    quiet(false);
    live.current.mode = "tap";
    live.current.wheel = null;
    setWheel(null);
    setMode("tap");
  };

  const barProps = {
    onPointerDown: (e: RPointerEvent<HTMLElement>) => {
      down.current = { x: e.clientX, y: e.clientY, target: e.target as HTMLElement, moved: false, touch: e.pointerType === "touch" };
      if (!prefs.hold || live.current.mode) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const el = e.currentTarget;
      const id = e.pointerId;
      clearPress();
      // Capture now: every move of this finger comes here, even once the list covers the bar.
      try {
        el.setPointerCapture(id);
      } catch {
        /* not an active pointer (synthetic) */
      }
      quiet(true);
      press.current = {
        x: e.clientX,
        y: e.clientY,
        id,
        el,
        timer: window.setTimeout(() => {
          const p = press.current;
          press.current = null;
          open("hold", el.getBoundingClientRect().top, { x: p?.x ?? e.clientX, y: p?.y ?? e.clientY });
        }, HOLD_MS),
      };
    },
    onPointerMove: (e: RPointerEvent<HTMLElement>) => {
      const d = down.current;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > MOVE_CANCEL_PX) d.moved = true;
      const p = press.current;
      if (p) {
        // Thumb still before the hold fires: remember where it is (the wheel starts there).
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_CANCEL_PX) {
          clearPress();
          quiet(false);
        }
        return;
      }
      const w = live.current.wheel;
      const b = live.current.bounds;
      if (live.current.mode !== "hold" || !w || !b) return;
      const now = performance.now();
      const dy = e.clientY - w.lastY;
      // Drag the list: thumb up brings later items under it (the thumb starts at the bottom bar).
      w.pos = scrubPos(w.pos, -dy, now - w.lastT, live.current.targets.length);
      w.lastY = e.clientY;
      w.lastT = now;
      w.x = e.clientX;
      w.y = e.clientY;
      if (Math.abs(e.clientY - w.startY) > MOVE_CANCEL_PX) w.moved = true;
      if (e.clientY < b.bottom - WHEEL_ROW / 2 - EDGE_ZONE) w.leftBottom = true;
      pushWheel();
    },
    onPointerUp: () => {
      const d = down.current;
      down.current = null;
      const pending = !!press.current;
      clearPress();
      if (live.current.mode === "hold") {
        const w = live.current.wheel;
        const i = live.current.hi;
        const t = i != null ? live.current.targets[i] : undefined;
        if (w?.moved && t) {
          haptic("land");
          quiet(false);
          land(t);
        } else toTap(); // held still and let go: the list stays open for taps
        return;
      }
      quiet(false);
      // A plain tap: the native click is blocked (touchstart is cancelled to stop Android's
      // long-press selection), so press the tab ourselves.
      if (pending && d && d.touch && !d.moved && nativeBlocked.current) d.target.closest<HTMLButtonElement>("button")?.click();
    },
    onPointerCancel: () => {
      down.current = null;
      clearPress();
      if (live.current.mode === "hold") toTap();
      else quiet(false);
    },
    onContextMenu: (e: RMouseEvent) => e.preventDefault(),
  };

  /**
   * Android WebView: a held finger starts text selection / the copy menu at ~500 ms and cancels the
   * touch, which killed the slide. Cancelling `touchstart` on the bar stops that native long-press
   * outright (pointer events still arrive); taps are then clicked in onPointerUp.
   */
  const barRef = useCallback(
    (el: HTMLElement | null) => {
      barEl.current?.removeEventListener("touchstart", stopNative);
      barEl.current = el;
      nativeBlocked.current = false;
      if (el && prefs.hold) {
        el.addEventListener("touchstart", stopNative, { passive: false });
        nativeBlocked.current = true;
      }
    },
    [prefs.hold],
  );

  useEffect(
    () => () => {
      clearPress();
      stopRoll();
      document.documentElement.classList.remove("qs-holding");
      barEl.current?.removeEventListener("touchstart", stopNative);
    },
    [],
  );

  useEffect(() => {
    if (mode !== "tap") return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [mode, close]);

  const openList = useCallback(() => {
    const bar = document.querySelector<HTMLElement>("[data-quick-switch-bar]");
    open("tap", bar ? bar.getBoundingClientRect().top : window.innerHeight - 64);
  }, [open]);

  // Android back closes the tap list (a hold ends with the finger anyway).
  useOverlay(mode === "tap", close, "quick-switch");

  const overlay =
    mode && bounds
      ? createPortal(
          mode === "hold" && wheel ? (
            <WheelList bounds={bounds} wheel={wheel} targets={targets} hi={hi} current={currentIndex(targets, section, activePage)} />
          ) : (
            <TapList bounds={bounds} targets={targets} section={section} activePage={activePage} onPick={land} onClose={close} />
          ),
          document.body,
        )
      : null;

  return { barProps, barRef, overlay, openList, holdOn: prefs.hold };
}

const iconFor = (t: SwitchTarget) => (t.pageId ? LayoutGrid : (SECTIONS.find((s) => s.id === t.section)?.icon ?? LayoutGrid));

/** Hold mode: the list follows the thumb; the item under it is enlarged and magnified above it. */
function WheelList({ bounds, wheel, targets, hi, current }: { bounds: Bounds; wheel: Wheel; targets: SwitchTarget[]; hi: number | null; current: number }) {
  const anchor = anchorFor(wheel.y, bounds.top + WHEEL_ROW / 2, bounds.bottom - WHEEL_ROW / 2);
  const top = wheelTop(wheel.pos, anchor);
  const t = hi != null ? targets[hi] : null;
  const Big = t ? iconFor(t) : null;
  const W = typeof window !== "undefined" ? window.innerWidth : 360;
  const bubbleW = Math.min(240, W - 24);
  const bubbleLeft = Math.min(W - bubbleW - 12, Math.max(12, wheel.x - bubbleW / 2));
  const bubbleTop = Math.max(8, anchor - WHEEL_ROW / 2 - 88);
  return (
    // Touches pass through: the bar keeps the finger.
    <div className="pointer-events-none fixed inset-0 z-[60] touch-none select-none overflow-hidden bg-[#07090c]/90 backdrop-blur-sm [-webkit-touch-callout:none]" data-quick-switch aria-hidden>
      <div className="absolute inset-x-4 will-change-transform" style={{ transform: `translateY(${top}px)` }} role="presentation">
        {targets.map((item, i) => {
          const Icon = iconFor(item);
          const on = i === hi;
          const dist = Math.abs(i - wheel.pos);
          return (
            <div
              key={item.key}
              style={{ height: WHEEL_ROW, opacity: on ? 1 : Math.max(0.25, 1 - dist * 0.14) }}
              className={`flex origin-left items-center gap-3 rounded-2xl px-4 transition-[transform,background-color] duration-75 ${item.pageId ? "pl-11" : ""} ${
                on ? "scale-[1.08] bg-amber/25 text-amber-light" : i === current ? "text-amber-light" : "text-ink"
              }`}
            >
              <Icon size={on ? 24 : item.pageId ? 16 : 20} className={`shrink-0 ${item.pageId && !on ? "text-ink-3" : ""}`} aria-hidden />
              <span className={on ? "text-lg font-semibold" : item.pageId ? "fs-13" : "text-base font-medium"}>{item.label}</span>
            </div>
          );
        })}
      </div>
      {t && Big && (
        <div className="glass absolute flex items-center gap-3 r-20 px-4 py-3 shadow-2xl" style={{ left: bubbleLeft, top: bubbleTop, width: bubbleW }} aria-live="polite">
          <Big size={34} className="shrink-0 text-amber-light" aria-hidden />
          <div className="min-w-0">
            <p className="truncate text-2xl font-semibold text-ink">{t.label}</p>
            {t.pageId && <p className="fs-11 text-ink-3">Command page</p>}
          </div>
        </div>
      )}
      <p className="absolute inset-x-4 bottom-2 text-center fs-11 text-ink-2">Slide up or down · let go to open</p>
    </div>
  );
}

/** Tap mode (held still and let go, or More → Switch list): a plain scrolling list. */
function TapList({
  bounds,
  targets,
  section,
  activePage,
  onPick,
  onClose,
}: {
  bounds: Bounds;
  targets: SwitchTarget[];
  section: string;
  activePage: string | null;
  onPick: (t: SwitchTarget) => void;
  onClose: () => void;
}) {
  const curRef = useRef<HTMLButtonElement>(null);
  const cur = currentIndex(targets, section, activePage);
  useEffect(() => {
    curRef.current?.scrollIntoView({ block: "center" });
    curRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="fixed inset-0 z-[60] select-none bg-[#07090c]/90 backdrop-blur-sm [-webkit-touch-callout:none]" onClick={onClose} onContextMenu={(e) => e.preventDefault()} data-quick-switch>
      <p className="absolute inset-x-4 text-center fs-11 text-ink-2" style={{ top: bounds.top - 22 }}>
        Tap where to go
      </p>
      <div
        role="menu"
        aria-label="Switch to"
        className="absolute inset-x-4 overflow-y-auto overscroll-contain"
        style={{ top: bounds.top, bottom: `calc(100% - ${bounds.bottom}px)` }}
        onClick={(e) => e.stopPropagation()}
      >
        {targets.map((t, i) => {
          const Icon = iconFor(t);
          return (
            <button
              key={t.key}
              ref={i === (cur >= 0 ? cur : 0) ? curRef : undefined}
              role="menuitem"
              aria-current={i === cur ? "page" : undefined}
              onClick={() => onPick(t)}
              style={{ height: WHEEL_ROW - 4 }}
              className={`flex w-full items-center gap-3 rounded-2xl px-4 text-left ${t.pageId ? "pl-11" : ""} ${i === cur ? "bg-amber/15 text-amber-light" : "text-ink"}`}
            >
              <Icon size={t.pageId ? 16 : 20} className={`shrink-0 ${t.pageId ? "text-ink-3" : ""}`} aria-hidden />
              <span className={t.pageId ? "fs-13" : "text-base font-medium"}>{t.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
