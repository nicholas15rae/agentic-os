import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { useMediaQuery } from "@/lib/use-media-query";
import { useNav } from "@/stores/nav";

/**
 * UI redesign Phase 1, item 6: no scroll hijacking on the phone. On a touch screen (or a narrow
 * window) an inner scroll area (a chat log, a long panel) does not scroll until it is tapped, so a
 * thumb drag over it scrolls the page instead. A tap arms it: it scrolls on its own, overscroll
 * stays inside, and a teal ring (theme token) shows it is live. It disarms on a tap outside, a page
 * scroll, Escape or a section change. Safety controls are never touched: a tap on one neither arms
 * nor disarms, and nothing here calls preventDefault.
 *
 * On a desktop (fine pointer, wide window) it is a plain `overflow-y: auto` box, as before.
 */

/** Where an inner scroll area waits for a tap. */
export const SCROLL_GATE_QUERY = "(pointer: coarse), (max-width: 767px)";

/** A press that moves farther than this (px) is a drag, not a tap. */
export const TAP_SLOP_PX = 10;

/** Something happened; is the zone armed after it? */
export type ZoneEvent =
  | { type: "tap-inside"; safety: boolean; nested: boolean }
  | { type: "press-outside"; safety: boolean }
  | { type: "page-scroll" }
  | { type: "escape" }
  | { type: "section-change" };

/** The arm / disarm rules. Pure. */
export function nextArmed(armed: boolean, e: ZoneEvent): boolean {
  switch (e.type) {
    case "tap-inside":
      // A safety control (Tony's stop, the kill switch…) and a nested zone's own tap change nothing here.
      return e.safety || e.nested ? armed : true;
    case "press-outside":
      return e.safety ? armed : false;
    case "page-scroll":
    case "escape":
    case "section-change":
      return false;
  }
}

/** True when `el` is, or sits inside, a safety control (`data-safety`). */
export const isSafetyTarget = (el: Element | null | undefined): boolean => !!el?.closest?.("[data-safety]");

/** True when the closest scroll zone around `el` is not `zone` (a zone inside this one took the tap). */
export const inNestedZone = (el: Element | null | undefined, zone: Element | null): boolean => {
  const z = el?.closest?.("[data-scroll-zone]");
  return !!z && z !== zone;
};

/** A press that moved less than the slop is a tap. Pure. */
export const isTap = (dx: number, dy: number, slop = TAP_SLOP_PX): boolean => Math.hypot(dx, dy) <= slop;

/** The style for a zone. Pure. */
export function zoneStyle(gated: boolean, armed: boolean): CSSProperties {
  if (!gated) return { overflowY: "auto" };
  return armed ? { overflowY: "auto", overscrollBehavior: "contain", touchAction: "pan-y" } : { overflowY: "hidden", touchAction: "pan-y" };
}

/**
 * The armed-scroll state for one element. `gated` is false on a desktop. Returns the ref to put on
 * the scrolling element, whether it is armed and its style / handlers.
 */
export function useArmedScroll<T extends HTMLElement = HTMLDivElement>() {
  const gated = useMediaQuery(SCROLL_GATE_QUERY);
  const ref = useRef<T>(null);
  const [armed, setArmed] = useState(false);
  const press = useRef<{ x: number; y: number } | null>(null);
  const section = useNav((s) => s.section);

  // A section change always disarms.
  useEffect(() => setArmed(false), [section]);
  useEffect(() => {
    if (!gated) setArmed(false);
  }, [gated]);

  // While armed: a press outside, a page scroll or Escape disarms.
  useEffect(() => {
    if (!armed) return;
    const fire = (e: ZoneEvent) => setArmed((a) => nextArmed(a, e));
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (ref.current && t && ref.current.contains(t)) return;
      fire({ type: "press-outside", safety: isSafetyTarget(t) });
    };
    const onScroll = (e: Event) => {
      const t = e.target as Node | null;
      // Its own scrolling (and anything inside it) keeps it armed.
      if (t && ref.current && (t === ref.current || ref.current.contains(t))) return;
      fire({ type: "page-scroll" });
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && fire({ type: "escape" });
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [armed]);

  const handlers = gated
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          press.current = e.isPrimary ? { x: e.clientX, y: e.clientY } : null;
        },
        onPointerUp: (e: React.PointerEvent) => {
          const p = press.current;
          press.current = null;
          if (!p || !isTap(e.clientX - p.x, e.clientY - p.y)) return;
          const t = e.target as Element | null;
          setArmed((a) => nextArmed(a, { type: "tap-inside", safety: isSafetyTarget(t), nested: inNestedZone(t, ref.current) }));
        },
        onPointerCancel: () => {
          press.current = null;
        },
      }
    : {};

  return { ref, armed: gated && armed, gated, style: zoneStyle(gated, armed), handlers };
}

/**
 * An inner scroll area that waits for a tap on the phone (see the file comment). `className` is
 * for the box (padding, height); never put overflow classes on it.
 */
export function ScrollZone({
  children,
  className = "",
  style,
  label,
  innerRef,
  ...rest
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** Read by screen readers with "tap to scroll". */
  label?: string;
  innerRef?: Ref<HTMLDivElement>;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "style" | "className" | "children">) {
  const z = useArmedScroll<HTMLDivElement>();
  const setRef = (el: HTMLDivElement | null) => {
    z.ref.current = el;
    if (typeof innerRef === "function") innerRef(el);
    else if (innerRef) (innerRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
  };
  return (
    <div
      {...rest}
      ref={setRef}
      data-scroll-zone={z.gated ? (z.armed ? "armed" : "idle") : undefined}
      aria-label={label}
      title={z.gated && !z.armed ? "Tap to scroll here" : rest.title}
      className={`${className} ${z.armed ? "scroll-armed" : ""}`}
      style={{ ...style, ...z.style }}
      {...z.handlers}
    >
      {children}
    </div>
  );
}
