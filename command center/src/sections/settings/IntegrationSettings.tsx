import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Camera, Container, Copy, Download, FileText, FlaskConical, Loader2, Mail, Map as MapIcon, Music2, Plus, Radar, RefreshCw, ShieldCheck, Trash2, Unplug } from "lucide-react";
import { Card, Field, Input, Select } from "@/components/ui";
import { cmd, isTauri, onNativeEvent, type N8nDiscovery, type NativeCommands, type ProvidersView, type SpotifyReauthEvent, type SpotifyStatus, type WorkflowInfo } from "@/lib/platform";
import { cc, type CcConfig } from "@/lib/cc-api";
import { syncCalendar } from "@/features/reminders/scheduler";
import { setMcpEnabled } from "@/features/integrations/mcp-enable";
import { useSpotifyAuthRefresh, useSpotifyConnect } from "@/features/integrations/spotify-connect";
import { cardButton, expiryHint, missingScopesLine, spotifyFix, spotifyFixText } from "@/widgets/spotify/spotify-ui";
import { notifyIntegrationsChanged, useOnIntegrationsChanged } from "@/features/integrations/changed";
import { igRemindDays, instagramBadge, instagramReconnect, mapsBadge, tokenExpiryLine, type Tone } from "@/features/integrations/live-status";
import { useSettings, type SettingsState } from "@/stores/settings";
import { requestSettingsTab } from "./settings-tab";
import { calendarRoute } from "@/features/integrations/calendar-route";
import { MapPlacesEditor } from "./MapPlacesEditor";
import { useLayout } from "@/core/widgets/layout-store";
import { MAPS_WIDGET_ID, pageWithWidget } from "@/core/widgets/pages";
import { useToasts } from "@/features/reminders/notify";
import { useNav } from "@/stores/nav";
import { boardNotice, sendToBoard, type BoardShortcutProps } from "./board-shortcut";
import { useProviders } from "./use-providers";
import { SecretRow, Toggle, useOsCfg } from "./os-ui";

