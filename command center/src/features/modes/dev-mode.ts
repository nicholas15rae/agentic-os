import { useModes } from "./modes-store";
import { shownText } from "@/lib/plain-words";

/**
 * Dev mode: the active Tony mode carries `debug_info` (the shipped Development mode; the same
 * switch ReportViews' full report detail and the TTS debug log use). Technical text (raw action / tool ids, stack traces,
 * JSON) shows only then; otherwise the screen gets plain words (lib/plain-words.ts).
 */
export const isDevMode = (): boolean => !!useModes.getState().effective.debug_info;
export const useDevMode = (): boolean => useModes((s) => !!s.effective.debug_info);

/** `show(text)`: the text as-is in Dev mode, plain words otherwise. */
export function usePlainText(): (text: string) => string {
  const dev = useDevMode();
  return (text: string) => shownText(text, dev);
}
