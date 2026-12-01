/**
 * Section 28, Gabagool coins (runtime). The state lives in the gateway's key-value store
 * ("gabagool-coins"), so the phone and the desktop share one balance; a local copy keeps it
 * readable offline. Earning hooks into Nic's own lines to Tony (voice-controller `handleTurn`),
 * never his replies, and never changes what Tony does with the line.
 */
import { create } from "zustand";
import { cc, collections } from "@/lib/cc-api";
import { localIso } from "@/features/finance/areas";
import { useToasts } from "@/features/reminders/notify";
import { characterEvent } from "@/features/characters/events";
import { DEFAULT_COINS, KIND_LABEL, award, detectCompletion, fundBalance, isSecretPhrase, normalize, spend, type CoinsState } from "./coins";
import { levelReached, mascotLook, type MascotLevel } from "./levels";

const KV = "gabagool-coins";
const LOCAL = "cc.gabagool-coins";

interface Store {
  s: CoinsState;
  loaded: boolean;
  load: () => Promise<void>;
  update: (fn: (s: CoinsState) => CoinsState) => Promise<CoinsState>;
}

const readLocal = (): CoinsState => {
  try {
    return normalize(JSON.parse(localStorage.getItem(LOCAL) ?? "null"));
  } catch {
    return DEFAULT_COINS;
  }
};

export const useCoins = create<Store>((set, get) => ({
  s: readLocal(),
  loaded: false,
  load: async () => {
    try {
      const r = await cc.kvGet<CoinsState>(KV);
      if (r.value) {
        const s = normalize(r.value);
        set({ s, loaded: true });
        try {
          localStorage.setItem(LOCAL, JSON.stringify(s));
        } catch {
          /* private mode */
        }
        return;
      }
    } catch {
      /* gateway away: the local copy stands */
    }
    set({ loaded: true });
  },
  /** Read the latest from the gateway, apply `fn`, write it back (last writer wins on a race). */
  update: async (fn) => {
    await get().load();
    const next = normalize(fn(get().s));
    set({ s: next });
    try {
      localStorage.setItem(LOCAL, JSON.stringify(next));
    } catch {
      /* private mode */
    }
    await cc.kvSet(KV, next).catch(() => undefined);
    return next;
  },
}));

const toast = (title: string, body?: string) => useToasts.getState().push({ tone: "info", title, body });

/** Found the Easter egg (the secret phrase to Tony, or Gabagool mode). */
export async function discoverCoins(how: "phrase" | "gabagool-mode"): Promise<void> {
  const cur = useCoins.getState().s;
  if (!cur.enabled || cur.discovered) return;
  const s = await useCoins.getState().update((x) => ({ ...x, discovered: true }));
  characterEvent({ kind: "reward", text: `You found the ${s.name}!` });
  toast(
    `You found the ${s.name}`,
    `${how === "phrase" ? "Shh." : "Gabagool mode knows things."} Tell Tony when you finish something (a task, a workout, an audition, a job, an invoice, your lines, a good day) and you earn coins. They unlock your "just for me" fund in Finance. Points only, never money.`,
  );
}

/** One of Nic's own lines to Tony: a finished thing earns coins; the secret phrase finds them. */
export async function noteLine(line: string): Promise<void> {
  const cur = useCoins.getState().s;
  if (!cur.enabled) return;
  if (isSecretPhrase(line)) return discoverCoins("phrase");
  const kind = detectCompletion(line);
  if (!kind || cur.paused) return;
  let result: ReturnType<typeof award> | null = null;
  let level: MascotLevel | null = null;
  await useCoins.getState().update((s) => {
    result = award(s, kind, localIso(Date.now()), Date.now());
    // Section 28.5: the mascot levels up on coins earned in all (spending never costs a level).
    level = result.state.levelUps ? levelReached(s.lifetime, result.state.lifetime) : null;
    return result.state;
  });
  const r = result as ReturnType<typeof award> | null;
  if (!r || r.gained <= 0) return;
  const up = level as MascotLevel | null;
  const name = r.state.name;
  const levelNote = up ? [`Gabagool levelled up: ${up.name}`] : [];
  if (r.revealed) {
    // The teaser's moment: the mascot pops up, awards the first coins and says what they are.
    characterEvent({ kind: "reward", text: up ? up.line : `First ${name}! +${r.gained}` });
    toast(
      `+${r.gained} ${name}`,
      `Nice: "${KIND_LABEL[kind]}". Every time you tell Tony you finished something, you earn ${name}. They unlock your "just for me" fund in Finance (a share of every payment you get). Points only, never money; nothing ever takes them away.${up ? ` ${levelNote[0]}.` : ""}`,
    );
    return;
  }
  // A level-up is the line he says (the pop-in still follows mute, hide, frequency and quiet times).
  characterEvent(up ? { kind: "reward", text: up.line } : r.bonuses.length ? { kind: "streak", text: `${r.bonuses[0]}!` } : { kind: "reward", text: `+${r.gained} ${name}` });
  toast(`+${r.gained} ${name}`, [KIND_LABEL[kind], ...r.bonuses, ...levelNote].join(" · "));
}

/** The fund right now (money set aside so far, minus spent). */
export async function currentFund(): Promise<number> {
  const incomes = (await cc.list<{ amount?: number }>("income")).items;
  return fundBalance(incomes, useCoins.getState().s);
}

/** Spend `amount` of the fund on yourself: uses coins, logs a Personal expense in Finance. */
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
  let done = check;
  await useCoins.getState().update((s) => {
    const r = spend(s, amount, fund, label, Date.now());
    if (r.ok) done = r;
    return r.ok ? r.state : s;
  });
  characterEvent({ kind: "reward", text: "Treat yourself!" });
  return `Logged $${amount.toFixed(2)} (${done.coins} coins).`;
}

/** Section 28.5: the mascot's level look right now (0 = his first look; coins off, not found, or level-ups off). */
export const useMascotLook = (): number => useCoins((x) => mascotLook(x.s));
