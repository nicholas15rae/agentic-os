import { useState } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, FolderPlus, GripVertical, Pin, PinOff, RotateCcw, Trash2 } from "lucide-react";
import { Card } from "@/components/ui";
import type { FixedSection } from "@/stores/nav";
import { isHidden, NEVER_HIDDEN, navLayout, stepInBlock, useNavPrefs, type NavLabels } from "@/stores/nav-prefs";

const LABELS: { id: NavLabels; label: string }[] = [
  { id: "hover", label: "On hover" },
  { id: "always", label: "Always" },
  { id: "never", label: "Never" },
];

type Drag = { id: FixedSection; over: FixedSection | null; place: "before" | "after" };

/**
 * Settings → Appearance → Navigation: which sections show, in what order, pinned favourites,
 * groups and the side rail's labels. One list for the side rail, the phone's More menu and
 * hold-to-switch, so they always match. Drag a row by its grip (mouse or touch); the arrows are
 * the keyboard way. Saved on this device.
 */
export function NavigationCard() {
  const p = useNavPrefs();
  const blocks = navLayout(p, undefined, true);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [newGroup, setNewGroup] = useState("");
  const btn = "grid size-9 place-items-center rounded-full text-ink-2 hover:bg-white/5 hover:text-ink disabled:opacity-30";

  const overAt = (x: number, y: number): Pick<Drag, "over" | "place"> => {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-nav-row]");
    if (!row) return { over: null, place: "before" };
    const r = row.getBoundingClientRect();
    return { over: row.dataset.navRow as FixedSection, place: y < r.top + r.height / 2 ? "before" : "after" };
  };

  return (
    <Card title="Navigation" hint="Order, pin, group and show / hide sections. The side panel, the phone's More menu and hold-to-switch all follow this list. Saved on this device.">
      <div className="space-y-3">
        {blocks.map((b) => (
          <section key={b.id || "ungrouped"} aria-label={b.id === "pinned" ? "Pinned" : (b.name ?? "Ungrouped")}>
            {(b.id === "pinned" || b.name) && <h4 className="label-caps mb-1 px-2 text-ink-3">{b.id === "pinned" ? "Pinned" : b.name}</h4>}
            <ol className="space-y-1">
              {b.items.map((s, i) => {
                const hidden = isHidden(p, s.id);
                const pinned = p.pinned.includes(s.id);
                const Icon = s.icon;
                const target = drag?.over === s.id && drag.id !== s.id ? drag.place : null;
                return (
                  <li
                    key={s.id}
                    data-nav-row={s.id}
                    className={`flex items-center gap-1.5 r-12 px-1 py-1 ${hidden ? "opacity-50" : ""} ${drag?.id === s.id ? "bg-white/5" : ""} ${
                      target === "before" ? "shadow-[0_-2px_0_0_var(--color-amber)]" : target === "after" ? "shadow-[0_2px_0_0_var(--color-amber)]" : ""
                    }`}
                  >
                    <span
                      className="grid size-8 shrink-0 cursor-grab touch-none place-items-center text-ink-3 hover:text-ink active:cursor-grabbing"
                      title="Drag to reorder (drop on another group's row to move it there)"
                      aria-hidden
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setDrag({ id: s.id, over: null, place: "before" });
                      }}
                      onPointerMove={(e) => drag && drag.id === s.id && setDrag({ id: s.id, ...overAt(e.clientX, e.clientY) })}
                      onPointerUp={() => {
                        if (drag?.over && drag.over !== drag.id) p.drop(drag.id, drag.over, drag.place);
                        setDrag(null);
                      }}
                      onPointerCancel={() => setDrag(null)}
                    >
                      <GripVertical size={14} />
                    </span>
                    <Icon size={16} className="shrink-0 text-ink-2" aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-sm text-ink">{s.label}</span>
                    <select
                      className="well h-8 max-w-28 r-10 bg-transparent px-1.5 fs-12 text-ink-2"
                      value={p.groupOf[s.id] && p.groups.some((g) => g.id === p.groupOf[s.id]) ? p.groupOf[s.id] : ""}
                      onChange={(e) => p.setGroup(s.id, e.target.value || null)}
                      aria-label={`Group for ${s.label}`}
                      disabled={p.groups.length === 0}
                      title={p.groups.length === 0 ? "Add a group below first" : pinned ? "Its group while it isn't pinned" : undefined}
                    >
                      <option value="">No group</option>
                      {p.groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                    <button className={`${btn} ${pinned ? "text-amber" : ""}`} onClick={() => p.togglePinned(s.id)} aria-pressed={pinned} aria-label={pinned ? `Unpin ${s.label}` : `Pin ${s.label} to the top`}>
                      {pinned ? <PinOff size={14} /> : <Pin size={14} />}
                    </button>
                    <button className={btn} disabled={i === 0 || !stepInBlock(p, s.id, -1)} onClick={() => p.move(s.id, -1)} aria-label={`Move ${s.label} up`}>
                      <ArrowUp size={14} />
                    </button>
                    <button className={btn} disabled={i === b.items.length - 1 || !stepInBlock(p, s.id, 1)} onClick={() => p.move(s.id, 1)} aria-label={`Move ${s.label} down`}>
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
          </section>
        ))}
      </div>

      <div className="mt-3 space-y-2 border-t border-white/5 pt-3">
        <h4 className="label-caps text-ink-3">Groups</h4>
        {p.groups.length === 0 && <p className="fs-12 text-ink-3">No groups yet. A group shows in the side panel behind a divider, after the pinned and ungrouped sections.</p>}
        <ul className="space-y-1">
          {p.groups.map((g, gi) => (
            <li key={`${g.id}:${g.name}`} className="flex items-center gap-2">
              <input
                className="well h-8 min-w-0 flex-1 r-10 bg-transparent px-2 text-sm text-ink"
                defaultValue={g.name}
                maxLength={32}
                aria-label={`Name of group ${gi + 1}`}
                onBlur={(e) => p.renameGroup(g.id, e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
              <button className={btn} onClick={() => p.removeGroup(g.id)} aria-label={`Remove group ${g.name}`} title="Remove the group (its sections become ungrouped)">
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            p.addGroup(newGroup);
            setNewGroup("");
          }}
        >
          <input className="well h-8 min-w-0 flex-1 r-10 bg-transparent px-2 text-sm text-ink" value={newGroup} maxLength={32} placeholder="New group name" aria-label="New group name" onChange={(e) => setNewGroup(e.target.value)} />
          <button type="submit" className="pill-glass !h-8 text-xs">
            <FolderPlus size={13} /> Add group
          </button>
        </form>
      </div>

      <div className="mt-3 space-y-2 border-t border-white/5 pt-3 text-sm text-ink-2">
        <div className="flex flex-wrap items-center gap-2">
          <span>Side panel labels</span>
          <div role="radiogroup" aria-label="Side panel labels" className="well inline-flex rounded-full p-0.5">
            {LABELS.map((o) => (
              <button
                key={o.id}
                role="radio"
                aria-checked={p.labels === o.id}
                onClick={() => p.setLabels(o.id)}
                className={`h-8 rounded-full px-3 text-xs transition-colors ${p.labels === o.id ? "bg-amber/25 text-amber-light" : "text-ink-2 hover:text-ink"}`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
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
