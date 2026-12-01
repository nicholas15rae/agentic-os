import { useEffect, useState } from "react";
import { Card } from "@/components/ui";
import { COIN_KINDS, KIND_LABEL, VERIFIABLE, type CoinsState, type GymPlace } from "@/features/coins/coins";
import { useCoins } from "@/features/coins/coins-store";
import { gymNotifyStatus, openGymNotifySettings } from "@/features/coins/gym-runtime";
import { isAndroidApp } from "@/stores/settings";

/**
 * Settings → Business: Section 28's coins. On / off, pause, rename, the "just for me" share of each
 * payment, what a coin unlocks, and per action how many coins it earns and at most how often a day
 * (the fixed table Tony's `tony.award_coins` picks from). Fix pass 12-01: automatic payouts for real
 * records, the gym (place, minutes, the check-in notification backup) and the nightly wrap-up.
 * Points only. The gateway keeps the balance; this card changes settings only.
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
              <input type="checkbox" checked={s.auto} onChange={(e) => set({ auto: e.target.checked })} /> Pay automatically for real records (a receipt logged, an estimate or invoice sent, a to-do ticked done)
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
            <div className="pt-1">
              <p className="fs-11 text-ink-3">Coins per action · most a day. Tony can only pick an action from this list (never an amount). Marked ✓: the app can check the record and pays at once; the rest ask you on a card first.</p>
              <div className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                {COIN_KINDS.map((k) => (
                  <div key={k} className="flex items-center justify-between gap-2 fs-12">
                    <span className="min-w-0 truncate">
                      {KIND_LABEL[k]} {VERIFIABLE.has(k) && <span className="text-teal" title="The app checks the record">✓</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <input
                        className="field h-7 w-14 text-right"
                        type="number"
                        min={0}
                        max={100}
                        value={s.rules[k]}
                        onChange={(e) => Number.isFinite(num(e.target.value)) && set({ rules: { ...s.rules, [k]: num(e.target.value) } })}
                        aria-label={`Coins for ${KIND_LABEL[k]}`}
                      />
                      <span className="text-ink-3">·</span>
                      <input
                        className="field h-7 w-12 text-right"
                        type="number"
                        min={0}
                        max={50}
                        value={s.caps[k]}
                        onChange={(e) => Number.isFinite(num(e.target.value)) && set({ caps: { ...s.caps, [k]: num(e.target.value) } })}
                        aria-label={`Most a day for ${KIND_LABEL[k]}`}
                      />
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <GymSettings s={s} set={set} />
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={s.wrapUp.on} onChange={(e) => set({ wrapUp: { ...s.wrapUp, on: e.target.checked } })} /> Nightly wrap-up on the phone: Tony asks what you got done at
              </label>
              <input className="field h-8 w-24" type="time" value={s.wrapUp.time} onChange={(e) => /^\d\d:\d\d$/.test(e.target.value) && set({ wrapUp: { ...s.wrapUp, time: e.target.value } })} aria-label="Wrap-up time" />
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

/** The gym: its place(s), the minutes inside that count, and the check-in notification backup. */
function GymSettings({ s, set }: { s: CoinsState; set: (patch: Partial<CoinsState>) => void }) {
  const g = s.gym;
  const [msg, setMsg] = useState<string | null>(null);
  const [notify, setNotify] = useState<{ available: boolean; granted: boolean } | null>(null);
  const [pkg, setPkg] = useState(g.notify.package);
  const [text, setText] = useState(g.notify.text);
  useEffect(() => void gymNotifyStatus().then(setNotify), []);
  useEffect(() => (setPkg(g.notify.package), setText(g.notify.text)), [g.notify.package, g.notify.text]);
  useEffect(() => {
    // Back from Android's Notification access screen: show the new state.
    const f = () => void gymNotifyStatus().then(setNotify);
    window.addEventListener("focus", f);
    return () => window.removeEventListener("focus", f);
  }, []);
  const places = (next: GymPlace[]) => set({ gym: { ...g, places: next } });
  const here = () => {
    setMsg("Finding you…");
    navigator.geolocation?.getCurrentPosition(
      (p) => {
        places([...g.places, { name: "LA Fitness", lat: Math.round(p.coords.latitude * 1e5) / 1e5, lng: Math.round(p.coords.longitude * 1e5) / 1e5 }].slice(0, 5));
        setMsg("Saved this spot as a gym.");
      },
      (e) => setMsg(`Couldn't get your location: ${e.message}`),
      { enableHighAccuracy: true, timeout: 30_000 },
    );
  };
  return (
    <div className="space-y-1.5 r-12 border border-white/5 p-2.5">
      <p className="fs-12 text-ink">Gym check-in</p>
      <p className="fs-11 text-ink-3">
        On the phone, a visit counts after the minutes below continuously inside a gym's spot, once a day. Your position is compared on the phone only; just the day, start time and minutes are kept. It works while the app is open; the check-in notification below covers the rest.
      </p>
      {g.places.map((p, i) => (
        <div key={i} className="flex flex-wrap items-center gap-1.5 fs-12">
          <input className="field h-7 w-36" value={p.name} maxLength={60} onChange={(e) => places(g.places.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Gym name" />
          <input className="field h-7 w-24 font-mono" type="number" step="0.00001" value={p.lat} onChange={(e) => Number.isFinite(Number(e.target.value)) && places(g.places.map((x, j) => (j === i ? { ...x, lat: Number(e.target.value) } : x)))} aria-label="Latitude" />
          <input className="field h-7 w-24 font-mono" type="number" step="0.00001" value={p.lng} onChange={(e) => Number.isFinite(Number(e.target.value)) && places(g.places.map((x, j) => (j === i ? { ...x, lng: Number(e.target.value) } : x)))} aria-label="Longitude" />
          <button type="button" className="pill-glass !h-7 fs-11" onClick={() => places(g.places.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 fs-12">
        {g.places.length < 5 && (
          <>
            <button type="button" className="pill-glass !h-7 fs-11" onClick={here} disabled={!navigator.geolocation}>
              I'm at the gym: save this spot
            </button>
            <button type="button" className="pill-glass !h-7 fs-11" onClick={() => places([...g.places, { name: "LA Fitness", lat: 0, lng: 0 }])}>
              Add by coordinates
            </button>
          </>
        )}
        <label className="flex items-center gap-1">
          Counts after
          <input className="field h-7 w-14 text-right" type="number" min={5} max={240} value={g.minutes} onChange={(e) => Number.isFinite(Number(e.target.value)) && set({ gym: { ...g, minutes: Number(e.target.value) } })} aria-label="Minutes inside" />
          min inside
        </label>
      </div>
      {msg && <p className="fs-11 text-ink-2">{msg}</p>}
      <div className="space-y-1 border-t border-white/5 pt-1.5">
        <label className="flex items-center gap-2 fs-12">
          <input type="checkbox" checked={g.notify.on} onChange={(e) => set({ gym: { ...g, notify: { ...g.notify, on: e.target.checked } } })} /> Backup: count the gym app's check-in notification
        </label>
        <p className="fs-11 text-ink-3">
          Android has to let this app see notifications (Notification access). It looks only at the app below, matches the text, and keeps just the time of a check-in: never the notification itself, and nothing from any other app. You grant (and can take back) access in Android's settings; the app can't do it for you.
        </p>
        <div className="flex flex-wrap items-center gap-1.5 fs-12">
          <input className="field h-7 w-56 font-mono" value={pkg} maxLength={120} onChange={(e) => setPkg(e.target.value)} onBlur={() => pkg.trim() !== g.notify.package && set({ gym: { ...g, notify: { ...g.notify, package: pkg.trim() } } })} aria-label="Gym app package" />
          <input className="field h-7 w-44 font-mono" value={text} maxLength={120} onChange={(e) => setText(e.target.value)} onBlur={() => text !== g.notify.text && set({ gym: { ...g, notify: { ...g.notify, text } } })} aria-label="Check-in text to match" />
        </div>
        <div className="flex flex-wrap items-center gap-2 fs-11">
          {isAndroidApp() && notify?.available ? (
            <>
              <span className={notify.granted ? "text-teal" : "text-amber-soft"}>{notify.granted ? "Notification access: granted" : "Notification access: not granted"}</span>
              <button type="button" className="pill-glass !h-7 fs-11" onClick={() => void openGymNotifySettings()}>
                Open Notification access
              </button>
            </>
          ) : (
            <span className="text-ink-3">Set up on the phone (the Android app): this needs its Notification access.</span>
          )}
        </div>
      </div>
    </div>
  );
}
