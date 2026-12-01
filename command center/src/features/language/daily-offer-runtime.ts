/**
 * Section 15.5 (runtime): Tony offers today's lesson once a day, as a toast with Start / Tomorrow /
 * 3 days (daily-offer.ts has the rules). Checked a few minutes after the app opens, every ten
 * minutes after that, and straight away when Tony switches into Learning mode. Reads the library
 * only when the cheap checks pass. Start opens Language Hub → Learn with the lesson as the deck.
 */
import { useSettings } from "@/stores/settings";
import { useNav } from "@/stores/nav";
import { useToasts, type Toast } from "@/features/reminders/notify";
import { useModes } from "@/features/modes/modes-store";
import { LEARNING_MODE_ID } from "@/features/modes/modes";
import { useVoice } from "@/features/voice/voice-store";
import type { LangEntry } from "./contract";
import { langApi } from "./api";
import { buildDailyLesson, dailyLessonDue, dayKey, type DailyLesson } from "./daily";
import { OFFER_CHECK_MS, OFFER_SETTLE_MS, mayOfferToday, offerText, shouldOfferDaily } from "./daily-offer";
import { langName } from "./languages";
import { foreignSide } from "./library";
import { newKey, useHub, type DrillCard } from "./store";

/** Today's lesson as flashcards (the deck the Learn tab drills). Pure. */
export function lessonDeck(lesson: DailyLesson): DrillCard[] {
  return lesson.items.map((e) => {
    const f = foreignSide(e);
    return { key: newKey("d"), english: f.english, target: f.text, phonetic: e.phonetic_guide ?? "", lang: f.lang, entryId: e.id };
  });
}

/** Open Language Hub → Learn with today's lesson ready to drill. */
export function startDailyLesson(lesson: DailyLesson): void {
  const hub = useHub.getState();
  hub.setPrefs({ view: "learn", trackLang: lesson.lang });
  hub.setDeck(lessonDeck(lesson), "daily");
  useNav.getState().go("language");
}

export interface DailyOfferDeps {
  now?: () => number;
  /** The library (the hub's copy when it's loaded, else read once). */
  library?: () => Promise<LangEntry[]>;
  learningMode?: () => boolean;
  busy?: () => boolean;
  push?: (t: Omit<Toast, "id">) => string;
}

/** One check: makes the offer when it should. Returns whether it did. */
export async function checkDailyOffer(startedAt: number, d: DailyOfferDeps = {}): Promise<boolean> {
  const now = (d.now ?? Date.now)();
  const hub = useHub.getState();
  const enabled = useSettings.getState().dailyLessonOffer !== false;
  if (!mayOfferToday(enabled, hub.dailyOfferDay, hub.dailyDoneDay, hub.dailySnoozedUntil, now)) return false;
  const learningMode = (d.learningMode ?? (() => useModes.getState().activeId === LEARNING_MODE_ID))();
  const busy = (d.busy ?? (() => useVoice.getState().state !== "idle" || ["trading", "language"].includes(useNav.getState().section)))();
  // Don't read the library for an offer that can't be made yet.
  if (!shouldOfferDaily({ enabled, lastOfferDay: hub.dailyOfferDay, lessonDue: true, learningMode, busy, sinceStartMs: now - startedAt, now })) return false;
  let entries: LangEntry[];
  try {
    entries = d.library ? await d.library() : hub.libraryLoaded ? hub.library : await langApi.list();
  } catch {
    return false; // the library isn't reachable right now: try again later
  }
  const lang = hub.trackLang;
  const cur = useHub.getState();
  const lessonDue = dailyLessonDue({ entries, lang, snoozedUntil: cur.dailySnoozedUntil, doneDay: cur.dailyDoneDay }, now);
  if (!shouldOfferDaily({ enabled, lastOfferDay: cur.dailyOfferDay, lessonDue, learningMode, busy, sinceStartMs: now - startedAt, now })) return false;
  const lesson = buildDailyLesson(entries, lang, now);
  const { title, body } = offerText(lesson, langName(lang));
  cur.setPrefs({ dailyOfferDay: dayKey(now) });
  (d.push ?? useToasts.getState().push)({
    tone: "info",
    title,
    body,
    actions: [
      { label: "Start", run: () => startDailyLesson(lesson) },
      { label: "Tomorrow", run: () => useHub.getState().snoozeDaily("today") },
      { label: "3 days", run: () => useHub.getState().snoozeDaily("3days") },
    ],
  });
  return true;
}

/** Start the checks (App.tsx). Returns the uninstaller. */
export function installDailyOffer(d: DailyOfferDeps = {}): () => void {
  const startedAt = (d.now ?? Date.now)();
  let running = false;
  const check = () => {
    if (running) return;
    running = true;
    void checkDailyOffer(startedAt, d).finally(() => (running = false));
  };
  const settle = setTimeout(check, OFFER_SETTLE_MS);
  const every = setInterval(check, OFFER_CHECK_MS);
  // Switching into Learning mode brings the offer forward.
  const off = useModes.subscribe((s, prev) => {
    if (s.activeId === LEARNING_MODE_ID && prev.activeId !== LEARNING_MODE_ID) check();
  });
  return () => {
    clearTimeout(settle);
    clearInterval(every);
    off();
  };
}
