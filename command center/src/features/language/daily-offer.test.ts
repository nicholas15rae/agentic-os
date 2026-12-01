import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LangEntry } from "./contract";
import { dayKey } from "./daily";
import { DAY_MS } from "./srs";
import { OFFER_SETTLE_MS, mayOfferToday, offerText, shouldOfferDaily, type OfferInput } from "./daily-offer";
// The nav and voice stores need a browser when they load; this run has none (and the deps stub what they answer).
vi.mock("@/stores/nav", () => ({ useNav: { getState: () => ({ section: "command", go: () => undefined }) } }));
vi.mock("@/features/voice/voice-store", () => ({ useVoice: { getState: () => ({ state: "idle" }) } }));
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: () => "" }) } }));
import { checkDailyOffer, lessonDeck, resetDailyOfferCache, voiceBusy } from "./daily-offer-runtime";
import { useHub } from "./store";
import { useSettings } from "@/stores/settings";

const T0 = new Date(2026, 10, 30, 12, 0, 0).getTime();

const entry = (id: string, p: Partial<LangEntry> = {}): LangEntry => ({
  id,
  timestamp: T0 - DAY_MS * 30,
  source_lang: "en",
  target_lang: "it",
  source_text: "Good morning",
  translated_text: "Buongiorno",
  phonetic_guide: "bwon-JOR-no",
  context_note: null,
  category: "my_translation",
  favorite: false,
  mastery_status: "new",
  srs: null,
  ...p,
});

const base: OfferInput = { enabled: true, lastOfferDay: null, lessonDue: true, learningMode: false, busy: false, sinceStartMs: OFFER_SETTLE_MS, now: T0 };

describe("Section 15.5: when Tony offers the daily lesson", () => {
  it("offers when due, after the settle time", () => {
    expect(shouldOfferDaily(base)).toBe(true);
    expect(shouldOfferDaily({ ...base, sinceStartMs: 1000 })).toBe(false);
  });

  it("Learning mode brings it forward", () => {
    expect(shouldOfferDaily({ ...base, sinceStartMs: 1000, learningMode: true })).toBe(true);
  });

  it("never when off, not due, busy, or already offered today", () => {
    expect(shouldOfferDaily({ ...base, enabled: false })).toBe(false);
    expect(shouldOfferDaily({ ...base, lessonDue: false })).toBe(false);
    expect(shouldOfferDaily({ ...base, learningMode: true, lessonDue: false })).toBe(false);
    expect(shouldOfferDaily({ ...base, busy: true })).toBe(false);
    expect(shouldOfferDaily({ ...base, lastOfferDay: dayKey(T0) })).toBe(false);
    expect(shouldOfferDaily({ ...base, lastOfferDay: dayKey(T0 - DAY_MS) })).toBe(true);
  });

  it("cheap pre-checks: done today or snoozed", () => {
    expect(mayOfferToday(true, null, null, 0, T0)).toBe(true);
    expect(mayOfferToday(true, null, dayKey(T0), 0, T0)).toBe(false);
    expect(mayOfferToday(true, null, null, T0 + 1, T0)).toBe(false);
    expect(mayOfferToday(false, null, null, 0, T0)).toBe(false);
  });

  it("words", () => {
    const t = offerText({ items: [entry("a"), entry("b")], due: 1, minutes: 1 }, "Italian");
    expect(t.title).toBe("Tony: five minutes of Italian?");
    expect(t.body).toContain("2 cards, 1 due, about 1 min");
  });

  it("the deck is the lesson's foreign side", () => {
    const deck = lessonDeck({ lang: "it", items: [entry("a")], due: 1, minutes: 1 });
    expect(deck[0]).toMatchObject({ english: "Good morning", target: "Buongiorno", lang: "it", entryId: "a" });
  });
});

