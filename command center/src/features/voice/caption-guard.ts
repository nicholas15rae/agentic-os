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
  /** Free text the voice store carries: provider, `tool finance.ask`, latency, "privacy-diffused"... */
  meta?: string;
  /** "View in <agent> →" pill: the thread the turn was routed to. */
  link?: string;
  /** Comms thread key behind a "Jump to Thread" pill. */
  commsThread?: string;
  /** A dispatch packet under the reply: who its tasks target. */
  dispatch?: { tasks?: { targetAgent?: string }[] } | null;
  /** A dispatched packet's outcome: who its tasks targeted. */
  packet?: { results?: { targetAgent?: string }[] } | null;
}

/** Sections whose talk never floats (the Trading desk too: positions and P&L without a $ sign). */
export const PRIVATE_SECTIONS: ReadonlySet<string> = new Set(["vault", "finance", "wallet", "trading"]);

/**
 * Agent / thread keys whose turns are Vault / ID / Finance / Trading by definition, matched per word
 * of the key so "financer" (the dispatcher's id for Finance), "agent:vault" or "finance_tax" count.
 */
const PRIVATE_AGENT_WORD = /^(?:financ\w*|vault|wallet|ids?|identity|trading|trader)$/;

/**
 * Words that mark a Vault / ID / Finance line: the vault, identity documents, card and account
 * numbers, money owed and taxes. Deliberately broad: a missed caption is fine, a leaked one is not.
 */
const PRIVATE_WORDS =
  /\b(vault|passport|licen[cs]e|driver'?s|health card|SIN|social insurance|ID card|identity|card number|credit card|debit|cvv|cvc|expiry|pin|password|passcode|bank|account number|routing|iban|swift|invoice|receipt|expense|tax(es)?|hst|gst|finance|budget|balance|salary|payroll|owed|commission)\b/i;

/** A run of 6+ digits (allowing spaces or dashes): a card, account, SIN, ID or phone number. */
const LONG_NUMBER = /\d(?:[\s-]?\d){5,}/;

/** A masked card or account ("•••• 1234", "**** 1234", "xxxx-1234", "ending in 6411", "last four 1234"). */
const MASKED_NUMBER = /(?:[*•·xX]{2,}[\s-]?)+\d{2,4}\b|\b(?:ending|ends) (?:in |with )?\d{2,4}\b|\blast (?:four|4)\b/i;

/** A money amount: "$40", "$ 1,200.50", "CA$12", "€5", "40 dollars", "12 bucks", "300 CAD". */
const MONEY = /[$€£¥]\s?\d|\b\d[\d,.]*\s?(?:dollars?|bucks|cents|CAD|USD|EUR|GBP)\b/i;

/** An ID-like token: one to three letters glued to four or more digits ("AB1234567", "K-123456"). */
const ID_TOKEN = /\b[A-Z]{1,3}-?\d{4,}[A-Z]?\b/i;

/** A Finance / Vault / ID tool or route in a turn's metadata ("tool finance.ask", "vault.search", "vault.ids", "ids.lookup"). */
const PRIVATE_TOOL = /\b(?:finance|vault|wallet|ids?|identity)[._:/-][a-z_]+/i;

/** Is this text Vault / ID / Finance material (its words, or a number that could be one)? */
export function isPrivateText(text: string | null | undefined): boolean {
  if (!text) return false;
  return PRIVATE_WORDS.test(text) || LONG_NUMBER.test(text) || MASKED_NUMBER.test(text) || MONEY.test(text) || ID_TOKEN.test(text);
}

/** Is this agent / thread key private? Each word of it is checked ("financer", "agent:vault", "finance"). */
export const privateAgent = (k: string | null | undefined): boolean =>
  !!k &&
  k
    .toLowerCase()
    .split(/[^a-z]+/)
    .some((w) => PRIVATE_AGENT_WORD.test(w));

/**
 * A turn still streaming (or cut off mid-stream) has not been routed yet: its tool, link, dispatch
 * and final role arrive only when it finishes, and the tool events in between never reach it. So
 * its route is unknown, and unknown counts as private.
 */
export const isUnroutedTurn = (t: CaptionTurn | null | undefined): boolean => !!t?.meta && /^(?:streaming|interrupted|cut)\b/i.test(t.meta.trim());

/**
 * Is this turn Vault / ID / Finance material? By where it was routed (agent, thread, relay ends,
 * the section link, a dispatch target), by the tool that answered it (in `meta`), or by its words
 * and numbers. Unsure counts as private: a missed caption is fine, a leaked one is not.
 */
export function isPrivateTurn(t: CaptionTurn | null | undefined): boolean {
  if (!t) return false;
  for (const k of [t.thread, t.role, t.from, t.to, t.link]) if (privateAgent(k)) return true;
  if (t.commsThread && (PRIVATE_TOOL.test(t.commsThread) || privateAgent(t.commsThread))) return true;
  if (t.dispatch?.tasks?.some((x) => privateAgent(x.targetAgent))) return true;
  if (t.packet?.results?.some((x) => privateAgent(x.targetAgent))) return true;
  // `meta` is machine text (provider, latency): only its tool, privacy flag and words count.
  if (t.meta && (PRIVATE_TOOL.test(t.meta) || /privacy-diffused/i.test(t.meta) || PRIVATE_WORDS.test(t.meta))) return true;
  return isPrivateText(t.text);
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
  // An error can echo a failed Finance / Vault turn's request or its tool's output: guarded too.
  if (c.error) return guardCaption(c.error, { section: c.section, turn: c.lastAgent }) ?? ERROR_FALLBACK;
  const busy = c.state !== "idle" ? c.stateLabel : null;
  // A follow-up ("and last month?") right after a private reply belongs to that exchange.
  const privateExchange = isPrivateTurn(c.lastAgent);
  if (c.partial) {
    const said = privateExchange ? null : guardCaption(c.partial, { section: c.section });
    return said ? `“${said}”` : busy;
  }
  if (c.held?.length) {
    const said = privateExchange ? null : guardCaption(c.held.join(" "), { section: c.section });
    return said ? `Holding · “${said}”` : "Holding";
  }
  if (c.state === "speaking") {
    // Mid-stream the turn's route is not known yet: the state word until it is.
    if (isUnroutedTurn(c.lastAgent)) return c.stateLabel;
    return guardCaption(c.lastAgent?.text, { section: c.section, turn: c.lastAgent }) ?? c.stateLabel;
  }
  return busy;
}

/**
 * The bubble's caption during a just-listen session (fix list 3b): "Just listening", plus the
 * newest thing heard (its last 80 characters) when the guard lets it show. An error still wins. Pure.
 */
export function justListenBubbleCaption(c: BubbleCaptionInput & { label: string; parts: readonly string[] }): string | null {
  if (c.error) return bubbleCaption(c);
  const all = (c.partial || c.parts.join(" ")).replace(/\s+/g, " ").trim();
  if (!all) return `${c.label}…`;
  const tail = all.length > 80 ? `…${all.slice(-80).trimStart()}` : all;
  const said = isPrivateTurn(c.lastAgent) ? null : guardCaption(tail, { section: c.section });
  return said ? `${c.label} · “${said}”` : c.label;
}

/** Shown in place of an error line that is suppressed. */
export const ERROR_FALLBACK = "Something went wrong";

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
