import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, KeyRound, RotateCcw } from "lucide-react";
import { Card } from "@/components/ui";
import { isAndroidApp } from "@/stores/settings";
import { ACTIONS, PICKABLE, useQuickConfig, type QuickAction } from "@/features/quick/config";
import { hasLockscreenToken, renewLockscreenToken } from "@/features/quick/token";

/**
 * Settings → Appearance → Lock-screen quick launch: what each phone gesture opens over the lock
 * screen, and which options the picker shows in what order. Saved on this phone; the Android side
 * gets a copy at once.
 */
export function QuickLaunchCard() {
  const q = useQuickConfig();
  const shown = q.picker;
  const hidden = PICKABLE.filter((p) => !shown.includes(p.id));
  const label = (id: string) => PICKABLE.find((p) => p.id === id)?.label ?? id;
  const btn = "grid size-9 place-items-center rounded-full text-ink-2 hover:bg-white/5 hover:text-ink disabled:opacity-30";
  return (
    <Card title="Lock-screen quick launch" hint="Open Tony from the locked phone. Quick, non-private use only: messages, Finance, the vault, trading and contacts ask for your fingerprint first.">
      <div className="grid gap-3 sm:grid-cols-2">
        <GestureSelect label="Single gesture (“Tony quick 1”)" value={q.single} onChange={q.setSingle} />
        <GestureSelect label="Double gesture (“Tony quick 2”)" value={q.double} onChange={q.setDouble} />
      </div>
      <h4 className="mt-4 label-caps text-ink-3">Picker options</h4>
      <ol className="mt-1 space-y-1">
        {shown.map((id, i) => (
          <li key={id} className="flex items-center gap-2 r-12 px-2 py-1">
            <span className="flex-1 text-sm text-ink">{label(id)}</span>
            <button className={btn} disabled={i === 0} onClick={() => q.move(id, -1)} aria-label={`Move ${label(id)} up`}>
              <ArrowUp size={14} />
            </button>
            <button className={btn} disabled={i === shown.length - 1} onClick={() => q.move(id, 1)} aria-label={`Move ${label(id)} down`}>
              <ArrowDown size={14} />
            </button>
            <button className={btn} disabled={shown.length === 1} onClick={() => q.toggle(id)} aria-label={`Hide ${label(id)}`}>
              <Eye size={14} />
            </button>
          </li>
        ))}
        {hidden.map((p) => (
          <li key={p.id} className="flex items-center gap-2 r-12 px-2 py-1 opacity-50">
            <span className="flex-1 text-sm text-ink">{p.label}</span>
            <button className={btn} onClick={() => q.toggle(p.id)} aria-label={`Show ${p.label}`}>
              <EyeOff size={14} />
            </button>
          </li>
        ))}
      </ol>
      <div className="mt-3 space-y-2 border-t border-white/5 pt-3 text-sm text-ink-2">
        <p className="fs-11 text-ink-3">
          On the S22: Settings → Advanced features → Side button → Double press → Open app → “Tony quick 1”. For the second gesture, Good Lock → RegiStar → Back-Tap action → Open app → “Tony quick 2”. Tony Vision says “coming soon” until Section 33.
        </p>
        <TokenRow />
        <button className="pill-glass" onClick={() => q.reset()}>
          <RotateCcw size={13} /> Reset to default
        </button>
      </div>
    </Card>
  );
}

function GestureSelect({ label, value, onChange }: { label: string; value: QuickAction; onChange: (a: QuickAction) => void }) {
  return (
    <label className="block text-sm text-ink-2">
      {label}
      <select className="field mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value as QuickAction)}>
        {ACTIONS.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The lock-screen token: there or not, and a way to replace it (the old one stops working). */
function TokenRow() {
  const [has, setHas] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void hasLockscreenToken().then(setHas);
  }, []);
  if (!isAndroidApp()) return <p className="fs-11 text-ink-3">These settings apply on the phone app.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="fs-11 text-ink-3">{has === null ? "Lock-screen token…" : has ? "Lock-screen token: set (Tony, speech and translate only)" : "Lock-screen token: not set yet (needs the gateway)"}</span>
      <button
        className="pill-glass"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setErr(null);
          void renewLockscreenToken()
            .then(() => setHas(true))
            .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
            .finally(() => setBusy(false));
        }}
      >
        <KeyRound size={13} /> {has ? "Replace" : "Get one"}
      </button>
      {err && <span className="fs-11 text-alert">{err}</span>}
    </div>
  );
}
