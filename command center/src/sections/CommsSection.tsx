import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookUser, Delete, Loader2, MessageSquare, Phone, PhoneCall, PhoneIncoming, PhoneMissed, PhoneOutgoing, RefreshCw, Search, Send, ShieldCheck, UserPlus, Zap } from "lucide-react";
import { Card, Empty, Input, SubTabs } from "@/components/ui";
import { CodeBlock } from "@/components/CodeBlock";
import { gateway } from "@/lib/gateway";
import { cmd, isTauri } from "@/lib/platform";
import { useSettings } from "@/stores/settings";
import { confirmThen } from "@/features/bridge/gate";
import { useFocus } from "@/features/os/focus-store";
import { useToasts } from "@/features/reminders/notify";
import { isDesktopApp } from "@/stores/settings";
import { AgentInbox } from "@/features/comms/AgentInbox";
import { unreadCount, useAgentInbox } from "@/features/comms/agent-inbox";
import { UNTRUSTABLE_CHANNELS, canSkipCard, isPermissionRequired, whatsappSend, type CommsContactBody, type CommsSendBody, type SendOrigin } from "@/features/comms/send-contract";
import { PhoneBook } from "@/features/contacts/PhoneBookPanel";
import { linkOrCreate } from "@/features/contacts/phonebook-store";
import { LayoutSurface } from "@/core/widgets/LayoutSurface";
import { ScrollZone } from "@/core/widgets/ScrollZone";
import { revealPanel } from "@/core/widgets/reveal";
import { useCommsLayout } from "./comms/panels";
import { useCommsThreads, type Thread } from "./comms/comms-store";

export type { Thread };

interface Message {
  id: string;
  thread: string;
  contact: string;
  address: string;
  direction: "in" | "out";
  body: string;
  ts: number;
  channel: string;
}
interface Call {
  id: string;
  contact: string;
  address: string;
  direction: "in" | "out" | "missed";
  ts: number;
  duration: number;
}

const when = (ts: number) => {
  const d = new Date(ts * 1000);
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
};

/** Live push from the gateway (new texts / calls) → refresh. */
function useCommsLive(onEvent: () => void) {
  const { gatewayUrl, gatewayToken } = useSettings();
  const cb = useRef(onEvent);
  cb.current = onEvent;
  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    const open = () => {
      try {
        const u = new URL(gatewayUrl);
        u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
        u.pathname = "/api/comms/ws";
        if (gatewayToken.trim()) u.searchParams.set("token", gatewayToken.trim());
        ws = new WebSocket(u.toString());
        ws.onmessage = () => cb.current();
        ws.onclose = () => !closed && setTimeout(open, 5000);
      } catch {
        /* polling still runs */
      }
    };
    open();
    const iv = setInterval(() => cb.current(), 15_000);
    return () => {
      closed = true;
      ws?.close();
      clearInterval(iv);
    };
  }, [gatewayUrl, gatewayToken]);
}

/**
 * Comms on the shared layout system (AGENTS.md, "Everything Is Customizable"): conversations, the
 * open conversation, agent reports, dialer, recent calls, phone book, WhatsApp and the phone-bridge
 * setup are panels (move, resize, hide, add back, per mode, Reset to default). The phone HUD keeps
 * the tabbed CommsPanel below.
 */
export function CommsSection() {
  // The thread list feeds both the Conversations and the Conversation panels.
  const load = useCommsThreads((s) => s.load);
  useEffect(load, [load]);
  useCommsLive(load);
  // A thread link ("open in Comms" from a transcript) selects it and makes the conversation visible.
  const focus = useFocus((s) => s.commsThread);
  useEffect(() => {
    if (!focus) return;
    useCommsThreads.getState().setSel(focus);
    revealPanel(useCommsLayout, "cm-chat", "Comms");
    // Used once: a later visit keeps the layout and thread you chose.
    useFocus.getState().set({ commsThread: null });
  }, [focus]);
  return <LayoutSurface store={useCommsLayout} label="Comms" />;
}

