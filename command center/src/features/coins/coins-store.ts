/**
 * Section 28, Gabagool coins (runtime). The ledger is the gateway's (coins_api.py, kv row
 * "gabagool-coins"), so the phone and the desktop share one balance; a local copy keeps it
 * readable offline. The gateway pays for real records (receipts, estimates and invoices sent,
 * to-dos ticked done), Tony's `tony.award_coins` tool and the phone's gym check-in. Nic's own lines
 * to Tony (voice-controller `handleTurn`) still count, on the side: a line that says he finished
 * something raises the same claim card Tony's tool would (one card per action per day), and pays
 * only on his yes. Settings writes (`update`) change settings only; the gateway keeps the ledger.
 */
import { create } from "zustand";
import { cc, collections, type CoinClaim, type CoinOutcome } from "@/lib/cc-api";
import { localIso } from "@/features/finance/areas";
import { useToasts } from "@/features/reminders/notify";
import { characterEvent } from "@/features/characters/events";
import { DEFAULT_COINS, KIND_LABEL, detectCompletion, isSecretPhrase, normalize, spend, type CoinKind, type CoinsState } from "./coins";
import { levelReached, mascotLook, type MascotLevel } from "./levels";

const KV = "gabagool-coins";
const LOCAL = "cc.gabagool-coins";
/** The newest payout this device has already announced (ms epoch). */
const SEEN = "cc.gabagool-coins.seen";

interface Store {
  s: CoinsState;
  loaded: boolean;
  /** Open claim cards (things the app can't see, waiting for Nic's yes). */
  claims: CoinClaim[];
  load: () => Promise<void>;
  /** Settings only: the gateway keeps the balance, streaks and log as they are. */
  update: (fn: (s: CoinsState) => CoinsState) => Promise<CoinsState>;
}

const readLocal = (): CoinsState => {
  try {
    return normalize(JSON.parse(localStorage.getItem(LOCAL) ?? "null"));
  } catch {
    return DEFAULT_COINS;
  }
};

const keepLocal = (s: CoinsState) => {
  try {
    localStorage.setItem(LOCAL, JSON.stringify(s));
  } catch {
    /* private mode */
  }
};

export const useCoins = create<Store>((set, get) => ({
  s: readLocal(),
  loaded: false,
  claims: [],
  load: async () => {
    try {
      const r = await cc.coins();
      const s = normalize(r.state);
      set({ s, loaded: true, claims: Array.isArray(r.claims) ? r.claims : [] });
      keepLocal(s);
      return;
    } catch {
      /* an older gateway (no /coins yet): the kv row */
    }
    try {
      const r = await cc.kvGet<CoinsState>(KV);
      if (r.value) {
        const s = normalize(r.value);
        set({ s, loaded: true });
        keepLocal(s);
        return;
      }
    } catch {
      /* gateway away: the local copy stands */
    }
    set({ loaded: true });
  },
  update: async (fn) => {
    await get().load();
    const next = normalize(fn(get().s));
    set({ s: next });
    keepLocal(next);
    await cc.kvSet(KV, next).catch(() => undefined);
    // The gateway merged the settings into its ledger: read back what it kept.
    await get().load();
    return get().s;
  },
}));

const toast = (title: string, body?: string) => useToasts.getState().push({ tone: "info", title, body });

const readSeen = (): number => {
  try {
    return Number(localStorage.getItem(SEEN)) || 0;
  } catch {
    return 0;
  }
};
const writeSeen = (at: number) => {
  try {
    localStorage.setItem(SEEN, String(at));
  } catch {
    /* private mode */
  }
};

/** Payouts in `s.log` newer than `seen` (earned coins only), oldest first. Pure. */
export function newPayouts(s: Pick<CoinsState, "log">, seen: number) {
  return s.log.filter((e) => e.at > seen && e.coins > 0 && e.kind !== "spend");
}

/** Look at the gateway's ledger and announce what it paid since this device last looked (a
 * receipt logged on the phone toasts on the desktop too). The first look only sets the mark. */
