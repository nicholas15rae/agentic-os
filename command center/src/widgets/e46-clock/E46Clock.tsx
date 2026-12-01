import { useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import { RotateCcw, Settings2 } from "lucide-react";
import type { WidgetProps } from "@/core/widgets/types";
import { E46_ORANGE, FACES, FACE_LABEL, FONTS, FONT_LABEL, accentFor, dialTicks, formatTime, handAngles, msToNextSecond, readConfig, toPickerHex, type ClockConfig, type ClockFont } from "./clock-math";

/**
 * E46 clock faces (Section 9.4), rebuilt as an app widget from the recovered Play Place build
 * (recovered-widgets/e46-clock-faces.html) and docs/e46-clock-spec-note.md. Five faces: an
 * E46-style instrument cluster (black dial, orange glow, small LCD strip; no maker logos),
 * classic, minimal, 7-segment-style LCD and stacked. Frameless, so the wallpaper shows through.
 * Face, accent, font and 24-hour are saved per tile (widget config). The tick is aligned to the
 * wall-clock second with a timeout (no rAF loop, no infinite animation).
 */

const FONT_STACK: Record<ClockFont, string> = {
  theme: "var(--font-sans)",
  mono: "var(--font-mono)",
  condensed: "'Arial Narrow', 'Roboto Condensed', 'Bahnschrift SemiCondensed', sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
};

/** The E46 dial's own colours (it imitates a lit gauge cluster, whatever the app theme). */
const E46_DIAL = { bezelTop: "#5a5a5a", bezelMid: "#1a1a1a", bezelBottom: "#3a3a3a", face: "#050505", lcd: "#140700", needle: "#e0322b", cap: "#1a1a1a", capRing: "#444444" };

/** The theme accent (--color-amber) the non-E46 faces use, as the colour picker's current value. */
function themeAccentHex(): string {
  const v = typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue("--color-amber");
  return toPickerHex(v, E46_ORANGE);
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const tick = () => {
      const d = new Date();
      setNow(d);
      t = setTimeout(tick, msToNextSecond(d) + 5);
    };
    t = setTimeout(tick, msToNextSecond(new Date()) + 5);
    return () => clearTimeout(t);
  }, []);
  return now;
}

