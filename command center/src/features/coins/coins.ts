/**
 * Section 28, Gabagool coins (pure). A reward loop tied to real progress:
 * - Tell Tony you finished something ("I finished the self-tape", "sent the invoice", "good day")
 *   and you earn coins (amounts per kind are yours to set). Daily power-ups at 3 / 5 / 10 things,
 *   streak bonuses at 3 / 7 / 14 / 30 days in a row.
 * - A "just for me" fund in Finance: a share of every income payment, kept apart from bills.
 * - Coins unlock that fund: each coin lets you spend `perCoin` dollars of it on yourself; a spend
 *   is logged in Finance as a normal (Personal) expense.
 * Points only: never money, crypto or tokens; can't be bought or transferred; rename them freely.
 * Healthy by design: nothing ever takes coins away except spending them on yourself.
 *
 * Fix pass 12-01 (item 5): the gateway owns the ledger (coins_api.py, the same kv row). It pays
 * automatically for real records (a receipt logged, an estimate or invoice sent, a to-do ticked
 * done), Tony's `tony.award_coins` tool, and the phone's gym check-in; anything the app can't see
 * becomes a claim card that pays only on Nic's yes. `award` below is the same rules, kept as the
 * reference the gateway mirrors (and for the tests). The tables here mirror coins_api.py.
 */

export type CoinKind = "task" | "workout" | "audition" | "job" | "invoice" | "lines" | "goodday" | "receipt" | "estimate" | "gym";

/** Every kind, in the gateway's order (coins_api.KINDS). */
export const COIN_KINDS: readonly CoinKind[] = ["task", "workout", "audition", "job", "invoice", "lines", "goodday", "receipt", "estimate", "gym"];

export const KIND_LABEL: Record<CoinKind, string> = {
  task: "Finished a task",
  workout: "Workout",
  audition: "Audition / self-tape",
  job: "Job or gig done",
  invoice: "Invoice sent",
  lines: "Lines learned",
  goodday: "A good day",
  receipt: "Receipt logged",
  estimate: "Estimate sent",
  gym: "Gym visit",
};

export const DEFAULT_RULES: Record<CoinKind, number> = { task: 1, workout: 3, audition: 5, job: 5, invoice: 3, lines: 3, goodday: 2, receipt: 1, estimate: 3, gym: 3 };
/** Most payouts of one kind per day (0 = none). Settings can change them. */
export const DEFAULT_CAPS: Record<CoinKind, number> = { task: 10, workout: 2, audition: 3, job: 3, invoice: 5, lines: 2, goodday: 1, receipt: 5, estimate: 5, gym: 1 };
/** The app can see the evidence for these (a record, or the phone's gym check-in); the rest ask on a card. */
export const VERIFIABLE: ReadonlySet<CoinKind> = new Set<CoinKind>(["task", "receipt", "estimate", "invoice", "gym"]);

/** A gym's place (Settings); only compared on the phone. */
export interface GymPlace {
  name: string;
  lat: number;
  lng: number;
}

export interface GymSettings {
  places: GymPlace[];
  /** Minutes inside the gym's fence before a visit counts (once a day). */
  minutes: number;
  /** The backup: the gym app's check-in notification (Android notification access). */
  notify: { on: boolean; package: string; text: string };
}

export const DEFAULT_GYM: GymSettings = { places: [], minutes: 20, notify: { on: false, package: "com.lafitness.lafitness", text: "check(ed)? ?in|welcome" } };

export interface CoinEvent {
  at: number;
  kind: CoinKind | "streak" | "powerup" | "spend";
  coins: number;
  label: string;
}

