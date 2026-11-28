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
  const suppressClick = useRef(false);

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
    setGeo(g);
    setMode(m);
    const cur = currentIndex(live.current.targets, useNav.getState().section, useLayout.getState().activePage);
    live.current.hi = m === "tap" ? (cur >= 0 ? cur : null) : null;
    setHi(live.current.hi);
  }, []);

  const close = useCallback(() => {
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

  const barProps = {
    onPointerDown: (e: RPointerEvent<HTMLElement>) => {
      if (!prefs.hold || live.current.mode) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const el = e.currentTarget;
      const id = e.pointerId;
      clearPress();
      press.current = {
        x: e.clientX,
        y: e.clientY,
        id,
        el,
        timer: window.setTimeout(() => {
          press.current = null;
          try {
            el.setPointerCapture(id);
          } catch {
            /* released already */
          }
          suppressClick.current = true;
          tick();
          open("hold", el.getBoundingClientRect().top);
        }, HOLD_MS),
      };
    },
    onPointerMove: (e: RPointerEvent<HTMLElement>) => {
      const p = press.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_CANCEL_PX) clearPress();
      const g = live.current.geo;
      if (live.current.mode === "hold" && g) setHigh(indexAtY(e.clientY, g.top, g.rowH, live.current.targets.length));
    },
    onPointerUp: () => {
      clearPress();
      if (live.current.mode !== "hold") return;
      const i = live.current.hi;
      const t = i != null ? live.current.targets[i] : undefined;
      if (t) land(t);
      else {
        // Let go without reaching the list: it stays open for taps.
        live.current.mode = "tap";
        setMode("tap");
      }
    },
    onPointerCancel: () => {
      clearPress();
      if (live.current.mode === "hold") {
        live.current.mode = "tap";
        setMode("tap");
      }
    },
    onClickCapture: (e: RMouseEvent) => {
      if (!suppressClick.current) return;
      suppressClick.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    onContextMenu: (e: RMouseEvent) => e.preventDefault(),
  };

  useEffect(() => () => clearPress(), []);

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

  return { barProps, overlay, openList, holdOn: prefs.hold };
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
    <div className="fixed inset-0 z-[60] bg-[#07090c]/90 backdrop-blur-sm" onClick={onClose} data-quick-switch>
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
