import { useCallback, useEffect, useState } from "react";
import { Card, Field, Input, Select } from "@/components/ui";
import { saveVisionSettings, visionModels, visionSettings, visionStatus, visionUnload } from "@/features/vision/vision-api";
import { statusLine, type VisionCandidate, type VisionSettings, type VisionStatus } from "@/features/vision/vision";
import { Toggle } from "./os-ui";

/**
 * Settings → Engine / Models: Tony's vision (Section 33). Off by default (vision.json). The model
 * loads on the first look and unloads when idle; on a 12 GB card it steps Tony's model aside for
 * the look and brings him back. With a second GPU or a 3090, "Keep loaded" leaves it in.
 */
export function VisionCard() {
  const [s, setS] = useState<VisionSettings | null>(null);
  const [st, setSt] = useState<VisionStatus | null>(null);
  const [models, setModels] = useState<VisionCandidate[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    void visionStatus().then(setSt, (e) => setMsg(String(e)));
  }, []);
  useEffect(() => {
    void visionSettings().then(setS, (e) => setMsg(String(e)));
    void visionModels().then((r) => setModels(r.candidates), () => setModels([]));
    refresh();
    const t = setInterval(refresh, 10_000);
    return () => clearInterval(t);
  }, [refresh]);

  const set = (patch: Partial<VisionSettings>) => {
    if (!s) return;
    setMsg(null);
    void saveVisionSettings(patch).then((v) => {
      setS(v);
      refresh();
    }, (e) => setMsg(String(e)));
  };
  const unload = () => {
    setBusy(true);
    void visionUnload()
      .then(refresh, (e) => setMsg(String(e)))
      .finally(() => setBusy(false));
  };
  const chosen = s?.model_path || "";
  return (
    <Card title="Vision (point and ask)" hint="Tony's eyes: a local vision model on the built-in engine. Images stay on this PC, are never sent to cloud models, and are dropped after the look unless you keep them. The ID vault is never opened.">
      <Toggle on={!!s?.enabled} disabled={!s} onChange={(x) => set({ enabled: x })} label="Vision on" hint={statusLine(st)} />
      <Field label="Vision model">
        <Select value={chosen} disabled={!s || !models} onChange={(e) => {
          const m = models?.find((c) => c.path === e.target.value);
          set({ model_path: e.target.value, mmproj: m?.mmproj ?? "" });
        }}>
          <option value="">Best found ({models?.[0]?.name ?? "none found"})</option>
          {models?.map((m) => (
            <option key={m.path} value={m.path}>
              {m.name} · {(m.sizeMiB / 1024).toFixed(1)} GB
            </option>
          ))}
        </Select>
      </Field>
      {models && models.length === 0 && <p className="text-xs text-amber">No vision model with its projector (mmproj) in the model library yet. Download one from the Models list below.</p>}
      <Toggle on={!!s?.allow_swap} disabled={!s} onChange={(x) => set({ allow_swap: x })} label="Step Tony's model aside when the card is full" hint="12 GB card: Tony's model unloads for the look and comes straight back (needs Route Tony on the engine). Off: a look that won't fit is refused." />
      <Toggle on={!!s?.keep_loaded} disabled={!s} onChange={(x) => set({ keep_loaded: x })} label="Keep loaded" hint="For a second GPU or a 3090: the vision model stays in. Off: it unloads after the idle time." />
      <Field label="Unload after (seconds idle)">
        <Input type="number" min={15} max={3600} disabled={!s || s.keep_loaded} value={s?.idle_unload_s ?? 120} onChange={(e) => setS(s && { ...s, idle_unload_s: Number(e.target.value) })} onBlur={() => s && set({ idle_unload_s: s.idle_unload_s })} />
      </Field>
      <div className="mt-2 flex items-center gap-2">
        <button className="pill-glass" disabled={busy || !st?.loaded} onClick={unload}>
          {busy ? "Unloading…" : "Unload now"}
        </button>
        {st?.model && <span className="truncate text-xs text-ink-3" title={st.model}>{st.model.split(/[\\/]/).pop()}</span>}
      </div>
      {msg && <p className="mt-2 text-xs text-amber">{msg}</p>}
    </Card>
  );
}
