import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Check, Copy, Download, Eye, ImageUp, Loader2, Monitor, RotateCcw, Undo2, X } from "lucide-react";
import type { WidgetProps } from "@/core/widgets/types";
import { WidgetHeader } from "@/components/WidgetHeader";
import { Chip, Input } from "@/components/ui";
import { CameraCapture } from "@/features/finance/CameraCapture";
import { collections } from "@/lib/cc-api";
import { isDesktopApp } from "@/stores/settings";
import { visionLook } from "@/features/vision/vision-api";
import {
  PURPOSES,
  blobToDataUrl,
  purposeInfo,
  quoteText,
  receiptConfirmLine,
  receiptFromDraft,
  scriptFileName,
  type ChartDraft,
  type MeasureDraft,
  type ReceiptDraft,
  type TranslateDraft,
  type VisionLookRequest,
  type VisionLookResult,
  type VisionPurpose,
} from "@/features/vision/vision";

type Config = { purpose: VisionPurpose; lang: string };
type Stage = { s: "idle" } | { s: "camera" } | { s: "countdown"; n: number } | { s: "working"; preview?: string } | { s: "done"; preview?: string; r: VisionLookResult } | { s: "error"; msg: string };

/**
 * Section 33, "point and ask": snap a photo, take a screenshot (desktop) or upload an image, and
 * Tony's own model looks at it. Auto: he says what it is and offers the next step, staged: the
 * draft opens only on "Yes", and a receipt is logged only on its own confirm card. Images stay on
 * this PC; nothing is kept unless "Keep image" is on.
 */
export default function PointAndAsk({ config, setConfig }: WidgetProps<Config>) {
  const purpose = config.purpose ?? "auto";
  const info = purposeInfo(purpose);
  const [question, setQuestion] = useState("");
  const [keep, setKeep] = useState(info.keepByDefault);
  const [stage, setStage] = useState<Stage>({ s: "idle" });
  const fileIn = useRef<HTMLInputElement>(null);
  // Screen = a screenshot of THIS PC: the desktop app only (the Android app is Tauri too).
  const desktop = isDesktopApp();

  useEffect(() => setKeep(purposeInfo(purpose).keepByDefault), [purpose]);

  const run = useCallback(
    async (req: Omit<VisionLookRequest, "purpose" | "question" | "lang" | "save">, preview?: string) => {
      setStage({ s: "working", preview });
      try {
        const r = await visionLook({ ...req, purpose, question: question.trim() || undefined, lang: config.lang || "English", save: keep });
        setStage({ s: "done", preview, r });
      } catch (e) {
        setStage({ s: "error", msg: e instanceof Error ? e.message : String(e) });
      }
    },
    [purpose, question, config.lang, keep],
  );

  const fromBlob = useCallback(
    async (b: Blob, source: "camera" | "upload") => {
      const preview = URL.createObjectURL(b);
      await run({ image: await blobToDataUrl(b), source }, preview);
    },
    [run],
  );

  // Screenshot after a short countdown, so Nic can bring the right window forward.
  useEffect(() => {
    if (stage.s !== "countdown") return;
    if (stage.n <= 0) {
      void run({ source: "screen" });
      return;
    }
    const t = setTimeout(() => setStage({ s: "countdown", n: stage.n - 1 }), 1000);
    return () => clearTimeout(t);
  }, [stage, run]);

  // Drop the preview object URL when it's replaced.
  const preview = stage.s === "working" || stage.s === "done" ? stage.preview : undefined;
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const busy = stage.s === "working" || stage.s === "countdown";
  return (
    <div className="flex h-full flex-col gap-2 overflow-y-auto">
      <WidgetHeader title="Point and ask" status={<span className="label-caps text-ink-3">Local only</span>} />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="What it's for">
        {PURPOSES.map((p) => (
          <span key={p.id} title={p.hint}>
            <Chip active={purpose === p.id} onClick={() => !busy && setConfig({ purpose: p.id })}>
              {p.label}
            </Chip>
          </span>
        ))}
      </div>
      {info.ask && <Input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={info.ask} maxLength={500} aria-label="Your question" />}
      {purpose === "translate" && (
        <Input value={config.lang ?? "English"} onChange={(e) => setConfig({ lang: e.target.value.slice(0, 40) })} placeholder="Translate into…" aria-label="Translate into" />
      )}

      {stage.s === "camera" ? (
        <div className="space-y-2">
          <CameraCapture mode="document" onCapture={(b) => void fromBlob(b, "camera")} onQr={() => undefined} />
          <button className="pill-glass" onClick={() => setStage({ s: "idle" })}>
            <X size={14} /> Close camera
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button className="pill-primary" disabled={busy} onClick={() => setStage({ s: "camera" })}>
            <Camera size={15} /> Camera
          </button>
          {desktop && (
            <button className="pill-glass" disabled={busy} onClick={() => setStage({ s: "countdown", n: 3 })} title="Screenshot of the main screen in 3 seconds">
              <Monitor size={15} /> Screen
            </button>
          )}
          <button className="pill-glass" disabled={busy} onClick={() => fileIn.current?.click()}>
            <ImageUp size={15} /> Upload
          </button>
          <label className="flex items-center gap-1.5 fs-12 text-ink-2">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep image
          </label>
          <input
            ref={fileIn}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void fromBlob(f, "upload");
            }}
          />
        </div>
      )}

      {stage.s === "countdown" && <p className="fs-13 text-ink-2">Screenshot in {stage.n}…</p>}
      {stage.s === "working" && (
        <p className="flex items-center gap-2 fs-13 text-ink-2">
          <Loader2 size={14} className="animate-spin" /> Looking… (the first look loads the vision model)
        </p>
      )}
      {stage.s === "error" && (
        <div className="r-12 border border-amber/40 p-2 fs-13 text-amber">
          {stage.msg}
          <button className="ml-2 underline" onClick={() => setStage({ s: "idle" })}>
            OK
          </button>
        </div>
      )}
      {stage.s === "done" && <Result r={stage.r} preview={stage.preview} onAgain={() => setStage({ s: "idle" })} />}
    </div>
  );
}