export default function E46Clock({ config, setConfig, instanceId }: WidgetProps<Partial<ClockConfig>>) {
  const c = readConfig(config);
  const now = useNow();
  const [open, setOpen] = useState(false);
  const accent = accentFor(c.face, c.accent);
  const style = { "--clock-accent": accent, fontFamily: FONT_STACK[c.font] } as CSSProperties;
  const t = formatTime(now, c.h24);
  const angles = handAngles(now);
  const date = now.toLocaleDateString([], { weekday: "short", day: "2-digit", month: "short" }).toUpperCase();
  const panelId = `clock-settings-${instanceId}`;

  return (
    <div className="group relative flex h-full w-full flex-col items-center justify-center text-ink [text-shadow:0_2px_14px_rgba(0,0,0,0.6)]" style={style} aria-label={`Clock, ${FACE_LABEL[c.face]} face, ${t.hm}${t.ampm ? ` ${t.ampm}` : ""}`}>
      <div className="min-h-0 w-full flex-1">
        {c.face === "e46" && <E46Face angles={angles} lcd={t.hm} />}
        {c.face === "classic" && <AnalogFace angles={angles} numerals seconds />}
        {c.face === "minimal" && <AnalogFace angles={angles} numerals={false} seconds={false} />}
        {c.face === "lcd" && <LcdFace hm={t.hm} ss={t.ss} ampm={t.ampm} date={date} />}
        {c.face === "stack" && <StackFace hh={t.hh} mm={t.mm} ampm={t.ampm} date={date} seconds={now.getSeconds()} />}
      </div>

      {/* Controls show on hover or keyboard focus only; the gear sits top-right (a tile's own controls sit top-left). */}
      <div className="absolute right-1 top-1 flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={panelId} className="pill-glass !h-7 !w-7 !p-0" title="Clock settings">
          <Settings2 size={13} />
        </button>
      </div>
      {open && (
        <div id={panelId} className="glass absolute right-1 top-9 z-10 w-56 space-y-2 r-12 p-3 fs-12 text-ink [text-shadow:none]" role="dialog" aria-label="Clock settings">
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Clock face">
            {FACES.map((f) => (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={c.face === f}
                onClick={() => setConfig({ face: f })}
                className={`h-7 rounded-full border px-2 fs-11 ${c.face === f ? "border-amber/60 bg-amber/15" : "border-white/10 text-ink-2 hover:text-ink"}`}
              >
                {FACE_LABEL[f]}
              </button>
            ))}
          </div>
          <label className="flex items-center justify-between gap-2 text-ink-2">
            Colour
            <span className="flex items-center gap-1.5">
              <input type="color" value={c.accent || (c.face === "e46" ? accent : themeAccentHex())} onChange={(e) => setConfig({ accent: e.target.value })} className="h-7 w-10 cursor-pointer rounded border border-white/10 bg-transparent" aria-label="Clock colour" />
              <button type="button" onClick={() => setConfig({ accent: "" })} disabled={!c.accent} className="pill-glass !h-7 !w-7 !p-0 disabled:opacity-40" title="Back to the face's own colour">
                <RotateCcw size={12} />
              </button>
            </span>
          </label>
          <label className="flex items-center justify-between gap-2 text-ink-2">
            Font
            <select value={c.font} onChange={(e) => setConfig({ font: e.target.value as ClockFont })} className="field !h-7 !w-32 !py-0 fs-12" aria-label="Clock font">
              {FONTS.map((f) => (
                <option key={f} value={f}>
                  {FONT_LABEL[f]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-ink-2">
            <input type="checkbox" checked={c.h24} onChange={(e) => setConfig({ h24: e.target.checked })} className="accent-amber" /> 24-hour time
          </label>
        </div>
      )}
    </div>
  );
}

type Angles = ReturnType<typeof handAngles>;

/** A moving hand: never a blur / drop-shadow filter (spec note: it re-renders every second). */
const Hand = ({ deg, len, tail, width, color }: { deg: number; len: number; tail: number; width: number; color: string }) => (
  <line x1={0} y1={tail} x2={0} y2={-len} stroke={color} strokeWidth={width} strokeLinecap="round" transform={`rotate(${deg.toFixed(2)})`} />
);

function E46Face({ angles, lcd }: { angles: Angles; lcd: string }) {
  const ticks = useMemo(() => dialTicks(86, 12, 5), []);
  const bezel = `e46-bezel-${useId().replace(/:/g, "")}`;
  const accent = "var(--clock-accent)";
  return (
    <svg viewBox="-100 -100 200 200" className="h-full w-full" role="img" aria-label="E46-style instrument cluster clock">
      <defs>
        <linearGradient id={bezel} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={E46_DIAL.bezelTop} />
          <stop offset=".5" stopColor={E46_DIAL.bezelMid} />
          <stop offset="1" stopColor={E46_DIAL.bezelBottom} />
        </linearGradient>
      </defs>
      <circle r={97} fill={`url(#${bezel})`} />
      <circle r={90} fill={E46_DIAL.face} />
      <g style={{ filter: `drop-shadow(0 0 2px ${accent})` }}>
        {ticks.map((k, i) => (
          <line key={i} x1={k.x1} y1={k.y1} x2={k.x2} y2={k.y2} stroke={accent} strokeWidth={k.major ? 3.5 : 1.2} />
        ))}
        {ticks
          .filter((k) => k.n !== null)
          .map((k) => {
            const p = { x: k.x1 * (62 / 86), y: k.y1 * (62 / 86) };
            return (
              <text key={k.n} x={p.x} y={p.y} fill={accent} fontSize={17} fontWeight={700} textAnchor="middle" dominantBaseline="central">
                {k.n}
              </text>
            );
          })}
      </g>
      <text y={-30} fill={accent} fontSize={8} letterSpacing={2} opacity={0.75} textAnchor="middle" dominantBaseline="central">
        1/MIN ×1000
      </text>
      <rect x={-30} y={28} width={60} height={18} rx={3} fill={E46_DIAL.lcd} stroke={accent} strokeOpacity={0.5} />
      <text y={37} fill={accent} fontSize={11} fontWeight={700} fontFamily="var(--font-mono)" textAnchor="middle" dominantBaseline="central">
        {lcd}
      </text>
      <Hand deg={angles.h} len={46} tail={10} width={6} color={accent} />
      <Hand deg={angles.m} len={70} tail={12} width={4} color={accent} />
      <Hand deg={angles.s} len={80} tail={16} width={1.5} color={E46_DIAL.needle} />
      <circle r={7} fill={E46_DIAL.cap} stroke={E46_DIAL.capRing} strokeWidth={2} />
    </svg>
  );
}

function AnalogFace({ angles, numerals, seconds }: { angles: Angles; numerals: boolean; seconds: boolean }) {
  const ticks = useMemo(() => dialTicks(88, 10, 4), []);
  const ink = "currentColor";
  const accent = "var(--clock-accent)";
  return (
    <svg viewBox="-100 -100 200 200" className="h-full w-full" role="img" aria-label={numerals ? "Classic analog clock" : "Minimal analog clock"}>
      <circle r={94} fill="none" stroke={ink} strokeOpacity={numerals ? 0.9 : 0.5} strokeWidth={numerals ? 3 : 1.5} />
      {numerals &&
        ticks.map((k, i) => <line key={i} x1={k.x1} y1={k.y1} x2={k.x2} y2={k.y2} stroke={ink} strokeOpacity={k.major ? 0.9 : 0.45} strokeWidth={k.major ? 3 : 1} />)}
      {numerals &&
        ticks
          .filter((k) => k.n !== null)
          .map((k) => (
            <text key={k.n} x={k.x1 * (66 / 88)} y={k.y1 * (66 / 88)} fill={ink} fontSize={15} textAnchor="middle" dominantBaseline="central">
              {k.n}
            </text>
          ))}
      <Hand deg={angles.h} len={numerals ? 45 : 44} tail={numerals ? 8 : 0} width={numerals ? 7 : 5} color={ink} />
      <Hand deg={angles.m} len={numerals ? 70 : 68} tail={numerals ? 10 : 0} width={numerals ? 4 : 3} color={ink} />
      {seconds && <Hand deg={angles.s} len={78} tail={18} width={1.5} color={accent} />}
      <circle r={numerals ? 4 : 3} fill={accent} />
    </svg>
  );
}

function LcdFace({ hm, ss, ampm, date }: { hm: string; ss: string; ampm: string; date: string }) {
  return (
    <div className="flex h-full w-full items-center justify-center [container-type:size]">
      <div className="r-12 border-2 px-[6%] py-[4%] text-center" style={{ borderColor: "var(--clock-accent)", color: "var(--clock-accent)", boxShadow: "inset 0 0 12px color-mix(in srgb, var(--clock-accent) 40%, transparent)" }}>
        <div className="tabular-nums leading-none" style={{ fontFamily: "var(--font-mono)" }}>
          <span className="font-bold [font-size:clamp(1.2rem,22cqmin,6rem)]" style={{ textShadow: "0 0 6px var(--clock-accent)" }}>
            {hm}
          </span>
          <span className="ml-1 [font-size:clamp(0.6rem,9cqmin,2.5rem)]">{ss}</span>
        </div>
        <div className="mt-1 flex justify-between gap-3 [font-size:clamp(0.55rem,6cqmin,1.2rem)]">
          <span>{date}</span>
          <span>{ampm || "24H"}</span>
        </div>
      </div>
    </div>
  );
}

function StackFace({ hh, mm, ampm, date, seconds }: { hh: string; mm: string; ampm: string; date: string; seconds: number }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center [container-type:size]">
      <div className="font-extrabold tabular-nums leading-[0.9] [font-size:clamp(1.4rem,30cqmin,7rem)]">{hh}</div>
      <div className="font-extrabold tabular-nums leading-[0.9] [font-size:clamp(1.4rem,30cqmin,7rem)]" style={{ color: "var(--clock-accent)" }}>
        {mm}
      </div>
      <div className="mt-[3%] h-1 w-[56%] overflow-hidden rounded-full bg-white/15">
        <div className="h-full" style={{ width: `${((seconds / 59) * 100).toFixed(1)}%`, background: "var(--clock-accent)" }} />
      </div>
      <div className="mt-[3%] uppercase tracking-[0.3em] text-ink-2 [font-size:clamp(0.55rem,5cqmin,1rem)]">
        {date}
        {ampm ? ` · ${ampm}` : ""}
      </div>
    </div>
  );
}
