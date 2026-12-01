import { useEffect, useState } from "react";
import { CheckCircle2, Copy, Download, FolderSearch, Link2, Loader2, PlugZap, RefreshCw, Wrench, XCircle } from "lucide-react";
import { Card, Field, Select } from "@/components/ui";
import { gateway } from "@/lib/gateway";
import { cmd, type BenchResult, type CliStatus, type LabModel, type SchedulerConfig } from "@/lib/platform";
import { gated } from "@/features/bridge/gate";
import { ModelComparePanel } from "@/features/modellab/ModelComparePanel";
import { fitBadge, fitConfirmText, parseFitWarning } from "@/features/modellab/brain-fit";
import { CfgError, SecretRow, Toggle, useOsCfg } from "./os-ui";
import { overseerFamilyOn, toggleOverseer, type OverseerFamily } from "./overseer-toggle";
import { cleanupText, incompleteFolders } from "./model-cleanup";

// ── Compute Router: split sliders + hardware presets ─────────────────────────

const PRESETS: { id: SchedulerConfig["profile"]; label: string; hint: string; patch: Partial<SchedulerConfig> }[] = [
  { id: "sequential", label: "12 GB local GPU — Tony priority (sequential)", hint: "One generation at a time; Tony always jumps the queue.", patch: { profile: "sequential", tonyPriorityPct: 90, maxConcurrency: 1, offloadPct: 0 } },
  { id: "hybrid", label: "Hybrid local + cloud / CLI split", hint: "Tony stays local; heavy coding goes to the CLI/cloud engine.", patch: { profile: "hybrid", tonyPriorityPct: 85, maxConcurrency: 1, offloadPct: 60 } },
  { id: "parallel", label: "High-VRAM server / multi-GPU (parallel agents)", hint: "Several agents generate at once.", patch: { profile: "parallel", tonyPriorityPct: 70, maxConcurrency: 4, offloadPct: 20 } },
];

