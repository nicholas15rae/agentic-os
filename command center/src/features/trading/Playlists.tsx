import { useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ListPlus, Pencil, RotateCcw, X } from "lucide-react";
import { Chip, Input, Select } from "@/components/ui";
import { useSettings } from "@/stores/settings";
import { toTradingView } from "./analysis";
import { loadTicker, upTrading } from "./trading-settings";
import {
  DEFAULT_PLAYLISTS,
  DEFAULT_TABLE_PRESETS,
  RANGE_PRESETS,
  activePlaylistOf,
  addTicker,
  movePlaylist,
  moveTicker,
  newPlaylistId,
  playlistPatch,
  removeTicker,
  type Playlist,
} from "./workspace";

/**
 * Section 32 watchlist playlists: named, reorderable ticker lists (Bull, Bear, Choppy, Commodities,
 * ETFs, Bonds...). One click switches the list AND its chart / table presets; a ticker click loads it
 * into every linked chart. Read-only charting: no order path.
 */
export function Playlists() {
  const t = useSettings((s) => s.trading);
  const lists = t.playlists?.length ? t.playlists : DEFAULT_PLAYLISTS;
  const active = activePlaylistOf({ playlists: lists, activePlaylist: t.activePlaylist }) ?? lists[0];
  const [editing, setEditing] = useState(false);
  const setLists = (next: Playlist[]) => upTrading({ playlists: next });

  return (
    <div className="glass flex h-full min-h-0 flex-col gap-1.5 overflow-y-auto r-18 p-2.5" aria-label="Watchlist playlists">
      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Playlists">
        {lists.map((p) => (
          <button
            key={p.id}
            role="tab"
            aria-selected={p.id === active.id}
            onClick={() => upTrading(playlistPatch({ ...useSettings.getState().trading, playlists: lists }, p.id, toTradingView))}
            className={`rounded-full border px-2.5 py-0.5 fs-11 ${p.id === active.id ? "border-amber/60 bg-amber/15 text-ink" : "border-white/10 text-ink-2 hover:border-white/25"}`}
          >
            {p.name}
          </button>
        ))}
        <button type="button" onClick={() => setEditing((v) => !v)} aria-pressed={editing} aria-label="Edit playlists" title="Edit playlists" className="pill-glass ml-auto !h-7 !w-7 !p-0">
          <Pencil size={12} />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" aria-label={`${active.name} tickers`}>
        {active.tickers.map((s) => (
          <Chip key={s} active={t.symbol === s} onClick={() => loadTicker(s)}>
            {s}
          </Chip>
        ))}
        {!active.tickers.length && <span className="fs-11 text-ink-3">Empty playlist: add tickers with the pencil.</span>}
      </div>
      {editing && <PlaylistEditor lists={lists} active={active} setLists={setLists} />}
    </div>
  );
}

