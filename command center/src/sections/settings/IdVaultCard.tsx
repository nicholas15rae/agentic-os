import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Eye, Fingerprint, IdCard, KeyRound, Loader2, Lock, PenLine, Plus, ShieldCheck, Trash2, Wallet, X } from "lucide-react";
import { Card } from "@/components/ui";
import { isTauri } from "@/lib/platform";
import { isAndroidApp } from "@/stores/settings";
import { useSecurity } from "@/features/security/store";
import { describeSecurityError } from "@/features/security/api";
import { PinPad } from "@/features/security/PinPad";
import { localIso } from "@/features/finance/areas";
import { ID_CATEGORIES, daysLeft, fileToBase64, isLockedError, vaultApi, type EntryInput, type VaultEntry, type VaultStatus } from "@/features/id-vault/api";
import { imagePdf, watermark, watermarkLines } from "@/features/id-vault/export";
import { PhoneAccessBox, PhoneVaultCard } from "./IdVaultPhone";

const err = (e: unknown) => describeSecurityError(e) || String(e instanceof Error ? e.message : e);

/**
 * Settings → Business → Signatures and IDs (Section 29). Encrypted at rest, opened with the keypad
 * PIN or Windows Hello, locks itself after 2 minutes idle and with the app; images are shown from
 * memory only and the window is kept out of screenshots while one is on screen. The phone gets
 * PhoneVaultCard (IdVaultPhone.tsx).
 *
 * UI redesign Phase 1: it is its own Business sub-tab ("Signatures and IDs", deep link
 * `requestSettingsTab("business", "ids")`), and the Vault page has a link card to it that reads no
 * vault data. Switching sub-tab unmounts this card: the 5 s status poll is cleared on unmount and
 * the entries live only in this component's state, so nothing is kept once it is closed.
 */
export function IdVaultCard() {
  const [st, setSt] = useState<VaultStatus | null>(null);
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [editing, setEditing] = useState<VaultEntry | "id" | "signature" | null>(null);
  const [viewing, setViewing] = useState<VaultEntry | null>(null);

  const refresh = useCallback(async () => {
    try {
      const s = await vaultApi.status();
      setSt(s);
      if (s.open) setEntries(await vaultApi.list());
      else {
        setEntries([]);
        setViewing(null);
        setEditing(null);
      }
    } catch (e) {
      if (isLockedError(e)) return refresh();
      setMsg(err(e));
    }
  }, []);

  useEffect(() => {
    if (!isTauri() || isAndroidApp()) return;
    void refresh();
    const t = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(t);
  }, [refresh]);

  if (isAndroidApp()) return <PhoneVaultCard />;
  if (!isTauri())
    return (
      <Card title="Signatures and IDs">
        <p className="text-sm text-ink-2">The ID vault lives in the desktop app (and the paired phone app).</p>
      </Card>
    );
  if (!st) return null;

  const today = localIso(Date.now());
  const ids = entries.filter((e) => e.kind === "id");
  const sigs = entries.filter((e) => e.kind === "signature");

  return (
    <Card
      title="Signatures and IDs"
      hint="Encrypted on this PC. Opens with your PIN or Windows Hello, locks itself after 2 minutes idle and whenever the app locks. Tony and the agents only ever see which documents exist and when they expire."
      action={
        st.open ? (
          <button className="pill-glass !h-8 fs-11" onClick={() => void vaultApi.lock().then(refresh)}>
            <Lock size={12} /> Lock
          </button>
        ) : null
      }
    >
      {code ? (
        <RecoveryCode code={code} onDone={() => (setCode(null), void refresh())} />
      ) : !st.setUp ? (
        <OpenGate
          label="Set up the vault"
          note="First, confirm it's you. You'll get a recovery code to print or write down: it's the only way to restore the vault on another PC."
          run={async (pin) => setCode((await vaultApi.setup(pin)).recoveryCode)}
          onError={setMsg}
        />
      ) : !st.open ? (
        st.keyOnThisPc ? (
          <OpenGate label="Open the vault" run={async (pin) => (await vaultApi.unlock(pin), void refresh())} onError={setMsg} />
        ) : (
          <Restore onDone={refresh} onError={setMsg} />
        )
      ) : (
        <div className="space-y-4">
          <Group title="IDs" icon={<IdCard size={14} />} onAdd={() => setEditing("id")}>
            {ids.map((e) => (
              <Row key={e.id} e={e} today={today} onView={() => setViewing(e)} onEdit={() => setEditing(e)} onDeleted={refresh} onError={setMsg} />
            ))}
          </Group>
          <Group title="Signatures" icon={<PenLine size={14} />} onAdd={() => setEditing("signature")}>
            {sigs.map((e) => (
              <Row key={e.id} e={e} today={today} onView={() => setViewing(e)} onEdit={() => setEditing(e)} onDeleted={refresh} onError={setMsg} />
            ))}
          </Group>
          <a className="pill-glass inline-flex !h-8 fs-11" href="https://wallet.google.com" target="_blank" rel="noreferrer noopener">
            <Wallet size={12} /> Open Google Wallet
          </a>
          <PhoneAccessBox />
        </div>
      )}
      {msg && <p className="mt-2 fs-11 text-alert">{msg}</p>}
      {viewing && <Viewer e={viewing} onClose={() => setViewing(null)} onLocked={refresh} />}
      {editing && (
        <Editor
          init={typeof editing === "string" ? null : editing}
          kind={typeof editing === "string" ? editing : editing.kind}
          onClose={() => setEditing(null)}
          onSaved={() => (setEditing(null), void refresh())}
        />
      )}
    </Card>
  );
}