export function ComputeRouterCard() {
  const { cfg, error, save } = useOsCfg();
  if (!cfg) return null;
  const s = cfg.scheduler;
  const set = (p: Partial<SchedulerConfig>) => save({ scheduler: p });
  return (
    <Card
      title="Compute router — delegation split"
      hint="Every local generation takes the single GPU slot (“baton”). Tony's turns go first; pipeline steps, the verifier and memory work wait their turn — that's what keeps Tony under a second."
    >
      <div className="grid gap-2 sm:grid-cols-3">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            onClick={() => set(p.patch)}
            className={`r-14 border p-3 text-left text-xs transition-colors ${s.profile === p.id ? "border-amber/60 bg-amber/10 text-ink" : "border-white/10 text-ink-2 hover:text-ink"}`}
          >
            <span className="block font-medium">{p.label}</span>
            <span className="mt-1 block text-ink-3">{p.hint}</span>
          </button>
        ))}
      </div>
      <div className="mt-4 space-y-4">
        <label className="block text-sm text-ink-2">
          Main OS (Tony) vs background agent queue
          <div className="mt-1 flex items-center gap-3">
            <span className="w-24 font-mono fs-11 text-ink-3">{s.tonyPriorityPct}% Tony</span>
            <input type="range" min={50} max={100} step={5} value={s.tonyPriorityPct} onChange={(e) => set({ tonyPriorityPct: Number(e.target.value) })} className="flex-1 accent-amber" aria-label="Tony priority" />
            <span className="w-28 text-right font-mono fs-11 text-ink-3">{100 - s.tonyPriorityPct}% background</span>
          </div>
        </label>
        <label className="block text-sm text-ink-2">
          Local GPU vs cloud / CLI auto-offload
          <div className="mt-1 flex items-center gap-3">
            <span className="w-24 font-mono fs-11 text-ink-3">{100 - s.offloadPct}% local</span>
            <input type="range" min={0} max={100} step={10} value={s.offloadPct} onChange={(e) => set({ offloadPct: Number(e.target.value) })} className="flex-1 accent-teal" aria-label="Offload share" />
            <span className="w-28 text-right font-mono fs-11 text-ink-3">{s.offloadPct}% offload</span>
          </div>
          <span className="mt-1 block text-xs text-ink-3">≥ 50 %: the Coder's build step runs on the offload engine. ≥ 80 %: the Designer's too. Blocked by the kill switch / LOCAL ONLY.</span>
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Offload engine">
            <Select value={s.offloadEngine} onChange={(e) => set({ offloadEngine: e.target.value as SchedulerConfig["offloadEngine"] })}>
              <option value="claude-cli">Claude Code CLI</option>
              <option value="gemini-cli">Gemini CLI</option>
              <option value="llm-cli">llm CLI (default model)</option>
              <option value="claude-api">Claude API</option>
              <option value="gemini-api">Gemini API</option>
            </Select>
          </Field>
          <Field label="GPU slots (max concurrency)">
            <Select value={String(s.maxConcurrency)} onChange={(e) => set({ maxConcurrency: Number(e.target.value) })}>
              {[1, 2, 3, 4, 6, 8].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? "(12 GB card)" : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Chat history sent to Tony">
            <Select value={String(s.historyTurns)} onChange={(e) => set({ historyTurns: Number(e.target.value) })}>
              {[4, 6, 8, 12].map((n) => (
                <option key={n} value={n}>
                  last {n} turns
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
      <CfgError error={error} />
    </Card>
  );
}

// ── CLI Hub ─────────────────────────────────────────────────────────────────

export function CliHubCard() {
  const [list, setList] = useState<CliStatus[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [out, setOut] = useState<Record<string, string>>({});
  const load = () => void cmd("cli_status").then(setList);
  useEffect(load, []);
  const install = async (c: CliStatus) => {
    setBusy(c.name);
    try {
      const r = await gated({ action: "cli-install", summary: `${c.installed ? "Repair" : "Install"} ${c.label}`, detail: { command: c.how } }, (approved) => cmd("cli_install", { name: c.name, approved }), (x) => x);
      if (r !== null) setOut((o) => ({ ...o, [c.name]: r }));
      load();
    } catch (e) {
      setOut((o) => ({ ...o, [c.name]: `✗ ${e}` }));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card
      title="CLI agents hub"
      hint="Agent CLIs the OS (and the gateway's “Agentic OS” backend) can run. Paths are resolved explicitly, so npm/uv shims like opencode.cmd work on Windows."
      action={
        <button onClick={load} className="pill-glass !h-8 text-xs">
          <RefreshCw size={13} /> Re-check
        </button>
      }
    >
      {!list && <Loader2 size={14} className="animate-spin text-ink-3" />}
      <ul className="divide-y divide-white/5">
        {list?.map((c) => (
          <li key={c.name} className="flex flex-wrap items-center gap-2 py-2">
            {c.installed && !c.error ? <CheckCircle2 size={15} className="text-teal" /> : <XCircle size={15} className={c.installed ? "text-amber-soft" : "text-alert"} />}
            <span className="w-40 text-sm text-ink">{c.label}</span>
            <span className="font-mono fs-11 text-ink-2">{c.version ?? (c.installed ? "installed (no version)" : "not installed")}</span>
            <span className="ml-auto flex items-center gap-2">
              {c.canInstall ? (
                <button disabled={busy === c.name} onClick={() => void install(c)} className="pill-glass !h-8 text-xs">
                  {busy === c.name ? <Loader2 size={12} className="animate-spin" /> : c.installed ? <Wrench size={12} /> : <Download size={12} />} {c.installed ? "Repair" : "Install"}
                </button>
              ) : (
                !c.installed && <span className="fs-11 text-ink-3">{c.how}</span>
              )}
            </span>
            {(c.error || out[c.name]) && <pre className="well w-full whitespace-pre-wrap r-8 p-2 fs-11 text-ink-2">{(out[c.name] ?? c.error ?? "").slice(0, 600)}</pre>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ── Claude & Gemini (API key or CLI subscription) ───────────────────────────

const CLAUDE_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-4-6", "claude-sonnet-4-6"];
const GEMINI_MODELS = ["gemini-2.5-pro", "gemini-2.5-flash"];

export function AiProvidersCard() {
  const { cfg, error, save } = useOsCfg();
  const [probe, setProbe] = useState<Record<string, string>>({});
  if (!cfg) return null;
  const o = cfg.overseer;
  // Off → the local model; on keeps an existing API/CLI choice (see overseer-toggle.ts).
  const setOverseer = (family: OverseerFamily, on: boolean) => {
    const next = toggleOverseer(o.engine, family, on);
    if (next !== o.engine) save({ overseer: { engine: next } });
  };
  const test = (engine: string) => {
    setProbe((p) => ({ ...p, [engine]: "…" }));
    void cmd("overseer_ask", { req: { question: "Reply with exactly: connected", transcript: [], context: "", engine } })
      .then((r) => setProbe((p) => ({ ...p, [engine]: `✓ ${r.latencyMs}ms · “${r.answer.slice(0, 30)}”` })))
      .catch((e) => setProbe((p) => ({ ...p, [engine]: `✗ ${String(e).slice(0, 140)}` })));
  };
  const Row = ({ engine, label }: { engine: string; label: string }) => (
    <div className="flex flex-wrap items-center gap-2 py-1">
      <span className="w-44 text-sm text-ink-2">{label}</span>
      <button onClick={() => test(engine)} className="pill-glass !h-8 text-xs">
        <PlugZap size={12} /> Test connection
      </button>
      {probe[engine] && <span className={`font-mono fs-11 ${probe[engine].startsWith("✓") ? "text-teal" : "text-ink-2"}`}>{probe[engine]}</span>}
    </div>
  );
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Anthropic Claude" hint="API key mode (ANTHROPIC_API_KEY in the environment / repo-root .env, else the key saved here in the keychain) or your Claude subscription through the Claude Code CLI. Used by the Overseer, the verifier (External) and offloaded pipeline steps.">
        <Field label="Model (API mode)">
          <Select value={o.claudeModel} onChange={(e) => save({ overseer: { claudeModel: e.target.value } })}>
            {[...new Set([o.claudeModel, ...CLAUDE_MODELS])].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </Select>
        </Field>
        <SecretRow name="anthropic" label="Anthropic API key" />
        <Row engine="claude-api" label="API key mode" />
        <Row engine="claude-cli" label="CLI subscription (claude)" />
        <Toggle on={overseerFamilyOn(o.engine, "claude")} onChange={(v) => setOverseer("claude", v)} label="Use Claude as the Overseer" />
      </Card>
      <Card title="Google Gemini" hint="API key mode (GEMINI_API_KEY in the environment / repo-root .env, else the key saved here in the keychain) or your Google account through the Gemini CLI (run `gemini` once to sign in).">
        <Field label="Model (API mode)">
          <Select value={o.geminiModel} onChange={(e) => save({ overseer: { geminiModel: e.target.value } })}>
            {[...new Set([o.geminiModel, ...GEMINI_MODELS])].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </Select>
        </Field>
        <SecretRow name="gemini" label="Gemini API key" />
        <Row engine="gemini-api" label="API key mode" />
        <Row engine="gemini-cli" label="CLI subscription (gemini)" />
        <Toggle on={overseerFamilyOn(o.engine, "gemini")} onChange={(v) => setOverseer("gemini", v)} label="Use Gemini as the Overseer" />
      </Card>
      <CfgError error={error} />
    </div>
  );
}

// ── Local model library (D:\ scan) ──────────────────────────────────────────

interface ScanModel {
  name: string;
  path: string;
  category: string;
  sizeGb: number;
  formats: string[];
  ggufs: { file: string; gb: number }[];
  status: string;
  lmstudioLoadable: boolean;
  registered: boolean;
  note: string;
}
/** A scanned root (os_api `model_roots`): configurable with CC_MODEL_DIRS / CC_LMSTUDIO_DIRS / CC_HF_CACHES. */
interface ScanRoot {
  path: string;
  kind: "models" | "lmstudio" | "hf-cache";
  drive: string;
  exists: boolean;
}
const ROOT_KIND: Record<ScanRoot["kind"], string> = { models: "models", lmstudio: "LM Studio library", "hf-cache": "Hugging Face cache" };
const GROUP_ORDER = ["Productivity & Coding LLMs", "Vision & Media Models", "Embedding Models", "Voice STT / TTS Models"];
const STATUS_TONE: Record<string, string> = { gguf: "text-teal", "needs-conversion": "text-amber-soft", "partial-download": "text-alert", incomplete: "text-ink-3", "unknown-format": "text-ink-3" };

/**
 * 20.14 "Clean up": lists the incomplete / partly downloaded model folders with their size and
 * why. It never deletes, moves or renames anything: Copy list hands Nic the paths to review and
 * remove himself (or resume the download), and an incomplete model is marked not for training.
 */
function IncompleteModels({ groups }: { groups: Record<string, ScanModel[]> }) {
  const list = incompleteFolders(groups);
  const [copied, setCopied] = useState(false);
  if (!list.rows.length) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cleanupText(list));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <details className="mb-2">
      <summary className="cursor-pointer text-sm text-ink">
        Clean up: incomplete folders{" "}
        <span className="font-mono fs-11 text-ink-3">
          ({list.rows.length} · {list.totalGb} GB{list.byDrive.length > 1 ? ` · ${list.byDrive.map((d) => `${d.drive} ${d.count}`).join(", ")}` : ""})
        </span>
      </summary>
      <p className="mt-1 fs-11 text-ink-3">Listed only: nothing is deleted from here. Don’t train on these until the weights are complete; resume an interrupted download with `hf download`, or remove a folder yourself once you’ve checked it.</p>
      <ul className="mt-1 space-y-1" aria-label="Incomplete model folders">
        {list.rows.map((r) => (
          <li key={r.path} className="grid grid-cols-[1fr_auto] gap-x-2 r-10 px-2 py-1 text-xs hover:bg-white/[0.03]">
            <span className="truncate text-ink" title={r.path}>
              {r.name} <span className="ml-1 rounded-full bg-white/[0.06] px-1.5 fs-10 text-ink-3">not for training</span>
            </span>
            <span className="font-mono fs-11 text-ink-3">{r.sizeGb} GB</span>
            <span className="col-span-2 truncate font-mono fs-10 text-ink-3" title={r.note}>
              {r.path} · {r.status}
            </span>
          </li>
        ))}
      </ul>
      <button onClick={() => void copy()} className="pill-glass mt-1.5 !h-8 text-xs">
        <Copy size={13} /> {copied ? "Copied" : "Copy list"}
      </button>
    </details>
  );
}

export function ModelLibraryCard() {
  const [scan, setScan] = useState<{ groups: Record<string, ScanModel[]>; count: number; scannedAt: number; roots?: ScanRoot[]; drives?: string[] } | null>(null);
  const [busy, setBusy] = useState<"scan" | "sync" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [clis, setClis] = useState<CliStatus[]>([]);
  const rescan = async () => {
    setBusy("scan");
    try {
      setScan(await gateway("/api/models/local-scan", { timeoutMs: 120_000 }));
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => {
    void rescan();
    void cmd("cli_status").then(setClis).catch(() => undefined);
  }, []);
  const sync = async () => {
    setBusy("sync");
    try {
      const r = await gateway<{ linked: string[]; alreadyLinked: string[]; errors: string[] }>("/api/models/sync-lmstudio", { method: "POST", timeoutMs: 120_000 });
      setMsg(`Linked ${r.linked.length} new · ${r.alreadyLinked.length} already linked${r.errors.length ? ` · errors: ${r.errors.join("; ")}` : ""}. They appear in every model dropdown via Bionic.`);
      await rescan();
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card
      title={`Local model library${scan?.drives?.length ? ` (${scan.drives.join(" ")})` : ""}`}
      hint="Scans the model folders on C:, D: and G: (set CC_MODEL_DIRS, CC_LMSTUDIO_DIRS and CC_HF_CACHES for the gateway to change them): the D:\ model folders, both LM Studio libraries and the Hugging Face caches. GGUF folders can be linked into Bionic's models folder, C:\Users\nicho\.lmstudio\models by default (the first LM Studio library; the D:\ models are junctioned in, nothing is copied or deleted), and then show up in every model dropdown."
      action={
        <>
          <button onClick={() => void rescan()} disabled={!!busy} className="pill-glass !h-8 text-xs">
            {busy === "scan" ? <Loader2 size={13} className="animate-spin" /> : <FolderSearch size={13} />} Rescan D:\
          </button>
          <button onClick={() => void sync()} disabled={!!busy} className="pill-primary !h-8 text-xs">
            {busy === "sync" ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />} Register GGUFs with Bionic
          </button>
        </>
      }
    >
      {msg && <p className="mb-2 text-xs text-teal">{msg}</p>}
      {scan?.roots && (
        <ul className="mb-2 space-y-0.5" aria-label="Scanned folders">
          {scan.roots.map((r) => (
            <li key={r.path} className={`font-mono fs-11 ${r.exists ? "text-ink-2" : "text-ink-3 line-through"}`} title={r.exists ? ROOT_KIND[r.kind] : "not found on this machine"}>
              {r.path} <span className="text-ink-3">· {ROOT_KIND[r.kind]}</span>
            </li>
          ))}
        </ul>
      )}
      {!scan && <Loader2 size={14} className="animate-spin text-ink-3" />}
      {scan &&
        [...GROUP_ORDER.filter((g) => scan.groups[g]), ...Object.keys(scan.groups).filter((g) => !GROUP_ORDER.includes(g))].map((g) => (
          <details key={g} open={g === GROUP_ORDER[0]} className="mb-2">
            <summary className="cursor-pointer text-sm text-ink">
              {g} <span className="font-mono fs-11 text-ink-3">({scan.groups[g].length})</span>
            </summary>
            <ul className="mt-1 space-y-1">
              {scan.groups[g].map((m) => (
                <li key={m.path} className="grid grid-cols-[1fr_auto] gap-x-2 r-10 px-2 py-1 text-xs hover:bg-white/[0.03]" title={m.path}>
                  <span className="truncate text-ink">
                    {m.name} {m.registered && <span className="ml-1 rounded-full bg-teal/15 px-1.5 fs-10 text-teal">in Bionic</span>}
                  </span>
                  <span className="font-mono fs-11 text-ink-3">{m.sizeGb} GB</span>
                  <span className={`col-span-2 fs-11 ${STATUS_TONE[m.status] ?? "text-ink-3"}`}>
                    {m.status} — {m.note}
                    {m.ggufs.length > 0 && ` · ${m.ggufs.map((x) => x.file.split(/[\\/]/).pop()).join(", ")}`}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      {scan && <IncompleteModels groups={scan.groups} />}
      <details className="mb-1">
        <summary className="cursor-pointer text-sm text-ink">
          CLI agents <span className="font-mono fs-11 text-ink-3">({clis.filter((c) => c.installed).length} installed)</span>
        </summary>
        <ul className="mt-1 flex flex-wrap gap-1.5">
          {clis.map((c) => (
            <li key={c.name} className={`rounded-full border px-2 py-0.5 font-mono fs-11 ${c.installed ? "border-teal/40 text-teal" : "border-white/10 text-ink-3"}`}>
              {c.name} {c.version ? `· ${c.version.slice(0, 24)}` : ""}
            </li>
          ))}
        </ul>
      </details>
    </Card>
  );
}


// ── Model Lab: try Tony's brain on different local models ────────────────────

/** Well-suited for a 12 GB RTX 3060 — not on disk yet; get them in Bionic → Discover. */
const SUGGESTED: { name: string; search: string; why: string }[] = [
  { name: "Qwen3-8B (Q4_K_M, ~5 GB)", search: "qwen3-8b", why: "Strong all-rounder, fast, fits with 32k context." },
  { name: "Qwen2.5-Coder-7B-Instruct (Q4_K_M, ~4.7 GB)", search: "qwen2.5-coder-7b-instruct", why: "Most of the 14B's coding skill at about twice the speed, full context." },
  { name: "Mistral-Nemo-Instruct-2407 12B (Q4_K_M, ~7 GB)", search: "mistral-nemo-instruct-2407", why: "Great writing and tool calling; 16k context fits." },
  { name: "Llama-3.1-8B-Instruct (Q4_K_M, ~4.9 GB)", search: "meta-llama-3.1-8b-instruct", why: "Reliable general assistant (your D:\\ copy is HF weights, not GGUF)." },
  { name: "Gemma-3-12B-it (Q4_K_M, ~7.3 GB)", search: "gemma-3-12b-it", why: "Very good reasoning plus vision in one model." },
];

export function ModelLabCard() {
  const [list, setList] = useState<LabModel[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, BenchResult>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => void cmd("model_lab_list").then(setList).catch((e) => setMsg(String(e)));
  useEffect(load, []);
  const bench = async (m: LabModel) => {
    setBusy(m.key);
    setMsg(`Loading ${m.name} alone on the GPU and timing an answer…`);
    try {
      const r = await cmd("model_bench", { model: m.key });
      setResults((x) => ({ ...x, [m.key]: r }));
      setMsg(r.error ? `${m.name}: ${r.error}` : null);
    } finally {
      setBusy(null);
      load();
    }
  };
  const use = async (m: LabModel) => {
    setBusy(m.key);
    try {
      let notes: string[];
      try {
        notes = await cmd("model_use", { model: m.key });
      } catch (e) {
        // Rust refuses a tight / spilling (or unverifiable) model until it is explicitly confirmed.
        const w = parseFitWarning(e);
        if (!w) throw e;
        if (!confirm(fitConfirmText(w))) {
          setMsg(`Kept Tony's current model. ${w.message}.`);
          return;
        }
        notes = await cmd("model_use", { model: m.key, force: true });
      }
      setMsg(`Tony now runs on ${m.name}. ${notes.slice(1).join(" · ")}`);
      load();
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card
      title="Model Lab — choose Tony's brain"
      hint="Benchmark loads ONE model alone at a context that fits your 12 GB card and times a real answer. “Compare with Tony's model” runs an A/B on Tony's own prompts and puts his model back; it never switches him. “Use for Tony” switches Tony and every AnythingLLM agent to that model, so a second model never auto-loads next to it."
      action={
        <button onClick={load} className="pill-glass !h-8 text-xs">
          <RefreshCw size={13} /> Refresh
        </button>
      }
    >
      {msg && <p className="mb-2 text-xs text-teal">{msg}</p>}
      {!list && <Loader2 size={14} className="animate-spin text-ink-3" />}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-left text-xs">
          <thead className="label-caps text-ink-3">
            <tr>
              <th className="py-1 font-normal">Model</th>
              <th className="font-normal">Size</th>
              <th className="font-normal">Fit (context)</th>
              <th className="font-normal">Load · first word · speed · VRAM</th>
              <th className="text-right font-normal">Try</th>
            </tr>
          </thead>
          <tbody>
            {list?.map((m) => {
              const r = results[m.key];
              return (
                <tr key={m.key} className="border-t border-white/5 align-top">
                  <td className="py-2">
                    <span className="text-ink">{m.name || m.key}</span>
                    {m.tony && <span className="ml-1.5 rounded-full bg-amber/20 px-1.5 fs-10 text-amber-light">TONY</span>}
                    {m.loaded && <span className="ml-1 rounded-full bg-teal/15 px-1.5 fs-10 text-teal">loaded</span>}
                    {m.vision && <span className="ml-1 fs-10 text-ink-3">vision</span>}
                    <span className="block font-mono fs-10 text-ink-3">
                      {m.params} {m.quant}
                    </span>
                  </td>
                  <td className="py-2 font-mono text-ink-2">{m.sizeGb} GB</td>
                  {(() => {
                    const b = fitBadge(m.fit, m.context);
                    return (
                      <td className={`py-2 ${b.tone === "ok" ? "text-teal" : b.tone === "warn" ? "font-semibold text-amber-soft" : "font-semibold text-alert"}`} title={b.title}>
                        {b.text}
                        {b.tone === "bad" && <span className="block fs-10 font-normal">spills to RAM — slow</span>}
                      </td>
                    );
                  })()}
                  <td className="py-2 font-mono text-ink-2">
                    {r ? (r.error ? <span className="text-alert">{r.error.slice(0, 80)}</span> : `${(r.loadMs / 1000).toFixed(1)}s load · ${(r.firstTokenMs / 1000).toFixed(2)}s · ${r.tokensPerSec} tok/s · ${r.vramUsedGb}/${Math.round(r.vramTotalGb)} GB`) : "—"}
                    {r?.reply && (
                      <span className="block max-w-[320px] truncate font-sans fs-11 text-ink-3" title={r.reply}>
                        “{r.reply}”
                      </span>
                    )}
                  </td>
                  <td className="py-2">
                    <div className="flex justify-end gap-1">
                      <button disabled={!!busy} onClick={() => void bench(m)} className="pill-glass !h-7 !px-2.5 fs-11">
                        {busy === m.key ? <Loader2 size={11} className="animate-spin" /> : <PlugZap size={11} />} Benchmark
                      </button>
                      <button
                        disabled={!!busy || m.tony}
                        onClick={() => void use(m)}
                        className={`${m.fit === "fits" ? "pill-primary" : "pill-glass"} !h-7 !px-2.5 fs-11`}
                        title={m.fit === "fits" ? "Make this Tony's brain" : "Doesn't fit the GPU comfortably: asks before switching"}
                      >
                        Use for Tony{m.fit === "fits" ? "" : "…"}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ModelComparePanel models={list} />
      <details className="mt-3">
        <summary className="cursor-pointer text-sm text-ink">More models well-suited to a 12 GB RTX 3060</summary>
        <ul className="mt-2 space-y-1.5 text-xs">
          {SUGGESTED.map((x) => (
            <li key={x.search}>
              <span className="text-ink">{x.name}</span> — <span className="text-ink-2">{x.why}</span> <span className="font-mono text-ink-3">(Bionic → Discover → “{x.search}”)</span>
            </li>
          ))}
        </ul>
      </details>
    </Card>
  );
}
