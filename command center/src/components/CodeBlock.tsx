import { useEffect, useRef, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { COPY_RESET_MS, afterCopy, copyLabel, writeClipboard, type CopyState } from "./code-block";

/**
 * A snippet (JSON, a header, a command) in a recessed well. Long lines scroll sideways inside the
 * block instead of widening the card, and a compact copy button sits in the corner. Theme tokens
 * only (well, ink, radius and font scale).
 */
export function CodeBlock({ code, label = "code", className = "" }: { code: string; label?: string; className?: string }) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const copy = async () => {
    const next = afterCopy(await writeClipboard(code));
    setState(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), COPY_RESET_MS);
  };

  const name = copyLabel(state, label);
  return (
    <div className={`well relative min-w-0 max-w-full r-8 ${className}`}>
      <pre
        tabIndex={0}
        aria-label={label}
        className="overflow-x-auto overscroll-x-contain whitespace-pre py-2 pl-2 pr-10 font-mono fs-11 leading-relaxed text-ink-2 [touch-action:pan-x_pan-y]"
      >
        <code>{code}</code>
      </pre>
      {/* 28 px to look at, ~44 px to hit with a thumb (the ::after pad). */}
      <button
        type="button"
        onClick={() => void copy()}
        title={name}
        aria-label={name}
        className={`pill-glass absolute right-1 top-1 !h-7 !w-7 !p-0 after:absolute after:-inset-2 after:content-[''] ${state === "copied" ? "text-teal" : state === "failed" ? "text-alert" : ""}`}
      >
        {state === "copied" ? <Check size={12} /> : state === "failed" ? <X size={12} /> : <Copy size={12} />}
      </button>
    </div>
  );
}
