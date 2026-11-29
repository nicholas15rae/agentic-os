/**
 * Tony's vision, "point and ask" (Section 33): types and pure helpers shared by the Point and ask
 * widget, the Settings card and their tests. The model runs on the built-in engine
 * (engine/vision.py): loaded on demand, unloaded when idle, images kept in memory only.
 */

export type VisionPurpose = "ask" | "translate" | "receipt" | "measure" | "script" | "chart";
export type VisionSource = "camera" | "upload" | "screen" | "file";

export interface PurposeInfo {
  id: VisionPurpose;
  label: string;
  /** What it does, in one line for the chip's title. */
  hint: string;
  /** Placeholder for the question box ("" = no question box). */
  ask: string;
  /** Keep the image in the app by default (a receipt is a tax record). */
  keepByDefault: boolean;
}

export const PURPOSES: readonly PurposeInfo[] = [
  { id: "ask", label: "Ask", hint: "Ask Tony anything about the picture.", ask: "What do you want to know?", keepByDefault: false },
  { id: "translate", label: "Translate", hint: "Language Hub: read a sign, menu or document and translate it.", ask: "", keepByDefault: false },
  { id: "receipt", label: "Receipt", hint: "Finance: read a receipt into a draft you check and log.", ask: "", keepByDefault: true },
  { id: "measure", label: "Measure", hint: "Masonry: rough measurements and a quote draft from a wall or job-site photo.", ask: "Anything to know about the job?", keepByDefault: false },
  { id: "script", label: "Script", hint: "Scene Reader: photograph script pages and read them in as a script.", ask: "", keepByDefault: false },
  { id: "chart", label: "Chart", hint: "Trading: describe a chart screenshot. Read-only, never places orders.", ask: "What do you want to know about it?", keepByDefault: false },
];

export const purposeInfo = (id: VisionPurpose): PurposeInfo => PURPOSES.find((p) => p.id === id) ?? PURPOSES[0];

export interface VisionLookRequest {
  image?: string; // data URL
  fileId?: string;
  source: VisionSource;
  purpose: VisionPurpose;
  question?: string;
  lang?: string;
  save?: boolean;
}

export interface ReceiptDraft {
  fields: Record<string, unknown>;
  check: { regime: string | null; flags: string[]; taxTotal: number | null };
  kind: string;
}
export interface MeasureDraft {
  surface?: string;
  reference?: string | null;
  estimates?: { what: string; value: number | null; unit: string }[];
  condition?: string;
  quoteDraft?: { items?: { desc: string; qty: number | null; unit: string }[]; notes?: string };
  caveat: string;
}
export interface ChartDraft {
  symbol?: string | null;
  timeframe?: string | null;
  trend?: string;
  levels?: { price: number; kind: string }[];
  indicators?: string[];
  summary?: string;
  readOnly: true;
}
export interface TranslateDraft {
  language?: string;
  kind?: string;
  original?: string;
  translation?: string;
}

export interface VisionLookResult {
  purpose: VisionPurpose;
  answer: string;
  draft: ReceiptDraft | MeasureDraft | ChartDraft | TranslateDraft | { text: string } | null;
  raw: string;
  source: VisionSource;
  swappedTony?: boolean;
  tonyBack?: boolean;
  seconds?: { load: number; answer: number };
  kept: { id: string; name: string } | null;
  keptError?: string;
}

export interface VisionSettings {
  enabled: boolean;
  model_path: string;
  mmproj: string;
  port: number;
  ctx: number;
  gpu_layers: number;
  idle_unload_s: number;
  keep_loaded: boolean;
  allow_swap: boolean;
  max_image_mb: number;
  max_tokens: number;
}

export interface VisionStatus {
  enabled: boolean;
  health: string;
  loaded: boolean;
  model: string;
  mmproj: string;
  problem: string | null;
  keepLoaded: boolean;
  allowSwap: boolean;
  idleUnloadS: number;
  unloadsIn: number | null;
  swappedTony: boolean;
}

export interface VisionCandidate {
  path: string;
  name: string;
  sizeMiB: number;
  mmproj: string;
  visionNamed: boolean;
}

/** The status line under the Vision switch. */
export function statusLine(s: VisionStatus | null): string {
  if (!s) return "Checking…";
  if (!s.enabled) return "Off. Nothing loads until you turn it on.";
  if (s.problem) return s.problem;
  if (s.loaded) {
    if (s.keepLoaded) return "Loaded and kept loaded.";
    return s.unloadsIn != null ? `Loaded; unloads in ${s.unloadsIn} s if unused.` : "Loaded.";
  }
  return `Ready. Loads on the first look${s.allowSwap ? ", steps Tony's model aside if the card is full" : ""}.`;
}

/** A receipt draft → the Finance receipt it would log (the same shape ScanPanel saves). Pure. */
export function receiptFromDraft(d: ReceiptDraft, imageFileId?: string): Record<string, unknown> {
  const f = d.fields ?? {};
  const num = (k: string) => (typeof f[k] === "number" && Number.isFinite(f[k] as number) ? (f[k] as number) : null);
  const str = (k: string) => (typeof f[k] === "string" ? (f[k] as string).trim() : "");
  const date = /^\d{4}-\d{2}-\d{2}$/.test(str("date")) ? str("date") : new Date().toISOString().slice(0, 10);
  return {
    vendor: str("vendor") || "Unknown vendor",
    date,
    subtotal: num("subtotal"),
    gst: num("gst"),
    hst: num("hst"),
    pst: num("pst"),
    qst: num("qst"),
    tip: num("tip"),
    total: num("total"),
    currency: str("currency") || "CAD",
    category: str("category") || "other",
    regime: d.check?.regime ?? null,
    flags: d.check?.flags ?? [],
    imageFileId,
    ocrEngine: "vision-engine",
    confidence: num("confidence") ?? undefined,
    // Logged from a photo by Tony's vision: shown as unverified until Nic checks it in Finance.
    verified: false,
    notes: "From Point and ask (Tony's vision)",
    source: "scan",
  };
}

/** The one-line confirmation for logging a receipt. Pure. */
export function receiptConfirmLine(d: ReceiptDraft): string {
  const r = receiptFromDraft(d);
  const total = typeof r.total === "number" ? `$${(r.total as number).toFixed(2)}` : "an unreadable total";
  return `Log ${total} at ${r.vendor} on ${r.date} to Finance receipts?`;
}

/** The measure draft's quote lines as plain text to paste into a quote. Pure. */
export function quoteText(d: MeasureDraft): string {
  const lines = [`${d.surface || "Job"}: rough quote draft (from a photo)`];
  for (const e of d.estimates ?? []) if (e.value != null) lines.push(`- ${e.what}: ${e.value} ${e.unit}`);
  for (const i of d.quoteDraft?.items ?? []) lines.push(`* ${i.desc}${i.qty != null ? ` — ${i.qty} ${i.unit}` : ""}`);
  if (d.quoteDraft?.notes) lines.push(d.quoteDraft.notes);
  lines.push(d.caveat || "Rough estimate from a photo. Measure on site before quoting.");
  return lines.join("\n");
}

/** A file name for a script read from photos. Pure. */
export function scriptFileName(now = new Date()): string {
  return `script-from-photos-${now.toISOString().slice(0, 10)}.txt`;
}

/** Blob → data URL (for the JSON body). */
export function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error("couldn't read the image"));
    r.readAsDataURL(b);
  });
}
