import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Copy, RotateCcw, Settings2 } from "lucide-react";
import { Card, Chip, Input } from "@/components/ui";
import { useSettings } from "@/stores/settings";
import { supplyDemandZones, volumeProfile } from "./analysis";
import { sourceLabel, useChartBars, useIbkrStatus } from "./chart-data";
import { upTrading } from "./trading-settings";
import { DEFAULT_TABLE_PRESETS, TABLE_FIELDS, fieldById, moveField, newPlaylistId, presetFor, resolveView, toggleField, type TableContext, type TablePreset } from "./workspace";

const TONE = { teal: "text-teal-soft", alert: "text-alert", amber: "text-amber-light" } as const;

/**
 * Section 32 custom tables per instrument: exactly the fields wanted for what's being traded, as saved
 * presets switched with one click. Each ticker remembers its preset. Values come from the price chart's
 * bars (IBKR first) and the read-only IBKR state; nothing here can trade.
 */
export function InstrumentTable() {
  const t = useSettings((s) => s.trading);
  const view = resolveView(t, "price");
  const bars = useChartBars(view);
  const status = useIbkrStatus();
  const preset = presetFor(t, view.symbol);
  const presets = t.tablePresets?.length ? t.tablePresets : DEFAULT_TABLE_PRESETS;
  const [editing, setEditing] = useState(false);

  const ctx: TableContext = useMemo(() => {
    const candles = bars.data?.candles ?? [];
    const sym = view.symbol.toUpperCase();
    const s = status.data;
    return {
      symbol: sym,
      candles,
      profile: candles.length ? volumeProfile(candles, 48) : null,
      zones: candles.length ? supplyDemandZones(candles) : [],
      position: s?.positions.find((p) => p.symbol.toUpperCase() === sym || p.underlying?.toUpperCase() === sym) ?? null,
      orders: (s?.openOrders ?? []).filter((o) => o.symbol.toUpperCase() === sym),
    };
  }, [bars.data, status.data, view.symbol]);

  const pick = (id: string) => upTrading({ activeTablePreset: id, tablePresetByTicker: { ...useSettings.getState().trading.tablePresetByTicker, [view.symbol.toUpperCase()]: id } });
  const savePreset = (p: TablePreset) => {
    const list = useSettings.getState().trading.tablePresets ?? DEFAULT_TABLE_PRESETS;
    upTrading({ tablePresets: list.some((x) => x.id === p.id) ? list.map((x) => (x.id === p.id ? p : x)) : [...list, p] });
  };

  return (
    <Card
      fill
      className="!p-3"
      title={`Instrument · ${view.symbol}`}
      hint={bars.data ? sourceLabel(bars.data) : undefined}
      action={
        <div className="flex flex-wrap items-center justify-end gap-1">
          {presets.map((p) => (
            <Chip key={p.id} active={p.id === preset.id} onClick={() => pick(p.id)}>
              {p.name}
            </Chip>
          ))}
          <button type="button" onClick={() => setEditing((v) => !v)} aria-pressed={editing} aria-label="Edit table fields" title="Edit this preset's fields" className="pill-glass !h-8 !w-8 !p-0">
            <Settings2 size={13} />
          </button>
        </div>
      }
    >
      {editing ? (
        <PresetEditor preset={preset} onChange={savePreset} onCopy={(name) => {
          const list = useSettings.getState().trading.tablePresets ?? DEFAULT_TABLE_PRESETS;
          const p = { id: newPlaylistId(list, name), name: name.trim().slice(0, 30) || "Custom", fields: [...preset.fields] };
          savePreset(p);
          pick(p.id);
        }} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <table className="w-full fs-12" aria-label={`${preset.name} for ${view.symbol}`}>
            <tbody className="font-mono tabular">
              {preset.fields.map((id) => {
                const f = fieldById(id);
                if (!f) return null;
                const tone = f.tone?.(ctx);
                return (
                  <tr key={id} className="border-t border-white/[0.04] first:border-0">
                    <th scope="row" className="py-1 pr-3 text-left font-sans font-normal text-ink-3">{f.label}</th>
                    <td className={`py-1 text-right ${tone ? TONE[tone] : "text-ink"}`}>{f.value(ctx)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!ctx.candles.length && <p className="mt-2 fs-11 text-ink-3">{bars.loading ? "Loading bars…" : bars.error ? `No bars: ${bars.error}` : "No bars yet."}</p>}
        </div>
      )}
    </Card>
  );
}

function PresetEditor({ preset, onChange, onCopy }: { preset: TablePreset; onChange: (p: TablePreset) => void; onCopy: (name: string) => void }) {
  const [name, setName] = useState("");
  const builtIn = DEFAULT_TABLE_PRESETS.find((p) => p.id === preset.id);
  const groups = [...new Set(TABLE_FIELDS.map((f) => f.group))];
  return (
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto fs-12">
      <div className="flex flex-wrap items-center gap-1.5">
        <Input value={preset.name} onChange={(e) => onChange({ ...preset, name: e.target.value.slice(0, 30) })} className="!h-8 !w-40 !py-0 fs-12" aria-label="Preset name" />
        {builtIn && (
          <button type="button" className="pill-glass !h-8 gap-1 !px-2 fs-11" onClick={() => onChange(builtIn)} title="Reset this preset to its default fields">
            <RotateCcw size={12} /> Reset
          </button>
        )}
        <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); onCopy(name || `${preset.name} copy`); setName(""); }}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New preset name" className="!h-8 !w-36 !py-0 fs-12" aria-label="New preset name" />
          <button className="pill-glass !h-8 gap-1 !px-2 fs-11"><Copy size={12} /> Save as new</button>
        </form>
      </div>
      <p className="label-caps text-ink-3">Shown, in order</p>
      <ol className="space-y-0.5">
        {preset.fields.map((id) => (
          <li key={id} className="flex items-center gap-1">
            <span className="flex-1 truncate">{fieldById(id)?.label ?? id}</span>
            <button type="button" aria-label={`Move ${id} up`} className="pill-glass !h-6 !w-6 !p-0" onClick={() => onChange(moveField(preset, id, -1))}><ArrowUp size={11} /></button>
            <button type="button" aria-label={`Move ${id} down`} className="pill-glass !h-6 !w-6 !p-0" onClick={() => onChange(moveField(preset, id, 1))}><ArrowDown size={11} /></button>
          </li>
        ))}
      </ol>
      {groups.map((g) => (
        <fieldset key={g}>
          <legend className="label-caps text-ink-3">{g}</legend>
          <div className="flex flex-wrap gap-1">
            {TABLE_FIELDS.filter((f) => f.group === g).map((f) => (
              <Chip key={f.id} active={preset.fields.includes(f.id)} onClick={() => onChange(toggleField(preset, f.id))} tone="teal">
                {f.label}
              </Chip>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
