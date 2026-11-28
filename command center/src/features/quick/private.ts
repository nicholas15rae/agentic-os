/**
 * Lock-screen quick launch: which asks need the fingerprint before Tony answers from the locked
 * phone. The same lists as the gateway (lockscreen.py `private_ask`) and the desktop (agents.rs
 * `lockscreen_private`), with the same test cases. This copy only asks up front; the gateway and
 * the desktop enforce it whatever the phone sends.
 */
export type PrivateKind = "messages" | "email" | "calendar" | "finance" | "vault" | "trading" | "contacts";

const LISTS: [PrivateKind, RegExp][] = [
  ["messages", /\b(?:messages?|texts?|texted|sms|whatsapp|dms?|voicemails?|missed calls?|call log|reply to|text (?:him|her|them|back)|message (?:him|her|them)|read (?:me )?(?:my|the) (?:latest|last|new))\b/],
  ["messages", /\bwhat did \w+(?: \w+)? (?:say|send|text|write)\b/],
  ["email", /\b(?:gmail|inbox|e ?mails?|my mail)\b/],
  ["calendar", /\b(?:my (?:google )?calendar|google calendar|my agenda|my schedule|bookings?|auditions?)\b/],
  ["finance", /\b(?:finances?|money|receipts?|invoices?|invoic(?:e|ed|ing)|cheques?|checks? (?:from|to)|hst|gst|income|salary|wages?|paycheck|paycheque|bank(?:ing)?|accounts? balance|balance|expenses?|bookkeeping|taxe?s|budget(?:s|ing)?|refunds?|reimburse\w*|owe[sd]?|debts?|loans?|mortgage|rent|credit card|debit card|spent|spend|paid|unpaid|commissions?|payments?)\b/],
  ["finance", /\$\s?\d/],
  ["vault", /\b(?:vault|passwords?|passport|sin number|social insurance|id documents?|licen[cs]e number)\b/],
  ["trading", /\b(?:trades?|trading|stocks?|shares|portfolio|(?:my|open) positions?|(?:buy|sell|limit|stop|open|my) orders?|ibkr|interactive brokers|options? (?:chain|contract)|p ?and ?l|pnl|watchlist|kill switch|buy \d|sell \d)\b/],
  ["contacts", /\b(?:contacts?|phone ?book|phone numbers?|(?:his|her|their) (?:number|address|email)|address (?:of|for)|call (?:him|her|them|mom|dad)|ring \w+)\b/],
];

/** Lower case; letters, digits and `$` kept; other punctuation dropped; spaces collapsed. Pure. */
export function normalizeAsk(text: string): string {
  let out = "";
  for (const ch of text ?? "") {
    if (/[\p{L}\p{N}$]/u.test(ch)) out += ch.toLowerCase();
    else if (/\s/.test(ch)) out += " ";
  }
  return out.split(" ").filter(Boolean).join(" ");
}

/** Why this lock-screen ask needs the fingerprint first, else null. Pure. */
export function lockscreenPrivate(text: string): PrivateKind | null {
  const n = normalizeAsk(text);
  if (!n) return null;
  for (const [kind, rx] of LISTS) if (rx.test(n)) return kind;
  return null;
}

/** Tony's line for a private ask from the lock screen (lockscreen.py UNLOCK_LINE). */
export const UNLOCK_LINE = "That one's private, Nic. Touch the fingerprint sensor and I'll pick it up from there.";

/** A desktop / gateway answer that asks for the fingerprint. Pure. */
export function answerNeedsUnlock(r: Record<string, unknown> | null | undefined): boolean {
  return !!r && (r.needsUnlock === true || r.reason === "lockscreen-private");
}