type Tab = "agents" | "messages" | "dialer" | "phonebook" | "whatsapp" | "setup";

export function CommsPanel({ compact = false }: { compact?: boolean }) {
  // Agent reports are made on the desktop: their inbox lives there.
  const agents = isDesktopApp();
  const unread = useAgentInbox((s) => unreadCount(s.messages));
  const [tab, setTab] = useState<Tab>(() => (agents && unreadCount(useAgentInbox.getState().messages) > 0 ? "agents" : "messages"));
  const tabs: { id: Tab; label: string }[] = [
    ...(agents ? [{ id: "agents" as Tab, label: unread ? `Agents (${unread})` : "Agents" }] : []),
    { id: "messages", label: "Messages" },
    { id: "dialer", label: "Calls" },
    { id: "phonebook", label: "Phone book" },
    // WhatsApp is the desktop's local MCP bridge: the desktop app only (not the Android app).
    ...(isDesktopApp() ? [{ id: "whatsapp" as Tab, label: "WhatsApp" }] : []),
    ...(compact ? [] : [{ id: "setup" as Tab, label: "Phone bridge" }]),
  ];
  return (
    <div className="space-y-3">
      <SubTabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "agents" && <AgentInbox />}
      {tab === "messages" && <Inbox compact={compact} />}
      {tab === "dialer" && <Dialer />}
      {tab === "phonebook" && <PhoneBook />}
      {tab === "whatsapp" && <WhatsAppPanel />}
      {tab === "setup" && <BridgeSetup />}
    </div>
  );
}

// ── Inbox ───────────────────────────────────────────────────────────────────

function Inbox({ compact }: { compact: boolean }) {
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const focus = useFocus((s) => s.commsThread);
  const [sel, setSel] = useState<string | null>(focus);
  useEffect(() => {
    if (focus) setSel(focus);
  }, [focus]);
  const load = useCallback(() => void gateway<{ threads: Thread[] }>("/api/comms/threads").then((r) => (setThreads(r.threads), setErr(null))).catch((e) => setErr(String(e))), []);
  useEffect(load, [load]);
  useCommsLive(load);
  const current = threads?.find((t) => t.thread === sel) ?? null;

  const showList = !compact || !sel;
  const showChat = !compact || !!sel;
  return (
    <div className={`grid gap-3 ${compact ? "" : "md:grid-cols-[320px_1fr]"}`}>
      {showList && <ThreadList threads={threads} err={err} sel={sel} onPick={setSel} load={load} q={q} setQ={setQ} />}
      {showChat && (current ? <Chat thread={current} onBack={compact ? () => setSel(null) : undefined} onChange={load} /> : !compact && <Card><Empty>Pick a conversation.</Empty></Card>)}
    </div>
  );
}

