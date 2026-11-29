import { Card } from "@/components/ui";
import { REASON_TEXT, resolveSaver, useSaver, type SaverMode } from "@/lib/saver";

const MODES: { id: SaverMode; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "on", label: "Always on" },
  { id: "off", label: "Off" },
];

/** Settings → Appearance: Section 27.6 battery and data saver (saved per device). */
export function SaverCard() {
  const s = useSaver();
  const now = resolveSaver(s);
  const seg = (on: boolean) => `rounded-full border px-3 py-1.5 fs-12 ${on ? "border-teal/60 bg-teal/15 text-teal" : "border-white/10 text-ink-2"}`;
  return (
    <Card
      title="Battery and data saver"
      hint="On mobile data or a low battery: 3D views, live captions, animated wallpapers and wallpaper downloads pause, and animations run calm. Voice and messages keep working."
    >
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Saver">
        {MODES.map((m) => (
          <button key={m.id} role="radio" aria-checked={s.mode === m.id} className={seg(s.mode === m.id)} onClick={() => s.setMode(m.id)}>
            {m.label}
          </button>
        ))}
      </div>
      {s.mode === "auto" && (
        <div className="mt-3 space-y-2 text-sm text-ink-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={s.onMobileData} onChange={(e) => s.setOnMobileData(e.target.checked)} />
            Turn on over mobile data
          </label>
          <label className="flex items-center gap-2">
            Turn on below
            <input
              type="number"
              min={5}
              max={50}
              value={s.batteryPct}
              onChange={(e) => s.setBatteryPct(Number(e.target.value))}
              className="field w-16 text-center"
              aria-label="Battery threshold (%)"
            />
            % battery (not while charging)
          </label>
        </div>
      )}
      <p className="mt-3 fs-11 text-ink-3">{now.active ? `On now: ${now.reasons.map((r) => REASON_TEXT[r]).join(", ")}.` : "Off right now."}</p>
    </Card>
  );
}
