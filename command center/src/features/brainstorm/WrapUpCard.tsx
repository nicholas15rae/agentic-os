import { useState } from "react";
import { Check, Loader2, RotateCcw, Send, X } from "lucide-react";
import { isDesktopApp } from "@/stores/settings";
import type { WrapItem, WrapUpCardProps } from "./session-types";
import { DESTINATION_INFO, destinationReady, sendableDestinations } from "./destinations";
import { wrapCounts } from "./wrapup";
import { chooseDestination, sendItem, skipItem } from "./send";

const KIND_LABEL: Record<WrapItem["kind"], string> = { idea: "Idea", decision: "Decision", next_step: "Next step" };

/**
 * The wrap-up's items, each approved on its own (Section 9.2): pick where it goes by tap, then
 * Send shows the confirmation card for that one item. Skip is the explicit no. A card closed
 * without a yes leaves the item pending, to send later. There is no send-all.
 */
export function WrapUpCard({ noteId, wrapup, compact }: WrapUpCardProps) {
  const counts = wrapCounts(wrapup);
  return (
    <div className="space-y-3">
      {!compact && (
        <div>
          <p className="font-medium text-ink">{wrapup.title}</p>
          {wrapup.summary && <p className="mt-1 fs-13 leading-relaxed text-ink-2">{wrapup.summary}</p>}
        </div>
      )}
      <p className="font-mono fs-11 text-ink-3">
        {counts.pending} to decide · {counts.sent} sent · {counts.skipped} skipped{counts.failed ? ` · ${counts.failed} failed` : ""}
        {wrapup.engine === "fallback" ? " · your own lines (no model)" : ""}
        {wrapup.dropped ? ` · ${wrapup.dropped} unsupported suggestion${wrapup.dropped === 1 ? "" : "s"} dropped` : ""}
      </p>
      <ul className="space-y-2">
        {wrapup.items.map((i) => (
          <WrapItemRow key={i.id} noteId={noteId} item={i} />
        ))}
        {!wrapup.items.length && <li className="fs-13 text-ink-3">Nothing to send from this session.</li>}
      </ul>
    </div>
  );
}

function WrapItemRow({ noteId, item }: { noteId: string; item: WrapItem }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const desktop = isDesktopApp();
  const open = item.status === "pending" || item.status === "failed";
  const dests = sendableDestinations(item, { desktop });
  const ready = item.dest ? destinationReady(item.dest, { desktop }) : null;
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setMsg(null);
    try {
      await f();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className={`r-12 border px-3 py-2 ${item.status === "skipped" ? "border-white/5 opacity-60" : "border-white/10"}`}>
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0 rounded-full border border-white/15 px-2 py-0.5 font-mono fs-10.5 text-ink-2">{KIND_LABEL[item.kind]}</span>
        <div className="min-w-0 flex-1">
          <p className="fs-13 text-ink">{item.text}</p>
          {item.quote && item.quote !== item.text && <p className="mt-0.5 fs-11 italic text-ink-3">“{item.quote}”</p>}
          <p className="mt-0.5 font-mono fs-10.5 text-ink-3">
            {item.speaker === "tony" ? "Tony said it" : "You said it"}
            {item.status === "sent" && item.sentTo ? ` · sent to ${DESTINATION_INFO[item.sentTo.dest].label}` : ""}
            {item.status === "skipped" ? " · skipped" : ""}
            {item.status === "sending" ? " · sending…" : ""}
            {item.status === "failed" ? ` · failed${item.error ? `: ${item.error}` : ""}` : ""}
          </p>
        </div>
        {item.status === "sent" && <Check size={14} className="mt-1 shrink-0 text-teal" aria-label="Sent" />}
      </div>
      {open && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {dests.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={item.dest === d}
              disabled={busy}
              onClick={() => item.dest !== d && void run(() => chooseDestination(noteId, item.id, d))}
              className={`h-7 rounded-full border px-2.5 fs-11 transition-colors ${item.dest === d ? "border-amber/60 bg-amber/15 text-ink" : "border-white/10 text-ink-2 hover:text-ink"}`}
            >
              {DESTINATION_INFO[d].label}
            </button>
          ))}
          <span className="ml-auto flex gap-1.5">
            <button
              type="button"
              disabled={busy || !item.dest || !ready?.ok}
              onClick={() =>
                void run(async () => {
                  const r = await sendItem(noteId, item.id, "tap");
                  if (r.status === "refused" || r.status === "failed") setMsg(r.error);
                  else if (r.status === "pending") setMsg("Not sent. It stays here for later.");
                })
              }
              className="pill-primary !h-7 !px-2.5 fs-11 disabled:opacity-50"
              title={item.dest ? (ready?.ok ? `Send to ${DESTINATION_INFO[item.dest].label} (asks first)` : ready?.why) : "Pick where it goes first"}
            >
              {busy ? <Loader2 size={12} className="animate-spin" /> : item.status === "failed" ? <RotateCcw size={12} /> : <Send size={12} />} {item.status === "failed" ? "Retry" : "Send"}
            </button>
            {item.status === "pending" && (
              <button type="button" disabled={busy} onClick={() => void run(() => skipItem(noteId, item.id))} className="pill-glass !h-7 !px-2.5 fs-11" title="Don't send this one">
                <X size={12} /> Skip
              </button>
            )}
          </span>
        </div>
      )}
      {open && item.dest && ready && !ready.ok && <p className="mt-1 fs-11 text-amber-soft">{ready.why}</p>}
      {msg && <p className="mt-1 fs-11 text-ink-2">{msg}</p>}
    </li>
  );
}
