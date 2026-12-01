/**
 * Fix pass 12-01 (item 5d): the optional nightly wrap-up (phone; OFF by default, time in Settings →
 * Business → Coins). At the set time Tony asks what Nic got done today: what was already paid is
 * listed and skipped, and his answer ("went to the gym, learned my lines") is mapped to the fixed
 * action list (coins-store `kindsInAnswer`) and goes through the same award path as Tony's tool, so
 * the once-a-day rule and the confirm cards apply. Never while Tony is busy or the mic is locked
 * (it waits and asks later, up to three hours after the set time); once a day at most.
 */
import { cc, type CoinsSnapshot } from "@/lib/cc-api";
import { localIso } from "@/features/finance/areas";
import { systemNotify } from "@/features/reminders/notify";
import { COIN_KINDS, KIND_LABEL, type CoinKind, type CoinsState } from "./coins";
import { openWrapUpAnswer, useCoins } from "./coins-store";

const DONE_KEY = "cc.coins-wrapup-day";
/** How late after the set time it may still ask. */
export const WRAP_WINDOW_MS = 3 * 3600_000;
/** How long his answer is read as the wrap-up's answer. */
export const ANSWER_MS = 45 * 60_000;
const CHECK_MS = 5 * 60_000;

/** Is the wrap-up due now? Pure. */
export function wrapUpDue(s: Pick<CoinsState, "enabled" | "paused" | "discovered" | "wrapUp">, now: Date, lastDay: string): boolean {
  if (!s.enabled || s.paused || !s.discovered || !s.wrapUp.on) return false;
  const day = localIso(now.getTime());
  if (lastDay === day) return false;
  const [h, m] = s.wrapUp.time.split(":").map(Number);
  const at = new Date(now);
  at.setHours(h, m, 0, 0);
  const since = now.getTime() - at.getTime();
  return since >= 0 && since <= WRAP_WINDOW_MS;
}

/** Tony's question: what's already counted today and what else counts. Pure. */
export function wrapUpQuestion(paid: readonly { kind: string; label: string; coins: number }[], name: string): string {
  const kinds = new Set(paid.map((p) => p.kind));
  const done = paid.filter((p) => COIN_KINDS.includes(p.kind as CoinKind)).map((p) => p.label);
  const open = COIN_KINDS.filter((k) => !kinds.has(k) && k !== "task" && k !== "receipt").map((k) => KIND_LABEL[k].toLowerCase());
  const head = done.length ? `Already counted today: ${done.slice(0, 6).join(", ")}${done.length > 6 ? ` and ${done.length - 6} more` : ""}.` : `Nothing's counted for ${name} today yet.`;
  return `Quick wrap-up before bed, Nic. ${head} What else did you get done? (${open.slice(0, 6).join(", ")}…) Anything I can't see goes on a card for you to confirm.`;
}

const lastDay = () => {
  try {
    return localStorage.getItem(DONE_KEY) ?? "";
  } catch {
    return "";
  }
};
const markDay = (d: string) => {
  try {
    localStorage.setItem(DONE_KEY, d);
  } catch {
    /* private mode */
  }
};

/** One check: asks when it should. Returns whether it asked. */
export async function checkWrapUp(now = new Date()): Promise<boolean> {
  const s = useCoins.getState().s;
  if (!wrapUpDue(s, now, lastDay())) return false;
  const [{ useVoice, tonyThread }, mic] = await Promise.all([import("@/features/voice/voice-store"), import("@/features/voice/mic-gate")]);
  // Never over a conversation, a card, or a locked mic (DND / quiet: it waits for the next check).
  if (useVoice.getState().state !== "idle" || useVoice.getState().pending || !mic.micEnabled()) return false;
  let snap: CoinsSnapshot;
  try {
    snap = await cc.coins();
  } catch {
    return false; // the gateway is away: try again on the next check
  }
  const text = wrapUpQuestion(snap.today.paid, s.name);
  markDay(localIso(now.getTime()));
  useVoice.getState().pushTurn({ who: "agent", from: "os", role: "general", text, meta: "coins wrap-up", thread: tonyThread() });
  openWrapUpAnswer(ANSWER_MS);
  void systemNotify("Tony: today's wrap-up", "What else did you get done today?");
  void import("@/features/voice/voice-controller").then((v) => v.announce(text)).catch(() => undefined);
  return true;
}

/** Start the checks (App.tsx, Android app only). Returns the stop function. */
export function installCoinsWrapUp(): () => void {
  const look = () => void checkWrapUp().catch(() => undefined);
  const t = window.setInterval(look, CHECK_MS);
  const first = window.setTimeout(look, 30_000);
  return () => {
    window.clearInterval(t);
    window.clearTimeout(first);
  };
}
