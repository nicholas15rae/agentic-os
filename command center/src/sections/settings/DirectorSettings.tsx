import { Card, Empty, Field, Select } from "@/components/ui";
import { useSettings } from "@/stores/settings";
import { SecretRow } from "./os-ui";

export type BriefAssistantChoice = "gemini" | "local";

export const BRIEF_ASSISTANT_OPTIONS: { id: BriefAssistantChoice; label: string; hint: string }[] = [
  { id: "gemini", label: "Gemini", hint: "Google's model. The chat and the brief go to Google; the key stays on the PC." },
  { id: "local", label: "Local", hint: "Stays on this PC: only the PC's own model answers (never the droplet or a cloud model). If it's off, use the typed start." },
];

/** Settings → Integrations → AI & models → Director: "Brief assistant: Gemini / Local" (Talk it
 * through) and the Gemini key (the same keychain entry the Overseer's Gemini uses; desktop only, so
 * the phone's brief chat runs on the PC and the key never reaches the phone). */
export function DirectorSettingsCard({ desktop }: { desktop: boolean }) {
  const choice = useSettings((s) => (s.director?.briefAssistant === "local" ? "local" : "gemini"));
  const set = useSettings((s) => s.set);
  const hint = BRIEF_ASSISTANT_OPTIONS.find((o) => o.id === choice)?.hint ?? "";
  return (
    <Card title="Director" hint="The Director's “Talk it through” brief assistant on its first screen.">
      <Field label="Brief assistant">
        <Select value={choice} onChange={(e) => set({ director: { briefAssistant: e.target.value === "local" ? "local" : "gemini" } })} aria-label="Brief assistant">
          {BRIEF_ASSISTANT_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </Select>
      </Field>
      <p className="mt-1 fs-12 leading-snug text-ink-3">{hint}</p>
      {desktop ? (
        <SecretRow name="gemini" label="Gemini API key" hint="Shared with the Overseer's Gemini. GEMINI_API_KEY (environment or repo-root .env) takes priority over the keychain." />
      ) : (
        <Empty>The Gemini key is set on the PC (Settings there). The phone's brief chat runs through the PC.</Empty>
      )}
    </Card>
  );
}