/** PIN keypad (Section 25's) or Windows Hello, then `run`. */
function OpenGate({ label, note, run, onError }: { label: string; note?: string; run: (pin?: string) => Promise<void>; onError: (m: string | null) => void }) {
  const sec = useSecurity((s) => s.status);
  const [pad, setPad] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const go = async (pin?: string) => {
    setBusy(true);
    onError(null);
    try {
      await run(pin);
      setPad(false);
    } catch (e) {
      onError(err(e));
      setShake((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 text-sm text-ink-2">
      {note && <p>{note}</p>}
      <div className="flex flex-wrap gap-2">
        <button className="pill-primary" disabled={busy} onClick={() => setPad((v) => !v)}>
          <KeyRound size={13} /> {label} with my PIN
        </button>
        {sec?.biometricAvailable && (
          <button className="pill-glass" disabled={busy} onClick={() => void go()}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Fingerprint size={13} />} Windows Hello
          </button>
        )}
      </div>
      {pad && (
        <div className="max-w-xs">
          <PinPad length={sec?.pinLength ?? null} minLength={sec?.pinMinLength ?? 6} busy={busy} shake={shake} onSubmit={(p) => void go(p)} />
        </div>
      )}
    </div>
  );
}

function RecoveryCode({ code, onDone }: { code: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <div className="space-y-2 text-sm text-ink-2">
      <p className="flex items-center gap-2 text-teal">
        <ShieldCheck size={14} /> The vault is set up and open.
      </p>
      <p>Your recovery code. Print it or write it down now and keep it somewhere safe, offline. It's shown only this once and never stored digitally; without it a backup can't be restored on another PC.</p>
      <p className="select-all r-12 bg-black/40 px-3 py-2 text-center font-mono text-lg tracking-wider text-amber-light">{code}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button className="pill-glass" onClick={() => window.print()}>
          Print this screen
        </button>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I've saved it
        </label>
        <button className="pill-primary" disabled={!saved} onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}

function Restore({ onDone, onError }: { onDone: () => void; onError: (m: string | null) => void }) {
  const [code, setCode] = useState("");
  return (
    <div className="space-y-2 text-sm text-ink-2">
      <p>The vault's files are here, but this PC doesn't have its key (a restored backup or a new PC). Type the recovery code you printed, then confirm it's you.</p>
      <input className="field font-mono uppercase" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD-EFGH-…" autoComplete="off" aria-label="Recovery code" />
      {code.replace(/[^a-z0-9]/gi, "").length >= 32 && <OpenGate label="Restore" run={async (pin) => (await vaultApi.recover(code, pin), onDone())} onError={onError} />}
    </div>
  );
}

function Group({ title, icon, onAdd, children }: { title: string; icon: React.ReactNode; onAdd: () => void; children: React.ReactNode[] }) {
  return (
    <div>
      <div className="mb-1 flex items-center gap-2 text-ink">
        {icon}
        <span className="label-caps">{title}</span>
        <button className="pill-glass ml-auto !h-7 fs-11" onClick={onAdd}>
          <Plus size={11} /> Add
        </button>
      </div>
      {children.length ? <ul className="space-y-1">{children}</ul> : <p className="fs-11 text-ink-3">None yet.</p>}
    </div>
  );
}

function Row({ e, today, onView, onEdit, onDeleted, onError }: { e: VaultEntry; today: string; onView: () => void; onEdit: () => void; onDeleted: () => void; onError: (m: string) => void }) {
  const [arm, setArm] = useState(false);
  const left = daysLeft(e.expiry, today);
  const tone = left == null ? "text-ink-3" : left < 0 ? "text-alert" : left <= e.remindDays ? "text-amber-soft" : "text-ink-3";
  return (
    <li className="flex items-center gap-2 r-12 border border-white/5 px-2.5 py-1.5 text-sm">
      <span className="min-w-0 flex-1 truncate text-ink">
        {e.category}
        {e.label && <span className="text-ink-3"> · {e.label}</span>}
      </span>
      {e.expiry && <span className={`fs-11 ${tone}`}>{left != null && left < 0 ? `expired ${e.expiry}` : `expires ${e.expiry}`}</span>}
      <button className="grid size-8 place-items-center rounded-full text-ink-2 hover:text-ink" onClick={onView} aria-label={`View ${e.category}`} disabled={!e.sides.length}>
        <Eye size={14} />
      </button>
      <button className="grid size-8 place-items-center rounded-full text-ink-2 hover:text-ink" onClick={onEdit} aria-label={`Edit ${e.category}`}>
        <PenLine size={14} />
      </button>
      <button
        className={`grid size-8 place-items-center rounded-full ${arm ? "bg-alert/80 text-white" : "text-ink-3 hover:text-alert"}`}
        onClick={() => (arm ? void vaultApi.remove(e.id).then(onDeleted).catch((x) => onError(err(x))) : (setArm(true), window.setTimeout(() => setArm(false), 3000)))}
        aria-label={arm ? `Confirm: delete ${e.category}` : `Delete ${e.category}`}
        title={arm ? "Press again to delete it for good" : "Delete"}
      >
        <Trash2 size={14} />
      </button>
    </li>
  );
}

/** One entry's images, from memory only; the window stays out of screenshots meanwhile. */
function Viewer({ e, onClose, onLocked }: { e: VaultEntry; onClose: () => void; onLocked: () => void }) {
  const [urls, setUrls] = useState<{ side: string; url: string; mime: string; blob: Blob }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const made = useRef<string[]>([]);
  useEffect(() => {
    let alive = true;
    void vaultApi.screenGuard(true);
    (async () => {
      for (const s of e.sides) {
        try {
          const buf = await vaultApi.image(e.id, s.side);
          if (!alive) return;
          const blob = new Blob([buf], { type: s.mime });
          const url = URL.createObjectURL(blob);
          made.current.push(url);
          setUrls((u) => [...u, { side: s.side, url, mime: s.mime, blob }]);
        } catch (x) {
          if (isLockedError(x)) return onLocked();
          setError(err(x));
        }
      }
    })();
    return () => {
      alive = false;
      made.current.forEach((u) => URL.revokeObjectURL(u));
      made.current = [];
      void vaultApi.screenGuard(false);
    };
  }, [e, onLocked]);
  return createPortal(
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/70 p-4" onClick={onClose} role="dialog" aria-label={e.category}>
      <div className="glass max-h-[90vh] w-[min(46rem,100%)] overflow-y-auto r-20 p-4" onClick={(x) => x.stopPropagation()}>
        <div className="mb-2 flex items-center">
          <span className="text-sm text-ink">{e.category}{e.label ? ` · ${e.label}` : ""}</span>
          <button className="ml-auto grid size-8 place-items-center rounded-full text-ink-2" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>
        {error && <p className="fs-11 text-alert">{error}</p>}
        <div className="grid gap-3 md:grid-cols-2">
          {urls.map((u) => (
            <figure key={u.side} className="space-y-1">
              {u.mime === "application/pdf" ? <iframe title={u.side} src={u.url} className="h-96 w-full r-12 bg-white" /> : <img src={u.url} alt={`${e.category} ${u.side}`} className="w-full r-12 bg-white/5 object-contain" />}
              <figcaption className="fs-11 text-ink-3">{u.side}</figcaption>
            </figure>
          ))}
        </div>
        {e.notes && <p className="mt-2 whitespace-pre-wrap fs-12 text-ink-2">{e.notes}</p>}
        {e.kind === "id" && <ExportBox e={e} images={urls.filter((u) => u.mime.startsWith("image/"))} />}
        <p className="mt-2 fs-10 text-ink-3">Shown from memory only; hidden from screenshots and screen sharing while open.</p>
      </div>
    </div>,
    document.body,
  );
}

/**
 * A watermarked copy to share: "For [purpose] only, [date]" across the image, as PDF (every side)
 * or PNG (the front). Nothing is saved until the confirmation card is accepted; then Rust writes it
 * to Downloads and logs it with its purpose.
 */
function ExportBox({ e, images }: { e: VaultEntry; images: { side: string; blob: Blob }[] }) {
  const [purpose, setPurpose] = useState("");
  const [format, setFormat] = useState<"pdf" | "png">("pdf");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const date = localIso(Date.now());
  if (!images.length) return <p className="mt-3 fs-11 text-ink-3">Export works for image sides (PNG, JPEG, WebP).</p>;
  const run = async () => {
    setBusy(true);
    setNote(null);
    try {
      const marked = await Promise.all((format === "pdf" ? images : images.slice(0, 1)).map((i) => watermark(i.blob, purpose, date)));
      const bytes = format === "pdf" ? imagePdf(marked.map((m) => ({ jpeg: m.jpeg, w: m.w, h: m.h })), `${e.category} copy`) : new Uint8Array(await marked[0].png.arrayBuffer());
      const path = await vaultApi.exportSave(e.id, purpose, format, await fileToBase64(new Blob([bytes])));
      setNote(`Saved: ${path}`);
      setPurpose("");
    } catch (x) {
      setNote(err(x));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  const [l1, l2] = watermarkLines(purpose, date);
  return (
    <div className="mt-3 space-y-2 border-t border-white/5 pt-3 text-sm text-ink-2">
      <p className="label-caps text-ink-3">Share a copy</p>
      <div className="flex flex-wrap gap-2">
        <input className="field h-8 min-w-0 flex-1" value={purpose} onChange={(x) => (setPurpose(x.target.value), setConfirm(false))} placeholder="What it's for (e.g. bank account opening)" maxLength={80} aria-label="Purpose" />
        <select className="field h-8 w-24" value={format} onChange={(x) => setFormat(x.target.value as "pdf" | "png")} aria-label="Format">
          <option value="pdf">PDF</option>
          <option value="png">PNG</option>
        </select>
        <button className="pill-glass !h-8" disabled={!purpose.trim() || busy} onClick={() => setConfirm(true)}>
          Export…
        </button>
      </div>
      {confirm && (
        <div className="glass r-14 border border-amber/40 p-3" role="alertdialog" aria-label="Confirm export">
          <p className="text-ink">
            Export your {e.category} as {format.toUpperCase()} ({format === "pdf" ? `${images.length} page${images.length > 1 ? "s" : ""}` : "front only"}) to your Downloads folder?
          </p>
          <p className="mt-1 fs-12">
            Watermark: <b className="text-amber-light">"{l1}, {l2}"</b>. The export is logged. Send it on yourself; nothing is emailed from here.
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <button className="pill-glass" onClick={() => setConfirm(false)} disabled={busy}>
              Cancel
            </button>
            <button className="pill-primary" onClick={() => void run()} disabled={busy}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : null} Confirm export
            </button>
          </div>
        </div>
      )}
      {note && <p className="fs-11 text-ink-2">{note}</p>}
    </div>
  );
}

/** Add / edit an ID (front + back) or a signature (draw, type or upload). */
function Editor({ init, kind, onClose, onSaved }: { init: VaultEntry | null; kind: "id" | "signature"; onClose: () => void; onSaved: () => void }) {
  const [category, setCategory] = useState(init?.category ?? (kind === "id" ? ID_CATEGORIES[0] : "Full signature"));
  const [custom, setCustom] = useState("");
  const [label, setLabel] = useState(init?.label ?? "");
  const [expiry, setExpiry] = useState(init?.expiry ?? "");
  const [remind, setRemind] = useState(init?.remindDays ?? 60);
  const [notes, setNotes] = useState(init?.notes ?? "");
  const [files, setFiles] = useState<Record<string, File | Blob>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sides = kind === "id" ? (["front", "back"] as const) : (["image"] as const);
  const cats: readonly string[] = kind === "id" ? ID_CATEGORIES : ["Full signature", "Initials"];

  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const images = await Promise.all(Object.entries(files).map(async ([side, f]) => ({ side, mime: f.type || "image/png", data: await fileToBase64(f) })));
      const input: EntryInput = { id: init?.id, kind, category: category === "Custom" ? custom : category, label, expiry: kind === "id" ? expiry || null : null, remindDays: remind, notes, images, dropSides: [] };
      await vaultApi.save(input);
      onSaved();
    } catch (x) {
      setError(err(x));
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/70 p-4" role="dialog" aria-label={kind === "id" ? "ID" : "Signature"}>
      <form onSubmit={(ev) => void save(ev)} className="glass max-h-[90vh] w-[min(34rem,100%)] space-y-2 overflow-y-auto r-20 p-4 text-sm text-ink-2">
        <div className="flex items-center">
          <span className="text-ink">{init ? "Edit" : "Add"} {kind === "id" ? "an ID" : "a signature"}</span>
          <button type="button" className="ml-auto grid size-8 place-items-center rounded-full" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>
        <label className="block">
          Type
          <select className="field mt-1" value={cats.includes(category) ? category : "Custom"} onChange={(e) => setCategory(e.target.value)}>
            {cats.map((c) => (
              <option key={c}>{c}</option>
            ))}
            <option>Custom</option>
          </select>
        </label>
        {(category === "Custom" || !cats.includes(category)) && <input className="field" value={custom || (cats.includes(category) ? "" : category)} onChange={(e) => setCustom(e.target.value)} placeholder="Your own category" maxLength={60} />}
        <input className="field" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label (optional)" maxLength={120} />
        {kind === "id" && (
          <div className="flex flex-wrap gap-2">
            <label className="flex items-center gap-2">
              Expires <input type="date" className="field h-8" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
            </label>
            <label className="flex items-center gap-2">
              Remind me <input type="number" min={0} max={365} className="field h-8 w-16 text-right" value={remind} onChange={(e) => setRemind(Number(e.target.value) || 0)} /> days before
            </label>
          </div>
        )}
        {kind === "signature" ? (
          <SignatureInput onChange={(b) => setFiles(b ? { image: b } : {})} />
        ) : (
          sides.map((s) => (
            <label key={s} className="block">
              {s === "front" ? "Front" : "Back"} {init?.sides.some((x) => x.side === s) && <span className="text-ink-3">(stored; pick a file to replace it)</span>}
              <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" className="mt-1 block w-full fs-12" onChange={(e) => e.target.files?.[0] && setFiles((f) => ({ ...f, [s]: e.target.files![0] }))} />
            </label>
          ))
        )}
        <textarea className="field min-h-16" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (optional)" maxLength={2000} />
        {error && <p className="fs-11 text-alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="pill-glass" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="pill-primary" disabled={busy || (!init && !Object.keys(files).length)}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />} Save encrypted
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

/** Draw it, type it (rendered in a script font) or upload a picture. Produces one PNG. */
function SignatureInput({ onChange }: { onChange: (b: Blob | null) => void }) {
  const [mode, setMode] = useState<"draw" | "type" | "upload">("draw");
  const [text, setText] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  const emit = () => canvas.current?.toBlob((b) => onChange(b), "image/png");

  useEffect(() => {
    if (mode !== "type" || !canvas.current) return;
    const c = canvas.current;
    const g = c.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = "#111";
    g.font = "64px 'Segoe Script', 'Brush Script MT', cursive";
    g.textBaseline = "middle";
    g.fillText(text, 16, c.height / 2);
    if (text.trim()) emit();
    else onChange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, mode]);

  const pos = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    return [((ev.clientX - r.left) / r.width) * ev.currentTarget.width, ((ev.clientY - r.top) / r.height) * ev.currentTarget.height] as const;
  };
  const seg = (on: boolean) => `rounded-full border px-2.5 py-1 fs-11 ${on ? "border-teal/60 bg-teal/15 text-teal" : "border-white/10"}`;
  return (
    <div className="space-y-1.5">
      <div className="flex gap-1">
        {(["draw", "type", "upload"] as const).map((m) => (
          <button key={m} type="button" className={seg(mode === m)} onClick={() => (setMode(m), onChange(null), canvas.current?.getContext("2d")?.clearRect(0, 0, 600, 160))}>
            {m === "draw" ? "Draw" : m === "type" ? "Type" : "Upload"}
          </button>
        ))}
      </div>
      {mode === "upload" ? (
        <input type="file" accept="image/png,image/jpeg,image/svg+xml" className="block w-full fs-12" onChange={(e) => onChange(e.target.files?.[0] ?? null)} />
      ) : (
        <>
          {mode === "type" && <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Type your name" maxLength={40} />}
          <canvas
            ref={canvas}
            width={600}
            height={160}
            className="w-full touch-none r-12 bg-white"
            onPointerDown={(ev) => {
              if (mode !== "draw") return;
              drawing.current = true;
              ev.currentTarget.setPointerCapture(ev.pointerId);
              const g = ev.currentTarget.getContext("2d")!;
              const [x, y] = pos(ev);
              g.beginPath();
              g.moveTo(x, y);
            }}
            onPointerMove={(ev) => {
              if (!drawing.current) return;
              const g = ev.currentTarget.getContext("2d")!;
              const [x, y] = pos(ev);
              g.lineWidth = 3;
              g.lineCap = "round";
              g.strokeStyle = "#111";
              g.lineTo(x, y);
              g.stroke();
            }}
            onPointerUp={() => {
              if (!drawing.current) return;
              drawing.current = false;
              emit();
            }}
          />
          {mode === "draw" && <p className="fs-10 text-ink-3">Sign with your mouse, pen or finger.</p>}
        </>
      )}
    </div>
  );
}
