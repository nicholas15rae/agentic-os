/**
 * Section 27.1, Share to Tony (pure): where something shared from another Android app should go.
 *
 * The phone's share sheet hands Gabagoul photos, receipts, PDFs, scripts, videos, links or text.
 * Each gets a default destination and the others it may go to; Nic confirms (or changes) it on a
 * quick card before anything is sent. Files go through the gateway's existing upload (stored on the
 * desktop, never a cloud), so the gateway's limits apply.
 */

export type ShareDest = "tony" | "finance" | "scene-reader" | "director" | "ideas";

/** One item from the share sheet: a file copied into the app's cache, or plain text / a link. */
export interface SharedItem {
  /** App-cache path of the copied file (absent for text). */
  path?: string;
  name: string;
  mime: string;
  size: number;
  text?: string;
}

export const DEST_LABEL: Record<ShareDest, string> = {
  tony: "Ask Tony (he looks)",
  finance: "Finance scan",
  "scene-reader": "Scene Reader (script)",
  director: "Director media",
  ideas: "Idea board",
};

/** The gateway's upload cap (command_center_api.py MAX_UPLOAD). */
export const UPLOAD_MAX = 15 * 1024 * 1024;
/** Videos: the gateway's video cap (MAX_VIDEO_UPLOAD, live after its next restart). */
export const VIDEO_MAX = 100 * 1024 * 1024;

const FINANCE_WORDS = /receipt|invoice|bill|statement|stub|cheque|check|e-?transfer|interac|payment|tax/i;
const SCRIPT_WORDS = /script|sides|scene|screenplay|audition|self-?tape|callback|draft|pages/i;
const SCRIPT_EXT = /\.(fountain|fdx|txt|rtf|docx?)$/i;

export const isLink = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

/** Where this item may go, best first. Empty: not something Gabagoul takes. */
export function destsFor(it: SharedItem): ShareDest[] {
  const mime = it.mime.toLowerCase();
  if (!it.path) return it.text?.trim() ? ["ideas"] : [];
  // Section 33: any photo can go to Tony first (he says what it is and offers the next step).
  if (mime.startsWith("image/")) return FINANCE_WORDS.test(it.name) ? ["finance", "tony", "director", "ideas"] : SCRIPT_WORDS.test(it.name) ? ["director", "tony", "finance", "ideas"] : ["tony", "finance", "director", "ideas"];
  if (mime === "application/pdf") return SCRIPT_WORDS.test(it.name) && !FINANCE_WORDS.test(it.name) ? ["scene-reader", "finance", "ideas"] : FINANCE_WORDS.test(it.name) ? ["finance", "scene-reader", "ideas"] : ["scene-reader", "finance", "ideas"];
  if (mime.startsWith("video/")) return ["director"];
  if (mime.startsWith("audio/")) return ["director"];
  if (mime.startsWith("text/") || SCRIPT_EXT.test(it.name)) return ["scene-reader", "ideas"];
  return [];
}

export const defaultDest = (it: SharedItem): ShareDest | null => destsFor(it)[0] ?? null;

/** Why this item can't go to `dest` right now, or null when it can. */
export function blocked(it: SharedItem, dest: ShareDest): string | null {
  if (!destsFor(it).includes(dest)) return "Not something that place takes.";
  if (!it.path) return null;
  const mime = it.mime.toLowerCase();
  const cap = mime.startsWith("video/") ? VIDEO_MAX : UPLOAD_MAX;
  if (it.size > cap) return `Too big for the phone link (${mb(it.size)}; up to ${mb(cap)}).`;
  // The gateway takes images, PDFs, audio and plain text (videos after its next restart).
  if (!(mime.startsWith("image/") || mime === "application/pdf" || mime.startsWith("audio/") || mime.startsWith("text/plain") || mime.startsWith("video/"))) {
    return "That file type can't be uploaded yet (images, PDFs, audio, plain text, video).";
  }
  return null;
}

export const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;

/** A short title for an idea from shared text: the first line, or the link's host + path. */
export function ideaTitle(text: string): string {
  const t = text.trim();
  if (isLink(t)) {
    try {
      const u = new URL(t);
      return `${u.hostname.replace(/^www\./, "")}${u.pathname === "/" ? "" : u.pathname}`.slice(0, 80);
    } catch {
      /* fall through */
    }
  }
  const first = t.split(/\r?\n/)[0] ?? "";
  return first.length > 80 ? `${first.slice(0, 77).trimEnd()}…` : first;
}

/** Finance scan kind from a file name (receipt unless it says otherwise). */
export function scanKindFor(name: string): "receipt" | "invoice" | "check" | "etransfer" | "paystub" {
  if (/stub|payslip|pay\s?slip/i.test(name)) return "paystub";
  if (/e-?transfer|interac/i.test(name)) return "etransfer";
  if (/cheque|\bcheck\b/i.test(name)) return "check";
  if (/invoice|bill|statement/i.test(name)) return "invoice";
  return "receipt";
}
