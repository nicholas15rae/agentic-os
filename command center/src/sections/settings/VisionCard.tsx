import { useCallback, useEffect, useState } from "react";
import { Card, Field, Input } from "@/components/ui";
import { reloadTony, setVision, setVisionMaxPx, visionMaxPx, visionStatus } from "@/features/vision/vision-api";
import { needsReload, statusLine, type VisionStatus } from "@/features/vision/vision";
import { Toggle } from "./os-ui";

/**
 * Settings → Engine / Models: Tony Vision (Section 33). Tony's OWN model reads images through his
 * projector (`--mmproj`, the file beside his model, same source). Off by default (engine.json
 * `vision`); turning it on takes effect when his model reloads (~11 s, the button below).
 * Measured 11-29 on the 3060 with Whisper loaded: +1.1 GB VRAM, text replies no slower.
 */
export function VisionCard() {
  const [st, setSt] = useState<VisionStatus | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [px, setPx] = useState<number | null>(null);
  const refresh = useCallback(() => void visionStatus().then(setSt, (e) => setMsg(String(e))), []);
  useEffect(() => void visionMaxPx().then(setPx, () => setPx(1024)), []);
  const savePx = () => {
    if (px == null) return;
    const v = Math.min(2048, Math.max(384, Math.round(px)));
    void setVisionMaxPx(v).then((s) => setPx(s.vision_max_px), (e) => setMsg(String(e)));
  };
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 10_000);
    return () => clearInterval(t);
  }, [refresh]);
  const toggle = (on: boolean) => {
    setMsg(null);
    void setVision(on).then(refresh, (e) => setMsg(String(e)));
  };
  const reload = () => {
    if (!st?.model) return;
    setBusy(true);
    setMsg(null);
    void reloadTony(st.model)
      .then(refresh, (e) => setMsg(String(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Card title="Vision (point and ask)" hint="Tony's own model reads photos, screenshots and app images. No second model. Images stay on this PC, are never sent to cloud models, and are dropped after the look unless you keep them. The ID vault is never opened.">
      <Toggle on={!!st?.vision} disabled={!st} onChange={toggle} label="Vision" hint={statusLine(st)} />
      {st?.projector && <p className="truncate text-xs text-ink-3" title={st.projector}>Projector: {st.projector.split(/[\\/]/).pop()}</p>}
      <Field label="Shrink photos to (px, long side)">
        <Input type="number" min={384} max={2048} step={64} disabled={px == null} value={px ?? 1024} onChange={(e) => setPx(Number(e.target.value))} onBlur={savePx} />
      </Field>
      <p className="text-xs text-ink-3">Tony looks at a copy this size (faster). The full-size original is what Finance and "Keep image" save.</p>
      {needsReload(st) && (
        <div className="mt-2 flex items-center gap-2">
          <button className="pill-primary" disabled={busy} onClick={reload}>
            {busy ? "Reloading Tony…" : "Reload Tony's model to apply"}
          </button>
          <span className="text-xs text-ink-3">Tony is away about 11 s.</span>
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-amber">{msg}</p>}
    </Card>
  );
}
