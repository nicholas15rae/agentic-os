/**
 * Learned instant cues (section pass, builds on Section 20.10). Pure — Vitest runs it directly.
 *
 * 1. Watch: a small LOCAL log of spoken phrase → the action that followed it (a section Nic opened,
 *    a mode he picked from the menu) right after a line that went to the model. Capped, the phrase
 *    only (normalised, ≤ 12 words), never a reply or message body, and never a line that looks
 *    like it holds a secret (long digit runs, an @, "password", "pin"…).
 * 2. Suggest: once one phrase led to the same action `minRepeats` times (on at least two days, and
 *    at least 75% of the times that phrase was logged), Tony offers to make it instant. A yes saves
 *    it as a learned fast cue (fast-path.ts `FastCueSpec.learned`), which then skips the model and
 *    matches close variations too.
 * 3. Measure: turns answered by cues (built-in / mine / learned) and an estimate of the time saved
 *    (the running average of model turns minus the cue's own time).
 *
 * Safety: the only learnable actions are `LEARNABLE` handlers (open a section, switch mode): UI only.
 * Anything that sends, pays, trades or touches OS controls can't be a target (`validateFastCue`).
 */
import { FAST_PHRASE_MAX, FAST_PHRASE_MAX_WORDS, FORBIDDEN_PHRASE, FAST_HANDLERS, isFastTarget, isForbiddenCueTarget, modeOfHandler, normalizeFastPhrase, sectionLabel, sectionOfHandler, type FastHandlerId } from "./fast-path";

export interface LogEntry {
  /** Normalised phrase. */
  p: string;
  /** The action that followed (a `FastHandlerId`). */
  a: FastHandlerId;
  /** When (ms). */
  t: number;
}

/** The log keeps at most this many entries (oldest dropped). */
export const LOG_MAX = 300;
/** …and nothing older than this. */
export const LOG_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;
/** A section / mode change counts for a line only within this long after it. */
export const OBSERVE_WINDOW_MS = 45_000;
/** Of the times a phrase was logged, at least this share must be the same action. */
export const AGREEMENT = 0.75;
export const MIN_REPEATS_FLOOR = 2;
export const MIN_REPEATS_CEIL = 10;
/** The "after N times" field's draft → a clamped value, or null while it isn't a number yet (empty). */
export function parseMinRepeats(draft: string): number | null {
  const n = Number(draft.trim());
  if (!draft.trim() || !Number.isFinite(n)) return null;
  return Math.min(MIN_REPEATS_CEIL, Math.max(MIN_REPEATS_FLOOR, Math.round(n)));
}

/** Only these can be learned: UI-only actions the controller can see happen. */
export const isLearnable = (a: string): a is FastHandlerId => isFastTarget(a) && a !== "reply" && !isForbiddenCueTarget(a) && (sectionOfHandler(a) !== null || modeOfHandler(a) !== null);

const SECRETISH = /\d{4,}|@|\b(?:password|passcode|passwd|pin|pin code|token|api key|secret|ssn|sin number|card number|account number|routing|cvv|otp|code is)\b/;

/**
 * Is this line safe and useful to log? Short enough to be a cue, no secrets-looking content, not
 * a send / money / trade line (those can never become cues anyway). Returns the normalised phrase.
 */
export function loggablePhrase(line: string, names: readonly string[]): string | null {
  const lower = line.toLowerCase();
  if (SECRETISH.test(lower)) return null;
  const p = normalizeFastPhrase(line, names);
  if (!p || p.length < 3 || p.length > FAST_PHRASE_MAX) return null;
  if (p.split(" ").length > FAST_PHRASE_MAX_WORDS) return null;
  if (FORBIDDEN_PHRASE.test(p)) return null;
  return p;
}

/** Append, drop entries that are too old, cap the size. Pure: returns a new array. */
export function appendLog(log: readonly LogEntry[], e: LogEntry, now = e.t): LogEntry[] {
  const kept = log.filter((x) => now - x.t <= LOG_MAX_AGE_MS);
  kept.push(e);
  return kept.length > LOG_MAX ? kept.slice(kept.length - LOG_MAX) : kept;
}

/** A log read back from storage: only well-formed, learnable entries survive. */
export function sanitizeLog(raw: unknown): LogEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is LogEntry => !!x && typeof x === "object" && typeof (x as LogEntry).p === "string" && typeof (x as LogEntry).t === "number" && isLearnable(String((x as LogEntry).a)))
    .map((x) => ({ p: x.p.slice(0, FAST_PHRASE_MAX), a: x.a, t: x.t }))
    .slice(-LOG_MAX);
}

export interface Suggestion {
  phrase: string;
  action: FastHandlerId;
  count: number;
  /** "every morning" / "every evening" when most of the times fell in that part of the day. */
  when: "morning" | "afternoon" | "evening" | null;
}

export interface SuggestOpts {
  minRepeats: number;
  /** Phrases Nic already said no to (normalised). */
  dismissed: ReadonlySet<string>;
  /** Phrases that already answer instantly (fast cues, built-ins): never offered again. */
  taken: (phrase: string) => boolean;
  now: number;
}

const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};
const partOfDay = (t: number): Suggestion["when"] => {
  const h = new Date(t).getHours();
  return h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "afternoon" : h >= 17 && h < 23 ? "evening" : null;
};

