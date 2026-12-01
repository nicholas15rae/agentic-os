import { useEffect, useState } from "react";
import { Loader2, Plus, Sparkles } from "lucide-react";
import { WidgetGrid } from "@/core/widgets/WidgetGrid";
import { availableWidgets } from "@/core/widgets/registry";
import { activeItems, useLayout, type AddResult } from "@/core/widgets/layout-store";
import { matchCatalog } from "@/core/widgets/catalog-match";
import { cc } from "@/lib/cc-api";
import { GlassOpacitySlider } from "@/features/os/OsControls";
import { startHub, useHub } from "@/features/buildhub/hub-store";
import { promotedWidgets } from "@/features/buildhub/promoted";
import { framelessNewTile, tileIds } from "@/features/buildhub/promote-tile";
import { GENERATOR_SYSTEM, validateSpec, type CustomSpec } from "@/widgets/custom/spec";
import { WidgetDrawer } from "@/core/widgets/WidgetDrawer";
import { LayoutControls } from "@/core/widgets/LayoutSurface";
import { BriefChecklistCard } from "@/features/buildhub/BriefChecklistCard";
import { briefPoints, needsPipeline, type BriefChecklist } from "@/features/buildhub/brief-points";
import { isDesktopApp } from "@/lib/platform";
import { useMediaQuery } from "@/lib/use-media-query";

export function CommandSection() {
  const editing = useLayout((s) => s.editing);
  return (
    <div className="flex h-full min-h-0 flex-col">
      {editing && <WidgetTray />}
      <div className="min-h-0 flex-1 overflow-y-auto md:overflow-visible">
        <WidgetGrid />
      </div>
    </div>
  );
}

const TEMPLATES: { label: string; spec: CustomSpec }[] = [
  { label: "Unpaid invoices", spec: { kind: "list", title: "Unpaid invoices", collection: "invoices", titleField: "client", subtitleField: "number", dateField: "dueAt", filter: { field: "status", equals: "sent" }, sort: "date-asc", limit: 8 } },
  { label: "Uncashed cheques", spec: { kind: "stat", title: "Cheques to deposit", collection: "checks", op: "sum", field: "amount", filter: { field: "deposited", equals: false }, prefix: "$" } },
  { label: "HST paid (receipts)", spec: { kind: "stat", title: "HST paid", collection: "receipts", op: "sum", field: "hst", prefix: "$" } },
  { label: "Brainstorm notes", spec: { kind: "list", title: "Latest ideas", collection: "notes", titleField: "title", subtitleField: "tags", sort: "newest", limit: 6 } },
  { label: "Bookings", spec: { kind: "list", title: "Bookings", collection: "pipeline", titleField: "title", subtitleField: "role", dateField: "dueAt", filter: { field: "status", equals: "booked" }, sort: "date-asc", limit: 6 } },
];

/** One switch for every widget's ultra-glass mode (each widget also has its own in edit mode). */
function GlassAllSwitch() {
  const instances = useLayout(activeItems);
  const setGlassAll = useLayout((s) => s.setGlassAll);
  const on = instances.length > 0 && instances.every((i) => i.glass === "ultra");
  return (
    <button
      role="switch"
      aria-checked={on}
      onClick={() => setGlassAll(!on)}
      title="Make every widget near-transparent so the wallpaper shows through"
      className={`pill-glass ml-auto !h-9 shrink-0 !px-3 fs-13 ${on ? "!border-teal/60 text-teal" : ""}`}
    >
      <span className={`relative h-4 w-7 rounded-full transition-colors ${on ? "bg-teal/80" : "bg-white/15"}`}>
        <span className={`absolute top-0.5 size-3 rounded-full bg-white shadow transition-[left] duration-200 ${on ? "left-3.5" : "left-0.5"}`} />
      </span>
      Ultra glass · all
    </button>
  );
}

