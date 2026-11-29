import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Eye, Fingerprint, Loader2, Smartphone, Trash2, X } from "lucide-react";
import { Card } from "@/components/ui";
import { describeSecurityError } from "@/features/security/api";
import { desktopPhoneVault, keptEntries, phoneVault, selfWipeDaysLeft, type KeepState, type PhoneAccess, type PhoneEntry, type PhoneImage } from "@/features/id-vault/phone";

const err = (e: unknown) => describeSecurityError(e) || String(e instanceof Error ? e.message : e);
const when = (s?: number | null) => (s ? new Date(s * 1000).toLocaleString() : "");

/** Desktop, inside the open vault: what the paired phone may do, and the remote wipe. */
export function PhoneAccessBox() {
  const [acc, setAcc] = useState<PhoneAccess | null>(null);
  const [wipe, setWipe] = useState<{ ordered: boolean; orderedAt?: number; wipedAt?: number | null } | null>(null);
  const [arm, setArm] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => {
    void desktopPhoneVault.access().then(setAcc).catch(() => undefined);
    void desktopPhoneVault.wipeStatus().then(setWipe).catch(() => setWipe(null));
  }, []);
  useEffect(load, [load]);
  if (!acc) return null;
  const set = (view: boolean, keep: boolean) =>
    void desktopPhoneVault
      .setAccess(view, keep)
      .then((a) => (setAcc(a), setMsg(null)))
      .catch((e) => setMsg(err(e)));
  return (
    <div className="space-y-2 r-12 border border-white/5 p-3">
      <div className="flex items-center gap-2 text-ink">
        <Smartphone size={14} />
        <span className="label-caps">Phone</span>
      </div>
      <label className="flex items-start gap-2 text-sm text-ink-2">
        <input type="checkbox" className="mt-1" checked={acc.view} onChange={(e) => set(e.target.checked, acc.keep)} />
        <span>
          Let the paired phone view IDs <span className="text-ink-3">(view-only, after its fingerprint; sealed end to end, this PC must be on)</span>
        </span>
      </label>
      <label className={`flex items-start gap-2 text-sm ${acc.view ? "text-ink-2" : "text-ink-3"}`}>
        <input type="checkbox" className="mt-1" disabled={!acc.view} checked={acc.keep} onChange={(e) => set(acc.view, e.target.checked)} />
        <span>
          Allow "Keep on this phone" <span className="text-ink-3">(an encrypted offline copy in the app's private storage, opened by fingerprint or phone PIN; never the gallery; deletes itself after 30 days without reaching this PC)</span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button
          className={`pill-glass !h-8 fs-11 ${arm ? "!bg-alert/80 !text-white" : ""}`}
          onClick={() =>
            arm
              ? void desktopPhoneVault
                  .wipe()
                  .then(() => (setArm(false), setMsg("Wipe ordered. The phone deletes its copy the next time it's online."), load()))
                  .catch((e) => setMsg(err(e)))
              : (setArm(true), window.setTimeout(() => setArm(false), 3000))
          }
        >
          <Trash2 size={12} /> {arm ? "Press again: wipe the phone's copy" : "Wipe the phone's copy"}
        </button>
        {wipe?.ordered && (
          <span className="fs-11 text-ink-3">{wipe.wipedAt ? `Phone confirmed the wipe ${when(wipe.wipedAt)}` : `Wipe ordered ${when(wipe.orderedAt)}, waiting for the phone`}</span>
        )}
      </div>
      {msg && <p className="fs-11 text-ink-2">{msg}</p>}
    </div>
  );
}