/** n8n bound to the local Docker container; workflow map with read-only vs mutating tiers. */
export function N8nCard() {
  const { view, patch, load } = useProviders();
  const [disc, setDisc] = useState<N8nDiscovery | null>(null);
  const [busy, setBusy] = useState(false);
  const [wfs, setWfs] = useState<WorkflowInfo[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const n8n = view?.providers.find((p) => p.id === "n8n");

  const discover = async (adopt = true) => {
    setBusy(true);
    try {
      const d = await cmd("n8n_discover", { adopt });
      setDisc(d);
      if (d.adopted) await load();
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void discover(false);
    void cmd("n8n_workflows").then(setWfs);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (next: WorkflowInfo[]) => {
    try {
      setWfs(await cmd("n8n_workflows_set", { workflows: next.filter((w) => w.name.trim() && w.path.trim()) }));
      setMsg("Workflows saved.");
    } catch (e) {
      setMsg(String(e));
    }
  };

  if (!n8n) return null;
  return (
    <Card
      title="n8n · Docker"
      hint="Bound to your local n8n container automatically. Read-only workflows (e.g. calendar-upcoming, gmail-recent) feed widgets directly. Mutating ones only run after you approve on the confirmation card — the app can only call workflows listed here."
      action={busy ? <Loader2 size={14} className="animate-spin text-ink-3" /> : null}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2 r-12 border border-white/[0.07] px-3 py-2 text-sm">
        <Container size={15} className={disc?.healthy ? "text-teal" : "text-ink-3"} />
        {disc?.found ? (
          <span className="text-ink-2">
            <b className="text-ink">{disc.container}</b> · {disc.status} · <span className="font-mono">{disc.url}</span> {disc.healthy ? <span className="text-teal">· healthy</span> : <span className="text-alert">· not answering</span>}
          </span>
        ) : (
          <span className="text-ink-3">{disc ? "No n8n container running in Docker." : "Looking for the n8n container…"}</span>
        )}
        <button onClick={() => void discover(true)} className="pill-glass ml-auto !h-8 text-xs">
          <Radar size={13} /> Detect & bind
        </button>
      </div>
      <Field label="n8n URL (override)">
        <Input defaultValue={n8n.baseUrl} key={n8n.baseUrl} onBlur={(e) => e.target.value !== n8n.baseUrl && void patch({ id: "n8n", baseUrl: e.target.value })} className="font-mono !fs-12" spellCheck={false} />
      </Field>

      <div className="mt-3 space-y-1.5">
        <div className="hidden grid-cols-[1fr_1.3fr_90px_32px] gap-2 px-1 sm:grid">
          {["Name", "Webhook path", "Changes things?", ""].map((h) => (
            <span key={h} className="label-caps text-ink-3">
              {h}
            </span>
          ))}
        </div>
        {wfs.map((w, i) => (
          <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1.3fr_90px_32px]">
            <Input value={w.name} onChange={(e) => setWfs(wfs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className="!h-9 !py-1 font-mono !fs-12" placeholder="calendar-create" aria-label="Workflow name" />
            <Input value={w.path} onChange={(e) => setWfs(wfs.map((x, j) => (j === i ? { ...x, path: e.target.value } : x)))} className="!h-9 !py-1 font-mono !fs-12" placeholder="webhook/calendar-create" aria-label="Webhook path" />
            <label className="flex items-center gap-2 text-xs text-ink-2">
              <input type="checkbox" checked={w.mutating} onChange={(e) => setWfs(wfs.map((x, j) => (j === i ? { ...x, mutating: e.target.checked } : x)))} className="accent-amber" />
              {w.mutating ? "asks first" : "read-only"}
            </label>
            <button aria-label="Remove workflow" onClick={() => void save(wfs.filter((_, j) => j !== i))} className="grid size-9 place-items-center rounded-full text-ink-3 hover:text-alert">
              <Trash2 size={13} />
            </button>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button onClick={() => setWfs([...wfs, { name: "", path: "webhook/", mutating: true }])} className="pill-glass !h-8 text-xs">
          <Plus size={13} /> Workflow
        </button>
        <button onClick={() => void save(wfs)} className="pill-primary !h-8 text-xs">
          Save workflows
        </button>
      </div>
      {msg && <p className="mt-2 text-xs text-ink-2">{msg}</p>}
    </Card>
  );
}

const GOOGLE_PRESETS: WorkflowInfo[] = [
  { name: "calendar-upcoming", path: "webhook/calendar-upcoming", mutating: false, description: "list upcoming Google Calendar events" },
  { name: "calendar-create", path: "webhook/calendar-create", mutating: true, description: "create a Google Calendar event" },
  { name: "calendar-cancel", path: "webhook/calendar-cancel", mutating: true, description: "cancel a Google Calendar event" },
  { name: "gmail-recent", path: "webhook/gmail-recent", mutating: false, description: "recent inbox messages (fallback for the Gmail tools)" },
  { name: "gmail-send", path: "webhook/gmail-send", mutating: true, description: "send an email from Gmail" },
];

/**
 * Gmail + Google Calendar. Recommended path: n8n's Google nodes hold the OAuth
 * tokens; this app calls named webhooks. Optional: store your own OAuth client
 * in the OS keychain for the direct connector.
 */
export function GoogleCard() {
  const { view, load } = useProviders();
  const [wfs, setWfs] = useState<WorkflowInfo[]>([]);
  const [client, setClient] = useState({ id: "", secret: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const google = view?.providers.find((p) => p.id === "google");
  useEffect(() => void cmd("n8n_workflows").then(setWfs), []);
  const have = new Set(wfs.map((w) => w.name));

  const addPresets = async () => {
    const next = [...wfs, ...GOOGLE_PRESETS.filter((p) => !have.has(p.name))];
    setWfs(await cmd("n8n_workflows_set", { workflows: next }));
    setMsg("Added the Google webhooks to n8n workflows. Create matching Webhook-trigger workflows in n8n using its Gmail / Google Calendar nodes.");
  };

  return (
    <Card title="Google webhooks in n8n" hint="Route 1 (works today): n8n’s Google Calendar and Gmail nodes hold your Google sign-in; Jarvis calls their webhooks. The Google Calendar card above shows the calendar side and syncs it. Creating, cancelling or sending always asks first. For reading mail the Gmail card’s Apps Script backend comes first — gmail-recent is its fallback.">
      <div className="space-y-1.5">
        {GOOGLE_PRESETS.map((p) => (
          <div key={p.name} className="flex items-center gap-2 fs-13">
            <span className={`size-1.5 rounded-full ${have.has(p.name) ? "bg-teal" : "bg-ink-3"}`} />
            <span className="font-mono text-ink">{p.name}</span>
            <span className="truncate text-ink-3">— {p.description}</span>
            <span className={`label-caps ml-auto shrink-0 ${p.mutating ? "text-amber-soft" : "text-teal"}`}>{p.mutating ? "asks first" : "read-only"}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={() => void addPresets()} className="pill-primary !h-9 text-xs" disabled={GOOGLE_PRESETS.every((p) => have.has(p.name))}>
          <Plus size={13} /> Add Google webhooks to n8n map
        </button>
      </div>

      <div className="mt-4 border-t border-white/5 pt-4">
        <p className="label-caps mb-1 text-ink-3">Route 2 · your own Google OAuth client (optional)</p>
        <p className="mb-2 text-xs text-ink-3">
          Saved to the OS keychain, never readable from the UI. For a direct Google connector without n8n — the connector itself is on the backlog, so Route 1 is what syncs today.
        </p>
        <form
          className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!client.id || !client.secret) return;
            await cmd("secret_set", { provider: "google", value: JSON.stringify({ clientId: client.id.trim(), clientSecret: client.secret.trim() }) });
            setClient({ id: "", secret: "" });
            await load();
            setMsg("Google OAuth client stored in the keychain.");
          }}
        >
          <Input value={client.id} onChange={(e) => setClient({ ...client, id: e.target.value })} placeholder="Client ID (…apps.googleusercontent.com)" className="font-mono !fs-12" autoComplete="off" aria-label="Google OAuth client ID" />
          <Input type="password" value={client.secret} onChange={(e) => setClient({ ...client, secret: e.target.value })} placeholder="Client secret" className="font-mono !fs-12" autoComplete="off" aria-label="Google OAuth client secret" />
          <button className="pill-glass !h-10 text-xs" disabled={!client.id || !client.secret}>
            Save
          </button>
        </form>
        {google?.hasKey && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-teal">
            <ShieldCheck size={13} /> OAuth client stored
            <button className="ml-2 text-ink-3 underline hover:text-alert" onClick={async () => (await cmd("secret_delete", { provider: "google" }), load())}>
              remove
            </button>
          </p>
        )}
      </div>
      {msg && <p className="mt-2 text-xs text-ink-2">{msg}</p>}
    </Card>
  );
}

type GmailStatus = NativeCommands["gmail_status"]["result"];
const GMAIL_SOURCE: Record<GmailStatus["source"], string> = {
  script: "Apps Script deployment",
  n8n: "n8n workflow (read-only fallback)",
  none: "not set up",
};

/**
 * Gmail through the same Google Apps Script deployment AnythingLLM's Gmail agent
 * uses. The deployment ID and key come from GMAIL_SCRIPT_ID/KEY (env or repo .env) or the
 * OS keychain pair; they never come back to the webview (the import copies them inside Rust).
 */
export function GmailCard() {
  const { cfg } = useOsCfg();
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState<"import" | "test" | "toggle" | null>(null);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => void cmd("gmail_status").then(setStatus).catch(() => setStatus(null));
  useEffect(refresh, []);
  const server = cfg?.mcps.find((m) => m.id === "gmail");

  const run = async (what: "import" | "test" | "toggle", fn: () => Promise<{ ok: boolean; text: string } | null>) => {
    setBusy(what);
    try {
      const r = await fn();
      if (r) setOut(r);
    } catch (e) {
      setOut({ ok: false, text: String(e) });
    } finally {
      setBusy(null);
    }
  };
  const importAllm = () =>
    run("import", async () => {
      const r = await cmd("gmail_import_anythingllm");
      refresh();
      notifyIntegrationsChanged();
      setRev((n) => n + 1);
      return { ok: r.imported, text: r.detail };
    });
  // A click here is the user's own read-only request, so it doesn't wait on the Ask tier.
  const test = () => run("test", async () => ({ ok: true, text: (await cmd("mcp_call", { name: "gmail.recent", args: { count: 1 }, approved: true, agent: "tony" })).slice(0, 600) }));
  const toggle = (on: boolean) => run("toggle", async () => (await setMcpEnabled("gmail", on), null));

  return (
    <Card
      title="Gmail"
      hint="Reads your inbox through the Google Apps Script deployment AnythingLLM's Gmail agent uses. Reading runs when you ask; a draft is saved only after you approve the confirmation card, and nothing is ever sent."
      action={busy ? <Loader2 size={14} className="animate-spin text-ink-3" /> : null}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 r-12 border border-white/[0.07] px-3 py-2 text-sm">
        <Mail size={15} className={status?.configured ? "text-teal" : "text-ink-3"} />
        <span className="text-ink-2">
          Backend: <b className={status?.configured ? "text-teal" : "text-ink"}>{status ? GMAIL_SOURCE[status.source] : "…"}</b>
        </span>
        <button onClick={() => void importAllm()} disabled={!!busy} className="pill-glass ml-auto !h-8 text-xs" title="Copy AnythingLLM Desktop's Gmail agent deployment into the keychain">
          <Download size={13} /> Import from AnythingLLM
        </button>
        <button onClick={() => void test()} disabled={!!busy || !status?.configured || !server?.enabled} className="pill-glass !h-8 text-xs" title="Fetch your latest email">
          <FlaskConical size={13} /> Test
        </button>
      </div>
      {server && <Toggle on={server.enabled} disabled={busy === "toggle"} onChange={(v) => void toggle(v)} label="Gmail tools on" hint="Off: Tony and the agents can't read mail, and drafts are refused." />}
      <div key={rev}>
        <SecretRow name="gmail-script-id" label="Apps Script deployment ID" placeholder="AKfycb…" onChange={refresh} />
        <SecretRow name="gmail-script-key" label="Apps Script API key" onChange={refresh} />
        <p className="mt-1 text-xs text-ink-3">Used as a pair: GMAIL_SCRIPT_ID and GMAIL_SCRIPT_KEY (environment or repo-root .env, both set) take priority; otherwise both keychain entries (pasted here, or Import from AnythingLLM). Half of each is never mixed.</p>
      </div>
      {out && <pre className={`well mt-2 max-h-40 overflow-auto whitespace-pre-wrap r-8 p-2 fs-11 ${out.ok ? "text-ink-2" : "text-alert"}`}>{out.text}</pre>}
      <BookingInstructionsRow />
    </Card>
  );
}

type BookingInstructions = NativeCommands["gmail_booking_instructions"]["result"];

/** The booking check's editable instruction file (os.json `gmail.bookingInstructionsPath`): its
 * path, the search the next check runs, a preview, and Open in editor (Notepad). Re-read by Rust on
 * every check, so an edit applies at once. */
function BookingInstructionsRow() {
  const [info, setInfo] = useState<BookingInstructions | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    setErr(null);
    void cmd("gmail_booking_instructions").then(setInfo).catch((e) => setErr(String(e)));
  }, []);
  useEffect(load, [load]);
  const open = async () => {
    try {
      await cmd("gmail_booking_instructions_open");
    } catch (e) {
      setErr(String(e));
    }
  };
  return (
    <div className="mt-3 border-t border-white/5 pt-3">
      <p className="label-caps mb-1 text-ink-3">Booking check · instruction file</p>
      <p className="text-xs text-ink-3">
        “Check my Gmail for what I got booked for” runs this file’s search and reads the newest {info?.spec.read ?? 5} threads (read-only). Line 1 is <span className="font-mono">query:</span>, line 2 <span className="font-mono">read:</span>, then your rules for Tony.
      </p>
      {info && (
        <p className="mt-1 break-all font-mono fs-11 text-ink-2">
          {info.path}
          {info.exists || info.refused ? "" : " (missing: the built-in search is used)"}
        </p>
      )}
      {info?.refused && <p className="mt-1 text-xs text-alert">Not read: {info.refused}. The built-in search is used.</p>}
      {info && <p className="mt-1 break-all font-mono fs-11 text-ink-3">query: {info.spec.query}</p>}
      {info?.exists && <pre className="well mt-2 max-h-40 overflow-auto whitespace-pre-wrap r-8 p-2 fs-11 text-ink-2">{info.preview}</pre>}
      <div className="mt-2 flex flex-wrap gap-2">
        <button onClick={() => void open()} disabled={!info?.exists} className="pill-glass !h-8 text-xs" title="Open the instruction file in Notepad">
          <FileText size={13} /> Open in editor
        </button>
        <button onClick={load} className="pill-glass !h-8 text-xs" title="Read the file again">
          <RefreshCw size={13} /> Reload
        </button>
      </div>
      {err && <p className="mt-1 text-xs text-alert">{err}</p>}
    </div>
  );
}

type CalendarStatus = NativeCommands["gcal_status"]["result"];
const GCAL_SOURCE: Record<CalendarStatus["source"], string> = {
  env: "GCAL_SCRIPT_ID / GCAL_SCRIPT_KEY (environment or .env)",
  keychain: "Apps Script deployment (keychain)",
  none: "not set up",
};

/**
 * 21.3: the one Google Calendar card. It shows n8n Route 1 (calendar-upcoming / create / cancel),
 * the route that works today; the unused Apps Script backend card is hidden and comes back from
 * this card's Advanced section (nothing is deleted).
 */
export function CalendarCard() {
  const { view } = useProviders();
  const [wfs, setWfs] = useState<WorkflowInfo[] | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const integrations = useSettings((s) => s.integrations);
  const showAppsScript = integrations.showAppsScriptCalendar;
  const loadWfs = () => void cmd("n8n_workflows").then(setWfs).catch(() => setWfs([]));
  useEffect(loadWfs, []);
  useOnIntegrationsChanged(loadWfs);
  const n8n = view?.providers.find((p) => p.id === "n8n");
  const route = calendarRoute(wfs);
  const badge = wfs == null ? { label: "CHECKING…", tone: "text-ink-3" } : route.status === "ready" ? { label: "ROUTE 1 · n8n · READY", tone: "text-teal" } : route.status === "partial" ? { label: "ROUTE 1 · n8n · PARTLY SET UP", tone: "text-amber-soft" } : { label: "ROUTE 1 · n8n · NOT SET UP", tone: "text-ink-3" };
  const sync = async () => {
    setBusy(true);
    try {
      setMsg({ ok: true, text: `Calendar sync: ${await syncCalendar()} events updated.` });
    } catch (e) {
      setMsg({ ok: false, text: `Calendar sync failed: ${String(e)}` });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Card
        title="Google Calendar"
        hint="Route 1: n8n’s Google Calendar node holds your Google sign-in and the app calls its webhooks. Reads sync into your reminders every 10 minutes; adding or cancelling an event always shows a confirmation card first."
        action={busy ? <Loader2 size={14} className="animate-spin text-ink-3" /> : null}
      >
        <div className="mb-2 flex flex-wrap items-center gap-2 r-12 border border-white/[0.07] px-3 py-2 text-sm">
          <CalendarDays size={15} className={badge.tone} />
          <span className={`label-caps ${badge.tone}`}>{badge.label}</span>
          {n8n && <span className="truncate font-mono fs-11 text-ink-3">{n8n.baseUrl}</span>}
          <button onClick={() => void sync()} disabled={busy || !route.canSync} className="pill-glass ml-auto !h-8 text-xs" title={route.canSync ? "Read upcoming events now" : "Map calendar-upcoming (read-only) in the n8n card first"}>
            <RefreshCw size={13} /> Sync calendar now
          </button>
        </div>
        <ul className="space-y-1" aria-label="Calendar webhooks">
          {route.hooks.map(({ hook, mapped, tierOk }) => (
            <li key={hook.name} className="flex items-center gap-2 fs-13">
              <span className={`size-1.5 rounded-full ${mapped && tierOk ? "bg-teal" : mapped ? "bg-amber" : "bg-ink-3"}`} />
              <span className="font-mono text-ink">{hook.name}</span>
              <span className="truncate text-ink-3">— {hook.what}</span>
              <span className={`label-caps ml-auto shrink-0 ${!mapped ? "text-ink-3" : !tierOk ? "text-amber-soft" : hook.mutating ? "text-amber-soft" : "text-teal"}`}>{!mapped ? "not mapped" : !tierOk ? (hook.mutating ? "should ask first" : "should be read-only") : hook.mutating ? "asks first" : "read-only"}</span>
            </li>
          ))}
        </ul>
        {route.status !== "ready" && <p className="mt-2 text-xs text-ink-3">Add the Google webhooks in the “Google webhooks in n8n” card below, then build matching Webhook-trigger workflows in n8n with its Google Calendar node.</p>}
        {msg && <p className={`mt-2 text-xs ${msg.ok ? "text-ink-2" : "text-alert"}`}>{msg.text}</p>}
        <details className="mt-3 border-t border-white/5 pt-2" open={showAppsScript}>
          <summary className="cursor-pointer text-xs text-ink-3">Advanced</summary>
          <Toggle
            on={showAppsScript}
            onChange={(v) => useSettings.getState().set({ integrations: { ...integrations, showAppsScriptCalendar: v } })}
            label="Show the Apps Script calendar backend"
            hint="The older route through AnythingLLM's Apps Script deployment. Hidden because n8n Route 1 is the one that works; Tony's calendar tools still read through it when it is set up."
          />
        </details>
      </Card>
      {showAppsScript && <AppsScriptCalendarCard />}
    </>
  );
}

/**
 * Google Calendar through the same Google Apps Script deployment AnythingLLM's Calendar agent uses
 * (imported read-only from AnythingLLM, also on first use). Reads run when Tony is asked; an event
 * is added only after the confirmation card: primary calendar, no guests, no invites.
 * Hidden by default since 21.3 (Settings → Integrations → Google Calendar → Advanced shows it).
 */
export function AppsScriptCalendarCard() {
  const { cfg } = useOsCfg();
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState<"import" | "test" | "toggle" | null>(null);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => void cmd("gcal_status").then(setStatus).catch(() => setStatus(null));
  useEffect(refresh, []);
  const server = cfg?.mcps.find((m) => m.id === "calendar");

  const run = async (what: "import" | "test" | "toggle", fn: () => Promise<{ ok: boolean; text: string } | null>) => {
    setBusy(what);
    try {
      const r = await fn();
      if (r) setOut(r);
    } catch (e) {
      setOut({ ok: false, text: String(e) });
    } finally {
      setBusy(null);
    }
  };
  const importAllm = () =>
    run("import", async () => {
      const r = await cmd("gcal_import_anythingllm");
      refresh();
      notifyIntegrationsChanged();
      setRev((n) => n + 1);
      return { ok: r.imported, text: r.detail };
    });
  // A click here is the user's own read-only request.
  const test = () => run("test", async () => ({ ok: true, text: (await cmd("mcp_call", { name: "calendar.upcoming", args: { period: "today" }, approved: true, agent: "tony" })).slice(0, 600) }));
  const toggle = (on: boolean) => run("toggle", async () => (await setMcpEnabled("calendar", on), null));

  return (
    <Card
      title="Google Calendar · Apps Script backend"
      hint="Not the active route (n8n Route 1 is). Tony reads your calendar through the Google Apps Script deployment AnythingLLM's Calendar agent uses. Adding an event only happens after you approve the confirmation card: your primary calendar, no guests, no invites."
      action={busy ? <Loader2 size={14} className="animate-spin text-ink-3" /> : null}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 r-12 border border-white/[0.07] px-3 py-2 text-sm">
        <CalendarDays size={15} className={status?.configured ? "text-teal" : "text-ink-3"} />
        <span className="text-ink-2">
          Backend: <b className={status?.configured ? "text-teal" : "text-ink"}>{status ? GCAL_SOURCE[status.source] : "…"}</b>
        </span>
        <button onClick={() => void importAllm()} disabled={!!busy} className="pill-glass ml-auto !h-8 text-xs" title="Copy AnythingLLM Desktop's Google Calendar deployment into the keychain">
          <Download size={13} /> Import from AnythingLLM
        </button>
        <button onClick={() => void test()} disabled={!!busy || !status?.configured || !server?.enabled} className="pill-glass !h-8 text-xs" title="Read today's events">
          <FlaskConical size={13} /> Test
        </button>
      </div>
      {server && <Toggle on={server.enabled} disabled={busy === "toggle"} onChange={(v) => void toggle(v)} label="Google Calendar tools on" hint="Off: Tony can't read your calendar, and calendar adds are refused." />}
      <div key={rev}>
        <SecretRow name="gcal-script-id" label="Apps Script deployment ID" placeholder="AKfycb…" onChange={refresh} />
        <SecretRow name="gcal-script-key" label="Apps Script API key" onChange={refresh} />
        <p className="mt-1 text-xs text-ink-3">Used as a pair, like Gmail's: GCAL_SCRIPT_ID and GCAL_SCRIPT_KEY (environment or repo-root .env) first, else both keychain entries.</p>
      </div>
      {out && <pre className={`well mt-2 max-h-40 overflow-auto whitespace-pre-wrap r-8 p-2 fs-11 ${out.ok ? "text-ink-2" : "text-alert"}`}>{out.text}</pre>}
    </Card>
  );
}

/** Brave Search: the `web.search` builtin. The key lives in the OS keychain (or `BRAVE_API_KEY`
 * in the repo-root `.env`) and is read on every call, so saving it here works immediately. */
export function BraveCard() {
  const { cfg } = useOsCfg();
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  const server = cfg?.mcps.find((m) => m.id === "brave-search");
  const test = async () => {
    setBusy(true);
    try {
      const text = await cmd("mcp_call", { name: "web.search", args: { query: "Tony Soprano gabagool" }, approved: true, agent: "tony" });
      setOut({ ok: true, text: text.slice(0, 400) });
    } catch (e) {
      setOut({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Brave Search" hint="Web search for Tony and the Coder / Librarian. Get a key at api-dashboard.search.brave.com (the free plan is enough).">
      {server && <Toggle on={server.enabled} onChange={(v) => void setMcpEnabled("brave-search", v)} label="Brave Search tools on" />}
      <SecretRow name="brave" label="Brave Search API key" hint="BRAVE_API_KEY (environment or repo-root .env) takes priority; a key pasted here is saved in the OS keychain as the fallback." />
      <button onClick={() => void test()} disabled={busy || !server?.enabled} className="pill-glass mt-1 !h-8 text-xs">
        {busy ? <Loader2 size={13} className="animate-spin" /> : <FlaskConical size={13} />} Test search
      </button>
      {out && <pre className={`well mt-2 max-h-40 overflow-auto whitespace-pre-wrap r-8 p-2 fs-11 ${out.ok ? "text-ink-2" : "text-alert"}`}>{out.text}</pre>}
    </Card>
  );
}

/** Spotify Web API: OAuth (PKCE) in Rust, refresh token in the keychain. */
export function SpotifyCard() {
  const [status, setStatus] = useState<SpotifyStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const refresh = useCallback(
    () =>
      void cmd("spotify_status")
        .then((s) => (setStatus(s), setErr(null)))
        .catch((e) => setErr(String(e))),
    [],
  );
  useEffect(refresh, [refresh]);
  useSpotifyAuthRefresh(refresh);
  const { state, connect, reset } = useSpotifyConnect(refresh);
  // A consent page Rust opened by itself (`spotify-reauth`): same waiting / fallback-link UI as a
  // manual Connect, until a sign-in reports back (`spotify-auth`) or Rust's 30-minute wait ends.
  const [auto, setAuto] = useState<SpotifyReauthEvent | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const offs: (() => void)[] = [];
    let dead = false;
    const keep = (u: () => void) => (dead ? u() : offs.push(u));
    void onNativeEvent<SpotifyReauthEvent>("spotify-reauth", (e) => {
      setCopied(false);
      setAuto(e);
      clearTimeout(timer);
      timer = setTimeout(() => setAuto(null), 30 * 60_000);
    }).then(keep);
    void onNativeEvent("spotify-auth", () => setAuto(null)).then(keep);
    return () => {
      dead = true;
      offs.forEach((u) => u());
      clearTimeout(timer);
    };
  }, []);
  const waiting = state.phase === "waiting";
  const autoWaiting = !waiting && auto !== null;
  const signInUrl = waiting ? state.url : (auto?.url ?? null);
  // Re-authenticate only for a dead sign-in; the owner-needs-Premium and allowlist blocks get a re-check.
  const button = status ? cardButton(status) : { label: "Connect" as const, recheck: false };
  const fix = status ? spotifyFix(status) : null;
  const fixText = spotifyFixText(fix);
  const scopesLine = status ? missingScopesLine(status) : null;
  const expiry = status?.connected ? expiryHint(status) : null;
  const disconnect = () =>
    void cmd("spotify_disconnect")
      .then(() => (reset(), setAuto(null), refresh()))
      .catch((e) => setErr(String(e)));
  const copy = (url: string) =>
    void navigator.clipboard
      .writeText(url)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));

  return (
    <Card title="Spotify" hint="Now playing, play / pause / skip / volume and your playlists — by voice, from Tony and from the Spotify widget. Playback control needs Spotify Premium.">
      <div className="mb-2 flex flex-wrap items-center gap-2 r-12 border border-white/[0.07] px-3 py-2 text-sm">
        <Music2 size={15} className={status?.connected ? "text-teal" : "text-ink-3"} />
        <span className="text-ink-2">
          {!status ? "…" : !status.configured ? "Not configured" : status.connected ? <>Connected{status.account ? <> as <b className="text-ink">{status.account}</b></> : null}</> : "Not connected"}
        </span>
        <button onClick={() => (button.recheck ? refresh() : (setCopied(false), setAuto(null), void connect()))} disabled={waiting || !status?.configured} className="pill-primary ml-auto !h-8 text-xs">
          {waiting ? <Loader2 size={13} className="animate-spin" /> : <Music2 size={13} />} {button.label}
        </button>
        {status?.connected && (
          <button onClick={disconnect} className="pill-glass !h-8 text-xs">
            <Unplug size={13} /> Disconnect
          </button>
        )}
      </div>
      {(waiting || autoWaiting) && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
          <Loader2 size={12} className="animate-spin" />{" "}
          {autoWaiting && auto?.silent ? "Renewing Spotify sign-in… the tab should close on its own." : "Waiting for Spotify… finish signing in in your browser."}
          {signInUrl && (
            <>
              <a href={signInUrl} target="_blank" rel="noreferrer" className="text-teal underline">
                Open the sign-in page
              </a>
              <button onClick={() => copy(signInUrl)} className="flex items-center gap-1 text-ink-3 hover:text-ink">
                <Copy size={11} /> {copied ? "Copied" : "Copy link"}
              </button>
            </>
          )}
        </p>
      )}
      {state.phase === "done" && <p className={`text-xs ${state.warning ? "text-amber-light" : "text-teal"}`}>{state.warning ?? `Spotify connected${state.account ? ` as ${state.account}` : ""} — its tools are on.`}</p>}
      {state.phase === "error" && <p className="text-xs text-alert">{state.error}</p>}
      {status?.problem && state.phase !== "waiting" && <p className={`text-xs ${fix ? "text-alert" : "text-amber-light"}`}>{status.problem}</p>}
      {fixText && state.phase !== "waiting" && <p className="text-xs text-ink-2">{fixText}</p>}
      {scopesLine && <p className="text-xs text-amber-light">{scopesLine}</p>}
      {expiry && <p className="text-xs text-amber-light">{expiry}</p>}
      {err && <p className="text-xs text-alert">{err}</p>}
      <ul className="mt-2 space-y-1 text-xs text-ink-3">
        {status && !status.configured && (
          <li>
            Add <span className="font-mono text-ink-2">SPOTIFY_CLIENT_ID</span> and <span className="font-mono text-ink-2">SPOTIFY_CLIENT_SECRET</span> to the repo-root <span className="font-mono text-ink-2">.env</span>, then reopen this tab.
          </li>
        )}
        <li>
          The redirect URI <span className="font-mono text-ink-2">http://127.0.0.1:1420/callback</span> must be registered for your app in the Spotify Developer Dashboard.
        </li>
        <li>Open Spotify on this PC or your phone before asking it to play — control needs an active device.</li>
      </ul>
    </Card>
  );
}

/** Tony's local model id from providers.json (`policy.primaryLocal`'s model), or null. Pure. */
export function tonyModelOf(view: ProvidersView | null): string | null {
  const id = view?.policy.primaryLocal;
  const m = view?.providers.find((p) => p.id === id)?.model?.trim();
  return m && m !== "local-model" ? m : null;
}

/** The gateway's local LLM: OCR (vision), organizing, widget generation, vault embeddings. */
export function LocalLlmCard() {
  const [cfg, setCfg] = useState<CcConfig | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  // Tony's brain (providers.json primaryLocal). Section 21.4: the gateway's empty text model means
  // "the model LM Studio already has loaded" = Tony's, so OCR, brainstorm and widget jobs never
  // load a second model. An explicit pin would go stale when Tony's model changes, so the default
  // stays empty and is labelled for what it is.
  const tonyModel = useProviders((s) => tonyModelOf(s.view));
  const loadProviders = useProviders((s) => s.load);
  useEffect(() => void loadProviders(), [loadProviders]);
  const pinnedElsewhere = !!cfg?.llm.model && !!tonyModel && cfg.llm.model !== tonyModel;
  const load = async () => {
    try {
      setCfg(await cc.config());
      const h = await cc.health();
      setModels(h.llm.models ?? []);
      setMsg(h.llm.ok ? null : `Local LLM not reachable: ${h.llm.error}`);
    } catch (e) {
      setMsg(`Gateway: ${String(e)}`);
    }
  };
  useEffect(() => void load(), []);
  if (!cfg) return <Card title="Local AI (gateway)">{msg ?? "Loading…"}</Card>;
  const save = async (llm: Partial<CcConfig["llm"]>) => {
    try {
      setCfg(await cc.setConfig({ llm }));
      setMsg("Saved.");
      void load();
    } catch (e) {
      setMsg(String(e));
    }
  };
  const pick = (label: string, key: "model" | "visionModel" | "embeddingModel", filter: (m: string) => boolean, hint: string) => (
    <Field label={label}>
      <Select value={cfg.llm[key]} onChange={(e) => void save({ [key]: e.target.value })}>
        <option value="">{hint}</option>
        {[...new Set([cfg.llm[key], ...models.filter(filter)])].filter(Boolean).map((m) => (
          <option key={m}>{m}</option>
        ))}
      </Select>
    </Field>
  );
  return (
    <Card title="Local AI (gateway)" hint="Used by the phone and desktop alike for receipt OCR, brainstorm organizing, widget generation and the vector vault. Runs on your LM Studio — zero token cost, nothing leaves the machine.">
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Endpoint (OpenAI-compatible)">
          <Input defaultValue={cfg.llm.baseUrl} onBlur={(e) => e.target.value !== cfg.llm.baseUrl && void save({ baseUrl: e.target.value })} className="font-mono !fs-12" spellCheck={false} />
        </Field>
        {pick("Text model", "model", (m) => !/embed/i.test(m), tonyModel ? `Tony's loaded model (${tonyModel}) — no second load` : "The loaded model (no second load)")}
        {pick("Vision model (OCR)", "visionModel", (m) => /vl|vision|llava|gemma-3|qwen2\.5-vl|pixtral|minicpm/i.test(m), "Same as text model")}
        {pick("Embedding model (vault)", "embeddingModel", (m) => /embed/i.test(m), "First embedding model")}
      </div>
      {pinnedElsewhere && <p className="mt-2 text-xs text-amber-soft">The text model is pinned to {cfg.llm.model}, not Tony's {tonyModel}: gateway jobs will load it next to his. Pick "Tony's loaded model" to avoid that.</p>}
      {msg && <p className={`mt-2 text-xs ${/not reach|Gateway|fail/i.test(msg) ? "text-alert" : "text-teal"}`}>{msg}</p>}
      {!isTauri() && <p className="mt-2 text-xs text-ink-3">These settings live on the gateway, so they apply to every device.</p>}
    </Card>
  );
}

/** Re-read a live status on mount, every 30 s, on window focus and on integrations-changed,
 * so a token added to `.env` (or saved here) never leaves a stale "disconnected" badge. */
function useLiveStatus<T>(load: (force: boolean) => Promise<T>) {
  const [status, setStatus] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(
    (force = false) =>
      void load(force)
        .then((s) => {
          setStatus(s);
          setError(null);
        })
        .catch((e) => setError(String(e))),
    [load],
  );
  useEffect(() => {
    refresh();
    const t = setInterval(() => refresh(), 30_000);
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);
  useOnIntegrationsChanged(() => refresh(true));
  return { status, error, refresh };
}

/** Puts an integration's widget on the board (or shows it if it's already there) and goes to it. Contract: board-shortcut.ts. */
function AddToBoardButton({ widgetId, label }: BoardShortcutProps) {
  const onBoard = useLayout((s) => pageWithWidget(s.pages, widgetId)?.id ?? null);
  const run = () => {
    const outcome = sendToBoard(widgetId, {
      pages: () => useLayout.getState().pages,
      add: (id) => {
        const l = useLayout.getState();
        return l.add(id, undefined, { pageId: l.pages[0]?.id });
      },
      setActivePage: (id) => useLayout.getState().setActivePage(id),
      showBoard: () => useNav.getState().go("command"),
    });
    useToasts.getState().push(boardNotice(outcome, label));
  };
  return (
    <button onClick={run} className="pill-glass !h-8 text-xs" title={onBoard ? `Go to the page with the ${label} widget` : `Add the ${label} widget to the first page with room and go there`}>
      {onBoard ? <MapIcon size={13} /> : <Plus size={13} />} {onBoard ? "Show on board" : "Add to board"}
    </button>
  );
}

const LIVE_TONE: Record<Tone, string> = { ok: "text-teal", warn: "text-amber", down: "text-alert", idle: "text-ink-3" };

/** OpenStreetMap: OpenFreeMap tiles, Nominatim geocoding, OSRM routing. No key. */
export function MapsCard() {
  const { cfg } = useOsCfg();
  const server = cfg?.mcps.find((m) => m.id === "maps");
  const load = useCallback((force: boolean) => cmd("maps_status", { force }), []);
  const { status, error, refresh } = useLiveStatus(load);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  const badge = mapsBadge(status);
  const test = async () => {
    setBusy(true);
    try {
      const text = await cmd("mcp_call", { name: "maps.route", args: { destination: "CN Tower, Toronto" }, approved: true, agent: "tony" });
      setOut({ ok: true, text: text.slice(0, 700) });
    } catch (e) {
      setOut({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
      refresh(true);
    }
  };
  return (
    <Card
      title="Maps · OpenStreetMap"
      hint="Free map stack, no key or card: OpenFreeMap tiles, Nominatim geocoding (1 request/second, cached) and OSRM driving routes. ETAs are baseline estimates — public OSRM has no live traffic. Google Maps is on hold behind the same provider interface."
      action={busy ? <Loader2 size={14} className="animate-spin text-ink-3" /> : null}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 r-12 border border-white/[0.07] px-3 py-2 text-sm">
        <MapIcon size={15} className={LIVE_TONE[badge.tone]} />
        <span className={`label-caps ${LIVE_TONE[badge.tone]}`} title={error ?? status?.detail}>
          {badge.label}
        </span>
        <span className="ml-auto flex items-center gap-2">
          <AddToBoardButton widgetId={MAPS_WIDGET_ID} label="Maps" />
          <button onClick={() => void test()} disabled={busy || !server?.enabled} className="pill-glass !h-8 text-xs" title="Route from home to the CN Tower (draws on the Maps widget)">
            <FlaskConical size={13} /> Test route
          </button>
        </span>
      </div>
      {server && <Toggle on={server.enabled} onChange={(v) => void setMcpEnabled("maps", v).then(() => refresh(true))} label="Maps tools on" hint="Off: Tony can't plan routes or look up addresses." />}
      <p className="mt-1 text-xs text-ink-3">
        {status?.status === "error" ? `${status.detail} · ` : ""}Routes show on the Maps widget, from home unless you say otherwise.
      </p>
      <MapPlacesEditor status={status} onSaved={() => refresh(true)} />
      {out && <pre className={`well mt-2 max-h-40 overflow-auto whitespace-pre-wrap r-8 p-2 fs-11 ${out.ok ? "text-ink-2" : "text-alert"}`}>{out.text}</pre>}
    </Card>
  );
}

/** Instagram API with Instagram Login. The token stays in Rust; this card shows status only. */
export function InstagramCard() {
  const { cfg } = useOsCfg();
  const server = cfg?.mcps.find((m) => m.id === "instagram");
  const load = useCallback((force: boolean) => cmd("instagram_status", { force }), []);
  const { status, error, refresh } = useLiveStatus(load);
  const [busy, setBusy] = useState<"test" | "renew" | null>(null);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  const badge = instagramBadge(status);
  const reconnect = instagramReconnect(status);
  const integrations = useSettings((s) => s.integrations);
  const setIntegrations = (integrations: SettingsState["integrations"]) => useSettings.getState().set({ integrations });
  const remindDays = igRemindDays(integrations.instagramRemindDays);
  // A draft while typing (clamping per keystroke turned "backspace 7, type 4" into 14); clamped
  // and saved on blur or Enter.
  const [remindDraft, setRemindDraft] = useState<string | null>(null);
  const commitRemind = () => {
    if (remindDraft === null) return;
    // An emptied field keeps the saved value.
    const n = remindDraft.trim() === "" ? remindDays : igRemindDays(Number(remindDraft));
    setRemindDraft(null);
    if (n !== remindDays) setIntegrations({ ...integrations, instagramRemindDays: n });
  };
  const run = async (what: "test" | "renew", fn: () => Promise<string>) => {
    setBusy(what);
    try {
      setOut({ ok: true, text: (await fn()).slice(0, 700) });
    } catch (e) {
      setOut({ ok: false, text: String(e) });
    } finally {
      setBusy(null);
      refresh(true);
    }
  };
  return (
    <Card
      title="Instagram"
      hint="Your Instagram Professional account via the Instagram API with Instagram Login (Graph API v26.0). Tony reads profile stats, recent posts, insights and comments; replying to a comment or publishing a post always shows a confirmation card first."
      action={busy ? <Loader2 size={14} className="animate-spin text-ink-3" /> : null}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 r-12 border border-white/[0.07] px-3 py-2 text-sm">
        <Camera size={15} className={LIVE_TONE[badge.tone]} />
        <span className={`label-caps ${LIVE_TONE[badge.tone]}`} title={error ?? undefined}>
          {badge.label}
        </span>
        {status?.status === "ok" && (
          <span className="font-mono fs-11 text-ink-3 tabular">
            {status.followers ?? "?"} followers · {status.mediaCount ?? "?"} posts
          </span>
        )}
        <button
          onClick={() => void run("test", () => cmd("mcp_call", { name: "instagram.get_profile", args: {}, approved: true, agent: "tony" }))}
          disabled={!!busy || !server?.enabled || status?.status === "missing"}
          className="pill-glass ml-auto !h-8 text-xs"
          title="Pull /me"
        >
          <FlaskConical size={13} /> Test
        </button>
        <button onClick={() => void run("renew", () => cmd("instagram_refresh_token"))} disabled={!!busy || status?.status === "missing"} className="pill-glass !h-8 text-xs" title="Renew the 60-day token now (needs a token ≥ 24 h old)">
          <RefreshCw size={13} /> Renew token
        </button>
      </div>
      {server && <Toggle on={server.enabled} onChange={(v) => void setMcpEnabled("instagram", v).then(() => refresh(true))} label="Instagram tools on" hint="Off: Tony can't read your account; replies and publishing are refused." />}
      <SecretRow
        name="instagram-token"
        label="Instagram access token"
        placeholder="IGAA…"
        hint="INSTAGRAM_ACCESS_TOKEN (environment or repo-root .env) takes priority; a token pasted here is saved in the OS keychain as the fallback."
        onChange={() => refresh(true)}
      />
      {status && status.status !== "missing" && <p className="mt-1 text-xs text-ink-3">{tokenExpiryLine(status)}</p>}
      {status && (status.status === "error" || status.status === "missing") && <p className="mt-1 text-xs text-alert">{status.detail}</p>}
      {reconnect && <InstagramReconnectSteps mode={reconnect} onTest={() => refresh(true)} />}
      <label className="mt-2 flex items-center gap-2 text-xs text-ink-3">
        Remind me
        <Input
          type="number"
          min={1}
          max={30}
          value={remindDraft ?? String(remindDays)}
          onChange={(e) => setRemindDraft(e.target.value)}
          onBlur={commitRemind}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRemind();
          }}
          className="!h-8 !w-16 font-mono !fs-12"
          aria-label="Days before the Instagram token lapses to remind you"
        />
        days before the token lapses (the app renews it by itself from 15 days out, so this only fires when renewal fails).
      </label>
      {out && <pre className={`well mt-2 max-h-40 overflow-auto whitespace-pre-wrap r-8 p-2 fs-11 ${out.ok ? "text-ink-2" : "text-alert"}`}>{out.text}</pre>}
    </Card>
  );
}

/** 21.2: the Connect / Reconnect steps. Biz Ops owns Instagram, so the steps link to the Business
 * and Comms setup. Never shows or asks for anything but the new token in the keychain field above. */
function InstagramReconnectSteps({ mode, onTest }: { mode: "connect" | "reconnect"; onTest: () => void }) {
  return (
    <div className="mt-2 r-12 border border-amber/30 bg-amber/[0.04] px-3 py-2 text-xs text-ink-2" role="group" aria-label={mode === "connect" ? "Connect Instagram" : "Reconnect Instagram"}>
      <p className="label-caps mb-1 text-amber-soft">{mode === "connect" ? "Connect Instagram" : "Reconnect Instagram"}</p>
      <ol className="ml-4 list-decimal space-y-0.5">
        <li>In Meta for Developers (your app → Instagram API with Instagram Login), generate a new access token for the business account.</li>
        <li>Paste it into “Instagram access token” above, or replace INSTAGRAM_ACCESS_TOKEN in the repo-root .env (that one wins).</li>
        <li>
          Press{" "}
          <button onClick={onTest} className="underline hover:text-ink">
            check again
          </button>
          . From then on the app renews it by itself and reminds you before it lapses.
        </li>
      </ol>
      <p className="mt-1.5 flex flex-wrap items-center gap-2">
        Instagram belongs to Biz Ops:
        <button onClick={() => requestSettingsTab("business", "profiles")} className="pill-glass !h-7 text-xs">
          Business Ops setup
        </button>
        <button onClick={() => requestSettingsTab("comms")} className="pill-glass !h-7 text-xs">
          Comms setup
        </button>
      </p>
    </div>
  );
}