function Result({ r, preview, onAgain }: { r: VisionLookResult; preview?: string; onAgain: () => void }) {
  const copy = (t: string) => void navigator.clipboard?.writeText(t);
  return (
    <div className="space-y-2 r-12 border border-white/10 p-2.5">
      <div className="flex gap-2">
        {preview && <img src={preview} alt="What Tony looked at" className="size-14 shrink-0 r-8 object-cover" />}
        <p className="fs-13 leading-relaxed text-ink">
          <Eye size={13} className="mr-1 inline text-teal" />
          {r.answer}
        </p>
      </div>
      <Staged r={r} copy={copy} />
      <div className="flex flex-wrap items-center gap-2 fs-11 text-ink-3">
        {r.seconds != null && <span>{r.seconds} s</span>}
        <span>· {r.kept ? "image kept in the app" : "image not kept"}</span>
        {r.keptError && <span className="text-amber">· couldn't keep it: {r.keptError}</span>}
        <button className="ml-auto pill-glass" onClick={onAgain}>
          <RotateCcw size={13} /> New look
        </button>
      </div>
    </div>
  );
}

/**
 * The draft for what Tony offered. A staged step waits for "Yes" (a receipt goes straight to its
 * own confirm card, which is the yes); a named purpose shows its draft at once.
 */
function Staged({ r, copy }: { r: VisionLookResult; copy: (t: string) => void }) {
  const [open, setOpen] = useState(false);
  const [declined, setDeclined] = useState(false);
  if (!r.draft) return null;
  const purpose = r.next?.purpose ?? r.purpose;
  const view = (
    <>
      {purpose === "translate" && <TranslateView d={r.draft as TranslateDraft} copy={copy} />}
      {purpose === "receipt" && <ReceiptView d={r.draft as ReceiptDraft} imageFileId={r.kept?.id} />}
      {purpose === "measure" && <MeasureView d={r.draft as MeasureDraft} copy={copy} />}
      {purpose === "script" && <ScriptView text={(r.draft as { text: string }).text} copy={copy} />}
      {purpose === "chart" && <ChartView d={r.draft as ChartDraft} />}
    </>
  );
  if (!r.next || r.next.step === "finance" || open) return view;
  if (declined) return <p className="fs-12 text-ink-3">Left it there.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2 r-8 border border-teal/40 p-2 fs-13">
      <span className="text-ink">{r.next.offer}</span>
      <button className="pill-primary" onClick={() => setOpen(true)}>
        Yes
      </button>
      <button className="pill-glass" onClick={() => setDeclined(true)}>
        No
      </button>
    </div>
  );
}

function TranslateView({ d, copy }: { d: TranslateDraft; copy: (t: string) => void }) {
  return (
    <div className="grid gap-1 fs-13">
      <div className="label-caps text-ink-3">{d.language || "Original"}</div>
      <pre className="well whitespace-pre-wrap r-8 p-2 font-sans text-ink-2">{d.original}</pre>
      <div className="label-caps text-ink-3">Translation</div>
      <pre className="well whitespace-pre-wrap r-8 p-2 font-sans text-ink">{d.translation}</pre>
      <button className="pill-glass w-fit" onClick={() => copy(d.translation ?? "")}>
        <Copy size={13} /> Copy translation
      </button>
    </div>
  );
}

