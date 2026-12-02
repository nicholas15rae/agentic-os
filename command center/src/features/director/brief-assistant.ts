/**
 * "Talk it through": one brief-model turn through the adapter, with a timeout and plain fallback
 * messages (pure but for the adapter call). Never throws: a failure is an outcome the panel shows,
 * with the typed start (title + preset Start) as the way on.
 */
import type { DirectorAdapter } from "./adapter";
import { BriefContractError, briefRequest, parseBriefReply, questionsAsked, type BriefAttachment, type BriefChatLine, type BriefPlan, type BriefProvider } from "./brief-contract";
import { withTimeout } from "./with-timeout";

/** How long the panel waits for one turn. Gemini answers in seconds (the PC caps the whole turn at 50 s, 15 s per model but the last;
 * the phone's wait for the PC adds a margin); a local model gets the Director's two minutes. */
export const BRIEF_TIMEOUT_MS: Record<BriefProvider, number> = { gemini: 60_000, local: 200_000 };

export const FALLBACK_HINT = "Use the typed start below: pick a preset and give it a title.";
/** Every Gemini model the key can use was busy (Google's 503 / 429), 12-02. */
export const BUSY_MESSAGE = "Gemini is busy right now. Try again in a minute.";
export const NO_KEY_MESSAGE = "There's no Gemini key yet (Settings → Integrations → AI & models → Director).";
export const OFFLINE_MESSAGE = "Gemini didn't answer: the PC may be offline.";
export const TIMEOUT_MESSAGE = "The brief assistant took too long to answer.";
export const CONFUSED_MESSAGE = "The brief assistant's answer didn't make sense.";
export const FAILED_MESSAGE = "The brief assistant couldn't answer.";
/** Local stays on the PC (Nic 12-02): when no model on the PC answers, the PC says exactly this. */
export const PC_MODEL_MESSAGE = "The PC's model isn't available right now.";

export type BriefOutcome = { kind: "questions"; questions: string[] } | { kind: "brief"; brief: BriefPlan } | { kind: "failed"; message: string };

/** A turn's error as the panel says it (pure): plain words, never a key, never a raw stack. */
export function briefErrorText(e: unknown, provider: BriefProvider): string {
  if (e instanceof BriefContractError) return CONFUSED_MESSAGE;
  const msg = (e instanceof Error ? e.message : typeof e === "string" ? e : "").trim();
  if (msg === TIMEOUT_MESSAGE) return TIMEOUT_MESSAGE;
  if (/^NO_KEY/.test(msg)) return NO_KEY_MESSAGE;
  if (/^BUSY/.test(msg)) return BUSY_MESSAGE;
  if (msg.includes(PC_MODEL_MESSAGE)) return PC_MODEL_MESSAGE;
  // Already a sentence from the adapter (the phone's "Couldn't reach the PC. Check the connection…"):
  // checked before the network words, which would otherwise match "connection" and blame the model.
  if (/^[A-Z][^:]*[.!?]$/.test(msg)) return msg;
  if (/^OFFLINE|error sending request|connect|dns|network|unreachable/i.test(msg)) return provider === "gemini" ? OFFLINE_MESSAGE : PC_MODEL_MESSAGE;
  return FAILED_MESSAGE;
}

/** One turn: send the chat (and a file only if Nic attached one), parse the reply against the
 * contract. Never throws. */
export async function runBriefTurn(a: DirectorAdapter, chat: BriefChatLine[], attachment: BriefAttachment | null = null, timeoutMs?: number): Promise<BriefOutcome> {
  const provider = a.briefAssistant.provider();
  try {
    const req = briefRequest(provider, chat, attachment);
    const r = await withTimeout(Promise.resolve().then(() => a.briefAssistant.turn(req)), timeoutMs ?? BRIEF_TIMEOUT_MS[provider], TIMEOUT_MESSAGE);
    const reply = parseBriefReply(r.raw, questionsAsked(chat));
    return reply.kind === "brief" ? { kind: "brief", brief: reply.brief } : { kind: "questions", questions: reply.questions };
  } catch (e) {
    return { kind: "failed", message: briefErrorText(e, provider) };
  }
}
