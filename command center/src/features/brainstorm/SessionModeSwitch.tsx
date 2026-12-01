import { Ear, MessagesSquare } from "lucide-react";
import type { SessionMode } from "./session-types";
import type { SessionModeSwitchProps } from "./session-types";

const MODES: { id: SessionMode; label: string; hint: string; Icon: typeof Ear }[] = [
  { id: "listen", label: "Listen", hint: "Just capture: nothing is answered or run", Icon: Ear },
  { id: "talk", label: "Talk it through", hint: "Tony talks back like a brainstorming partner (no tools run)", Icon: MessagesSquare },
];

/**
 * One-tap Listen / Talk switch (Section 9.3). Idle: picks the mode the next Start uses. Live:
 * switches the running session on the same note; the phrase in flight is kept.
 */
export function SessionModeSwitch({ mode, value, disabled, liveElsewhere, onSwitch }: SessionModeSwitchProps & { value: SessionMode }) {
  const current = mode === "idle" ? value : mode;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="radiogroup" aria-label="Brainstorm mode" className="inline-flex rounded-full border border-white/10 bg-[rgba(11,13,17,0.45)] p-0.5 backdrop-blur-md">
        {MODES.map(({ id, label, hint, Icon }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={current === id}
            disabled={disabled}
            title={hint}
            onClick={() => current !== id && onSwitch(id)}
            className={`flex h-8 items-center gap-1.5 rounded-full px-3 fs-12 transition-colors disabled:opacity-50 ${current === id ? "bg-amber/15 text-ink ring-1 ring-amber/60" : "text-ink-2 hover:text-ink"}`}
          >
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>
      {liveElsewhere && <span className="rounded-full border border-teal/40 px-2 py-0.5 font-mono fs-11 text-teal">{liveElsewhere}</span>}
    </div>
  );
}
