/**
 * Copy-button logic for CodeBlock (pure, testable). The button shows a tick for a moment after a
 * copy, a cross when the clipboard refused, then goes back to the copy icon.
 */

export type CopyState = "idle" | "copied" | "failed";

/** How long the tick / cross stays before the button resets. */
export const COPY_RESET_MS = 1500;

type ClipboardLike = { writeText: (text: string) => Promise<void> } | undefined | null;

const defaultClipboard = (): ClipboardLike => (typeof navigator === "undefined" ? undefined : navigator.clipboard);

/** Write text to the clipboard. False when there's no clipboard or the WebView refuses. Never throws. */
export async function writeClipboard(text: string, clipboard: ClipboardLike = defaultClipboard()): Promise<boolean> {
  if (!clipboard || typeof clipboard.writeText !== "function") return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The state after a copy attempt finished. */
export const afterCopy = (ok: boolean): CopyState => (ok ? "copied" : "failed");

/** Accessible label / tooltip for the button in each state. */
export function copyLabel(state: CopyState, what = "code"): string {
  if (state === "copied") return "Copied";
  if (state === "failed") return "Couldn't copy: the clipboard was refused";
  return `Copy ${what}`;
}
