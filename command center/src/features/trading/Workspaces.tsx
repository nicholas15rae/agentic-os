import { useState } from "react";
import { FolderOpen, Save } from "lucide-react";
import { Input, Select } from "@/components/ui";
import { useSettings } from "@/stores/settings";
import { useTradingLayout } from "@/sections/trading/panels";
import { upTrading } from "./trading-settings";
import { saveWorkspace, workspaceChart } from "./workspace";

/**
 * Section 32 saved workspaces per strategy: the Trading page's shared layout (every panel's place,
 * size and display) plus the chart / table / playlist state, saved under a name and loaded in one
 * click. Loading goes through the layout store's importLayout, which always keeps the locked
 * execution desk (kill switch) on the board, so no workspace can hide it.
 */
export function Workspaces() {
  const list = useSettings((s) => s.trading.workspaces) ?? [];
  const activeId = useSettings((s) => s.trading.activeWorkspace);
  const [name, setName] = useState("");
  const [sel, setSel] = useState<string>(activeId ?? "");
  const [confirm, setConfirm] = useState(false);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim() || list.find((w) => w.id === sel)?.name || "";
    if (!n) return;
    const cur = useSettings.getState().trading;
    const r = saveWorkspace(cur.workspaces ?? [], n, useTradingLayout.getState().exportLayout(), workspaceChart(cur));
    if (!r.id) return;
    upTrading({ workspaces: r.list, activeWorkspace: r.id });
    setSel(r.id);
    setName("");
  };
  const load = () => {
    const ws = list.find((w) => w.id === sel);
    if (!ws) return;
    useTradingLayout.getState().importLayout(ws.layout);
    upTrading({ ...ws.chart, activeWorkspace: ws.id });
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Saved workspaces">
      <span className="label-caps text-ink-3">Workspace</span>
      <Select value={sel} onChange={(e) => setSel(e.target.value)} className="!h-8 !w-auto !py-0 fs-12" aria-label="Saved workspace">
        <option value="">{list.length ? "Pick a strategy…" : "None saved yet"}</option>
        {list.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </Select>
      <button type="button" className="pill-glass !h-8 gap-1 !px-2 fs-11" disabled={!sel} onClick={load} title="Load this workspace's layout and charts">
        <FolderOpen size={12} /> Load
      </button>
      <form className="flex gap-1" onSubmit={save}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={sel ? "Name (blank = overwrite)" : "Strategy name"} className="!h-8 !w-40 !py-0 fs-12" aria-label="Workspace name" />
        <button className="pill-glass !h-8 gap-1 !px-2 fs-11" title="Save the current layout, charts, table and playlist">
          <Save size={12} /> Save
        </button>
      </form>
      {sel &&
        (confirm ? (
          <span className="flex items-center gap-1 fs-11">
            Forget this workspace?
            <button type="button" className="pill-glass !h-8 !px-2 fs-11 text-alert" onClick={() => { upTrading({ workspaces: list.filter((w) => w.id !== sel), activeWorkspace: activeId === sel ? null : activeId }); setSel(""); setConfirm(false); }}>Forget</button>
            <button type="button" className="pill-glass !h-8 !px-2 fs-11" onClick={() => setConfirm(false)}>Keep</button>
          </span>
        ) : (
          <button type="button" className="pill-glass !h-8 !px-2 fs-11" onClick={() => setConfirm(true)}>Forget</button>
        ))}
    </div>
  );
}
