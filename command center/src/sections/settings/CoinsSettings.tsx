import { useEffect, useState } from "react";
import { Card } from "@/components/ui";
import { KIND_LABEL, type CoinKind, type CoinsState } from "@/features/coins/coins";
import { useCoins } from "@/features/coins/coins-store";

/**
 * Settings → Business: Section 28's coins. On / off, pause, rename, the "just for me" share of each
 * payment, what a coin unlocks, and how many coins each kind of finished thing earns. Points only.
 */
export function CoinsCard() {
  const s = useCoins((x) => x.s);
  const load = useCoins((x) => x.load);
  const update = useCoins((x) => x.update);
  const [name, setName] = useState(s.name);
  useEffect(() => void load(), [load]);
  useEffect(() => setName(s.name), [s.name]);
  const set = (patch: Partial<CoinsState>) => void update((x) => ({ ...x, ...patch }));
  const num = (v: string) => (v.trim() === "" ? NaN : Number(v));
  return (
    <Card title="Gabagool coins" hint="Rewards for finishing things, tied to a 'just for me' fund in Finance. Points only: never money, crypto or tokens, and they can't be bought or transferred. Nothing ever takes them away.">
      <div className="space-y-2 text-sm text-ink-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> On
        </label>
        {s.enabled && (
          <>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={s.paused} onChange={(e) => set({ paused: e.target.checked })} /> Pause earning (a holiday, a hard week; nothing is lost)
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={s.levelUps} onChange={(e) => set({ levelUps: e.target.checked })} /> Gabagool levels up as you earn (new looks and a line; spending never costs a level)
            </label>
            <label className="flex items-center gap-2">
              Call them
              <input className="field h-8 w-48" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== s.name && set({ name: name.trim() })} aria-label="Coin name" />
            </label>
            <label className="flex items-center gap-2">
              Just-for-me fund:
              <input className="field h-8 w-16 text-right" type="number" min={0} max={50} value={s.fundPct} onChange={(e) => Number.isFinite(num(e.target.value)) && set({ fundPct: num(e.target.value) })} aria-label="Percent of each payment" />
              % of each payment
            </label>
            <label className="flex items-center gap-2">
              One coin unlocks $
              <input className="field h-8 w-16 text-right" type="number" min={0.1} max={100} step={0.5} value={s.perCoin} onChange={(e) => Number.isFinite(num(e.target.value)) && set({ perCoin: num(e.target.value) })} aria-label="Dollars per coin" />
              of the fund
            </label>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1 md:grid-cols-4">
              {(Object.keys(KIND_LABEL) as CoinKind[]).map((k) => (
                <label key={k} className="flex items-center justify-between gap-2 fs-12">
                  <span className="truncate">{KIND_LABEL[k]}</span>
                  <input
                    className="field h-7 w-14 text-right"
                    type="number"
                    min={0}
                    max={100}
                    value={s.rules[k]}
                    onChange={(e) => Number.isFinite(num(e.target.value)) && set({ rules: { ...s.rules, [k]: num(e.target.value) } })}
                    aria-label={`Coins for ${KIND_LABEL[k]}`}
                  />
                </label>
              ))}
            </div>
            <p className="fs-11 text-ink-3">
              Bonuses: 3 / 5 / 10 things in a day, and 3 / 7 / 14 / 30 days in a row. {s.discovered ? `Balance ${s.balance} (${s.lifetime} earned in all).` : "Not found yet."}
            </p>
          </>
        )}
      </div>
    </Card>
  );
}