describe("checkDailyOffer", () => {
  beforeEach(() => {
    useHub.setState({ dailyOfferDay: null, dailyDoneDay: null, dailySnoozedUntil: 0, trackLang: "it", libraryLoaded: false, library: [] });
    useSettings.setState({ dailyLessonOffer: true });
    resetDailyOfferCache();
  });

  it("a leftover voice error doesn't count as busy; a live conversation does", () => {
    expect(voiceBusy("idle")).toBe(false);
    expect(voiceBusy("error")).toBe(false);
    for (const s of ["listening", "transcribing", "thinking", "confirming", "speaking", "holding"]) expect(voiceBusy(s)).toBe(true);
  });

  it("nothing due: the library is read once that day, again when Learning mode switches on", async () => {
    const library = vi.fn(async () => [] as LangEntry[]);
    const d = { ...deps(), library };
    expect(await checkDailyOffer(T0 - OFFER_SETTLE_MS, d)).toBe(false);
    expect(await checkDailyOffer(T0 - OFFER_SETTLE_MS, d)).toBe(false);
    expect(library).toHaveBeenCalledTimes(1);
    expect(await checkDailyOffer(T0 - OFFER_SETTLE_MS, { ...d, learningMode: () => true })).toBe(false);
    expect(library).toHaveBeenCalledTimes(2);
    // A changed library (the hub loaded it) is read again.
    useHub.setState({ library: [entry("a")] });
    expect(await checkDailyOffer(T0 - OFFER_SETTLE_MS, { ...d, library: async () => [entry("a")] })).toBe(true);
  });
  const deps = (push = vi.fn(() => "id")) => ({
    now: () => T0,
    library: async () => [entry("a")],
    learningMode: () => false,
    busy: () => false,
    looking: () => true,
    push,
    dismiss: vi.fn(),
  });

  it("offers once a day, with Start and snooze actions", async () => {
    const d = deps();
    expect(await checkDailyOffer(T0 - OFFER_SETTLE_MS, d)).toBe(true);
    expect(d.push).toHaveBeenCalledTimes(1);
    const toast = (d.push.mock.calls[0] as unknown as [{ sticky: boolean; actions: { label: string; run: () => void }[] }])[0];
    expect(toast.actions.map((a) => a.label)).toEqual(["Start", "Tomorrow", "3 days"]);
    expect(toast.sticky).toBe(true);
    toast.actions[1].run(); // Tomorrow: snoozes and closes the toast
    expect(d.dismiss).toHaveBeenCalledWith("id");
    expect(useHub.getState().dailySnoozedUntil).toBeGreaterThan(0);
    expect(useHub.getState().dailyOfferDay).toBe(dayKey(T0));
    expect(await checkDailyOffer(T0 - OFFER_SETTLE_MS, d)).toBe(false);
    expect(d.push).toHaveBeenCalledTimes(1);
  });

  it("a hidden or unfocused window: no offer, and the day isn't used up", async () => {
    const d = { ...deps(), looking: () => false };
    expect(await checkDailyOffer(T0 - OFFER_SETTLE_MS, d)).toBe(false);
    expect(d.push).not.toHaveBeenCalled();
    expect(useHub.getState().dailyOfferDay).toBeNull();
    expect(await checkDailyOffer(T0 - OFFER_SETTLE_MS, { ...d, looking: () => true })).toBe(true);
  });

  it("the setting turns it off", async () => {
    useSettings.setState({ dailyLessonOffer: false });
    const d = deps();
    expect(await checkDailyOffer(T0 - OFFER_SETTLE_MS, d)).toBe(false);
    expect(d.push).not.toHaveBeenCalled();
  });

  it("nothing in the lesson: no offer, and the day isn't used up", async () => {
    const d = { ...deps(), library: async () => [] };
    expect(await checkDailyOffer(T0 - OFFER_SETTLE_MS, d)).toBe(false);
    expect(useHub.getState().dailyOfferDay).toBeNull();
  });

  it("a snooze holds it off", async () => {
    useHub.setState({ dailySnoozedUntil: T0 + DAY_MS });
    const d = deps();
    expect(await checkDailyOffer(T0 - OFFER_SETTLE_MS, d)).toBe(false);
  });
});
