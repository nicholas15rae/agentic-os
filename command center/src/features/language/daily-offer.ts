/**
 * Section 15.5: Tony offers the daily five minutes himself (pure). A gentle once-a-day offer (a toast
 * with Start / Tomorrow / 3 days) when today's lesson is due (`dailyLessonDue`: something in it, not
 * finished today, not snoozed). Learning mode brings it forward; otherwise it waits a few minutes
 * after the app opens so it never lands on top of the start-up. Never more than once a day, never
 * while Tony is talking or on the Trading page, and a setting turns it off. Nothing here touches
 * Tony's prompt.
 */
import { dayKey, type DailyLesson } from "./daily";

/** Outside Learning mode, wait this long after the app opens before offering. */
export const OFFER_SETTLE_MS = 3 * 60_000;
/** How often the offer is re-checked (it still comes at most once a day). */
export const OFFER_CHECK_MS = 10 * 60_000;

export interface OfferInput {
  /** The setting (Language Hub → Learn → "Tony offers today's lesson"). */
  enabled: boolean;
  /** The local day the offer was last made, or null. */
  lastOfferDay: string | null;
  /** `dailyLessonDue` for the practice language right now. */
  lessonDue: boolean;
  /** Tony is in Learning mode. */
  learningMode: boolean;
  /** Something the offer must not interrupt (a live conversation, the Trading page). */
  busy: boolean;
  /** How long the app has been open. */
  sinceStartMs: number;
  now: number;
}

/** Whether to make the offer now. Pure. */
export function shouldOfferDaily(i: OfferInput): boolean {
  if (!i.enabled || !i.lessonDue || i.busy) return false;
  if (i.lastOfferDay === dayKey(i.now)) return false;
  return i.learningMode || i.sinceStartMs >= OFFER_SETTLE_MS;
}

/** The cheap checks before the library is read: off, offered today, finished today or snoozed. Pure. */
export function mayOfferToday(enabled: boolean, lastOfferDay: string | null, doneDay: string | null, snoozedUntil: number, now: number): boolean {
  const today = dayKey(now);
  return enabled && lastOfferDay !== today && doneDay !== today && snoozedUntil <= now;
}

/** The offer's words. Pure. */
export function offerText(lesson: Pick<DailyLesson, "items" | "due" | "minutes">, language: string): { title: string; body: string } {
  const n = lesson.items.length;
  const due = lesson.due ? `, ${lesson.due} due` : "";
  return {
    title: `Tony: five minutes of ${language}?`,
    body: `Today's lesson is ready: ${n} card${n === 1 ? "" : "s"}${due}, about ${lesson.minutes} min, from your saved words.`,
  };
}