/** The Conversations card: search, the thread list, unread counts. Picking a thread marks it read. */
function ThreadList({ threads, err, sel, onPick, load, q, setQ }: { threads: Thread[] | null; err: string | null; sel: string | null; onPick: (thread: string) => void; load: () => void; q: string; setQ: (q: string) => void }) {
  const list = useMemo(() => (threads ?? []).filter((t) => !q || `${t.contactName ?? ""} ${t.company ?? ""} ${t.contact} ${t.address} ${t.body}`.toLowerCase().includes(q.toLowerCase())), [threads, q]);
  return (
    <Card title="Conversations" action={<button onClick={load} aria-label="Refresh" className="text-ink-3 hover:text-ink"><RefreshCw size={13} /></button>}>
      <div className="relative mb-2">
        <Search size={13} className="absolute left-3 top-3 text-ink-3" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people & texts" className="!pl-8" />
      </div>
      {err && <p className="text-xs text-alert">{err}</p>}
      {threads && !list.length && <Empty>No messages synced yet — set up the phone bridge.</Empty>}
      <ul className="max-h-[60vh] space-y-1 overflow-y-auto" data-no-hold>
        {list.map((t) => (
          <li key={t.thread}>
            <button
              onClick={() => {
                onPick(t.thread);
                if (t.unread) void gateway(`/api/comms/threads/${encodeURIComponent(t.thread)}/read`, { method: "POST" }).then(load);
              }}
              className={`w-full r-12 px-3 py-2 text-left transition-colors ${sel === t.thread ? "bg-amber/10" : "hover:bg-white/5"}`}
            >
              <div className="flex items-center gap-2">
                <span className={`truncate text-sm ${t.unread ? "font-semibold text-ink" : "text-ink"}`}>{t.contactName || t.contact}</span>
                {t.company && <span className="truncate fs-11 text-ink-3">{t.company}</span>}
                {t.channel !== "sms" && <span className="label-caps text-teal">{t.channel}</span>}
                {t.trusted && <ShieldCheck size={11} className="text-teal" />}
                <span className="ml-auto shrink-0 font-mono fs-10 text-ink-3">{when(t.ts)}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="truncate text-xs text-ink-3">{t.direction === "out" ? "You: " : ""}{t.body}</span>
                {t.unread > 0 && <span className="ml-auto grid size-4 shrink-0 place-items-center rounded-full bg-amber font-mono fs-9 text-canvas">{t.unread}</span>}
              </div>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ── Panels (the Comms page on the shared layout) ─────────────────────────────

/** Conversations panel: the shared thread list; picking one opens it in the Conversation panel. */
export function CommsThreads() {
  const { threads, err, sel, setSel, load } = useCommsThreads();
  const [q, setQ] = useState("");
  return <ThreadList threads={threads} err={err} sel={sel} onPick={setSel} load={load} q={q} setQ={setQ} />;
}

/** Conversation panel: the selected thread, filling its cell (its messages scroll inside). */
export function CommsChat() {
  const current = useCommsThreads((s) => s.threads?.find((t) => t.thread === s.sel) ?? null);
  const load = useCommsThreads((s) => s.load);
  if (!current)
    return (
      <Card className="h-full">
        <Empty>Pick a conversation.</Empty>
      </Card>
    );
  return <Chat thread={current} onChange={load} fill />;
}

/** Agent reports panel (the old Agents tab). Reports are made on the desktop: their inbox lives there. */
export function CommsAgentReports({ compact = false }: { compact?: boolean }) {
  if (!isDesktopApp())
    return (
      <Card title="Agent messages">
        <Empty>Agent reports live in the desktop app.</Empty>
      </Card>
    );
  return (
    <div data-no-hold>
      <AgentInbox compact={compact} />
    </div>
  );
}

export { PhoneBook };

function Chat({ thread, onBack, onChange, fill = false }: { thread: Thread; onBack?: () => void; onChange: () => void; fill?: boolean }) {
  const [msgs, setMsgs] = useState<Message[] | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(() => void gateway<{ messages: Message[] }>(`/api/comms/threads/${encodeURIComponent(thread.thread)}/messages`).then((r) => setMsgs(r.messages)), [thread.thread]);
  useEffect(load, [load]);
  useCommsLive(load);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs?.length]);
  const whatsapp = thread.channel === "whatsapp" || thread.thread.includes("@");

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setSending(true);
    try {
      // Typed by hand in this box: the only origin Instant Send can apply to (send-contract.ts).
      const origin: SendOrigin = "ui-typed";
      const doSend = async (confirmed: boolean) => {
        if (whatsapp) {
          if (!isDesktopApp()) throw new Error("WhatsApp replies are sent from the desktop (WhatsApp MCP).");
          return whatsappSend({ recipient: thread.address, message: body, approved: confirmed, origin });
        }
        const req: CommsSendBody = { address: thread.address, contact: thread.contact, body, channel: "sms", confirmed, origin };
        return gateway("/api/comms/send", { method: "POST", body: JSON.stringify(req) });
      };
      const withCard = () =>
        confirmThen(
          { action: "comms-send", summary: `Text ${thread.contact}: “${body.slice(0, 80)}”`, readBack: `Send this ${whatsapp ? "WhatsApp" : "text"} to ${thread.contact}: ${body.slice(0, 140)}. Send it?`, detail: { to: thread.address, channel: whatsapp ? "whatsapp" : "sms" } },
          () => doSend(true),
          () => (whatsapp ? "Sent on WhatsApp." : "Queued — your phone sends it."),
        );
      let r: unknown;
      if (canSkipCard(origin, thread.trusted, thread.channel)) {
        // Instant Send: the server re-checks exact trust; if it says no, fall back to the card.
        try {
          r = await doSend(false);
        } catch (e) {
          if (!isPermissionRequired(e)) throw e;
          r = await withCard();
        }
      } else {
        r = await withCard();
      }
      if (r !== null) {
        setText("");
        load();
        onChange();
      }
    } catch (e) {
      useToasts.getState().push({ title: "Not sent", body: String(e), tone: "error" });
    } finally {
      setSending(false);
    }
  };

  const trustable = !UNTRUSTABLE_CHANNELS.includes(thread.channel.toLowerCase());
  const setTrust = (trusted: boolean, confirmed: boolean) => {
    const req: CommsContactBody = { address: thread.address, name: thread.contact, trusted, confirmed, channel: thread.channel };
    return gateway("/api/comms/contacts", { method: "POST", body: JSON.stringify(req) });
  };
  // Turning Instant Send on is itself a card action (and audit-logged by the gateway); off needs no card.
  const toggleTrust = () =>
    void (thread.trusted
      ? setTrust(false, false)
      : confirmThen(
          { action: "comms-trust", summary: `Turn on Instant Send for ${thread.contact}`, readBack: `Let replies you type to ${thread.contact} (${thread.address}) send without a confirmation card? Tony, voice and agents will still ask.`, detail: { to: thread.address, channel: thread.channel } },
          () => setTrust(true, true),
          () => `Instant Send is on for ${thread.contact}.`,
        )
    )
      .then(onChange)
      .catch((e) => useToasts.getState().push({ title: "Instant Send not changed", body: String(e), tone: "error" }));

  const name = thread.contactName || thread.contact;
  const [filing, setFiling] = useState(false);
  const file = async () => {
    setFiling(true);
    try {
      await linkOrCreate({ name: thread.contact !== thread.address ? thread.contact : "", phone: thread.address, source: "messages" });
      useToasts.getState().push({ title: "Added to the phone book", body: "Set its group, company and notes in Phone book.", tone: "info" });
      onChange();
    } catch (e) {
      useToasts.getState().push({ title: "Not added", body: String(e), tone: "error" });
    } finally {
      setFiling(false);
    }
  };

  return (
    <section className={`glass-chat flex ${fill ? "h-full min-h-[320px]" : "min-h-[420px]"} flex-col r-20`}>
      <header className="flex items-center gap-2 border-b border-white/5 px-4 py-3">
        {onBack && (
          <button onClick={onBack} aria-label="Back" className="text-ink-2">
            <ArrowLeft size={16} />
          </button>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ink">
            {name}
            {thread.contactId && <BookUser size={11} className="ml-1 inline text-teal" aria-label="In the phone book" />}
          </p>
          {(thread.company || thread.role) && <p className="truncate fs-11 text-ink-2">{[thread.company, thread.role].filter(Boolean).join(" · ")}</p>}
          <p className="font-mono fs-11 text-ink-3">{thread.address} · {whatsapp ? "WhatsApp" : "SMS"}</p>
        </div>
        {!thread.contactId && !whatsapp && (
          <button onClick={() => void file()} disabled={filing} className="pill-glass ml-auto !h-8 fs-11" title="Add this number to the phone book">
            {filing ? <Loader2 size={12} className="animate-spin" /> : <UserPlus size={12} />} Phone book
          </button>
        )}
        <a href={`tel:${thread.address.replace(/[^\d+]/g, "")}`} className={`pill-glass !h-8 !w-8 !p-0 ${!thread.contactId && !whatsapp ? "" : "ml-auto"}`} aria-label={`Call ${name}`} title="Call">
          <Phone size={13} />
        </a>
        {/* Untrustable channels never offer turning it on, but trust set before this rule can still be switched off. */}
        {(trustable || thread.trusted) && (
          <button onClick={toggleTrust} className={`pill-glass !h-8 fs-11 ${thread.trusted ? "!border-teal/60 text-teal" : ""}`} title="Instant Send: replies you type to this contact skip the confirmation card (Tony, voice and agents still ask)">
            <Zap size={12} /> {thread.trusted ? "Instant Send on" : "Instant Send"}
          </button>
        )}
      </header>
      {/* Phone: the log scrolls only after a tap, so a thumb drag over it scrolls the page (ScrollZone). */}
      <ScrollZone className="min-h-0 flex-1 space-y-2 p-4" style={fill ? undefined : { maxHeight: "60vh" }} data-no-hold label="Messages">
        {!msgs && <Loader2 size={14} className="animate-spin text-ink-3" />}
        {msgs?.map((m) => (
          <div key={m.id} className={`flex ${m.direction === "out" ? "justify-end" : ""}`}>
            <div className={`max-w-[78%] r-16 px-3 py-2 text-sm ${m.direction === "out" ? "bg-amber/20 text-ink" : "bg-white/[0.06] text-ink"}`}>
              <p className="whitespace-pre-wrap break-words">{m.body}</p>
              <p className="mt-0.5 text-right font-mono fs-10 text-ink-3">{new Date(m.ts * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</p>
            </div>
          </div>
        ))}
        <div ref={end} />
      </ScrollZone>
      <form
        className="flex gap-2 border-t border-white/5 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={canSkipCard("ui-typed", thread.trusted, thread.channel) ? "Message (Instant Send)…" : "Message — confirmed before sending…"} className="field !h-10 !rounded-full" aria-label="Reply" />
        <button className="pill-primary !h-11 !w-11 shrink-0 !p-0" disabled={!text.trim() || sending} aria-label="Send">
          {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
        </button>
      </form>
    </section>
  );
}

// ── Dialer + recent calls ───────────────────────────────────────────────────

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];

function Dialer() {
  return (
    <div className="grid gap-3 md:grid-cols-[300px_1fr]">
      <DialPad />
      <RecentCalls />
    </div>
  );
}

/** The dialer card: number or name lookup, keypad, Call / via phone / backspace. */
export function DialPad() {
  const [num, setNum] = useState("");
  const [contacts, setContacts] = useState<{ address: string; name: string }[]>([]);
  useEffect(() => {
    if (!num || /^[\d+*#\s()-]+$/.test(num)) return setContacts([]);
    const t = setTimeout(() => void gateway<{ contacts: { address: string; name: string }[] }>(`/api/comms/contacts?q=${encodeURIComponent(num)}`).then((r) => setContacts(r.contacts)), 250);
    return () => clearTimeout(t);
  }, [num]);
  const digits = num.replace(/[^\d+*#]/g, "");

  const callViaBridge = (address: string, label: string) =>
    void confirmThen(
      { action: "comms-call", summary: `Call ${label}`, readBack: `Place a call to ${label} from your phone?`, detail: { to: address } },
      () => gateway("/api/comms/call", { method: "POST", body: JSON.stringify({ address, contact: label, confirmed: true }) }),
      () => "Your phone is dialing.",
    ).catch((e) => useToasts.getState().push({ title: "Call failed", body: String(e), tone: "error" }));

  return (
    <Card title="Dialer">
      <Input value={num} onChange={(e) => setNum(e.target.value)} placeholder="Number or name" className="text-center font-mono !text-lg" aria-label="Number or contact" />
      {contacts.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {contacts.slice(0, 5).map((c) => (
            <li key={c.address}>
              <button onClick={() => setNum(c.address)} className="w-full r-8 px-2 py-1 text-left text-xs text-ink-2 hover:bg-white/5">
                {c.name} · <span className="font-mono">{c.address}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 grid grid-cols-3 gap-2">
        {KEYS.map((k) => (
          <button key={k} onClick={() => setNum((n) => n + k)} className="well h-12 r-14 font-mono text-lg text-ink active:scale-95">
            {k}
          </button>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <a
          href={digits ? `tel:${digits}` : undefined}
          className={`pill-primary !h-11 flex-1 justify-center ${digits ? "" : "pointer-events-none opacity-40"}`}
          title={isTauri() ? "Opens your system dialer (Windows Phone Link)" : "Opens your phone's dialer"}
        >
          <PhoneCall size={16} /> Call
        </a>
        {isTauri() && (
          <button disabled={!digits} onClick={() => callViaBridge(digits, digits)} className="pill-glass !h-11 text-xs" title="Ask the phone bridge to dial">
            via phone
          </button>
        )}
        <button onClick={() => setNum((n) => n.slice(0, -1))} className="pill-glass !h-11 !w-11 !p-0" aria-label="Backspace">
          <Delete size={15} />
        </button>
      </div>
    </Card>
  );
}

/** Recent calls: the synced call log with call-back buttons. */
export function RecentCalls() {
  const [calls, setCalls] = useState<Call[] | null>(null);
  const load = useCallback(() => void gateway<{ calls: Call[] }>("/api/comms/calls").then((r) => setCalls(r.calls)).catch(() => setCalls([])), []);
  useEffect(load, [load]);
  useCommsLive(load);
  const icon = (d: Call["direction"]) => (d === "missed" ? <PhoneMissed size={13} className="text-alert" /> : d === "out" ? <PhoneOutgoing size={13} className="text-teal" /> : <PhoneIncoming size={13} className="text-volt" />);
  return (
    <Card title="Recent calls" action={<button onClick={load} aria-label="Refresh" className="text-ink-3 hover:text-ink"><RefreshCw size={13} /></button>}>
      {calls && !calls.length && <Empty>No call log synced yet.</Empty>}
      <ul className="max-h-[60vh] divide-y divide-white/5 overflow-y-auto" data-no-hold>
        {calls?.map((c) => (
          <li key={c.id} className="flex items-center gap-3 py-2">
            {icon(c.direction)}
            <div className="min-w-0">
              <p className="truncate text-sm text-ink">{c.contact}</p>
              <p className="font-mono fs-11 text-ink-3">
                {when(c.ts)} · {c.direction}
                {c.duration ? ` · ${Math.round(c.duration / 60)}m` : ""}
              </p>
            </div>
            <a href={`tel:${c.address.replace(/[^\d+]/g, "")}`} className="pill-glass ml-auto !h-8 !w-8 !p-0" aria-label={`Call ${c.contact} back`}>
              <Phone size={13} />
            </a>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ── WhatsApp (local MCP bridge) ─────────────────────────────────────────────

export function WhatsAppPanel() {
  const [out, setOut] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState("");
  const [msg, setMsg] = useState("");
  const run = async (f: () => Promise<string>) => {
    setBusy(true);
    try {
      setOut(await f());
    } catch (e) {
      setOut(`⚠ ${e}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="WhatsApp (local MCP bridge)" hint="Uses the WhatsApp MCP in Settings → Integrations → MCP registry (start its Go bridge first). Reading is direct; sending always shows the confirmation card unless the contact is trusted.">
      <div className="flex flex-wrap gap-2">
        <button onClick={() => void run(() => cmd("comms_whatsapp", { action: "chats", args: { limit: 20 } }))} className="pill-glass !h-9 text-xs" disabled={busy}>
          <MessageSquare size={13} /> Recent chats
        </button>
        <button onClick={() => void run(() => cmd("comms_whatsapp", { action: "messages", args: { limit: 30 } }))} className="pill-glass !h-9 text-xs" disabled={busy}>
          Latest messages
        </button>
        {busy && <Loader2 size={14} className="mt-2 animate-spin text-ink-3" />}
      </div>
      {out && <pre className="well mt-2 max-h-80 overflow-auto whitespace-pre-wrap r-10 p-2 fs-11 text-ink-2">{out.slice(0, 12000)}</pre>}
      <form
        className="mt-3 grid gap-2 sm:grid-cols-[1fr_2fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          if (!to.trim() || !msg.trim()) return;
          void confirmThen(
            { action: "whatsapp-send", summary: `WhatsApp ${to}: “${msg.slice(0, 60)}”`, detail: { to } },
            () => whatsappSend({ recipient: to.trim(), message: msg.trim(), approved: true, origin: "ui-card" }),
            () => "Sent on WhatsApp.",
          ).then((r) => r !== null && setMsg(""));
        }}
      >
        <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="Phone (with country code) or JID" className="font-mono !fs-12" />
        <Input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Message" />
        <button className="pill-primary !h-10 text-xs">
          <Send size={13} /> Send
        </button>
      </form>
    </Card>
  );
}

// ── Phone bridge setup ──────────────────────────────────────────────────────

export function BridgeSetup() {
  const gw = useSettings((s) => s.gatewayUrl);
  const ex = `{"messages":[{"address":"%SMSRF","contact":"%SMSRN","body":"%SMSRB","ts":"%TIMEMS","direction":"in"}]}`;
  // URLs wrap anywhere (a NetBird address has no natural break points); snippets get a CodeBlock
  // that scrolls sideways and copies, so nothing is clipped at 360 px.
  const url = "font-mono text-amber-light [overflow-wrap:anywhere]";
  const mono = "font-mono [overflow-wrap:anywhere]";
  return (
    <Card title="Galaxy S22 → MORTADELLA bridge" hint="There's no official Android API for another device to read your texts, so the phone pushes them. Any automation app works (Tasker, MacroDroid, Automate, “SMS Gateway”). Use your NetBird address, and the gateway token as a Bearer header.">
      <ol className="min-w-0 list-decimal space-y-3 pl-5 text-sm leading-relaxed text-ink-2">
        <li className="min-w-0">
          <b className="text-ink">Incoming / sent texts</b> → HTTP POST <code className={url}>{gw}/api/comms/sms</code> with JSON body
          <CodeBlock className="mt-1" code={ex} label="SMS JSON body" />
          (Tasker variables shown; <code>direction</code> is <code>in</code> or <code>out</code>.)
        </li>
        <li className="min-w-0">
          <b className="text-ink">Call log</b> → POST <code className={url}>{gw}/api/comms/call-log</code> with
          <CodeBlock className="mt-1" code={`{"address","contact","direction":"in|out|missed","ts","duration"}`} label="call log JSON fields" />
        </li>
        <li className="min-w-0">
          <b className="text-ink">Replies & calls from the OS</b> → poll GET <code className={url}>{gw}/api/comms/outbox</code> every ~10 s (or open the WebSocket <code className={mono}>/api/comms/ws</code>), send the SMS / dial, then POST <code className={mono}>/api/comms/outbox/&lt;id&gt;/ack</code> with
          <CodeBlock className="mt-1" code={`{"status":"sent"}`} label="ack JSON body" />
        </li>
        <li className="min-w-0">
          Header on every request (desktop → Settings → Integrations → New phone token):
          <CodeBlock className="mt-1" code="Authorization: Bearer <gateway token>" label="Authorization header" />
        </li>
      </ol>
      <p className="mt-3 text-xs text-ink-3">Everything lands in a local comms-history store on this desktop and is indexed for the Librarian, so “Hey Tony, what did Sam say about the shoot?” quotes it back with timestamps.</p>
    </Card>
  );
}
