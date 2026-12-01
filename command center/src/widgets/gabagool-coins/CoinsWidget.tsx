import { useEffect, useState, type FormEvent } from "react";
import { Flame, Gift, Loader2, PauseCircle } from "lucide-react";
import { WidgetHeader } from "@/components/WidgetHeader";
import type { WidgetProps } from "@/core/widgets/types";
import { useCollection } from "@/lib/cc-api";
import { fundBalance, unlocked } from "@/features/coins/coins";
import { treatYourself, useCoins } from "@/features/coins/coins-store";
import { mascotLevel } from "@/features/coins/levels";

/** "Level 2 · Seasoned · 30 to the next" (Section 28.5). */
function levelLine(lifetime: number): string {
  const l = mascotLevel(lifetime);
  return `Level ${l.index + 1} · ${l.name}${l.nextAt == null ? " · top level" : ` · ${l.toNext} to the next`}`;
}

/**
 * Section 28: Gabagool coins. Before they're found this is just "Gabagool coins: 0"; after, the
 * balance, today and the streak, the "just for me" fund and what the coins unlock of it, a
 * "Treat yourself" spend (logged in Finance), and the recent coins.
 */
export default function CoinsWidget({ setBadge }: Partial<WidgetProps>) {
  const s = useCoins((x) => x.s);
  const load = useCoins((x) => x.load);
  const incomes = useCollection<{ amount?: number }>("income").items;
  const fund = fundBalance(incomes, s);
  const open = unlocked(fund, s);
  useEffect(() => void load(), [load]);
  useEffect(() => setBadge?.(s.enabled ? String(s.balance) : null), [s.balance, s.enabled, setBadge]);

  if (!s.enabled) return <p className="text-sm text-ink-3">{s.name} are turned off (Settings → Business).</p>;
  if (!s.discovered)
    // The teaser: a number and nothing else.
    return (
      <div className="flex h-full items-center gap-2">
        <span className="font-mono text-sm text-ink-2">{s.name}:</span>
        <span className="font-mono text-lg text-amber-light tabular">0</span>
      </div>
    );

  return (
    <div className="flex h-full flex-col gap-3" data-no-hold>
      <WidgetHeader title={s.name} status={s.paused ? <span className="label-caps flex items-center gap-1 text-ink-3"><PauseCircle size={11} /> Paused</span> : null} />
      <div className="flex items-end gap-4">
        <p className="font-mono text-4xl text-amber-light tabular">{s.balance}</p>
        <div className="pb-1 fs-11 text-ink-2">
          <p>{s.day && s.today ? `${s.today} done today` : "Nothing yet today"}</p>
          <p className="flex items-center gap-1">
            <Flame size={11} className="text-amber" /> {s.streak} day{s.streak === 1 ? "" : "s"} in a row (best {s.bestStreak})
          </p>
          {s.levelUps && <p className="text-ink-3">{levelLine(s.lifetime)}</p>}
        </div>
      </div>
      <div className="r-12 border border-white/5 p-2.5 fs-12 text-ink-2">
        <p>
          Just-for-me fund: <b className="font-mono text-ink">${fund.toFixed(2)}</b> <span className="text-ink-3">({s.fundPct}% of each payment)</span>
        </p>
        <p>
          Your coins unlock <b className="font-mono text-teal">${open.toFixed(2)}</b> of it <span className="text-ink-3">(${s.perCoin} per coin)</span>
        </p>
      </div>
      <Treat max={open} />
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto fs-11 text-ink-3">
        {[...s.log].reverse().slice(0, 8).map((e, i) => (
          <li key={`${e.at}-${i}`} className="flex justify-between gap-2">
            <span className="truncate">{e.label}</span>
            <span className={`font-mono ${e.coins < 0 ? "text-ink-3" : "text-amber-soft"}`}>{e.coins > 0 ? `+${e.coins}` : e.coins}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Spend part of the unlocked fund on yourself (a confirm step, then a Finance expense). */
function Treat({ max }: { max: number }) {
  const [amount, setAmount] = useState("");
  const [what, setWhat] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const n = Number(amount);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!confirm) return setConfirm(true);
    setBusy(true);
    setMsg(null);
    try {
      setMsg(await treatYourself(n, what));
      setAmount("");
      setWhat("");
    } catch (x) {
      setMsg(x instanceof Error ? x.message : String(x));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-1.5">
      <div className="flex gap-1.5">
        <input value={what} onChange={(e) => (setWhat(e.target.value), setConfirm(false))} placeholder="Treat (e.g. new headphones)" maxLength={80} className="field h-8 min-w-0 flex-1 fs-12" aria-label="What it's for" />
        <input value={amount} onChange={(e) => (setAmount(e.target.value.replace(/[^\d.]/g, "")), setConfirm(false))} inputMode="decimal" placeholder="$" className="field h-8 w-20 text-right font-mono fs-12" aria-label="Amount" />
        <button type="submit" className="pill-glass !h-8 fs-11" disabled={busy || !(n > 0) || n > max} title={n > max ? `Up to $${max.toFixed(2)} right now` : undefined}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Gift size={12} />} {confirm ? "Confirm" : "Treat yourself"}
        </button>
      </div>
      {confirm && <p className="fs-11 text-amber-soft">Spend ${n.toFixed(2)} of your fund on {what.trim() || "a treat"}? It's logged in Finance as a Personal expense. Press Confirm.</p>}
      {msg && <p className="fs-11 text-ink-2">{msg}</p>}
    </form>
  );
}
