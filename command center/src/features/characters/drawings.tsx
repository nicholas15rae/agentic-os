import { useId, type ComponentType } from "react";

/**
 * UI fixes 2: each overlay character's drawing (inline SVG, original designs). Moving parts carry
 * classes the overlay animates (`char-body`, `char-eyes`, `char-coin`, see styles/index.css); the
 * motion is driven by `data-anim` on the wrapper, so nothing loops on its own.
 */
export type Drawing = ComponentType<{ title: string; level?: number }>;

/**
 * Section 28.5: what each mascot level adds to his look (levels in features/coins/levels.ts). They
 * stack: 1 a sparkle by the coin, 2 a basil sprig, 3 shades, 4 a crown (in place of the sprig). Pure.
 */
export function levelParts(level: number): { sparkle: boolean; basil: boolean; shades: boolean; crown: boolean } {
  const l = Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 0;
  return { sparkle: l >= 1, basil: l >= 2 && l < 4, shades: l >= 3, crown: l >= 4 };
}

/** A ruffled disc edge: a circle whose radius ripples `n` times. Pure. */
export function wavyCircle(cx: number, cy: number, r: number, amp: number, n: number, steps = 96): string {
  const pts: string[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const rr = r + amp * Math.sin(a * n);
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(2)} ${(cy + rr * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join("L")}Z`;
}

const RIM = wavyCircle(31.5, 33, 23.2, 0.8, 18);

/** Gabagool: a round, marbled slice with a cheeky face, holding a gold coin. */
function GabagoolDrawing({ title, level = 0 }: { title: string; level?: number }) {
  const id = useId().replace(/:/g, "");
  const meat = `gab-meat-${id}`;
  const coin = `gab-coin-${id}`;
  const look = levelParts(level);
  return (
    <svg viewBox="0 0 64 64" width="100%" height="100%" role="img" aria-label={title} className="overflow-visible">
      <defs>
        <radialGradient id={meat} cx="45%" cy="40%" r="62%">
          <stop offset="0%" stopColor="#f39aa6" />
          <stop offset="70%" stopColor="#e06a7c" />
          <stop offset="100%" stopColor="#b8445a" />
        </radialGradient>
        <radialGradient id={coin} cx="38%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#ffe48a" />
          <stop offset="60%" stopColor="#f5bf3a" />
          <stop offset="100%" stopColor="#c98a12" />
        </radialGradient>
      </defs>
      {/* Soft shadow on the ground. */}
      <ellipse cx="31" cy="60" rx="18" ry="2.6" fill="rgba(0,0,0,0.35)" />
      <g className="char-body">
        {/* Ruffled rim of the slice. */}
        <path d={RIM} fill="#a83a4f" />
        <circle cx="31.5" cy="33" r="21.5" fill={`url(#${meat})`} />
        {/* Marbling (the fat). */}
        <g fill="none" stroke="#fbe1e3" strokeLinecap="round" opacity="0.85">
          <path d="M16 26c4-3 7 1 11-1s5-5 9-4" strokeWidth="2.2" />
          <path d="M19 44c3 2 6-1 9 1s4 3 8 1" strokeWidth="1.8" />
          <path d="M40 46c2-2 5-1 7-3" strokeWidth="1.6" />
          <path d="M44 22c1 2 3 3 5 3" strokeWidth="1.4" />
          <circle cx="15.5" cy="35" r="1.4" fill="#fbe1e3" stroke="none" />
        </g>
        {/* Cheeks. */}
        <circle cx="19.5" cy="38" r="3.2" fill="#ff8fa3" opacity="0.7" />
        <circle cx="42.5" cy="38" r="3.2" fill="#ff8fa3" opacity="0.7" />
        {/* Eyes (blink together). */}
        <g className="char-eyes">
          <ellipse cx="24.5" cy="31" rx="3.6" ry="4.2" fill="#fff" />
          <ellipse cx="38" cy="31" rx="3.6" ry="4.2" fill="#fff" />
          <circle cx="25.4" cy="32" r="2" fill="#2a1418" />
          <circle cx="38.9" cy="32" r="2" fill="#2a1418" />
          <circle cx="26.1" cy="31.1" r="0.7" fill="#fff" />
          <circle cx="39.6" cy="31.1" r="0.7" fill="#fff" />
        </g>
        {/* A cheeky one-sided grin. */}
        <path d="M24.5 40.5c3 3.4 8.6 3.6 12.6-0.6" fill="none" stroke="#5a1e2a" strokeWidth="2" strokeLinecap="round" />
        <path d="M36.6 39.6l1.6-1.4" stroke="#5a1e2a" strokeWidth="1.8" strokeLinecap="round" />
        {/* Stubby arm to the coin. */}
        <path d="M47 41c2 1 3.5 2 4.5 3.5" stroke="#b8445a" strokeWidth="3.4" strokeLinecap="round" fill="none" />
        {/* Level-up looks (Section 28.5). Static: nothing here moves on its own. */}
        {look.basil && (
          <g data-level-part="basil">
            <path d="M31.5 11C27 10 24.5 6.5 25 3c4 0.8 6.8 4 6.5 8Z" fill="#4f9d4a" />
            <path d="M32 11c2-4 5.5-5.5 8.5-4.5-1.5 3.5-5 5.1-8.5 4.5Z" fill="#5fb258" />
            <path d="M31.3 10.5c-1.6-2-3.2-4-4.8-6M32.6 10.5c2-1.4 4-2.6 6.2-3.2" stroke="#2f6b2c" strokeWidth="0.7" fill="none" strokeLinecap="round" />
          </g>
        )}
        {look.crown && (
          <g data-level-part="crown">
            <path d="M22 12.5 24 4l4.2 4.6L31.5 2.5l3.3 6.1L39 4l2 8.5Z" fill={`url(#${coin})`} stroke="#a8730e" strokeWidth="1" strokeLinejoin="round" />
            <circle cx="31.5" cy="9.6" r="1.3" fill="#e0405a" />
            <circle cx="26" cy="10.4" r="0.9" fill="#3aa0d8" />
            <circle cx="37" cy="10.4" r="0.9" fill="#3aa0d8" />
          </g>
        )}
        {look.shades && (
          <g data-level-part="shades">
            <rect x="19.6" y="27.4" width="9.6" height="6.6" rx="2.6" fill="#17151c" />
            <rect x="33.2" y="27.4" width="9.6" height="6.6" rx="2.6" fill="#17151c" />
            <path d="M29.2 29.6h4" stroke="#17151c" strokeWidth="1.4" />
            <path d="M21.4 29.2l2.4-0.9M35 29.2l2.4-0.9" stroke="#ffffff" strokeWidth="0.9" strokeLinecap="round" opacity="0.55" />
          </g>
        )}
      </g>
      <g className="char-coin">
        <circle cx="51.5" cy="49" r="8.5" fill={`url(#${coin})`} stroke="#a8730e" strokeWidth="1.2" />
        <circle cx="51.5" cy="49" r="5.8" fill="none" stroke="#fff3c4" strokeWidth="0.8" opacity="0.7" />
        <path d="M54.2 46.3a3.7 3.7 0 1 0 0.6 4.3h-3" fill="none" stroke="#8a5c08" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      {look.sparkle && <path data-level-part="sparkle" d="M59.5 36.5l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1Z" fill="#fff3c4" stroke="#f5bf3a" strokeWidth="0.5" />}
    </svg>
  );
}

export const DRAWINGS: Record<string, Drawing> = {
  gabagool: GabagoolDrawing,
};
