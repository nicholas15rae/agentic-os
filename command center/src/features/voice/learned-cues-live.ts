/**
 * Learned instant cues — the live side of `learned-cues.ts`. Everything stays on this device
 * (localStorage, wrapped in try/catch: a blocked store just means nothing is learned).
 *
 * The voice controller tells it about each line (`noteLine`): a line that went to the model is
 * remembered for `OBSERVE_WINDOW_MS`; if Nic then opens a section or picks a mode from the menu,
 * that pair is logged. When the log supports a suggestion, the controller's `onOffer` shows it
 * ("Want that instant?" with Make it instant / No buttons; a spoken yes / no answers it too). A yes
 * saves a learned fast cue in the "cues" collection, validated by `validateFastCue` like any cue.
 */
import { useSyncExternalStore } from "react";
import { collections } from "@/lib/cc-api";
import { useSettings } from "@/stores/settings";
import { LEARNED_CUES_DEFAULTS } from "./learned-cues-defaults";
import { useNav } from "@/stores/nav";
import { useModes } from "@/features/modes/modes-store";
import { useOs } from "@/features/os/os-store";
import { DEFAULT_ROUTING_CONFIG } from "@/features/dispatcher/router";
import type { CueWidget } from "@/features/cues/types";
import { fastCueCtx, fastCueDoc } from "@/features/cues/fast-cue-doc";
import { matchFastPath, validateFastCue, type FastHandlerId } from "./fast-path";
import { styleSlang } from "./fast-path-live";
import {
  appendLog,
  emptyStats,
  isLearnable,
  loggablePhrase,
  OBSERVE_WINDOW_MS,
  parseOfferAnswer,
  recordCueTurn,
  recordModelTurn,
  sanitizeLog,
  sanitizeStats,
  suggestFromLog,
  suggestionLine,
  type CueStats,
  type LogEntry,
  type Suggestion,
} from "./learned-cues";

const KEY_LOG = "cc.learnedCues.log";
const KEY_STATS = "cc.learnedCues.stats";
const KEY_DISMISSED = "cc.learnedCues.dismissed";
/** An open offer can be answered by voice for this long. */
export const OFFER_TTL_MS = 10 * 60_000;

function readJson(key: string): unknown {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function writeJson(key: string, v: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(v));
  } catch {
    /* storage blocked or full: learning is best-effort */
  }
}

const listeners = new Set<() => void>();
let version = 0;
const emit = () => {
  version++;
  for (const l of listeners) l();
};

const settings = () => ({ ...LEARNED_CUES_DEFAULTS, ...(useSettings.getState() as { learnedCues?: typeof LEARNED_CUES_DEFAULTS }).learnedCues });
const names = () => {
  const st = useSettings.getState();
  return [st.osName || "Tony", ...(st.wakeWords ?? [])];
};

export const readLog = (): LogEntry[] => sanitizeLog(readJson(KEY_LOG));
export const readStats = (): CueStats => sanitizeStats(readJson(KEY_STATS), Date.now());
export const readDismissed = (): Set<string> => {
  const raw = readJson(KEY_DISMISSED);
  return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string").slice(-200) : []);
};

/** Settings: forget everything learned so far (the log and the "no"s). Learned cues themselves stay. */
export function clearLearning(): void {
  writeJson(KEY_LOG, []);
  writeJson(KEY_DISMISSED, []);
  offer = null;
  emit();
}
export function resetStats(): void {
  writeJson(KEY_STATS, emptyStats(Date.now()));
  emit();
}

// ── Watching ───────────────────────────────────────────────────────────────────

let pending: { p: string; t: number } | null = null;

/**
 * Every line Tony handles. `model`: it went to a model turn (nothing deterministic answered it);
 * only those can be learned. Any other line closes the window, so an action is only paired with
 * the line right before it.
 */
export function noteLine(line: string, kind: "model" | "other", now = Date.now()): void {
  pending = null;
  if (kind !== "model" || !settings().learn) return;
  const p = loggablePhrase(line, names());
  if (p) pending = { p, t: now };
}

/** An action Nic took (opened a section, picked a mode). Logged against the pending line, if any. */
export function noteAction(action: FastHandlerId, now = Date.now()): void {
  const pend = pending;
  pending = null;
  if (!pend || now - pend.t > OBSERVE_WINDOW_MS || !isLearnable(action) || !settings().learn) return;
  writeJson(KEY_LOG, appendLog(readLog(), { p: pend.p, a: action, t: now }, now));
  emit();
  maybeOffer(now);
}

