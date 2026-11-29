/**
 * Honesty fix 3, confirmation loops (pure). Reading never asks permission; only sending, spending,
 * trading and deleting get a card, and for those a spoken "yes" answers Tony's question but never
 * replaces the tap on the card.
 */

/** The line starts as a read: check / find / read / search / look / show / a question. */
const READ_LEAD = /^(?:check|read|find|search|look(?:\s+(?:up|at|for|through|into|over))?|show(?:\s+me)?|pull\s+up|open|go\s+through|tell\s+me|see\s+if|scan|list|get\s+me|give\s+me|what|whats|what's|when|where|who|which|how|did|do|does|is|are|was|were|has|have|any)\b/i;

/** …and asks for an action after it ("…and reply yes", "…then delete it"). */
const CHAINED_ACTION =
  /\b(?:and|then|also|after that|plus)\s+(?:(?:please|go ahead and|can you|could you|then|just)\s+)*(?:cancel|delete|remove|erase|wipe|trash|send|reply|respond|forward|post|publish|tweet|share|upload|book|reserve|rsvp|buy|purchase|order|pay|transfer|refund|schedule|reschedule|move|create|add|invite|update|change|edit|rename|set|archive|mark|unsubscribe|block|approve|accept|decline|sign|text|e-?mail|message|dm|draft|write|tell (?:him|her|them))\b/i;

/**
 * A read request, whatever action words sit inside what it reads ("find the thread where I asked
 * Chris to move the shoot", "what did Sam say about cancelling?"). `s` has its filler stripped.
 */
export function isReadRequest(s: string): boolean {
  const t = s.trim().replace(/^(?:(?:hey|ok|okay|so|and|um|uh|also|alright|yo|now)[\s,]+)+/i, "");
  return READ_LEAD.test(t) && !CHAINED_ACTION.test(t);
}

/** Send / spend / trade / delete words. A Gmail draft or a calendar add is neither. */
const TAP_ONLY = /\b(?:send|sending|reply|forward|post|publish|tweet|share|upload|pay|paying|transfer|refund|buy|purchase|order|trade|sell|short|delete|remove|erase|wipe|trash|cancel|unsubscribe|archive|whatsapp|text)\b/i;
const NOT_SENT_TOOLS = new Set(["gmail.create_draft", "calendar.create_event"]);

export interface TapPlan {
  mutating: boolean;
  offer?: unknown;
  utterance: string;
  intent?: string;
  summary?: string;
  target: { kind: string; tool?: string };
}

/** This card is a send / spend / trade / delete: only a tap approves it. */
export function needsTap(plan: TapPlan): boolean {
  if (!plan.mutating || plan.offer) return false;
  if (plan.target.kind === "tool" && plan.target.tool && NOT_SENT_TOOLS.has(plan.target.tool)) return false;
  return [plan.utterance, plan.intent ?? "", plan.summary ?? "", plan.target.tool ?? ""].some((x) => TAP_ONLY.test(x));
}

/** What Tony says when a spoken yes meets a tap-only card. */
export const TAP_LINE = "Got it. That one needs a tap: hit Approve on the card when you're ready.";
