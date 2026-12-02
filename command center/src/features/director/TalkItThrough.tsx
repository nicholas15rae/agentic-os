import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Paperclip, Send, Square, X } from "lucide-react";
import type { Dictation, DirectorAdapter } from "./adapter";
import { NO_ADAPTER_MESSAGE } from "./adapter";
import { ATTACH_MIMES, type BriefAttachment, type BriefChatLine, type BriefPlan, type BriefProvider } from "./brief-contract";
import { FALLBACK_HINT, runBriefTurn } from "./brief-assistant";
import { BriefEditor } from "./BriefEditor";
import { SEND_FAILED_MESSAGE, briefToPlan, sendBriefToDirector } from "./brief-plan";
import { withTimeout } from "./with-timeout";
import type { LauncherPresetId } from "./presets";

/** The notice at the top of the panel (pure): where the chat goes. */
export function briefNotice(provider: BriefProvider): string {
  return provider === "gemini"
    ? "Gemini is on: what you type or say here, and the brief, go to Google. No photos or videos go unless you attach one yourself."
    : "Local is on: this chat stays on this PC. Only the PC's own model answers, never the droplet or a cloud model.";
}

/** Said (as a host toast) when the project opened but a later step failed: the panel is gone by
 * then, because an open project replaces the first screen. */
export const SEND_PARTIAL_MESSAGE = "The project opened, but the brief or shot list didn't save. Ask the Director to draft the shot list, or add the shots by hand.";

/** What the panel does once "Send to Director" settles (pure). `open`: the panel is still on
 * screen. Once the project opens it replaces the first screen, so a failure after that is said
 * through the host (`notify`) instead of on a panel nobody can see. */
export function afterSend(ok: boolean, open: boolean): "close" | "error" | "notify" | "gone" {
  if (!open) return ok ? "gone" : "notify";
  return ok ? "close" : "error";
}

/** How long "Send to Director" waits for the project to open (the phone's calls go to the PC). */
export const SEND_TIMEOUT_MS = 90_000;