export async function refreshCoins(): Promise<void> {
  const before = useCoins.getState().s;
  await useCoins.getState().load();
  const s = useCoins.getState().s;
  const seen = readSeen();
  const latest = s.log.reduce((m, e) => Math.max(m, e.at), 0);
  if (!seen) return writeSeen(latest || Date.now());
  const fresh = newPayouts(s, seen);
  if (latest > seen) writeSeen(latest);
  if (!fresh.length || !s.enabled) return;
  const gained = fresh.reduce((a, e) => a + e.coins, 0);
  announce(gained, fresh.map((e) => e.label), before, s);
}

/** The toast, the mascot's pop-in and a level-up (Section 28.5) for coins just paid. */
function announce(gained: number, lines: string[], before: CoinsState, s: CoinsState) {
  const up: MascotLevel | null = s.levelUps ? levelReached(before.lifetime, s.lifetime) : null;
  const levelNote = up ? [`Gabagool levelled up: ${up.name}`] : [];
  if (!before.discovered && s.discovered) {
    characterEvent({ kind: "reward", text: up ? up.line : `First ${s.name}! +${gained}` });
    toast(
      `+${gained} ${s.name}`,
      `Nice: "${lines[0] ?? ""}". You earn ${s.name} for real progress: receipts logged, estimates and invoices sent, to-dos ticked off, gym visits, and anything you tell Tony you finished (he asks you to confirm those). They unlock your "just for me" fund in Finance. Points only, never money; nothing ever takes them away.${up ? ` ${levelNote[0]}.` : ""}`,
    );
    return;
  }
  characterEvent(up ? { kind: "reward", text: up.line } : { kind: "reward", text: `+${gained} ${s.name}` });
  toast(`+${gained} ${s.name}`, [...lines, ...levelNote].join(" · "));
}

/** One outcome from the gateway → the store, a toast for a payout. */
export async function afterOutcome(r: CoinOutcome): Promise<void> {
  if (r.status === "paid" && r.gained > 0) return refreshCoins();
  if (r.status === "needs_confirm") return useCoins.getState().load();
}

/** Found the Easter egg (the secret phrase to Tony, or Gabagool mode). */
export async function discoverCoins(how: "phrase" | "gabagool-mode"): Promise<void> {
  const cur = useCoins.getState().s;
  if (!cur.enabled || cur.discovered) return;
  await cc.coinsDiscover().catch(() => undefined);
  await useCoins.getState().load();
  const s = useCoins.getState().s;
  characterEvent({ kind: "reward", text: `You found the ${s.name}!` });
  toast(
    `You found the ${s.name}`,
    `${how === "phrase" ? "Shh." : "Gabagool mode knows things."} You earn coins for real progress: receipts logged, estimates and invoices sent, to-dos ticked off, gym visits. Tell Tony anything else you finished (a workout, an audition, a job, your lines, a good day) and he puts it on a card for you to confirm. They unlock your "just for me" fund in Finance. Points only, never money.`,
  );
}

/** Kinds a wrap-up answer names ("worked out, learned my lines and sent the Smith estimate"). Pure. */
export function kindsInAnswer(line: string): CoinKind[] {
  const out = new Set<CoinKind>();
  for (const part of line.split(/,|;|\band\b|\balso\b|\bplus\b|\bthen\b/i)) {
    const p = part.trim();
    if (!p) continue;
    // A wrap-up answer often drops the "I": "went to the gym, lines learned".
    const k = detectCompletion(p) ?? detectCompletion(`I ${p}`) ?? bareKind(p);
    if (k) out.add(k);
  }
  return [...out];
}