/** "Add widget" tray (registry), templates, and the LLM widget generator. */
function WidgetTray() {
  const add = useLayout((s) => s.add);
  const [msg, setMsg] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [drawer, setDrawer] = useState(false);
  // Mobile pass item 2: on the phone, Edit layout (often a long-press on a widget) is for arranging,
  // so the Generate box waits behind its own button: never opened, scrolled to or focused for you.
  const phone = useMediaQuery("(max-width: 767px)");
  const [genOpen, setGenOpen] = useState(false);
  /** Widget builder: an interactive description waits here as a checklist before anything is built. */
  const [checklist, setChecklist] = useState<{ text: string; list: BriefChecklist } | null>(null);
  // Promoted Play Place builds stay addable after their tile is removed (desktop; the hub is Tauri-only).
  useEffect(startHub, []);
  const promoted = promotedWidgets(useHub((s) => s.view));

  /** Add, then say where it went when it didn't land on the page you were looking at. */
  const addAndReport = (widgetId: string, title: string, config?: Record<string, unknown>) => {
    const before = useLayout.getState().activePage;
    const ids = tileIds(useLayout.getState().pages);
    const r: AddResult = add(widgetId, config);
    if (!r.ok) return setMsg(r.reason ?? null);
    // 6.11: a promoted object widget added again from the drawer lands frameless, as on Promote.
    const buildId = widgetId === "staged-build" ? config?.buildId : undefined;
    if (typeof buildId === "string" && promoted.some((b) => b.buildId === buildId && b.frameless)) framelessNewTile(ids, buildId);
    const page = useLayout.getState().pages.find((p) => p.id === r.pageId);
    setMsg(r.created || r.pageId !== before ? `Added “${title}” on ${page?.name ?? "a new page"}.` : `Added “${title}”.`);
  };

  const addCustom = (spec: CustomSpec) => addAndReport("custom", spec.title, { spec });

  const generate = async (opts: { quick?: boolean; text?: string } = {}) => {
    const p = (opts.text ?? prompt).trim();
    if (!p) return;
    setMsg(null);
    // A built-in widget named in the prompt ("spotify") is added directly — no LLM round trip.
    const builtIn = matchCatalog(p, availableWidgets().filter((w) => w.id !== "staged-build"));
    if (builtIn) {
      addAndReport(builtIn.id, builtIn.title);
      setPrompt("");
      return;
    }
    // Interactive or several things to do: the build pipeline (desktop; the hub is Tauri-only),
    // shown first as a checklist Nic can edit. The quick card generator only fills templates.
    const list = briefPoints(p);
    if (!opts.quick && isDesktopApp() && needsPipeline(p, list.points)) {
      setChecklist({ text: p, list });
      return;
    }
    setBusy(true);
    try {
      const raw = await cc.llmJson<unknown>(GENERATOR_SYSTEM, `${p}\n(Current date: ${new Date().toISOString()})`);
      const spec = validateSpec(raw);
      if (!spec) throw new Error("The model's widget didn't validate — try rephrasing, or pick a template.");
      addCustom(spec);
      setPrompt("");
      setChecklist(null);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-4 mb-3 space-y-2 md:mx-6 xl:mx-8">
      <div className="glass flex flex-wrap items-center gap-2 r-18 p-2">
        <button onClick={() => setDrawer(true)} className="pill-primary !h-9 shrink-0 !px-3 fs-13" title="Search every widget, grouped by kind (your Play Place builds first)">
          <Plus size={13} /> Add widget
        </button>
        <GlassAllSwitch />
        <GlassOpacitySlider />
        <LayoutControls />
      </div>

      {phone && !genOpen ? (
        <button type="button" onClick={() => setGenOpen(true)} className="pill-glass !h-9 !px-3 fs-13" aria-expanded={false} title="Describe a widget and Tony builds it">
          <Sparkles size={13} className="text-violet" /> Generate a widget
        </button>
      ) : (
      <div className="glass flex flex-wrap items-center gap-2 r-18 p-2">
        <span className="label-caps shrink-0 px-2 text-violet">Generate</span>
        <form
          className="flex min-w-64 flex-1 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void generate();
          }}
        >
          <input
            className="field !h-9 !py-1 fs-13"
            placeholder="Describe a widget: “HST paid on fuel receipts”, “countdown to my Dec 12 shoot”…"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            aria-label="Describe a widget"
          />
          <button className="pill-primary !h-9 shrink-0 !px-3 fs-13" disabled={busy || !prompt.trim()}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Generate
          </button>
        </form>
        <div className="flex gap-1.5 overflow-x-auto">
          {TEMPLATES.map((t) => (
            <button key={t.label} onClick={() => addCustom(t.spec)} className="pill-glass !h-8 shrink-0 !px-3 fs-12">
              {t.label}
            </button>
          ))}
        </div>
      </div>
      )}

      {msg && <p className="px-2 text-xs text-ink-2">{msg}</p>}
      {checklist && (
        <BriefChecklistCard
          key={checklist.text}
          text={checklist.text}
          initial={checklist.list}
          onQuick={() => void generate({ quick: true, text: checklist.text })}
          onClose={() => {
            setChecklist(null);
            setPrompt("");
          }}
        />
      )}
      {drawer && (
        <WidgetDrawer
          promoted={promoted.map((b) => ({ buildId: b.buildId, title: b.title, buildTitle: b.buildTitle, frameless: b.frameless }))}
          onAdd={(id, title, config) => {
            addAndReport(id, title, config);
            setDrawer(false);
          }}
          onClose={() => setDrawer(false)}
        />
      )}
      <p className="hidden px-2 text-xs text-ink-3 md:block">
        Drag a widget’s label to move it, its corner to resize; neighbours move aside. Red outline = no room there. Generated widgets are data-only views of your local store — they can’t run code.
      </p>
    </div>
  );
}