/** File → attachment (only types on the list, only up to `max` bytes). Throws a plain sentence. */
export async function readAttachment(file: File, max: number): Promise<BriefAttachment> {
  if (!(ATTACH_MIMES as readonly string[]).includes(file.type)) throw new Error("Only a photo (PNG, JPEG, WebP) or a PDF can be attached.");
  if (file.size > max) throw new Error(`That file is too big to attach here (the limit is ${Math.max(1, Math.round(max / 1024))} KB).`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { name: file.name.slice(0, 120), mime: file.type, dataBase64: btoa(bin) };
}

const noDictation = (_onAutoStop?: (text: string | null) => void): Dictation => ({ state: "idle", level: 0, start: async () => undefined, stop: async () => null });

/**
 * "Talk it through": Nic says what he wants (mic or typing); the brief model asks at most three
 * short questions, then a one-screen brief he edits and sends. A failure says so plainly and points
 * to the typed start (`onFallback`, which opens the matching preset with the title filled in).
 * Everything goes through `adapter`; with none, the panel only shows the fallback.
 */
export function TalkItThrough({ adapter, onClose, onFallback }: { adapter: DirectorAdapter | null; onClose: () => void; onFallback: (preset: LauncherPresetId | null, title: string) => void }) {
  const useDictation = adapter?.media.useDictation ?? noDictation;
  // The host's safety cap ended a forgotten recording: its words go in like a tap on stop.
  const dict = useDictation((text) => {
    if (text?.trim()) say(text);
    else setMicError("Didn't catch that. Try again, or type it.");
  });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const provider = adapter?.briefAssistant.provider() ?? "gemini";
  const maxAttach = provider === "gemini" ? (adapter?.briefAssistant.maxAttachBytes() ?? 0) : 0;
  const [chat, setChat] = useState<BriefChatLine[]>([]);
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [brief, setBrief] = useState<BriefPlan | null>(null);
  const [failure, setFailure] = useState<string | null>(adapter ? null : NO_ADAPTER_MESSAGE);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [attachment, setAttachment] = useState<BriefAttachment | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const turn = async (next: BriefChatLine[]) => {
    if (!adapter) return;
    setThinking(true);
    setFailure(null);
    const sent = attachment;
    setAttachment(null);
    const out = await runBriefTurn(adapter, next, sent);
    setThinking(false);
    if (out.kind === "failed") {
      // Nic's file stays attached for Try again (it was his choice to send it).
      if (sent) setAttachment(sent);
      return setFailure(out.message);
    }
    if (out.kind === "questions") return setChat([...next, { role: "assistant", text: out.questions.join("\n") }]);
    setBrief(out.brief);
  };

  const say = (text: string) => {
    const t = text.trim();
    if (!t || thinking || !adapter) return;
    const next = [...chat, { role: "nic" as const, text: t }];
    setChat(next);
    setInput("");
    void turn(next);
  };

  const mic = async () => {
    setMicError(null);
    try {
      if (dict.state === "recording" || dict.state === "starting") {
        const text = await dict.stop();
        if (text?.trim()) say(text);
        else setMicError("Didn't catch that. Try again, or type it.");
      } else await dict.start();
    } catch (e) {
      setMicError(e instanceof Error && e.message ? e.message : "The mic didn't start.");
    }
  };

  const send = async () => {
    if (!adapter || !brief || sending) return;
    setSending(true);
    setSendError(null);
    const plan = briefToPlan(brief, chat.filter((l) => l.role === "nic").map((l) => l.text));
    let ok = false;
    try {
      ok = await withTimeout(sendBriefToDirector(plan, adapter), SEND_TIMEOUT_MS, SEND_FAILED_MESSAGE);
    } catch {
      ok = false;
    }
    const next = afterSend(ok, mounted.current);
    if (next === "notify") adapter.notify(SEND_PARTIAL_MESSAGE);
    if (next === "notify" || next === "gone") return;
    setSending(false);
    if (next === "close") onClose();
    else setSendError(SEND_FAILED_MESSAGE);
  };

  const fallback = () => {
    const plan = brief ? briefToPlan(brief, []) : null;
    onFallback(plan?.preset ?? null, brief?.title ?? "");
  };

  const recording = dict.state === "recording" || dict.state === "starting";
  return (
    <section aria-label="Talk it through" className="r-16 border border-amber/40 bg-amber/[0.06] p-4">
      <div className="flex items-start gap-2">
        <h3 className="fs-15 font-semibold text-ink">Talk it through</h3>
        <button type="button" onClick={onClose} aria-label="Close Talk it through" className="pill-glass ml-auto !h-8 !w-8 shrink-0 !p-0">
          <X size={14} />
        </button>
      </div>
      <p role="note" className="mt-1 fs-12 leading-snug text-ink-2">
        {briefNotice(provider)}
      </p>

      {!brief && (
        <>
          <ol className="mt-3 space-y-2" aria-label="Brief chat" aria-live="polite">
            {chat.length === 0 && <li className="fs-13 text-ink-3">Say or type what you want to make, e.g. "a 30-second TikTok about my new pendant, moody, close-ups".</li>}
            {chat.map((l, i) => (
              <li key={i} className={`r-12 px-3 py-2 fs-13 leading-snug ${l.role === "nic" ? "ml-6 bg-white/[0.06] text-ink" : "mr-6 border border-white/[0.08] text-ink-2"}`}>
                {l.role === "assistant" ? (
                  <ul className="space-y-1">
                    {l.text.split("\n").map((q, j) => (
                      <li key={j}>{q}</li>
                    ))}
                  </ul>
                ) : (
                  l.text
                )}
              </li>
            ))}
            {thinking && (
              <li className="flex items-center gap-2 fs-12 text-ink-3">
                <Loader2 size={12} className="animate-spin" /> Thinking…
              </li>
            )}
          </ol>
          <form
            className="mt-3 flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              say(input);
            }}
          >
            <button type="button" onClick={() => void mic()} disabled={!adapter || thinking || dict.state === "transcribing"} aria-label={recording ? "Stop and send" : "Speak"} aria-pressed={recording} className={`${recording ? "pill-primary" : "pill-glass"} !h-9 !w-9 shrink-0 !p-0 disabled:opacity-40`}>
              {dict.state === "transcribing" ? <Loader2 size={14} className="animate-spin" /> : recording ? <Square size={13} /> : <Mic size={14} />}
            </button>
            {maxAttach > 0 && (
              <>
                <button type="button" onClick={() => fileRef.current?.click()} disabled={thinking} aria-label="Attach a photo or PDF" title="Attach a photo or PDF (sent to Google with your next message)" className="pill-glass !h-9 !w-9 shrink-0 !p-0 disabled:opacity-40">
                  <Paperclip size={14} />
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  hidden
                  accept={ATTACH_MIMES.join(",")}
                  data-testid="brief-attach-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    setAttachError(null);
                    readAttachment(f, maxAttach)
                      .then(setAttachment)
                      .catch((er: unknown) => setAttachError(er instanceof Error ? er.message : String(er)));
                  }}
                />
              </>
            )}
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={chat.length ? "Answer here" : "What do you want to make?"} aria-label="Tell the brief assistant" disabled={!adapter} className="field !h-9 min-w-0 flex-1 !py-0 fs-13" maxLength={2000} />
            <button type="submit" disabled={!input.trim() || thinking || !adapter} aria-label="Send" className="pill-primary !h-9 !w-9 shrink-0 !p-0 disabled:opacity-40">
              <Send size={13} />
            </button>
          </form>
          {recording && <p className="mt-1 fs-11 text-ink-3">Listening… tap the square when you're done.</p>}
          {attachment && (
            <p className="mt-1 flex items-center gap-2 fs-11 text-ink-2">
              Attached: {attachment.name} (goes with your next message)
              <button type="button" onClick={() => setAttachment(null)} className="underline" aria-label="Remove the attachment">
                Remove
              </button>
            </p>
          )}
          {(attachError || micError) && <p className="mt-1 fs-11 text-alert">{attachError || micError}</p>}
        </>
      )}

      {brief && (
        <div className="mt-3">
          <BriefEditor brief={brief} onChange={setBrief} onSend={() => void send()} busy={sending} error={sendError} />
        </div>
      )}

      {failure && (
        <div role="alert" className="mt-3 r-12 border border-alert/40 bg-alert/10 p-3">
          <p className="fs-13 leading-snug text-ink">
            {failure} {FALLBACK_HINT}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={fallback} className="pill-primary !h-8 !px-3 text-xs">
              Use the typed start
            </button>
            {adapter && chat.length > 0 && chat[chat.length - 1].role === "nic" && (
              <button type="button" onClick={() => void turn(chat)} className="pill-glass !h-8 !px-3 text-xs">
                Try again
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