/** Phone: Settings → Business → Signatures and IDs. */
export function PhoneVaultCard() {
  const [list, setList] = useState<PhoneEntry[] | null>(null);
  const [allowKeep, setAllowKeep] = useState(false);
  const [kept, setKept] = useState<Set<string>>(new Set());
  const [ks, setKs] = useState<KeepState | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [viewing, setViewing] = useState<PhoneEntry | null>(null);

  const loadKept = useCallback(async () => {
    try {
      setKs(await phoneVault.keepState());
      setKept(keptEntries(await phoneVault.keepNames()));
    } catch {
      /* not on Android */
    }
  }, []);
  useEffect(() => void loadKept(), [loadKept]);

  const open = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await phoneVault.list();
      setList(r.entries);
      setAllowKeep(r.allowKeep);
      setOffline(false);
      if (!r.allowKeep && kept.size) {
        // The PC switched keeping off: the kept copy goes too.
        await phoneVault.wipeHere();
        await loadKept();
      }
    } catch (e) {
      setMsg(err(e));
    } finally {
      setBusy(false);
    }
  };

  const openKept = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const out: PhoneEntry[] = [];
      for (const id of kept) out.push(await phoneVault.keepGet<PhoneEntry>(id, "meta"));
      setList(out);
      setOffline(true);
    } catch (e) {
      setMsg(err(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleKeep = async (e: PhoneEntry) => {
    setMsg(null);
    try {
      if (kept.has(e.id)) {
        for (const s of e.sides) await phoneVault.keepRemove(e.id, s.side);
        await phoneVault.keepRemove(e.id, "meta");
      } else {
        for (const s of e.sides) await phoneVault.keepPut(e.id, s.side, await phoneVault.image(e.id, s.side));
        await phoneVault.keepPut(e.id, "meta", e);
      }
    } catch (x) {
      setMsg(err(x));
    }
    await loadKept();
  };

  const left = ks ? selfWipeDaysLeft(ks.lastContact, Date.now() / 1000, ks.selfWipeDays) : null;

  return (
    <Card
      title="Signatures and IDs"
      hint="Stored on your PC. When it's switched on there, this phone can view them after your fingerprint (view-only, sealed end to end). Screenshots are blocked while one is shown."
    >
      {!list ? (
        <div className="flex flex-wrap gap-2">
          <button className="pill-primary" disabled={busy} onClick={() => void open()}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Fingerprint size={13} />} View my IDs
          </button>
          {kept.size > 0 && (
            <button className="pill-glass" disabled={busy} onClick={() => void openKept()}>
              <Fingerprint size={13} /> Kept on this phone ({kept.size})
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {offline && <p className="fs-11 text-ink-3">The copy kept on this phone (offline).</p>}
          {list.length ? (
            <ul className="space-y-1">
              {list.map((e) => (
                <li key={e.id} className="flex items-center gap-2 r-12 border border-white/5 px-2.5 py-1.5 text-sm">
                  <span className="min-w-0 flex-1 truncate text-ink">
                    {e.category}
                    {e.label && <span className="text-ink-3"> · {e.label}</span>}
                    {e.expiry && <span className="ml-1 fs-11 text-ink-3">exp. {e.expiry}</span>}
                  </span>
                  {allowKeep && !offline && (
                    <label className="flex items-center gap-1 fs-11 text-ink-2">
                      <input type="checkbox" checked={kept.has(e.id)} onChange={() => void toggleKeep(e)} /> Keep
                    </label>
                  )}
                  <button className="grid size-9 place-items-center rounded-full text-ink-2" onClick={() => setViewing(e)} aria-label={`View ${e.category}`} disabled={!e.sides.length}>
                    <Eye size={15} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="fs-11 text-ink-3">Nothing here yet.</p>
          )}
          <button className="pill-glass !h-8 fs-11" onClick={() => (setList(null), setViewing(null))}>
            Close
          </button>
        </div>
      )}
      {kept.size > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 fs-11 text-ink-3">
          <span>
            {kept.size} kept on this phone{left != null ? `; deletes itself in ${left} day${left === 1 ? "" : "s"} unless it reaches the PC` : ""}.
          </span>
          <button className="pill-glass !h-7 fs-11" onClick={() => void phoneVault.wipeHere().then(loadKept)}>
            <Trash2 size={11} /> Delete the kept copy
          </button>
        </div>
      )}
      {ks?.selfWiped && <p className="mt-2 fs-11 text-ink-2">The kept copy deleted itself (30 days without reaching the PC).</p>}
      {msg && <p className="mt-2 fs-11 text-alert">{msg}</p>}
      {viewing && <PhoneViewer e={viewing} offline={offline} onClose={() => setViewing(null)} />}
    </Card>
  );
}

function PhoneViewer({ e, offline, onClose }: { e: PhoneEntry; offline: boolean; onClose: () => void }) {
  const [urls, setUrls] = useState<{ side: string; url: string; mime: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const made = useRef<string[]>([]);
  useEffect(() => {
    let alive = true;
    void phoneVault.secure(true);
    (async () => {
      for (const s of e.sides) {
        try {
          const img: PhoneImage = offline ? await phoneVault.keepGet(e.id, s.side) : await phoneVault.image(e.id, s.side);
          if (!alive) return;
          const bytes = Uint8Array.from(atob(img.data), (c) => c.charCodeAt(0));
          const url = URL.createObjectURL(new Blob([bytes], { type: img.mime }));
          made.current.push(url);
          setUrls((u) => [...u, { side: s.side, url, mime: img.mime }]);
        } catch (x) {
          setError(err(x));
        }
      }
    })();
    return () => {
      alive = false;
      made.current.forEach((u) => URL.revokeObjectURL(u));
      made.current = [];
      void phoneVault.secure(false);
    };
  }, [e, offline]);
  return createPortal(
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/80 p-3" onClick={onClose} role="dialog" aria-label={e.category}>
      <div className="glass max-h-[92vh] w-full overflow-y-auto r-20 p-3" onClick={(x) => x.stopPropagation()}>
        <div className="mb-2 flex items-center">
          <span className="text-sm text-ink">{e.category}{e.label ? ` · ${e.label}` : ""}</span>
          <button className="ml-auto grid size-9 place-items-center rounded-full text-ink-2" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        {error && <p className="fs-11 text-alert">{error}</p>}
        {!urls.length && !error && <Loader2 size={16} className="mx-auto my-6 animate-spin text-ink-3" />}
        <div className="space-y-3">
          {urls.map((u) => (
            <figure key={u.side} className="space-y-1">
              {u.mime === "application/pdf" ? <iframe title={u.side} src={u.url} className="h-[70vh] w-full r-12 bg-white" /> : <img src={u.url} alt={`${e.category} ${u.side}`} className="w-full r-12 bg-white/5 object-contain" />}
              <figcaption className="fs-11 text-ink-3">{u.side}</figcaption>
            </figure>
          ))}
        </div>
        <p className="mt-2 fs-10 text-ink-3">View-only. Shown from memory; screenshots and the recent-apps preview are blocked.</p>
      </div>
    </div>,
    document.body,
  );
}
