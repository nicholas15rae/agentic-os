/**
 * Honesty fix 4, smart end of turn (pure). Silero / the level gate find the pause; this checks the
 * words so far. A line that sounds unfinished ("and", "um", "so", "for the", a dangling name) gets
 * up to ~1.5 s (Patient mode 2 s) to go on; a clearly finished one ends at the normal pause.
 */

/** Settings → Voice detection: the end-of-speech pause slider's range (default stays 700 ms). */
export const END_PAUSE_MIN_MS = 400;
export const END_PAUSE_MAX_MS = 2000;
/** The whole pause allowed after an unfinished-sounding line (Patient mode: the longer one). */
export const UNFINISHED_WAIT_MS = 1500;
export const PATIENT_WAIT_MS = 2000;
/** Patient mode also lengthens the normal pause by this much. */
export const PATIENT_EXTRA_MS = 300;

/** Words a sentence doesn't end on: conjunctions, fillers, articles, prepositions, possessives. */
const DANGLING = new Set([
  "and", "or", "but", "so", "because", "cause", "cuz", "if", "then", "than", "that", "which", "who", "whose", "where", "when", "while", "since", "until", "unless", "although", "though",
  "um", "uh", "er", "erm", "hmm", "uhh", "umm", "like", "well",
  "the", "a", "an", "my", "your", "his", "her", "their", "our", "its", "this", "these", "those", "some", "any", "every",
  "to", "for", "of", "with", "about", "at", "in", "on", "from", "by", "into", "onto", "over", "under", "between", "after", "before", "around", "through", "via", "per",
  "is", "are", "was", "were", "be", "been", "am", "can", "could", "should", "would", "will", "did", "do", "does", "have", "has", "had", "i", "i'm", "im", "we", "you", "it's", "let's", "lets",
  "also", "plus", "maybe", "just", "really", "very", "mr", "mrs", "ms", "dr", "saint", "st",
]);

/** Fillers that, alone, mean you're still thinking ("um…"). */
const FILLER_ONLY = /^(?:(?:um+|uh+|er+|erm|hmm+|so|and|well|like|okay so|ok so)[\s,.…-]*)+$/i;

export type EndVerdict = "finished" | "unfinished" | "unknown";

/** What the words so far say about the turn (pure). Empty / no words = unknown (the pause alone decides). */
export function turnVerdict(words: string): EndVerdict {
  const t = words.trim();
  if (!t) return "unknown";
  if (/(?:\.\.\.|…|,|-|–|—)\s*$/.test(t)) return "unfinished";
  if (FILLER_ONLY.test(t)) return "unfinished";
  const toks = t.toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, " ").split(/\s+/).filter(Boolean);
  const last = toks[toks.length - 1] ?? "";
  if (DANGLING.has(last)) return "unfinished";
  // A name cut short: "…email from Chri" / "…ask St". One or two letters after a preposition.
  const prev = toks[toks.length - 2] ?? "";
  if (last.length <= 2 && /^(?:from|to|with|for|about|ask|tell|call|text|email)$/.test(prev)) return "unfinished";
  return "finished";
}

/**
 * The pause that ends the turn now (pure). `base`: the slider (ms). Unfinished → the long wait;
 * finished or unknown → the normal pause. Patient mode waits longer for both.
 */
export function endPauseMs(base: number, verdict: EndVerdict, patient: boolean): number {
  const b = Math.min(END_PAUSE_MAX_MS, Math.max(END_PAUSE_MIN_MS, base)) + (patient ? PATIENT_EXTRA_MS : 0);
  if (verdict === "unfinished") return Math.max(b, patient ? PATIENT_WAIT_MS : UNFINISHED_WAIT_MS);
  return b;
}

/** Barge-in that joins what you said: talking on just after Tony starts carries your line on. */
export const BARGE_JOIN_MS = 8000;
/** A line that opens like a new command or a correction is its own turn, never joined. */
const NEW_TURN = /^(?:no\b|nope|actually|stop|wait|hold on|never ?mind|forget (?:it|that)|instead|cancel|scratch that|hey\b|ok(?:ay)? (?:tony|so)|tony\b)/i;

/**
 * Your earlier line plus what you said over Tony, when you were still going (pure): within
 * `BARGE_JOIN_MS` of your earlier line, and not a fresh command. Otherwise null (its own turn).
 */
export function joinBarge(prev: { text: string; at: number } | null, said: string, now: number, osName = "Tony"): string | null {
  if (!prev || !prev.text.trim() || !said.trim()) return null;
  if (now - prev.at > BARGE_JOIN_MS) return null;
  const s = said.trim();
  if (NEW_TURN.test(s) || new RegExp(`^(?:hey\s+)?${osName}\b`, "i").test(s)) return null;
  const head = prev.text.trim().replace(/[.?!]+$/, "");
  return `${head} ${s.charAt(0).toLowerCase()}${s.slice(1)}`;
}
