import { useEffect, useState } from "react";
import { Loader2, MapPin, Plus, X } from "lucide-react";
import { Input } from "@/components/ui";
import { cmd, type MapPlaces, type MapsStatus } from "@/lib/platform";
import { blankPlace, EMPTY_PLACES, homeSourceLine, PLACE_KINDS, PLACES_MAX, placesProblem } from "@/features/maps/home-places";

/**
 * 21.6: home / base address and saved places (job sites, studios) for Maps, in Settings instead of
 * only .env. Saved to the git-ignored data folder by Rust (`maps_places_set`); Tony's route tools
 * and the Maps widget find a saved place by its name ("how long to the studio").
 */
export function MapPlacesEditor({ status, onSaved }: { status: MapsStatus | null; onSaved: () => void }) {
  const [saved, setSaved] = useState<MapPlaces | null>(null);
  const [draft, setDraft] = useState<MapPlaces>(EMPTY_PLACES);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    void cmd("maps_places_get")
      .then((p) => (setSaved(p), setDraft(p)))
      .catch(() => setSaved(EMPTY_PLACES));
  }, []);
  const problem = placesProblem(draft);
  const dirty = saved != null && JSON.stringify(saved) !== JSON.stringify(draft);
  const save = async (next: MapPlaces) => {
    setBusy(true);
    try {
      const p = await cmd("maps_places_set", { places: next });
      setSaved(p);
      setDraft(p);
      setMsg({ ok: true, text: "Saved. Routes and trips use it from now on." });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  };
  const setPlace = (i: number, patch: Partial<MapPlaces["places"][number]>) => setDraft({ ...draft, places: draft.places.map((p, j) => (j === i ? { ...p, ...patch } : p)) });

  return (
    <div className="mt-3 border-t border-white/5 pt-3">
      <p className="label-caps mb-1 flex items-center gap-1.5 text-ink-3">
        <MapPin size={12} /> Home and saved places
      </p>
      <p className="mb-2 text-xs text-ink-3">{homeSourceLine(status)}</p>
      <label className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
        Home or base address
        <Input value={draft.home} onChange={(e) => setDraft({ ...draft, home: e.target.value })} placeholder="Address, or “lat,lng”" className="!h-9 min-w-0 flex-1 !fs-12" maxLength={220} aria-label="Home or base address" autoComplete="off" />
        {draft.home && (
          <button onClick={() => setDraft({ ...draft, home: "" })} className="text-ink-3 underline hover:text-ink" title="Back to MAP_HOME in .env, or Toronto city centre">
            use .env / default
          </button>
        )}
      </label>
      <ul className="mt-2 space-y-1.5" aria-label="Saved places">
        {draft.places.map((p, i) => (
          <li key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_7rem_auto] items-center gap-1.5">
            <Input value={p.name} onChange={(e) => setPlace(i, { name: e.target.value })} placeholder="Name (e.g. Studio)" className="!h-9 !py-1 !fs-12" maxLength={70} aria-label="Place name" autoComplete="off" />
            <Input value={p.address} onChange={(e) => setPlace(i, { address: e.target.value })} placeholder="Address or “lat,lng”" className="!h-9 !py-1 !fs-12" maxLength={220} aria-label="Place address" autoComplete="off" />
            <Input value={p.kind} onChange={(e) => setPlace(i, { kind: e.target.value })} list="map-place-kinds" className="!h-9 !py-1 !fs-12" maxLength={20} aria-label="Kind of place" />
            <button onClick={() => setDraft({ ...draft, places: draft.places.filter((_, j) => j !== i) })} className="text-ink-3 hover:text-alert" aria-label={`Remove ${p.name || "this place"}`} title="Remove from the list (Save to apply)">
              <X size={14} />
            </button>
          </li>
        ))}
      </ul>
      <datalist id="map-place-kinds">
        {PLACE_KINDS.map((k) => (
          <option key={k} value={k} />
        ))}
      </datalist>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button onClick={() => setDraft({ ...draft, places: [...draft.places, blankPlace()] })} disabled={draft.places.length >= PLACES_MAX} className="pill-glass !h-8 text-xs">
          <Plus size={13} /> Add a place
        </button>
        <button onClick={() => void save(draft)} disabled={busy || !dirty || !!problem} className="pill-primary !h-8 text-xs">
          {busy ? <Loader2 size={13} className="animate-spin" /> : null} Save
        </button>
        {dirty && (
          <button onClick={() => saved && setDraft(saved)} disabled={busy} className="text-xs text-ink-3 underline hover:text-ink">
            undo changes
          </button>
        )}
        {problem && dirty && <span className="text-xs text-amber-soft">{problem}</span>}
      </div>
      <p className="mt-1 fs-11 text-ink-3">Ask “how long to the studio?” or type a saved place’s name in the Maps widget. Drive times are estimates: public OSRM has no live traffic.</p>
      {msg && <p className={`mt-1 text-xs ${msg.ok ? "text-teal" : "text-alert"}`}>{msg.text}</p>}
    </div>
  );
}
