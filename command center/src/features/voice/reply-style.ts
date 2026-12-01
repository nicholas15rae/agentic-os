/**
 * The style library's preferred reply style as one prompt line (no imports: the dispatcher's
 * agent catalogue reads it, and anything heavier would be an import cycle). Pure.
 */
export const REPLY_STYLE_MAX = 200;

/** " Nic's preferred reply style: short and blunt." — or "" when unset. Control characters dropped, capped. */
export function replyStyleLine(style: string | undefined): string {
  const s = String(style ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, REPLY_STYLE_MAX)
    .replace(/[.!\s]+$/, "");
  return s ? ` Nic's preferred reply style: ${s}.` : "";
}