export interface CoinsState {
  /** Nic's on / off switch (Settings). Off: nothing is detected or shown. */
  enabled: boolean;
  /** Paused: shown, but nothing earns (a holiday, a hard week). */
  paused: boolean;
  /** The Easter egg was found (secret phrase, Gabagool mode, or the first coin). */
  discovered: boolean;
  /** What they're called. */
  name: string;
  balance: number;
  lifetime: number;
  rules: Record<CoinKind, number>;
  /** Today (YYYY-MM-DD) and how many things were done. */
  day: string;
  today: number;
  /** Days in a row with at least one thing done. */
  streak: number;
  bestStreak: number;
  /** "Just for me": % of every income payment. */
  fundPct: number;
  /** Dollars of the fund one coin unlocks. */
  perCoin: number;
  /** Spent from the fund so far. */
  spent: number;
  /** Section 28.5: the mascot levels up as coins are earned (looks and a line). Off: he keeps his first look. */
  levelUps: boolean;
  /** Most payouts of one kind per day. */
  caps: Record<CoinKind, number>;
  /** Pay automatically for real records (receipts, estimates, invoices, to-dos ticked done). */
  auto: boolean;
  gym: GymSettings;
  /** The optional nightly wrap-up (phone): off by default. */
  wrapUp: { on: boolean; time: string };
  log: CoinEvent[];
}

export const DEFAULT_COINS: CoinsState = {
  enabled: true,
  paused: false,
  discovered: false,
  name: "Gabagool coins",
  balance: 0,
  lifetime: 0,
  rules: DEFAULT_RULES,
  day: "",
  today: 0,
  streak: 0,
  bestStreak: 0,
  fundPct: 10,
  perCoin: 1,
  spent: 0,
  levelUps: true,
  caps: DEFAULT_CAPS,
  auto: true,
  gym: DEFAULT_GYM,
  wrapUp: { on: false, time: "21:30" },
  log: [],
};

export const LOG_MAX = 100;
export const DAILY_POWERUPS: Record<number, number> = { 3: 2, 5: 3, 10: 5 };
export const STREAK_BONUS: Record<number, number> = { 3: 5, 7: 10, 14: 20, 30: 50 };

/** Fill anything missing or bad in a stored state (older versions, hand edits). */
export function normalize(raw: unknown): CoinsState {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<CoinsState>;
  const num = (v: unknown, d: number, min = 0, max = 1e9) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);
  const rules = { ...DEFAULT_RULES };
  for (const k of COIN_KINDS) rules[k] = Math.round(num(r.rules?.[k], DEFAULT_RULES[k], 0, 100));
  const caps = { ...DEFAULT_CAPS };
  for (const k of COIN_KINDS) caps[k] = Math.round(num(r.caps?.[k], DEFAULT_CAPS[k], 0, 50));
  return {
    enabled: r.enabled !== false,
    paused: r.paused === true,
    discovered: r.discovered === true,
    name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 40) : DEFAULT_COINS.name,
    balance: Math.round(num(r.balance, 0)),
    lifetime: Math.round(num(r.lifetime, 0)),
    rules,
    day: typeof r.day === "string" ? r.day : "",
    today: Math.round(num(r.today, 0)),
    streak: Math.round(num(r.streak, 0)),
    bestStreak: Math.round(num(r.bestStreak, 0)),
    fundPct: num(r.fundPct, DEFAULT_COINS.fundPct, 0, 50),
    perCoin: num(r.perCoin, DEFAULT_COINS.perCoin, 0.1, 100),
    spent: num(r.spent, 0),
    levelUps: r.levelUps !== false,
    caps,
    auto: r.auto !== false,
    gym: normalizeGym(r.gym),
    wrapUp: { on: r.wrapUp?.on === true, time: typeof r.wrapUp?.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.wrapUp.time) ? r.wrapUp.time : "21:30" },
    log: Array.isArray(r.log) ? r.log.slice(-LOG_MAX) : [],
  };
}

