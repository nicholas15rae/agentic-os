import { useEffect, useState } from "react";
import type { WidgetProps } from "@/core/widgets/types";
import { WidgetHeader } from "@/components/WidgetHeader";

/** How many notes (non-empty lines) for the app-icon badge. Pure. */
export const noteCount = (text: string) => text.split(/\r?\n/).filter((l) => l.trim()).length;

export default function QuickNotes({ config, setConfig, instanceId, setBadge }: WidgetProps<{ text: string }>) {
  const [text, setText] = useState(config.text);
  const [saved, setSaved] = useState(true);
  const count = noteCount(config.text ?? "");
  useEffect(() => setBadge?.(count ? String(count) : null), [count, setBadge]);

  // Debounced persist so typing doesn't write storage on every keystroke.
  useEffect(() => {
    if (text === config.text) return;
    setSaved(false);
    const t = setTimeout(() => {
      setConfig({ text });
      setSaved(true);
    }, 500);
    return () => clearTimeout(t);
  }, [text, config.text, setConfig]);

  return (
    <div className="flex h-full flex-col">
      <WidgetHeader title="Notes" status={<span className="label-caps text-ink-3">{saved ? "Saved" : "Saving…"}</span>} />
      <label htmlFor={`notes-${instanceId}`} className="sr-only">
        Quick notes
      </label>
      <textarea
        id={`notes-${instanceId}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Capture a thought…"
        className="well min-h-24 w-full flex-1 resize-none r-12 bg-transparent p-3 font-mono fs-13 leading-relaxed text-ink outline-none placeholder:text-ink-3 focus:ring-1 focus:ring-teal/60"
      />
    </div>
  );
}
