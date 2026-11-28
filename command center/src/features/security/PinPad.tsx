import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Delete, Loader2 } from "lucide-react";
import { dots, keyFromEvent, needsOk, press, type PadKey, type PadState } from "./pin-pad";

/**
 * Section 25: a phone-style number pad. Large tap targets, typing digits on the keyboard works
 * anywhere on the screen, the dots fill as you go, and the last digit unlocks on its own (an OK key
 * shows only while the PIN's length is still unknown). Simple on purpose: the UI / branding pass
 * comes later.
 */
export function PinPad({
  length,
  minLength,
  disabled,
  busy,
  onSubmit,
  shake,
}: {
  length: number | null;
  minLength: number;
  disabled?: boolean;
  busy?: boolean;
  onSubmit: (pin: string) => void;
  /** Bump to clear the dots and shake them (a wrong PIN). */
  shake?: number;
}) {
  const [s, setS] = useState<PadState>({ digits: "" });
  const [shaking, setShaking] = useState(false);
  const live = useRef({ s, length, minLength, off: false, onSubmit });
  live.current = { s, length, minLength, off: !!disabled || !!busy, onSubmit };

  const hit = useCallback((k: PadKey) => {
    const c = live.current;
    if (c.off) return;
    const r = press(c.s, k, c.length, c.minLength);
    live.current.s = r.state;
    setS(r.state);
    if (r.submit) c.onSubmit(r.submit);
  }, []);

  // Typing works without clicking into anything.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keyFromEvent(e);
      if (!k) return;
      e.preventDefault();
      hit(k);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hit]);

  useEffect(() => {
    if (!shake) return;
    setS({ digits: "" });
    setShaking(true);
    const t = window.setTimeout(() => setShaking(false), 400);
    return () => window.clearTimeout(t);
  }, [shake]);

  const d = dots(s.digits.length, length, minLength);
  const ok = needsOk(length);
  const off = !!disabled || !!busy;
  const key = "grid h-16 place-items-center rounded-2xl text-2xl font-medium text-ink glass-thin transition-transform active:scale-95 disabled:opacity-40 select-none touch-manipulation";

  return (
    <div className="mt-4" data-testid="pin-pad">
      <div
        className={`flex h-6 items-center justify-center gap-3 ${shaking ? "pin-shake" : ""}`}
        role="status"
        aria-label={`${d.filled} of ${length ?? "your"} digits entered`}
      >
        {busy ? (
          <Loader2 size={18} className="animate-spin text-ink-3" />
        ) : (
          Array.from({ length: d.total }, (_, i) => (
            <span key={i} className={`h-3 w-3 rounded-full border ${i < d.filled ? "border-teal bg-teal" : "border-ink-3"}`} />
          ))
        )}
      </div>
      <div className="mx-auto mt-5 grid max-w-[18rem] grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((n) => (
          <button key={n} type="button" className={key} disabled={off} onClick={() => hit({ kind: "digit", d: n })}>
            {n}
          </button>
        ))}
        {ok ? (
          <button type="button" className={key} disabled={off || !s.digits} aria-label="Delete last digit" onClick={() => hit({ kind: "back" })}>
            <Delete size={22} />
          </button>
        ) : (
          <span aria-hidden />
        )}
        <button type="button" className={key} disabled={off} onClick={() => hit({ kind: "digit", d: "0" })}>
          0
        </button>
        {ok ? (
          <button type="button" className={key} disabled={off || s.digits.length < minLength} aria-label="Unlock" onClick={() => hit({ kind: "ok" })}>
            <Check size={22} />
          </button>
        ) : (
          <button type="button" className={key} disabled={off || !s.digits} aria-label="Delete last digit" onClick={() => hit({ kind: "back" })}>
            <Delete size={22} />
          </button>
        )}
      </div>
    </div>
  );
}
