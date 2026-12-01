import { Card } from "@/components/ui";
import { uiPlatform } from "@/lib/platform";
import { useToasts } from "@/features/reminders/notify";
import { useOsName } from "@/features/os/os-store";
import { useBubble } from "./voice-store";
import { BUBBLE_MAX_SCALE, BUBBLE_MIN_SCALE } from "./bubble";

/**
 * Settings card for the floating Tony bubble (UI Phase 1 item 4). Mounted by the Settings section
 * (Voice & Triggers). Per platform: the phone and the desktop each keep their own bubble.
 *
 *   Show bubble                    closing it is refused while Tony is busy (the pill is then the stop).
 *   Size                           the same range as a pinch; the tap target never drops under 44 px.
 *   Keep floating over other apps  phone only. Saved now, used by the native overlay in the next phone build.
 *   Reset position                 back to the default spot (bottom-centre) at normal size.
 */
export function BubbleSettings() {
  const name = useOsName();
  const hidden = useBubble((s) => s.hidden);
  const scale = useBubble((s) => s.scale);
  const overApps = useBubble((s) => s.overApps);
  const placed = useBubble((s) => s.side !== "center");
  const phone = uiPlatform() === "mobile";

  const setShown = (show: boolean) => {
    const b = useBubble.getState();
    if (show) return b.show();
    if (!b.close()) useToasts.getState().push({ title: `${name} is busy`, body: `Stop ${name} first, then hide the bubble. The status pill brings it back.`, tone: "info" });
  };

  return (
    <Card title={`${name} bubble`} hint={`The floating orb. Drag it to an edge, pinch to resize, swipe it off an edge or tap its X to close it. The status pill (top left) brings it back and stops ${name} while it is closed.`}>
      <div className="flex flex-col gap-3 text-sm text-ink-2">
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={!hidden} onChange={(e) => setShown(e.target.checked)} className="size-5" />
          Show the bubble
        </label>

        <label className="flex min-h-11 flex-wrap items-center gap-3">
          <span className="w-16 shrink-0">Size</span>
          <input
            type="range"
            min={BUBBLE_MIN_SCALE}
            max={BUBBLE_MAX_SCALE}
            step={0.05}
            value={scale}
            onChange={(e) => useBubble.getState().setScale(Number(e.target.value))}
            aria-label="Bubble size"
            className="min-w-0 flex-1"
            data-no-swipe
          />
          <span className="w-12 text-right font-mono fs-11 text-ink-3">{Math.round(scale * 100)}%</span>
        </label>

        {phone && (
          <label className="flex min-h-11 items-start gap-3" title="Needs the next phone build">
            <input type="checkbox" checked={overApps} disabled className="mt-0.5 size-5" onChange={() => undefined} aria-describedby="bubble-over-apps-note" />
            <span>
              Keep floating over other apps
              <span id="bubble-over-apps-note" className="block fs-11 text-ink-3">
                Needs the next phone build (and Android's "Display over other apps" permission). Until then the bubble stays inside the app.
              </span>
            </span>
          </label>
        )}

        <div>
          <button
            type="button"
            onClick={() => useBubble.getState().reset()}
            disabled={!placed && scale === 1 && !hidden}
            className="pill-glass min-h-11 text-xs disabled:opacity-50"
          >
            Reset position
          </button>
        </div>
      </div>
    </Card>
  );
}