/** Is this phrase already instant (a fast cue or a built-in)? */
function taken(phrase: string): boolean {
  try {
    const cues = collections
      .snapshot<CueWidget>("cues")
      .filter((c) => c.fast && !c._deleted)
      .map((c) => ({ id: c.id, ...c.fast! }));
    return !!matchFastPath(phrase, { builtins: true, userCuesOn: true, userCues: cues, names: names(), slang: styleSlang(), fuzzyLearned: true });
  } catch {
    return false;
  }
}

/** The suggestion the log supports now, or null. */
export function currentSuggestion(now = Date.now()): Suggestion | null {
  return suggestFromLog(readLog(), { minRepeats: settings().minRepeats, dismissed: readDismissed(), taken, now });
}

// ── Offers ─────────────────────────────────────────────────────────────────────

let offer: { s: Suggestion; at: number } | null = null;
let offerSink: ((s: Suggestion, text: string) => void) | null = null;

/** The controller shows offers (a chat line with buttons). */
export function onOffer(fn: (s: Suggestion, text: string) => void): void {
  offerSink = fn;
}

function maybeOffer(now: number): void {
  if (!settings().suggest || !offerSink) return;
  if (offer && now - offer.at < OFFER_TTL_MS) return; // one at a time
  const s = currentSuggestion(now);
  if (!s) return;
  offer = { s, at: now };
  offerSink(s, suggestionLine(s));
}

export const openOffer = (now = Date.now()): Suggestion | null => (offer && now - offer.at < OFFER_TTL_MS ? offer.s : null);

/** A spoken / typed yes or no to the open offer → Tony's reply; null = not an answer (normal turn). */
export async function answerOffer(line: string, now = Date.now()): Promise<string | null> {
  const s = openOffer(now);
  if (!s) return null;
  const a = parseOfferAnswer(line);
  if (!a) return null;
  if (a === "no") {
    dismissSuggestion(s.phrase);
    return "No worries, I'll leave it.";
  }
  const r = await acceptSuggestion(s);
  return r.text;
}

export function dismissSuggestion(phrase: string): void {
  const d = readDismissed();
  d.add(phrase);
  writeJson(KEY_DISMISSED, [...d]);
  if (offer?.s.phrase === phrase) offer = null;
  emit();
}

/** Save the suggestion as a learned fast cue, through the same checks as any fast cue. */
export async function acceptSuggestion(s: Pick<Suggestion, "phrase" | "action">): Promise<{ ok: boolean; text: string }> {
  if (offer?.s.phrase === s.phrase) offer = null;
  const routing = useOs.getState().cfg?.routing ?? DEFAULT_ROUTING_CONFIG;
  const ctx = fastCueCtx(collections.snapshot<CueWidget>("cues"), names(), routing.agents ?? {});
  const check = validateFastCue({ phrase: s.phrase, target: s.action }, ctx);
  if (!check.ok || !isLearnable(s.action)) {
    emit();
    return { ok: false, text: `I can't make that one instant: ${check.errors[0] ?? "that action can't be a cue."}` };
  }
  try {
    await collections.create<CueWidget>("cues", fastCueDoc({ phrase: check.phrase, target: s.action, learned: true }));
  } catch (e) {
    emit();
    return { ok: false, text: `Couldn't save it: ${e instanceof Error ? e.message : String(e)}` };
  }
  emit();
  return { ok: true, text: `Done. “${check.phrase}” is instant now.` };
}

// ── Stats ──────────────────────────────────────────────────────────────────────

export function recordCue(source: "builtin" | "user" | "learned", ms: number): void {
  writeJson(KEY_STATS, recordCueTurn(readStats(), source, ms));
  emit();
}
export function recordModel(ms: number): void {
  writeJson(KEY_STATS, recordModelTurn(readStats(), ms));
}

/** Re-render on any change (Settings). */
export function useLearnedCues(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
    () => version,
  );
}

// ── Wiring ─────────────────────────────────────────────────────────────────────

let started = false;
/** Watch section opens and menu mode picks. Idempotent. */
export function startLearnedCueWatch(): void {
  if (started) return;
  started = true;
  // Defensive: a test double (or a store not built yet) without `subscribe` just means no watching.
  if (typeof useNav?.subscribe === "function")
    useNav.subscribe((s, prev) => {
      if (s.section !== prev.section && s.section !== "app") noteAction(`open.${s.section}` as FastHandlerId);
    });
  if (typeof useModes?.subscribe === "function")
    useModes.subscribe((s, prev) => {
      // A hydration (loaded flips) is not Nic picking a mode.
      if (prev.loaded && s.loaded && s.activeId !== prev.activeId) noteAction(`mode.${s.activeId}` as FastHandlerId);
    });
}
