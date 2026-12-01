import { Card, Field, Input, Select } from "@/components/ui";
import { useSettings } from "@/stores/settings";
import { cleanPhrases, JUST_LISTEN_DEFAULTS, type JustListenSettings } from "@/features/voice/just-listen";
import { Toggle } from "./os-ui";

/** A comma-separated phrase list that saves on blur (re-keyed so it resets to the saved value). */
function PhraseInput({ value, onSave, label }: { value: string[]; onSave: (v: string[]) => void; label: string }) {
  const shown = value.join(", ");
  return (
    <Input
      key={shown}
      defaultValue={shown}
      aria-label={label}
      spellCheck={false}
      onBlur={(e) => {
        const next = cleanPhrases(e.target.value.split(","));
        if (next.join(", ") !== shown) onSave(next.length ? next : value);
      }}
    />
  );
}

/**
 * Settings → Voice & Triggers → Just listen (fix list 3b): the trigger phrases, the end cues and
 * the safety cap. Nothing here can turn off Tony's stop: a hard "stop", the orb and Esc always end it.
 */
export function JustListenCard() {
  const jl = useSettings((s) => s.justListen) ?? JUST_LISTEN_DEFAULTS;
  const set = useSettings((s) => s.set);
  const up = (p: Partial<JustListenSettings>) => set({ justListen: { ...jl, ...p } });
  return (
    <Card
      title="Just listen"
      hint="Say “just listen” and Tony keeps taking it in, with no time limit per sentence and no end-of-turn cut-off, until you say an end cue like “go ahead, Tony”. Then he answers the whole thing. “Stop”, “cut it”, the orb or Esc end it at once and send nothing."
    >
      <Toggle on={jl.enabled} onChange={(enabled) => up({ enabled })} label="Just listen mode" hint="Off: the trigger phrases are ordinary lines for Tony." />
      <div className="mt-2 grid gap-2">
        <Field label="Starts it (comma-separated)">
          <PhraseInput label="Just listen trigger phrases" value={jl.triggers} onSave={(triggers) => up({ triggers })} />
        </Field>
        <Field label="Ends it and sends (comma-separated)">
          <PhraseInput label="Just listen end cues" value={jl.endCues} onSave={(endCues) => up({ endCues })} />
        </Field>
        <Field label="Safety cap (a forgotten session ends, nothing sent)">
          <Select value={String(jl.maxMinutes)} onChange={(e) => up({ maxMinutes: Number(e.target.value) })} aria-label="Just listen safety cap">
            {[5, 10, 15, 20, 30, 45, 60].map((m) => (
              <option key={m} value={m}>
                {m} min{m === JUST_LISTEN_DEFAULTS.maxMinutes ? " (default)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <p className="mt-2 fs-11 text-ink-3">
        A trigger counts at the start of a line (“Hey Tony, just listen”); with more after it, only after a pause (“Just listen, I've been thinking…”). An end cue counts only at the end of a line, so “she said go ahead with it” stays part of your thought.
      </p>
      <button
        type="button"
        className="pill-glass mt-2 !h-8 text-xs"
        onClick={() => up({ ...JUST_LISTEN_DEFAULTS, triggers: [...JUST_LISTEN_DEFAULTS.triggers], endCues: [...JUST_LISTEN_DEFAULTS.endCues] })}
      >
        Reset to default
      </button>
    </Card>
  );
}