/** A bare noun phrase in a wrap-up answer ("gym", "my lines", "an audition"). Pure. */
function bareKind(p: string): CoinKind | null {
  const t = p.toLowerCase();
  if (/\b(not|no|nothing|didn't|never)\b/.test(t)) return null;
  if (/\b(gym|la fitness)\b/.test(t)) return "gym";
  if (/\b(workout|work out|run|ran|yoga|swim|hike|lift(?:ed|ing)?)\b/.test(t)) return "workout";
  if (/\b(audition|self[- ]?tape|callback)\b/.test(t)) return "audition";
  if (/\blines?\b/.test(t)) return "lines";
  if (/\b(estimate|quote|bid)\b/.test(t)) return "estimate";
  if (/\binvoice/.test(t)) return "invoice";
  if (/\b(gig|job|shoot|shift)\b/.test(t)) return "job";
  if (/\bgood day\b/.test(t)) return "goodday";
  return null;
}

/** The nightly wrap-up is waiting for Nic's answer until this time (ms epoch; 0 = not open). */
let wrapOpenUntil = 0;
export const openWrapUpAnswer = (ms: number) => void (wrapOpenUntil = Date.now() + ms);
export const wrapUpOpen = () => Date.now() < wrapOpenUntil;

/** One of Nic's own lines to Tony: a finished thing raises a claim card (paid on his yes); the
 * secret phrase finds the coins. During the nightly wrap-up, every thing the answer names counts. */
export async function noteLine(line: string): Promise<void> {
  const cur = useCoins.getState().s;
  if (!cur.enabled) return;
  if (isSecretPhrase(line)) return discoverCoins("phrase");
  if (cur.paused) return;
  const wrap = wrapUpOpen();
  const kinds = wrap ? kindsInAnswer(line) : ([detectCompletion(line)].filter(Boolean) as CoinKind[]);
  if (wrap && kinds.length) wrapOpenUntil = 0;
  for (const kind of kinds) {
    try {
      await afterOutcome(await cc.coinsAward(kind, { note: line.slice(0, 200), source: wrap ? "wrapup" : "chat" }));
    } catch {
      /* gateway away: nothing is paid offline (the ledger is the gateway's) */
    }
  }
}

/** Nic's answer on a claim card. */
export async function answerClaim(id: string, yes: boolean): Promise<void> {
  useCoins.setState((x) => ({ claims: x.claims.filter((c) => c.id !== id) }));
  try {
    const r = await cc.coinsClaim(id, yes);
    if (r.status === "paid") await refreshCoins();
    else if (r.status === "capped") toast(`No ${useCoins.getState().s.name} for that`, `That's the most for "${KIND_LABEL[(r.kind ?? "task") as CoinKind] ?? r.kind}" today.`);
    else await useCoins.getState().load();
  } catch (e) {
    toast("Couldn't answer the card", e instanceof Error ? e.message : String(e));
    await useCoins.getState().load();
  }
}

/** The fund right now (money set aside so far, minus spent). */
export async function currentFund(): Promise<number> {
  const { fundBalance } = await import("./coins");
  const incomes = (await cc.list<{ amount?: number }>("income")).items;
  return fundBalance(incomes, useCoins.getState().s);
}

/** Spend `amount` of the fund on yourself: uses coins (on the gateway), logs a Personal expense in Finance. */
export async function treatYourself(amount: number, what: string): Promise<string> {
  const fund = await currentFund();
  const check = spend(useCoins.getState().s, amount, fund, what, Date.now());
  if (!check.ok) throw new Error(check.reason);
  const label = what.trim() || "Treat";
  await collections.create("receipts", {
    vendor: label,
    date: localIso(Date.now()),
    subtotal: Math.round(amount * 100) / 100,
    gst: null,
    hst: null,
    pst: null,
    qst: null,
    tip: null,
    total: Math.round(amount * 100) / 100,
    currency: "CAD",
    category: "Just for me",
    area: "personal",
    verified: true,
    notes: `From the just-for-me fund (${check.coins} ${useCoins.getState().s.name})`,
  });
  const r = await cc.coinsSpend(amount, label);
  await useCoins.getState().load();
  characterEvent({ kind: "reward", text: "Treat yourself!" });
  return `Logged $${amount.toFixed(2)} (${r.coins} coins).`;
}

/** Keep the coins fresh: after a write that may have paid, every minute while visible, and on focus. */
export function startCoinsWatch(): () => void {
  const look = () => void refreshCoins().catch(() => undefined);
  const onSource = () => window.setTimeout(look, 400);
  window.addEventListener("cc:coin-source", onSource);
  window.addEventListener("focus", look);
  const t = window.setInterval(() => document.visibilityState === "visible" && look(), 60_000);
  look();
  return () => {
    window.removeEventListener("cc:coin-source", onSource);
    window.removeEventListener("focus", look);
    window.clearInterval(t);
  };
}

/** Section 28.5: the mascot's level look right now (0 = his first look; coins off, not found, or level-ups off). */
export const useMascotLook = (): number => useCoins((x) => mascotLook(x.s));