function PlaylistEditor({ lists, active, setLists }: { lists: Playlist[]; active: Playlist; setLists: (l: Playlist[]) => void }) {
  const [ticker, setTicker] = useState("");
  const [newName, setNewName] = useState("");
  const [confirm, setConfirm] = useState<null | "remove" | "reset">(null);
  const presets = useSettings((s) => s.trading.tablePresets) ?? DEFAULT_TABLE_PRESETS;
  const patch = (p: Partial<Playlist>) => setLists(lists.map((x) => (x.id === active.id ? { ...x, ...p } : x)));

  return (
    <div className="space-y-1.5 border-t border-white/[0.06] pt-1.5 fs-12">
      <div className="flex flex-wrap items-center gap-1">
        <Input value={active.name} onChange={(e) => patch({ name: e.target.value.slice(0, 24) })} className="!h-7 !w-28 !py-0 fs-12" aria-label="Playlist name" />
        <button type="button" className="pill-glass !h-7 !w-7 !p-0" aria-label="Move playlist left" onClick={() => setLists(movePlaylist(lists, active.id, -1))}><ArrowLeft size={11} /></button>
        <button type="button" className="pill-glass !h-7 !w-7 !p-0" aria-label="Move playlist right" onClick={() => setLists(movePlaylist(lists, active.id, 1))}><ArrowRight size={11} /></button>
        <Select value={active.chartPreset ?? ""} onChange={(e) => patch({ chartPreset: e.target.value || null })} className="!h-7 !w-auto !py-0 fs-11" aria-label="Playlist chart preset">
          <option value="">Charts: keep</option>
          {RANGE_PRESETS.map((r) => <option key={r.id} value={r.id}>Charts: {r.label}</option>)}
        </Select>
        <Select value={active.tablePreset ?? ""} onChange={(e) => patch({ tablePreset: e.target.value || null })} className="!h-7 !w-auto !py-0 fs-11" aria-label="Playlist table preset">
          <option value="">Table: keep</option>
          {presets.map((p) => <option key={p.id} value={p.id}>Table: {p.name}</option>)}
        </Select>
      </div>
      <ol className="space-y-0.5" aria-label="Tickers in order">
        {active.tickers.map((s) => (
          <li key={s} className="flex items-center gap-1 font-mono">
            <span className="flex-1">{s}</span>
            <button type="button" className="pill-glass !h-6 !w-6 !p-0" aria-label={`Move ${s} up`} onClick={() => setLists(moveTicker(lists, active.id, s, -1))}><ArrowUp size={11} /></button>
            <button type="button" className="pill-glass !h-6 !w-6 !p-0" aria-label={`Move ${s} down`} onClick={() => setLists(moveTicker(lists, active.id, s, 1))}><ArrowDown size={11} /></button>
            <button type="button" className="pill-glass !h-6 !w-6 !p-0" aria-label={`Take ${s} off this playlist`} onClick={() => setLists(removeTicker(lists, active.id, s))}><X size={11} /></button>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-1">
        <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); setLists(addTicker(lists, active.id, ticker)); setTicker(""); }}>
          <Input value={ticker} onChange={(e) => setTicker(e.target.value)} placeholder="Add ticker" className="!h-7 !w-24 !py-0 font-mono fs-12 uppercase" aria-label="Add ticker" />
          <button className="pill-glass !h-7 !px-2 fs-11">Add</button>
        </form>
        <form className="flex gap-1" onSubmit={(e) => {
          e.preventDefault();
          const name = newName.trim();
          if (!name) return;
          const id = newPlaylistId(lists, name);
          setLists([...lists, { id, name: name.slice(0, 24), tickers: [], chartPreset: null, tablePreset: null }]);
          upTrading({ activePlaylist: id });
          setNewName("");
        }}>
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New playlist" className="!h-7 !w-28 !py-0 fs-12" aria-label="New playlist name" />
          <button className="pill-glass !h-7 gap-1 !px-2 fs-11"><ListPlus size={11} /> New</button>
        </form>
        {confirm === "remove" ? (
          <span className="flex items-center gap-1 fs-11">
            Remove "{active.name}"?
            <button type="button" className="pill-glass !h-7 !px-2 fs-11 text-alert" onClick={() => { const rest = lists.filter((p) => p.id !== active.id); setLists(rest); upTrading({ activePlaylist: rest[0].id }); setConfirm(null); }}>Remove</button>
            <button type="button" className="pill-glass !h-7 !px-2 fs-11" onClick={() => setConfirm(null)}>Keep</button>
          </span>
        ) : confirm === "reset" ? (
          <span className="flex items-center gap-1 fs-11">
            Replace every playlist with the defaults?
            <button type="button" className="pill-glass !h-7 !px-2 fs-11 text-alert" onClick={() => { setLists(DEFAULT_PLAYLISTS); upTrading({ activePlaylist: DEFAULT_PLAYLISTS[0].id }); setConfirm(null); }}>Reset</button>
            <button type="button" className="pill-glass !h-7 !px-2 fs-11" onClick={() => setConfirm(null)}>Keep</button>
          </span>
        ) : (
          <>
            {lists.length > 1 && <button type="button" className="pill-glass !h-7 !px-2 fs-11" onClick={() => setConfirm("remove")}>Remove playlist</button>}
            <button type="button" className="pill-glass ml-auto !h-7 gap-1 !px-2 fs-11" title="Put the default playlists back" onClick={() => setConfirm("reset")}>
              <RotateCcw size={11} /> Reset
            </button>
          </>
        )}
      </div>
    </div>
  );
}