/** The best suggestion the log supports right now, or null. Pure. */
export function suggestFromLog(log: readonly LogEntry[], o: SuggestOpts): Suggestion | null {
  const min = Math.min(MIN_REPEATS_CEIL, Math.max(MIN_REPEATS_FLOOR, Number.isFinite(o.minRepeats) ? Math.round(o.minRepeats) : 3));
  const byPhrase = new Map<string, LogEntry[]>();
  for (const e of log) {
    if (o.now - e.t > LOG_MAX_AGE_MS) continue;
    const list = byPhrase.get(e.p) ?? [];
    list.push(e);
    byPhrase.set(e.p, list);
  }
  let best: Suggestion | null = null;
  for (const [phrase, entries] of byPhrase) {
    if (o.dismissed.has(phrase) || o.taken(phrase)) continue;
    const counts = new Map<FastHandlerId, LogEntry[]>();
    for (const e of entries) counts.set(e.a, [...(counts.get(e.a) ?? []), e]);
    for (const [action, hits] of counts) {
      if (!isLearnable(action) || hits.length < min || hits.length / entries.length < AGREEMENT) continue;
      if (new Set(hits.map((h) => dayKey(h.t))).size < 2) continue; // one burst isn't a habit
      const parts = hits.map((h) => partOfDay(h.t));
      const top = (["morning", "afternoon", "evening"] as const).find((p) => parts.filter((x) => x === p).length / parts.length >= 0.75) ?? null;
      if (!best || hits.length > best.count) best = { phrase, action, count: hits.length, when: top };
    }
  }
  return best;
}

/** "Finance" / "Builder mode": how an action reads in a sentence. */
export function actionLabel(a: FastHandlerId): string {
  const s = sectionOfHandler(a);
  if (s) return sectionLabel(s);
  const m = modeOfHandler(a);
  if (m) return (FAST_HANDLERS.find((h) => h.id === a)?.label ?? a).replace(/^Switch to /, "");
  return FAST_HANDLERS.find((h) => h.id === a)?.label ?? a;
}

/** "You say 'what's the damage' every morning for Finance. Want that instant?" Pure. */
export function suggestionLine(s: Suggestion): string {
  const when = s.when ? `every ${s.when}` : "a lot";
  return `You say “${s.phrase}” ${when} for ${actionLabel(s.action)}. Want that instant?`;
}

/** A yes / no to the "want that instant?" offer (the whole line). Pure. */
export function parseOfferAnswer(line: string): "yes" | "no" | null {
  const t = line.trim().toLowerCase().replace(/[.!?,]+/g, " ").replace(/\s+/g, " ").trim();
  if (/^(?:yes|yeah|yep|yup|sure|ok|okay|do it|go ahead|make it instant|yes please|yeah do it|sounds good)(?: please| tony| thanks)*$/.test(t)) return "yes";
  if (/^(?:no|nah|nope|not now|no thanks|leave it|dont|don t|never|skip it)(?: thanks| tony)*$/.test(t)) return "no";
  return null;
}

// ── Stats ──────────────────────────────────────────────────────────────────────

export interface CueStats {
  builtin: number;
  user: number;
  learned: number;
  /** Estimated ms saved in total. */
  savedMs: number;
  /** Running average of a model turn (line in → reply shown), ms, and how many samples. */
  modelAvgMs: number;
  modelSamples: number;
  since: number;
}

/** Used until a real model turn was measured. */
export const DEFAULT_MODEL_MS = 2500;

export const emptyStats = (now: number): CueStats => ({ builtin: 0, user: 0, learned: 0, savedMs: 0, modelAvgMs: DEFAULT_MODEL_MS, modelSamples: 0, since: now });

export function sanitizeStats(raw: unknown, now: number): CueStats {
  const e = emptyStats(now);
  if (!raw || typeof raw !== "object") return e;
  const r = raw as Partial<CueStats>;
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : d);
  return { builtin: num(r.builtin, 0), user: num(r.user, 0), learned: num(r.learned, 0), savedMs: num(r.savedMs, 0), modelAvgMs: num(r.modelAvgMs, DEFAULT_MODEL_MS) || DEFAULT_MODEL_MS, modelSamples: num(r.modelSamples, 0), since: num(r.since, now) };
}

/** One turn answered by a cue in `ms`. */
export function recordCueTurn(s: CueStats, source: "builtin" | "user" | "learned", ms: number): CueStats {
  const saved = Math.max(0, s.modelAvgMs - Math.max(0, ms));
  return { ...s, [source]: s[source] + 1, savedMs: s.savedMs + saved };
}

/** One model turn took `ms` (line in → reply shown). Average of the last ~50. */
export function recordModelTurn(s: CueStats, ms: number): CueStats {
  if (!Number.isFinite(ms) || ms <= 0 || ms > 120_000) return s;
  const n = Math.min(s.modelSamples, 49);
  const avg = s.modelSamples === 0 ? ms : (s.modelAvgMs * n + ms) / (n + 1);
  return { ...s, modelAvgMs: Math.round(avg), modelSamples: s.modelSamples + 1 };
}

/** "3.4 s", "2 min 5 s", "1 h 4 min". Pure. */
export function formatSaved(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${Math.round(ms / 100) / 10} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

// ── Undo (style library) ───────────────────────────────────────────────────────

export const UNDO_MAX = 20;
/** Push a snapshot onto an undo stack (a new array, capped). */
export function pushUndo<T>(stack: readonly T[], snap: T): T[] {
  const next = [...stack, snap];
  return next.length > UNDO_MAX ? next.slice(next.length - UNDO_MAX) : next;
}

/** A style-library entry list, cleaned: trimmed, capped, no empties, no duplicate "says". */
export function cleanEntries(list: readonly { says: string; means: string }[] | undefined): { says: string; means: string }[] {
  const seen = new Set<string>();
  const out: { says: string; means: string }[] = [];
  for (const e of list ?? []) {
    const says = String(e?.says ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 60);
    const means = String(e?.means ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 80);
    const k = says.toLowerCase();
    if (!says || !means || seen.has(k)) continue;
    seen.add(k);
    out.push({ says, means });
  }
  return out.slice(0, 100);
}

export { replyStyleLine } from "./reply-style";
