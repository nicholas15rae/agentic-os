import { useState } from "react";
import { ListTree, MoreHorizontal } from "lucide-react";
import { useNav } from "@/stores/nav";
import { orderedSections, useNavPrefs } from "@/stores/nav-prefs";
import { usePipelines } from "@/features/os/pipeline-store";
import { useOps } from "@/features/ops/ops-store";
import { LifecycleRail } from "@/features/lifecycle/LifecycleRail";
import { MyAppsRail, MyAppsSheet } from "@/features/myapps/MyAppsRail";
import { useQuickSwitch } from "./QuickSwitcher";
import { useOverlay } from "@/stores/overlays";

/** The sections in Nic's order, without the hidden ones (Settings → Appearance → Navigation). */
function useSections() {
  const order = useNavPrefs((s) => s.order);
  const hidden = useNavPrefs((s) => s.hidden);
  return orderedSections({ order, hidden });
}

/** Slim icon rail on desktop/tablet. */
export function SideRail() {
  const { section, go } = useNav();
  const sections = useSections();
  const unseen = usePipelines((s) => s.unseen);
  const review = useOps((s) => s.review?.pending ?? 0);
  const digest = useOps((s) => s.digestUnseen);
  return (
    <nav aria-label="Sections" className="hidden w-[72px] shrink-0 flex-col items-center gap-2.5 overflow-y-auto border-r border-white/[0.06] bg-[rgba(11,13,17,0.35)] py-4 backdrop-blur-md [scrollbar-width:none] md:flex">
      <img src={import.meta.env.BASE_URL + "icon.svg"} alt="" className="mb-3 size-9 r-10" />
      {sections.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          onClick={() => go(id)}
          aria-current={section === id ? "page" : undefined}
          aria-label={label}
          title={label}
          className={`relative grid size-11 place-items-center r-14 transition-all duration-200 ${
            section === id ? "border border-amber/50 bg-amber/10 text-amber-light glow-amber" : "text-ink-2 hover:bg-white/5 hover:text-ink"
          }`}
        >
          <Icon size={19} />
          {id === "playplace" && unseen > 0 && <span className="absolute -right-0.5 -top-0.5 grid size-4 place-items-center rounded-full bg-amber font-mono fs-9 font-bold text-canvas">{unseen}</span>}
          {id === "operations" && review > 0 && (
            <span aria-label={`${review} waiting for review`} className={`absolute -right-0.5 -top-0.5 grid size-4 place-items-center rounded-full font-mono fs-9 font-bold text-canvas ${digest ? "bg-amber" : "bg-ink-3"}`}>
              {review > 9 ? "9+" : review}
            </span>
          )}
        </button>
      ))}
      <MyAppsRail />
      <LifecycleRail />
    </nav>
  );
}

/**
 * Bottom tab bar on phones: the primary tabs + "More". Press and hold anywhere on the bar, slide
 * up through every section and named page, let go to land there (hold-to-switch); "Switch list"
 * in More opens the same list for taps.
 */
export function MobileTabs() {
  const { section, go } = useNav();
  const [more, setMore] = useState(false);
  const sections = useSections();
  const primary = sections.filter((s) => s.mobile);
  const rest = sections.filter((s) => !primary.includes(s));
  const inRest = section === "app" || rest.some((s) => s.id === section);
  const qs = useQuickSwitch();
  // Android back closes the More sheet first.
  useOverlay(more, () => setMore(false), "more-sheet");
  return (
    <>
      {more && (
        <div className="fixed inset-0 z-40 md:hidden" onClick={() => setMore(false)}>
          <div
            className="glass absolute inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] grid grid-cols-4 gap-2 r-20 p-3"
            role="menu"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              role="menuitem"
              onClick={() => {
                setMore(false);
                qs.openList();
              }}
              className="col-span-4 flex min-h-12 items-center justify-center gap-2 r-14 text-ink-2"
              title={qs.holdOn ? "Or press and hold the bottom bar, then slide" : undefined}
            >
              <ListTree size={18} />
              <span className="fs-13">Switch list</span>
            </button>
            {rest.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                role="menuitem"
                onClick={() => {
                  go(id);
                  setMore(false);
                }}
                className={`flex min-h-16 flex-col items-center justify-center gap-1 r-14 ${section === id ? "bg-amber/15 text-amber-light" : "text-ink-2"}`}
              >
                <Icon size={20} />
                <span className="fs-11">{label}</span>
              </button>
            ))}
            <MyAppsSheet onPick={() => setMore(false)} />
          </div>
        </div>
      )}
      <nav
        aria-label="Sections"
        data-bottom-bar
        data-quick-switch-bar
        data-no-swipe
        className="glass-thin fixed inset-x-0 bottom-0 z-40 flex touch-none select-none justify-around border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] [-webkit-touch-callout:none] md:hidden"
        ref={qs.barRef}
        {...qs.barProps}
      >
        {primary.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => go(id)}
            aria-current={section === id ? "page" : undefined}
            className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-1 ${section === id ? "text-amber-light" : "text-ink-3"}`}
          >
            <Icon size={19} />
            <span className="fs-10 font-medium">{label}</span>
          </button>
        ))}
        <button
          onClick={() => setMore((m) => !m)}
          aria-expanded={more}
          aria-haspopup="menu"
          className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-1 ${inRest || more ? "text-amber-light" : "text-ink-3"}`}
        >
          <MoreHorizontal size={19} />
          <span className="fs-10 font-medium">More</span>
        </button>
      </nav>
      {qs.overlay}
    </>
  );
}