/** The gym settings, cleaned the way coins_api._clean_gym cleans them. Pure. */
export function normalizeGym(raw: unknown): GymSettings {
  const g = (raw && typeof raw === "object" ? raw : {}) as Partial<GymSettings>;
  const places = (Array.isArray(g.places) ? g.places : [])
    .filter((p): p is GymPlace => !!p && typeof p.lat === "number" && typeof p.lng === "number" && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180)
    .slice(0, 5)
    .map((p) => ({ name: (typeof p.name === "string" && p.name.trim().slice(0, 60)) || "Gym", lat: p.lat, lng: p.lng }));
  const n = (g.notify ?? {}) as Partial<GymSettings["notify"]>;
  const minutes = typeof g.minutes === "number" && Number.isFinite(g.minutes) ? Math.round(Math.min(240, Math.max(5, g.minutes))) : DEFAULT_GYM.minutes;
  return {
    places,
    minutes,
    notify: {
      on: n.on === true,
      package: (typeof n.package === "string" && n.package.trim().slice(0, 120)) || DEFAULT_GYM.notify.package,
      text: typeof n.text === "string" ? n.text.trim().slice(0, 120) : DEFAULT_GYM.notify.text,
    },
  };
}

// --- Detecting "I finished something" in Nic's own line ----------------------------------------

