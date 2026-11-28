import { ArrowDown, ArrowUp, Eye, EyeOff, RotateCcw } from "lucide-react";
import { Card } from "@/components/ui";
import { NEVER_HIDDEN, orderAll, useNavPrefs } from "@/stores/nav-prefs";

/**
 * Settings → Appearance → Navigation: which sections show and in what order. One list for the side
 * rail, the phone's More sheet and hold-to-switch, so they always match.
 */
export function NavigationCard() {
  const p = useNavPrefs();
  const all = orderAll(p.order);
  const btn = "grid size-9 place-items-center rounded-full text-ink-2 hover:bg-white/5 hover:text-ink disabled:opacity-30";
  return (
    <Card title="Navigation" hint="Order and show / hide sections. The side panel, the phone's More menu and hold-to-switch all follow this list.">
      <ol className="space-y-1">
        {all.map((s, i) => {
          const hidden = p.hidden.includes(s.id) && !NEVER_HIDDEN.includes(s.id);
          const Icon = s.icon;
          return (
            <li key={s.id} className={`flex items-center gap-2 r-12 px-2 py-1 ${hidden ? "opacity-50" : ""}`}>
              <Icon size={16} className="shrink-0 text-ink-2" aria-hidden />
              <span className="flex-1 text-sm text-ink">{s.label}</span>
              <button className={btn} disabled={i === 0} onClick={() => p.move(s.id, -1)} aria-label={`Move ${s.label} up`}>
                <ArrowUp size={14} />
              </button>
              <button className={btn} disabled={i === all.length - 1} onClick={() => p.move(s.id, 1)} aria-label={`Move ${s.label} down`}>
                <ArrowDown size={14} />
              </button>
              <button
                className={btn}
                disabled={NEVER_HIDDEN.includes(s.id)}
                onClick={() => p.toggleHidden(s.id)}
                aria-label={hidden ? `Show ${s.label}` : `Hide ${s.label}`}
                title={NEVER_HIDDEN.includes(s.id) ? "Always shown (it's where you un-hide the rest)" : undefined}
              >
                {hidden ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 space-y-2 border-t border-white/5 pt-3 text-sm text-ink-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={p.hold} onChange={(e) => p.setHold(e.target.checked)} />
          Phone: press and hold the bottom bar, slide, let go to switch
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={p.haptics} onChange={(e) => p.setHaptics(e.target.checked)} />
          Haptics while switching: a light tick per item, a firmer one on landing (the phone's touch-feedback setting also applies)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={p.pages} onChange={(e) => p.setPages(e.target.checked)} />
          Also list the home page's named pages
        </label>
        <p className="fs-11 text-ink-3">Can't hold and slide? More → Switch list opens the same list for taps.</p>
        <button className="pill-glass" onClick={() => p.reset()}>
          <RotateCcw size={13} /> Reset to default
        </button>
      </div>
    </Card>
  );
}
