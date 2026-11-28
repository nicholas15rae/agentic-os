import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileText, Film, Image as ImageIcon, Link2, Loader2, Send, X } from "lucide-react";
import { isAndroidApp } from "@/stores/settings";
import { useToasts } from "@/features/reminders/notify";
import { DEST_LABEL, blocked, destsFor, isLink, mb } from "./share-route";
import { discardAll, sendAll, sharePending, useShareInbox, type InboxItem } from "./share-inbox";

/**
 * Section 27.1: the quick confirm card for things shared into the phone app from other apps.
 * Each item shows where it will go (changeable); Send sends them, Cancel deletes the cached copies.
 */
export function ShareSheet() {
  const items = useShareInbox((s) => s.items);
  const [busy, setBusy] = useState(false);

  // Pick up new shares on start, whenever the app comes back to the front, and while it's open.
  useEffect(() => {
    if (!isAndroidApp()) return;
    let alive = true;
    const poll = async () => {
      if (document.hidden) return;
      try {
        const got = await sharePending();
        if (alive && got.length) useShareInbox.getState().add(got);
      } catch {
        /* the plugin isn't there (older build) */
      }
    };
    void poll();
    const t = window.setInterval(poll, 3000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      alive = false;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", poll);
    };
  }, []);

  if (!items.length) return null;

  const send = async () => {
    setBusy(true);
    const r = await sendAll(items);
    useShareInbox.getState().clear();
    setBusy(false);
    const push = useToasts.getState().push;
    if (r.ok.length) push({ tone: "info", title: `Sent to Tony (${r.ok.length})`, body: [...new Set(r.ok)].join(", ") });
    for (const f of r.failed) push({ tone: "error", title: `Couldn't send ${f.name}`, body: f.error });
  };

  const cancel = async () => {
    useShareInbox.getState().clear();
    await discardAll(items);
  };

  const ready = items.some((i) => i.dest && !blocked(i, i.dest));
  return createPortal(
    <div className="fixed inset-0 z-[88] flex items-end justify-center bg-black/60 p-3 sm:items-center" role="dialog" aria-label="Send to Tony">
      <div className="glass w-full max-w-md r-20 p-4">
        <div className="flex items-center">
          <h2 className="text-base font-semibold text-ink">Send to Tony</h2>
          <button className="ml-auto grid size-9 place-items-center rounded-full text-ink-2" onClick={() => void cancel()} aria-label="Cancel">
            <X size={16} />
          </button>
        </div>
        <ul className="mt-3 max-h-[55vh] space-y-3 overflow-y-auto">
          {items.map((it) => (
            <ShareRow key={it.id} it={it} />
          ))}
        </ul>
        <div className="mt-4 flex gap-2">
          <button className="pill-glass flex-1 justify-center" onClick={() => void cancel()} disabled={busy}>
            Cancel
          </button>
          <button className="pill-primary flex-1 justify-center" onClick={() => void send()} disabled={busy || !ready}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function ShareRow({ it }: { it: InboxItem }) {
  const setDest = useShareInbox((s) => s.setDest);
  const dests = destsFor(it);
  const why = it.dest ? blocked(it, it.dest) : dests.length ? null : "Gabagoul doesn't take this kind of file.";
  const Icon = !it.path ? Link2 : it.mime.startsWith("image/") ? ImageIcon : it.mime.startsWith("video/") ? Film : FileText;
  const label = it.path ? it.name : isLink(it.text ?? "") ? it.text : (it.text ?? "").slice(0, 120);
  return (
    <li className="r-14 border border-white/5 p-3">
      <div className="flex items-start gap-2">
        <Icon size={18} className="mt-0.5 shrink-0 text-teal" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm text-ink">{label || "Shared item"}</p>
          {it.path || it.size ? <p className="fs-11 text-ink-3">{it.mime} · {mb(it.size)}</p> : null}
        </div>
      </div>
      {dests.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Where it goes">
          {dests.map((d) => (
            <button
              key={d}
              role="radio"
              aria-checked={it.dest === d}
              onClick={() => setDest(it.id, d)}
              className={`min-h-9 rounded-full border px-3 fs-12 ${it.dest === d ? "border-teal/60 bg-teal/15 text-teal" : "border-white/10 text-ink-2"}`}
            >
              {DEST_LABEL[d]}
            </button>
          ))}
        </div>
      )}
      {why && <p className="mt-2 fs-11 text-amber-soft">{why}</p>}
    </li>
  );
}
