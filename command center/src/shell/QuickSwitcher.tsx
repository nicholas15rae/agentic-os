import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type MouseEvent as RMouseEvent } from "react";
import { createPortal } from "react-dom";
import { LayoutGrid } from "lucide-react";
import { SECTIONS, useNav } from "@/stores/nav";
import { orderedSections, useNavPrefs } from "@/stores/nav-prefs";
import { useLayout } from "@/core/widgets/layout-store";
import { HOLD_MS, MOVE_CANCEL_PX, buildTargets, currentIndex, indexAtY, rowHeight, type SwitchTarget } from "./quick-switch";

type Mode = "hold" | "tap";
interface Geo {
  top: number;
  rowH: number;
}

const stopNative = (e: TouchEvent) => {
  if (e.cancelable) e.preventDefault();
};

const tick = () => {
  try {
    navigator.vibrate?.(8);
  } catch {
    /* no haptics here */
  }
};

/**
 * Hold-to-switch on the phone's bottom bar (Section 7 follow-up). Spread `barProps` on the bar;
 * render `overlay`; `openList()` opens the same list as plain taps (the accessible way).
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
  const [geo, setGeo] = useState<Geo | null>(null);
  const [hi, setHi] = useState<number | null>(null);
  const live = useRef({ hi: null as number | null, mode: null as Mode | null, geo: null as Geo | null, targets });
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
    if (i != null) tick();
  };

  const layout = (barTop: number): Geo => {
    const n = live.current.targets.length;
    const topSafe = 56; // keep clear of the status bar / top bar
    const space = Math.max(120, barTop - topSafe - 12);
    const rowH = rowHeight(n, space);
    return { top: barTop - 12 - n * rowH, rowH };
  };

  const open = useCallback((m: Mode, barTop: number) => {
    const g = layout(barTop);
    live.current.mode = m;
    live.current.geo = g;
    window.getSelection()?.removeAllRanges();
    setGeo(g);
    setMode(m);
    const cur = currentIndex(live.current.targets, useNav.getState().section, useLayout.getState().activePage);
    live.current.hi = m === "tap" ? (cur >= 0 ? cur : null) : null;
    setHi(live.current.hi);
  }, []);

  const close = useCallback(() => {
    document.documentElement.classList.remove("qs-holding");
    live.current.mode = null;
    live.current.hi = null;
    setMode(null);
    setHi(null);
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
    quiet(false);
    live.current.mode = "tap";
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
          press.current = null;
          tick();
          open("hold", el.getBoundingClientRect().top);
        }, HOLD_MS),
      };
    },
    onPointerMove: (e: RPointerEvent<HTMLElement>) => {
      const d = down.current;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > MOVE_CANCEL_PX) d.moved = true;
      const p = press.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_CANCEL_PX) {
        clearPress();
        quiet(false);
      }
      const g = live.current.geo;
      if (live.current.mode === "hold" && g) setHigh(indexAtY(e.clientY, g.top, g.rowH, live.current.targets.length));
    },
    onPointerUp: () => {
      const d = down.current;
      down.current = null;
      const pending = !!press.current;
      clearPress();
      if (live.current.mode === "hold") {
        const i = live.current.hi;
        const t = i != null ? live.current.targets[i] : undefined;
        if (t) {
          quiet(false);
          land(t);
        } else toTap(); // let go without reaching the list: it stays open for taps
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
      document.documentElement.classList.remove("qs-holding");
      barEl.current?.removeEventListener("touchstart", stopNative);
    },
    [],
  );

  // Esc / arrows in the tap list.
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

  const overlay =
    mode && geo
      ? createPortal(
          <SwitchList mode={mode} geo={geo} targets={targets} hi={hi} section={section} activePage={activePage} onPick={land} onClose={close} />,
          document.body,
        )
      : null;

  return { barProps, barRef, overlay, openList, holdOn: prefs.hold };
}

function SwitchList({
  mode,
  geo,
  targets,
  hi,
  section,
  activePage,
  onPick,
  onClose,
}: {
  mode: Mode;
  geo: Geo;
  targets: SwitchTarget[];
  hi: number | null;
  section: string;
  activePage: string | null;
  onPick: (t: SwitchTarget) => void;
  onClose: () => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (mode === "tap") first.current?.focus();
  }, [mode]);
  const cur = currentIndex(targets, section, activePage);
  return (
    // While sliding, touches pass through to the bar (it holds the finger); in tap mode a tap on the
    // backdrop closes it. Never selectable, no copy menu, no native panning.
    <div
      className={`fixed inset-0 z-[60] touch-none select-none bg-[#07090c]/90 backdrop-blur-sm [-webkit-touch-callout:none] ${mode === "hold" ? "pointer-events-none" : ""}`}
      onClick={onClose}
      onContextMenu={(e) => e.preventDefault()}
      data-quick-switch
    >
      <p className="absolute inset-x-4 text-center fs-11 text-ink-2" style={{ top: Math.max(8, geo.top - 24) }}>
        {mode === "hold" ? "Slide up, let go to open" : "Tap where to go"}
      </p>
      <div role="menu" aria-label="Switch to" className="absolute inset-x-4" style={{ top: geo.top }} onClick={(e) => e.stopPropagation()}>
        {targets.map((t, i) => {
          const Icon = SECTIONS.find((s) => s.id === t.section)?.icon ?? LayoutGrid;
          const on = i === hi;
          return (
            <button
              key={t.key}
              ref={i === (cur >= 0 ? cur : 0) ? first : undefined}
              role="menuitem"
              aria-current={i === cur ? "page" : undefined}
              onClick={() => onPick(t)}
              style={{ height: geo.rowH }}
              className={`flex w-full items-center gap-3 rounded-2xl px-4 text-left transition-[background-color,transform] duration-100 ${t.pageId ? "pl-11" : ""} ${
                on ? "scale-[1.03] bg-amber/25 text-amber-light" : i === cur ? "text-amber-light" : "text-ink"
              }`}
            >
              {t.pageId ? <LayoutGrid size={16} className="shrink-0 text-ink-3" aria-hidden /> : <Icon size={20} className="shrink-0" aria-hidden />}
              <span className={t.pageId ? "fs-13" : "text-base font-medium"}>{t.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
