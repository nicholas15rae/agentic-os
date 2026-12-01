import { useCallback, useRef, useState } from "react";
import { ListTree, MoreHorizontal } from "lucide-react";
import { useNav, type FixedSection } from "@/stores/nav";
import { navLayout, orderedSections, useNavPrefs } from "@/stores/nav-prefs";
import { usePipelines } from "@/features/os/pipeline-store";
import { useOps } from "@/features/ops/ops-store";
import { LifecycleRail } from "@/features/lifecycle/LifecycleRail";
import { MyAppsRail, MyAppsSheet } from "@/features/myapps/MyAppsRail";
import { useQuickSwitch } from "./QuickSwitcher";
import { useOverlay } from "@/stores/overlays";
import { observeBottomBar } from "./bottom-bar";

/** The sections in Nic's order, without the hidden ones (Settings → Appearance → Navigation). */
function useSections() {
  const order = useNavPrefs((s) => s.order);
  const hidden = useNavPrefs((s) => s.hidden);
  const pinned = useNavPrefs((s) => s.pinned);
  const groups = useNavPrefs((s) => s.groups);
  const groupOf = useNavPrefs((s) => s.groupOf);
  return orderedSections({ order, hidden, pinned, groups, groupOf });
}

const RAIL_DRAG = "application/x-cc-section";

/**
 * Slim icon rail on desktop/tablet, in Nic's layout (Settings → Appearance → Navigation): pinned
 * favourites first, then the ungrouped sections, then each group behind a divider. Labels show on
 * hover, always (under the icon) or never. Drag an icon onto another to reorder (it joins that
 * icon's group); Settings has the keyboard way.
 */
export function SideRail() {
  const { section, go } = useNav();
  const order = useNavPrefs((s) => s.order);
  const hidden = useNavPrefs((s) => s.hidden);
  const pinned = useNavPrefs((s) => s.pinned);
  const groups = useNavPrefs((s) => s.groups);
  const groupOf = useNavPrefs((s) => s.groupOf);
  const labels = useNavPrefs((s) => s.labels);
  const drop = useNavPrefs((s) => s.drop);
  const blocks = navLayout({ order, hidden, pinned, groups, groupOf });
  const [over, setOver] = useState<{ id: FixedSection; place: "before" | "after" } | null>(null);
  const unseen = usePipelines((s) => s.unseen);
  const review = useOps((s) => s.review?.pending ?? 0);
  const digest = useOps((s) => s.digestUnseen);
  const always = labels === "always";
  return (
    <nav aria-label="Sections" className="hidden w-[72px] shrink-0 flex-col items-center gap-2.5 overflow-y-auto border-r border-white/[0.06] bg-[rgba(11,13,17,0.35)] py-4 backdrop-blur-md [scrollbar-width:none] md:flex">
      <img src={import.meta.env.BASE_URL + "icon.svg"} alt="" className="mb-3 size-9 r-10" />
      {blocks.map((b, bi) => (
        <div key={b.id || "ungrouped"} role="group" aria-label={b.id === "pinned" ? "Pinned" : (b.name ?? undefined)} className="flex w-full flex-col items-center gap-2.5">
          {bi > 0 && (
            <div className="flex w-full flex-col items-center gap-1 px-2" aria-hidden>
              <span className="h-px w-8 bg-ink-3/40" />
              {b.name && always && <span className="label-caps w-full truncate text-center fs-9 text-ink-3">{b.name}</span>}
            </div>
          )}
          {b.items.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => go(id)}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(RAIL_DRAG, id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(RAIL_DRAG)) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const place = e.clientY < r.top + r.height / 2 ? "before" : "after";
                if (over?.id !== id || over.place !== place) setOver({ id, place });
              }}
              onDragLeave={() => setOver((o) => (o?.id === id ? null : o))}
              onDrop={(e) => {
                const from = e.dataTransfer.getData(RAIL_DRAG) as FixedSection;
                setOver(null);
                if (!from) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                drop(from, id, e.clientY < r.top + r.height / 2 ? "before" : "after");
              }}
              onDragEnd={() => setOver(null)}
              aria-current={section === id ? "page" : undefined}
              aria-label={label}
              title={labels === "hover" ? label : undefined}
              className={`relative grid place-items-center r-14 transition-all duration-200 ${always ? "min-h-11 w-14 gap-0.5 py-1.5" : "size-11"} ${
                section === id ? "border border-amber/50 bg-amber/10 text-amber-light glow-amber" : "text-ink-2 hover:bg-white/5 hover:text-ink"
              } ${over?.id === id ? (over.place === "before" ? "shadow-[0_-2px_0_0_var(--color-amber)]" : "shadow-[0_2px_0_0_var(--color-amber)]") : ""}`}
            >
              <Icon size={19} />
              {always && <span className="w-full truncate px-0.5 text-center fs-9 leading-tight">{label}</span>}
              {id === "playplace" && unseen > 0 && <span className="absolute -right-0.5 -top-0.5 grid size-4 place-items-center rounded-full bg-amber font-mono fs-9 font-bold text-canvas">{unseen}</span>}
              {id === "operations" && review > 0 && (
                <span aria-label={`${review} waiting for review`} className={`absolute -right-0.5 -top-0.5 grid size-4 place-items-center rounded-full font-mono fs-9 font-bold text-canvas ${digest ? "bg-amber" : "bg-ink-3"}`}>
                  {review > 9 ? "9+" : review}
                </span>
              )}
            </button>
          ))}
        </div>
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
  // The bar's height goes to --bottom-bar-h, which <main> pads by (bottom-bar.ts): every page's
  // last card scrolls fully above the bar, LayoutSurface or not.
  const unobserve = useRef<(() => void) | null>(null);
  const { barRef } = qs;
  const navRef = useCallback(
    (el: HTMLElement | null) => {
      barRef(el);
      unobserve.current?.();
      unobserve.current = el ? observeBottomBar(el) : null;
    },
    [barRef],
  );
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
        // Solid (index.css .bottom-bar-solid: the canvas token at ~97 %): no wallpaper shows through.
        className="bottom-bar-solid fixed inset-x-0 bottom-0 z-40 flex touch-none select-none justify-around pb-[env(safe-area-inset-bottom)] [-webkit-touch-callout:none] md:hidden"
        ref={navRef}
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
