import { useEffect, useMemo, useState } from "react";
import { Loader2, QrCode, RefreshCw, ScanLine, ShieldCheck, TimerReset } from "lucide-react";
import { Card, Input } from "@/components/ui";
import { isTauri } from "@/lib/platform";
import { describeSecurityError, parseSecurityError, securityApi, type AuditEntry, type SessionTimeouts } from "./api";
import { StepUpCancelled, useSecurity } from "./store";
import { useCompanionInbox } from "./SecurityGate";
import { DevicesCard } from "./Devices";
import { AUDIT_FILTERS, clampMinutes, filterAudit, IDLE_LOCK_LIMITS, REAUTH_LIMITS, type AuditFilter } from "./audit-filter";
import { encodeQr, qrSvgPath } from "./qr";
import { CameraCapture } from "@/features/finance/CameraCapture";
import { gateway } from "@/lib/gateway";
import { formatPairCode, isShortPairCode, makePairCode, normPairCode } from "./pair-code";

/** The desktop's pairing QR text (companion.rs `pair_payload`). */
const isPairingCode = (t: string) => t.trim().startsWith("gbgpair1|");

/** The desktop id inside a pairing QR (`gbgpair1|key|expires|desktop`). Pure. */
const pairingDesktop = (payload: string): string => payload.trim().split("|").slice(3).join("|").slice(0, 80);

/** Phone: tell the desktop it holds the QR key (companion.rs `pair_confirm_sign`). Best effort:
 *  without it, the first approved request still finishes the pairing as before. */
async function confirmPairing(payload: string): Promise<boolean> {
  try {
    const proof = await securityApi.companionPairProof(pairingDesktop(payload));
    await gateway("/api/security/companion/pair-confirm", { method: "POST", body: JSON.stringify({ device: proof.deviceId, sig: proof.sig }) });
    return true;
  } catch {
    return false;
  }
}

const TONE: Record<AuditEntry["severity"], string> = { info: "text-ink-3", warn: "text-amber-soft", critical: "text-alert" };

/** Security commands check their own step-up (the gate lets every `security_*` through), so a
 *  `STEP_UP_REQUIRED:settings` refusal opens the PIN modal here and the call is retried once. */
async function withStepUp<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const p = parseSecurityError(e);
    if (p?.code !== "STEP_UP_REQUIRED" || !p.arg) throw e;
    await useSecurity.getState().requestStepUp(p.arg);
    return run();
  }
}

function errText(e: unknown): string {
  return e instanceof StepUpCancelled ? "Cancelled: nothing changed." : describeSecurityError(e);
}

/** Settings → Security: posture, lock timers, companion pairing (QR on the desktop, key / QR text
 *  on the phone) and the filterable audit trail. */