/** Finance approval: nothing is logged until Nic says yes on the card; Undo removes it again. */
function ReceiptView({ d, imageFileId }: { d: ReceiptDraft; imageFileId?: string }) {
  const [state, setState] = useState<{ s: "draft" } | { s: "confirm" } | { s: "saving" } | { s: "logged"; id: string } | { s: "undone" } | { s: "error"; msg: string }>({ s: "draft" });
  const f = d.fields ?? {};
  const rows: [string, unknown][] = [["Vendor", f.vendor], ["Date", f.date], ["Subtotal", f.subtotal], ["HST", f.hst], ["GST", f.gst], ["Total", f.total]];
  const log = async () => {
    setState({ s: "saving" });
    try {
      const saved = await collections.create("receipts", receiptFromDraft(d, imageFileId));
      setState({ s: "logged", id: saved.id });
    } catch (e) {
      setState({ s: "error", msg: e instanceof Error ? e.message : String(e) });
    }
  };
  const undo = async (id: string) => {
    try {
      await collections.remove("receipts", id);
      setState({ s: "undone" });
    } catch (e) {
      setState({ s: "error", msg: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <div className="space-y-1.5 fs-13">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-3">{k}</dt>
            <dd className="text-ink">{v == null || v === "" ? "—" : String(v)}</dd>
          </div>
        ))}
      </dl>
      {d.check?.regime && <p className="text-teal">{d.check.regime}</p>}
      {d.check?.flags?.map((fl) => (
        <p key={fl} className="text-amber">
          {fl}
        </p>
      ))}
      {state.s === "draft" && (
        <button className="pill-primary" onClick={() => setState({ s: "confirm" })}>
          <Check size={13} /> Log receipt…
        </button>
      )}
      {state.s === "confirm" && (
        <div className="r-8 border border-amber/40 p-2">
          <p className="mb-1.5 text-ink">{receiptConfirmLine(d)}</p>
          <p className="mb-1.5 fs-12 text-ink-3">Saved as unverified; check it in Finance.{imageFileId ? "" : " The image isn't kept (turn on Keep image for your tax records)."}</p>
          <div className="flex gap-2">
            <button className="pill-primary" onClick={() => void log()}>
              Yes, log it
            </button>
            <button className="pill-glass" onClick={() => setState({ s: "draft" })}>
              No
            </button>
          </div>
        </div>
      )}
      {state.s === "saving" && <p className="text-ink-2">Logging…</p>}
      {state.s === "logged" && (
        <p className="flex items-center gap-2 text-teal">
          Logged to receipts.
          <button className="pill-glass" onClick={() => void undo(state.id)}>
            <Undo2 size={13} /> Undo
          </button>
        </p>
      )}
      {state.s === "undone" && <p className="text-ink-2">Removed again.</p>}
      {state.s === "error" && <p className="text-amber">{state.msg}</p>}
    </div>
  );
}

function MeasureView({ d, copy }: { d: MeasureDraft; copy: (t: string) => void }) {
  return (
    <div className="space-y-1 fs-13">
      <p className="text-amber">{d.caveat}</p>
      {d.reference ? <p className="text-ink-3">Scale from: {d.reference}</p> : <p className="text-ink-3">No scale reference in the photo.</p>}
      <ul className="list-disc pl-5 text-ink">
        {(d.estimates ?? []).map((e, i) => (
          <li key={i}>
            {e.what}: {e.value ?? "?"} {e.unit}
          </li>
        ))}
      </ul>
      <button className="pill-glass" onClick={() => copy(quoteText(d))}>
        <Copy size={13} /> Copy quote draft
      </button>
    </div>
  );
}

function ScriptView({ text, copy }: { text: string; copy: (t: string) => void }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: scriptFileName() });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  return (
    <div className="space-y-1.5">
      <pre className="well max-h-48 overflow-y-auto whitespace-pre-wrap r-8 p-2 font-mono fs-12 text-ink">{text}</pre>
      <div className="flex gap-2">
        <button className="pill-glass" onClick={() => copy(text)}>
          <Copy size={13} /> Copy script
        </button>
        <button className="pill-glass" onClick={download} title="A .txt file to open in Scene Reader">
          <Download size={13} /> Save .txt for Scene Reader
        </button>
      </div>
    </div>
  );
}

function ChartView({ d }: { d: ChartDraft }) {
  return (
    <div className="space-y-1 fs-13">
      <p className="text-ink">
        {[d.symbol, d.timeframe].filter(Boolean).join(" · ") || "Chart"} — trend {d.trend ?? "unclear"}
      </p>
      {!!d.levels?.length && <p className="text-ink-2">Levels: {d.levels.map((l) => `${l.price} (${l.kind})`).join(", ")}</p>}
      {!!d.indicators?.length && <p className="text-ink-2">Indicators: {d.indicators.join(", ")}</p>}
      <p className="label-caps text-ink-3">Read-only description · not advice · no orders placed</p>
    </div>
  );
}
