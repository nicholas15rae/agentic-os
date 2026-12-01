/**
 * Secrets rule for the floating bubble's caption (UI Phase 1 item 4, Overrides): the caption
 * floats over every page (and, later, over other apps), so it never shows a Vault, ID or Finance
 * turn. Those stay in their own sections. When a line is suppressed the bubble shows only the
 * state word ("Speaking"), never the text. Pure.
 */

export interface CaptionTurn {
  text?: string;
  thread?: string;
  role?: string;
  from?: string;
  to?: string;
  meta?: string;
}

/** Sections whose talk never floats. */
export const PRIVATE_SECTIONS: ReadonlySet<string> = new Set(["vault", "finance", "wallet"]);

/** Agents / threads whose turns are Finance by definition. */
const PRIVATE_AGENTS: ReadonlySet<string> = new Set(["finance", "vault", "wallet"]);

/**
 * Words that mark a Vault / ID / Finance line: the vault, identity documents, card and account
 * numbers, money owed and taxes. Deliberately broad: a missed caption is fine, a leaked one is not.
 */
const PRIVATE_WORDS =
  /\b(vault|passport|licen[cs]e|driver'?s|health card|SIN|social insurance|ID card|identity|card number|credit card|debit|cvv|cvc|expiry|pin|password|passcode|bank|account number|routing|iban|swift|invoice|receipt|expense|tax(es)?|hst|gst|finance|budget|balance|salary|payroll|owed|commission)\b/i;

/** A run of 6+ digits (allowing spaces or dashes): a card, account, ID or phone number. */
const LONG_NUMBER = /\d(?:[\s-]?\d){5,}/;

/** Is this text Vault / ID / Finance material? */
export function isPrivateText(text: string | null | undefined): boolean {
  if (!text) return false;
  return PRIVATE_WORDS.test(text) || LONG_NUMBER.test(text);
}

/** Is this turn Vault / ID / Finance material (by its agent, thread, meta or its words)? */
export function isPrivateTurn(t: CaptionTurn | null | undefined): boolean {
  if (!t) return false;
  for (const k of [t.thread, t.role, t.from, t.to]) if (k && PRIVATE_AGENTS.has(k.toLowerCase())) return true;
  return isPrivateText(t.meta) || isPrivateText(t.text);
}

export interface BubbleCaptionInput {
  error: string | null;
  partial: string;
  held: string[] | null;
  /** The voice state and its STATE_LABEL word (shown in place of a suppressed line). */
  state: string;
  stateLabel: string;
  lastAgent: CaptionTurn | null | undefined;
  section: string;
}

/**
 * The bubble's one-line caption: the error, what Nic is saying, what is held, Tony's reply while
 * he speaks, else the state word. A Vault / ID / Finance line is replaced by the state word. Pure.
 */
export function bubbleCaption(c: BubbleCaptionInput): string | null {
  if (c.error) return c.error;
  const busy = c.state !== "idle" ? c.stateLabel : null;
  if (c.partial) {
    const said = guardCaption(c.partial, { section: c.section });
    return said ? `“${said}”` : busy;
  }
  if (c.held?.length) {
    const said = guardCaption(c.held.join(" "), { section: c.section });
    return said ? `Holding · “${said}”` : "Holding";
  }
  if (c.state === "speaking") return guardCaption(c.lastAgent?.text, { section: c.section, turn: c.lastAgent }) ?? c.stateLabel;
  return busy;
}

/**
 * The caption the bubble may show for a line, or null. On a private section nothing is captioned;
 * elsewhere a private turn (or what Nic is saying, `partial`) is dropped.
 */
export function guardCaption(text: string | null | undefined, opts: { section?: string; turn?: CaptionTurn | null } = {}): string | null {
  if (!text) return null;
  if (opts.section && PRIVATE_SECTIONS.has(opts.section)) return null;
  if (opts.turn ? isPrivateTurn({ ...opts.turn, text }) : isPrivateText(text)) return null;
  return text;
}