const QUESTION = /\?\s*$|^(did|have|has|was|were|is|are|do|does|can|could|should|will|would)\b/i;
const NEGATED = /\b(not|never|haven't|hasn't|didn't|don't|couldn't|wasn't|isn't|ain't|yet to|still need|have to|gotta|need to|going to|gonna)\b/i;
// "I finished…", "I've just sent…", or the line starting with the verb ("just finished my workout").
const DONE =
  /(?:^|\bi\s*(?:'ve|'m| have| am)?\s+)(?:just\s+|finally\s+)?(?:finished|done|completed|wrapped(?: up)?|nailed|crushed|smashed|knocked out|ticked off|sent|booked|learned|learnt|memori[sz]ed|did|got through|had)\b|\b(?:off book|that's done|all done)\b/i;

const GYM = /(?:^|\bi\s*(?:'ve|have)?\s+)(?:just\s+|finally\s+)?(?:hit|went to|got to|made it to|been to|did)\s+(?:the\s+)?(?:gym|la fitness)\b/i;

/** What kind of completion `line` reports, or null (questions, plans and negations never count). Pure. */
export function detectCompletion(line: string): CoinKind | null {
  const t = line.trim().replace(/^(hey |ok |okay |yo )?(tony|jarvis)[,!.:]?\s*/i, "");
  if (!t || t.length > 240 || QUESTION.test(t) || NEGATED.test(t)) return null;
  if (/\b(good|great|amazing|productive|solid) day\b|\bcrushed it today\b/i.test(t)) return "goodday";
  // "I hit the gym", "went to the gym", "worked out": the gym and workouts have their own verbs.
  if (GYM.test(t)) return "gym";
  if (/(?:^|\bi\s*(?:'ve|have)?\s+)(?:just\s+|finally\s+)?(?:worked out|went for a (?:run|jog|swim|hike))\b/i.test(t)) return "workout";
  if (!DONE.test(t)) return null;
  if (/\b(estimate|quote|bid)\b/i.test(t) && /\b(sent|out|done|finished)\b/i.test(t)) return "estimate";
  if (/\binvoice/i.test(t) && /\b(sent|out|done|finished)\b/i.test(t)) return "invoice";
  if (/\b(lines|sides|script|off book)\b/i.test(t) && /\b(learn|learnt|learned|memori[sz]ed|off book|know)\b/i.test(t)) return "lines";
  if (/\b(audition|self[- ]?tape|callback|tape)\b/i.test(t)) return "audition";
  if (/\b(workout|gym|run|ran|jog|yoga|lift(?:ed|ing)?|training|swim|hike|cardio|stretch)\b/i.test(t)) return "workout";
  if (/\b(job|gig|shoot|booking|install|reno|site|shift|set)\b/i.test(t)) return "job";
  if (/\b(task|to-?do|it|that|this|the \w+|my \w+|everything|list|errand|email|call|report|edit|chore)\b/i.test(t)) return "task";
  return null;
}

/** The secret phrase (or Gabagool mode) that finds the Easter egg. Pure. */
export function isSecretPhrase(line: string): boolean {
  return /\b(gabag(?:oo|ou)l coins?|show me the (?:gabag(?:oo|ou)l|coins|gabagool)|where(?:'s| is| are) my (?:gabag(?:oo|ou)l|coins))\b/i.test(line);
}

const dayGap = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

export interface AwardResult {
  state: CoinsState;
  gained: number;
  /** Bonus lines ("3 days in a row: +5"). */
  bonuses: string[];
  /** This award revealed the coins (the teaser's first coin). */
  revealed: boolean;
}

/** Award one completion of `kind` on `today` (YYYY-MM-DD). Pure. */
export function award(s0: CoinsState, kind: CoinKind, today: string, now: number, label = KIND_LABEL[kind]): AwardResult {
  const s = { ...s0, log: [...s0.log] };
  if (!s.enabled || s.paused) return { state: s0, gained: 0, bonuses: [], revealed: false };
  const bonuses: string[] = [];
  // Days and streak.
  if (s.day !== today) {
    const gap = s.day ? dayGap(s.day, today) : Infinity;
    s.streak = gap === 1 ? s.streak + 1 : 1;
    s.day = today;
    s.today = 0;
  }
  s.today += 1;
  s.bestStreak = Math.max(s.bestStreak, s.streak);
  let gained = s.rules[kind] ?? 0;
  s.log.push({ at: now, kind, coins: gained, label });
  const power = DAILY_POWERUPS[s.today];
  if (power) {
    gained += power;
    bonuses.push(`${s.today} done today: +${power}`);
    s.log.push({ at: now, kind: "powerup", coins: power, label: `${s.today} done today` });
  }
  // The streak bonus once, on the first thing of the day that reaches it.
  const sb = s.today === 1 ? STREAK_BONUS[s.streak] : undefined;
  if (sb) {
    gained += sb;
    bonuses.push(`${s.streak} days in a row: +${sb}`);
    s.log.push({ at: now, kind: "streak", coins: sb, label: `${s.streak} days in a row` });
  }
  s.balance += gained;
  s.lifetime += gained;
  const revealed = !s.discovered && gained > 0;
  if (revealed) s.discovered = true;
  s.log = s.log.slice(-LOG_MAX);
  return { state: s, gained, bonuses, revealed };
}

// --- The "just for me" fund ---------------------------------------------------------------------

/** Money in the fund so far: `fundPct` of every income payment (before tax), minus what was spent. Pure. */
export function fundBalance(incomes: readonly { amount?: number; _deleted?: boolean }[], s: Pick<CoinsState, "fundPct" | "spent">): number {
  const total = incomes.filter((i) => !i._deleted).reduce((a, i) => a + Math.max(0, Number(i.amount) || 0), 0);
  return Math.max(0, round2((total * s.fundPct) / 100 - s.spent));
}

/** How much of the fund the coins unlock right now. Pure. */
export const unlocked = (fund: number, s: Pick<CoinsState, "balance" | "perCoin">) => round2(Math.min(fund, s.balance * s.perCoin));

export type SpendResult = { ok: true; state: CoinsState; coins: number } | { ok: false; reason: string };

/** Spend `amount` dollars of the fund on yourself (uses coins). Pure; the caller logs the expense. */
export function spend(s: CoinsState, amount: number, fund: number, what: string, now: number): SpendResult {
  const a = round2(amount);
  if (!(a > 0)) return { ok: false, reason: "Enter an amount." };
  if (a > fund) return { ok: false, reason: `The fund has $${fund.toFixed(2)} in it.` };
  const coins = Math.ceil(a / s.perCoin - 1e-9);
  if (coins > s.balance) return { ok: false, reason: `That needs ${coins} coins; you have ${s.balance}.` };
  return {
    ok: true,
    coins,
    state: { ...s, balance: s.balance - coins, spent: round2(s.spent + a), log: [...s.log, { at: now, kind: "spend" as const, coins: -coins, label: what || "Treat" }].slice(-LOG_MAX) },
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