export function SecurityCard() {
  const status = useSecurity((s) => s.status);
  const setStatus = useSecurity((s) => s.setStatus);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [filter, setFilter] = useState<AuditFilter>("all");
  const [key, setKey] = useState("");
  const [scan, setScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const inbox = useCompanionInbox((s) => s.alerts);
  const load = () => void securityApi.auditRecent(200).then(setAudit).catch(() => undefined);
  useEffect(load, []);
  const shown = useMemo(() => filterAudit(audit, filter), [audit, filter]);
  if (!isTauri() || !status) return null;
  const phone = status.platform === "android" || status.platform === "ios";
  const pair = async (code = key) => {
    setBusy(true);
    setMsg(null);
    try {
      // A typed 8-character code: trade it at the gateway for the same payload the QR carries.
      let payload = code.trim();
      if (isShortPairCode(payload)) {
        payload = (await gateway<{ payload: string }>("/api/security/companion/pair-claim", { method: "POST", body: JSON.stringify({ code: normPairCode(payload) }) })).payload;
      }
      setStatus(await withStepUp(() => securityApi.companionStoreKey(payload)));
      setKey("");
      // Pairing never expires: confirm it with the desktop now, instead of waiting for an
      // approval request within the QR's 2 minutes (which never came, so it never paired).
      const confirmed = isPairingCode(payload) ? await confirmPairing(payload) : false;
      // The confirmation is only left at the gateway here; the desktop picks it up while its code is
      // still on screen, so don't claim it already has it.
      setMsg(confirmed ? "Paired. Keep the code open on the desktop for a moment so it can finish; this phone can then approve desktop unlocks." : "Paired: this device can now approve desktop unlocks.");
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="Security"
      hint={`${status.staySignedInWhileAway ? "Stays signed in while you're away (Lock now, the kill switch and the remote failsafe still lock it)" : `App lock after ${status.idleLockMinutes} min without input (talking to Tony or using the paired phone counts) and every ${status.reauthMinutes} min regardless`}; Trading, Finance and Settings are read-only until a PIN step-up, which stays open while you're active (${status.elevationIdleMinutes} min unused, ${status.elevationMaxMinutes} min max). Admin: gabagool-cli.`}
      action={
        <button className="pill-glass !h-8 fs-11" onClick={load} aria-label="Refresh audit">
          <RefreshCw size={12} />
        </button>
      }
    >
      <div className="grid grid-cols-2 gap-2 fs-11 text-ink-2 md:grid-cols-4">
        <span>PIN: {status.pinSet ? "set (Argon2id)" : "NOT set"}</span>
        <span>Biometrics: {status.biometricAvailable ? "available" : "unavailable"}</span>
        <span>Companion: {status.companionPaired ? "paired" : status.companionDevice ? "this is the phone" : "not paired"}</span>
        <span className="font-mono text-ink-3">{status.deviceId}</span>
      </div>

      {!phone && !status.companionDevice && <DevicesCard />}

      <TimeoutEditor
        current={{ idleLockMinutes: status.idleLockMinutes, reauthMinutes: status.reauthMinutes, elevationIdleMinutes: status.elevationIdleMinutes, elevationMaxMinutes: status.elevationMaxMinutes, persistAcrossRestarts: status.persistAcrossRestarts ?? false, ...(phone ? {} : { staySignedInWhileAway: status.staySignedInSetting ?? true }) }}
        onSaved={setStatus}
        phone={phone}
      />

      {!phone && <PairingQr paired={status.companionPaired} />}

      {(phone || status.companionDevice) && (
        <div className="mt-3 flex gap-2">
          <Input
            type={isShortPairCode(key) || key.length <= 9 ? "text" : "password"}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="Code shown on the desktop (ABCD-2345), or scan its QR"
            className="font-mono uppercase"
            autoComplete="off"
            autoCapitalize="characters"
            aria-label="Pairing code"
          />
          <button className="pill-glass" disabled={busy || !(isShortPairCode(key) || key.trim().length >= 32)} onClick={() => void pair()}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />} Pair
          </button>
          {phone && (
            <button className="pill-glass" disabled={busy} onClick={() => setScan((s) => !s)} aria-pressed={scan}>
              <ScanLine size={13} /> {scan ? "Stop" : "Scan QR"}
            </button>
          )}
        </div>
      )}
      {phone && scan && (
        <div className="mt-2">
          <CameraCapture
            mode="qr"
            onCapture={() => undefined}
            onQr={(t) => {
              if (!isPairingCode(t)) {
                if (t) setMsg("That QR isn't a Gabagoul pairing code. Show one on the desktop: Settings → Security → Pair phone with QR.");
                return;
              }
              setScan(false);
              void pair(t);
            }}
          />
        </div>
      )}
      {msg && <p className="mt-2 fs-11 text-ink-2">{msg}</p>}

      {status.companionDevice && (
        <>
          <h3 className="label-caps mt-4 text-ink-3">Desktop alerts (this phone)</h3>
          <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto fs-11">
            {inbox.map((a) => (
              <li key={a.id} className={TONE[a.severity] ?? "text-ink-3"}>
                {new Date(a.ts * 1000).toLocaleString()} · {a.body}
                {a.verified ? "" : " · via gateway"}
              </li>
            ))}
            {!inbox.length && <li className="text-ink-3">None since the app opened. Test: `gabagool-cli test-alert` on the desktop.</li>}
          </ul>
        </>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        <h3 className="label-caps mr-1 text-ink-3">Audit trail (security_audit.jsonl)</h3>
        {AUDIT_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={`rounded-full border px-2 py-0.5 fs-10.5 ${filter === f.id ? "border-amber/50 bg-amber/15 text-amber-light" : "border-white/10 text-ink-3 hover:text-ink-2"}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto font-mono fs-10.5" data-testid="audit-list">
        {shown.map((e) => (
          <li key={`${e.seq}-${e.ts}`} className={TONE[e.severity]}>
            {e.ts.slice(0, 19).replace("T", " ")} · {e.event}
            {e.module ? ` [${e.module}]` : ""} · {e.outcome} · {e.source}
          </li>
        ))}
        {!shown.length && <li className="text-ink-3">{audit.length ? "Nothing in the last 200 entries matches this filter." : "No entries yet."}</li>}
      </ul>
    </Card>
  );
}

const TIMEOUT_FIELDS: { key: Exclude<keyof SessionTimeouts, "persistAcrossRestarts" | "staySignedInWhileAway">; label: string; min: number; max: number; hint: string }[] = [
  { key: "idleLockMinutes", label: "Lock after idle", min: IDLE_LOCK_LIMITS.min, max: IDLE_LOCK_LIMITS.max, hint: "No input (or talk with Tony) for this long locks the app" },
  { key: "reauthMinutes", label: "Re-verify every", min: REAUTH_LIMITS.min, max: REAUTH_LIMITS.max, hint: "Locks after this long since you last unlocked, even while active" },
  { key: "elevationIdleMinutes", label: "Step-up unused", min: 1, max: 30, hint: "Trading / Finance / Settings go back to read-only after this long without activity" },
  { key: "elevationMaxMinutes", label: "Step-up max", min: 1, max: 60, hint: "…and after this long in any case" },
];

/** The four timeouts plus restart persistence, editable (a Settings PIN step-up confirms the
 *  change; Rust clamps it). Idle lock 5–120 min and hard re-auth 30–720 min (Section 24). */
function TimeoutEditor({ current, onSaved, phone = false }: { current: SessionTimeouts; onSaved: (s: Awaited<ReturnType<typeof securityApi.setTimeouts>>) => void; phone?: boolean }) {
  // Pairing never expires: the phone app's base session has no idle lock, no re-verify and always
  // survives a restart (security/config.rs `MOBILE`), so those controls would do nothing there.
  const fields = phone ? TIMEOUT_FIELDS.filter((f) => f.key === "elevationIdleMinutes" || f.key === "elevationMaxMinutes") : TIMEOUT_FIELDS;
  const [draft, setDraft] = useState<SessionTimeouts>(current);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => setDraft(current), [current.idleLockMinutes, current.reauthMinutes, current.elevationIdleMinutes, current.elevationMaxMinutes, current.persistAcrossRestarts, current.staySignedInWhileAway]);
  // What will actually be saved: every field rounded and clamped to its range.
  const next: SessionTimeouts = { ...draft };
  for (const f of TIMEOUT_FIELDS) next[f.key] = clampMinutes(Number(draft[f.key]), f);
  const dirty = TIMEOUT_FIELDS.some((f) => next[f.key] !== current[f.key]) || draft.persistAcrossRestarts !== current.persistAcrossRestarts || draft.staySignedInWhileAway !== current.staySignedInWhileAway;
  const adjusted = TIMEOUT_FIELDS.some((f) => Number(draft[f.key]) !== next[f.key]);
  const save = async () => {
    setBusy(true);
    setNote(null);
    try {
      const s = await withStepUp(() => securityApi.setTimeouts(next));
      onSaved(s);
      setNote(s.staySignedInWhileAway ? "Saved: stays signed in while you're away; step-ups keep their own timers." : `Saved: lock after ${s.idleLockMinutes} min idle, re-verify every ${s.reauthMinutes} min.`);
    } catch (e) {
      setNote(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 r-12 border border-white/[0.06] p-3" aria-label="Session timeouts">
      <p className="label-caps mb-2 text-ink-3">Timeouts (minutes)</p>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {fields.map((f) => (
          <label key={f.key} className="fs-11 text-ink-2" title={f.hint}>
            {f.label} ({f.min}–{f.max})
            <Input
              type="number"
              min={f.min}
              max={f.max}
              value={draft[f.key]}
              onChange={(e) => setDraft({ ...draft, [f.key]: Number(e.target.value) })}
              aria-label={f.label}
              className="mt-1 font-mono"
            />
          </label>
        ))}
      </div>
      {phone ? (
        <p className="mt-2 fs-11 text-ink-3">This phone stays signed in, also after a restart, until you lock it or unpair it on the desktop. Trading, Finance, Settings, the ID vault and the wallet still ask for your PIN or fingerprint every time.</p>
      ) : (
        <label className="mt-2 flex items-center gap-2 fs-11 text-ink-2" title="An unlocked session comes back after the app restarts, if it is still inside the idle and re-verify windows and nothing locked it in between. Step-ups never carry over.">
          <input type="checkbox" checked={!!draft.persistAcrossRestarts} onChange={(e) => setDraft({ ...draft, persistAcrossRestarts: e.target.checked })} />
          Stay unlocked across app restarts
        </label>
      )}
      {current.staySignedInWhileAway !== undefined && (
        <label
          className="mt-2 flex items-center gap-2 fs-11 text-ink-2"
          title="For using Gabagoul from the phone while you're out: the desktop stays signed in with no idle lock or hourly re-verify (Windows' own lock screen guards the desk). Lock now, the kill switch, the remote failsafe and a PIN lockout still lock it. Trading, Finance, Settings, the ID vault and secrets still need their own PIN or fingerprint every time. Off: the two timers above apply, and using the paired phone counts as activity."
        >
          <input type="checkbox" checked={!!draft.staySignedInWhileAway} onChange={(e) => setDraft({ ...draft, staySignedInWhileAway: e.target.checked })} aria-label="Stay signed in while away" />
          Stay signed in while away (the idle and re-verify timers above pause; step-ups still ask)
        </label>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className="pill-glass !h-8 fs-11" disabled={busy || !dirty} onClick={() => void save()} title="Needs your PIN (Settings step-up)">
          {busy ? <Loader2 size={12} className="animate-spin" /> : <TimerReset size={12} />} Save timeouts
        </button>
        {dirty && adjusted && <span className="fs-11 text-ink-3">Will save as {TIMEOUT_FIELDS.map((f) => next[f.key]).join(" / ")} min.</span>}
        {note && <span className="fs-11 text-ink-3">{note}</span>}
      </div>
    </div>
  );
}

/** Desktop: show a one-time pairing QR for the phone (a NEW pairing key, pending on the desktop
 * until the phone's first approval within 2 minutes; companion.rs `pair_begin_qr`). */
function PairingQr({ paired }: { paired: boolean }) {
  const [qr, setQr] = useState<{ payload: string; expiresAt: number } | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  // Hidden or expired: take the typed code back off the gateway too.
  useEffect(() => {
    if (qr || !code) return;
    setCode(null);
    void gateway("/api/security/companion/pair-cancel", { method: "POST", body: "{}" }).catch(() => undefined);
  }, [qr, code]);
  useEffect(() => {
    if (!qr) return;
    const tick = () => {
      const s = Math.max(0, Math.round(qr.expiresAt - Date.now() / 1000));
      setLeft(s);
      if (s === 0) {
        setQr(null); // drop the key from memory once it's expired
        setNote("Pairing code expired. Show a new one if the phone didn't pair.");
      }
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [qr]);
  // Pairing never expires: the phone confirms by itself once it has scanned the code; pick that
  // up while the code is on screen (no approval needed any more).
  useEffect(() => {
    if (!qr) return;
    let stop = false;
    const check = async () => {
      const paired = await securityApi.companionPairCheck().catch(() => false);
      if (paired && !stop) {
        setQr(null);
        setNote("Paired with your phone. It stays paired until you pair another one.");
      }
    };
    const iv = setInterval(() => void check(), 2000);
    return () => {
      stop = true;
      clearInterval(iv);
    };
  }, [qr]);
  const svg = useMemo(() => (qr ? qrSvgPath(encodeQr(qr.payload)) : null), [qr]);
  const show = async () => {
    if (paired && !confirm("Pair a phone with a QR code?\n\nThis makes a NEW pairing key. It replaces the current pairing once a phone scans it within 2 minutes; if no phone uses it in time, the current pairing stays.")) return;
    setBusy(true);
    setNote(null);
    try {
      const q = await withStepUp(() => securityApi.companionPairQr());
      setQr(q);
      // The typed fallback: park the same payload at the gateway under a short code.
      const c = makePairCode();
      try {
        await gateway("/api/security/companion/pair-offer", { method: "POST", body: JSON.stringify({ code: c, payload: q.payload, expiresAt: q.expiresAt }) });
        setCode(c);
      } catch {
        setCode(null);
        setNote("The typed code needs the gateway's next restart; scan the QR for now.");
      }
    } catch (e) {
      setNote(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 fs-11 text-ink-2">
      <div className="flex flex-wrap items-center gap-2">
        <button className="pill-glass !h-8 fs-11" disabled={busy} onClick={() => void (qr ? (setQr(null), setNote(null)) : show())}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : <QrCode size={12} />} {qr ? "Hide pairing code" : "Pair phone with QR"}
        </button>
        <span className="text-ink-3">Scan it in the phone app (Settings → Security) within 2 minutes; the phone confirms by itself and stays paired. The code works for one phone only; unused, it expires and nothing changes.</span>
      </div>
      {qr && svg && (
        <div className="mt-2 flex items-center gap-3">
          <svg viewBox={`0 0 ${svg.viewBox} ${svg.viewBox}`} className="size-48 rounded-md bg-white" role="img" aria-label="Companion pairing QR code" shapeRendering="crispEdges">
            <path d={svg.path} fill="#000" />
          </svg>
          <div className="space-y-1">
            {code && (
              <>
                <p className="text-ink-3">Or type this on the phone:</p>
                <p className="select-all font-mono text-2xl tracking-widest text-amber-light" aria-label={`Pairing code ${code.split("").join(" ")}`}>
                  {formatPairCode(code)}
                </p>
              </>
            )}
            <p className="font-mono text-ink-3" aria-live="polite">
              expires in {left}s
            </p>
          </div>
        </div>
      )}
      {note && <p className="mt-1 text-ink-3">{note}</p>}
    </div>
  );
}
