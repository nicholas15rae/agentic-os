import { create } from "zustand";
import { isDesktopApp } from "@/lib/platform";
import { onExtEvent, xcmd } from "@/lib/native-ext";
import { THREADS, threadCap, useVoice, type ThreadId, type VoiceTurn } from "@/features/voice/voice-store";
import type { TranscriptConversation, TranscriptEvent, TranscriptHead, TranscriptPage } from "./types";

/**
 * The Agent Conversation feed (webview side). Rust owns the record (`transcripts.db`); this store
 * only caches what the read commands and the `agent-transcript` event hand it:
 * - `convs`: conversation summaries (title, status, counts, last line), by id;
 * - `pages`: the loaded messages (heads only) and nested conversations of an opened card;
 * - `bodies`: full message bodies, fetched one by one when a row is opened.
 * Each ROOT conversation gets one chat card: a `VoiceTurn` with `convId` in the conversation's
 * thread, at the time it started. After a restart or reload the cards are rebuilt from
 * `transcript_conversations` (never from bus delivery). The card is additive: the relay / system
 * lines, the spoken Agent Chatter and the narrator are untouched; `chat.showAgentConversation`
 * only shows or hides cards.
 */

export interface PageState {
  messages: TranscriptHead[];
  /** Nested conversation ids (a hub build's worker task / Claude item). */
  children: string[];
  more: boolean;
  loaded: boolean;
  loading: boolean;
  error?: string;
}

export interface TranscriptState {
  convs: Record<string, TranscriptConversation>;
  pages: Record<string, PageState>;
  bodies: Record<number, string>;
}

export const useTranscripts = create<TranscriptState>(() => ({ convs: {}, pages: {}, bodies: {} }));

/** The id of a conversation's chat card turn (stable: dedupes a rebuild against a live event). */
export const cardTurnId = (convId: string) => `conv:${convId}`;

/** Messages by `seq`, ordered by `(at, seq)` (the Rust page order). Pure. */
export function mergeHeads(a: readonly TranscriptHead[], b: readonly TranscriptHead[]): TranscriptHead[] {
  const bySeq = new Map<number, TranscriptHead>();
  for (const m of [...a, ...b]) bySeq.set(m.seq, m);
  return [...bySeq.values()].sort((x, y) => x.at - y.at || x.seq - y.seq);
}

/** Fold one live event into the cache: the conversation summary always; the message only into a
 * page that is already loaded AND complete (an unopened card loads its page on demand; a page with
 * `more` gets the live message through "Load more" — merging it at the end would make the next
 * page start after it and skip everything in between). Pure. */
export function applyTranscriptEvent(s: TranscriptState, ev: TranscriptEvent): TranscriptState {
  if (!ev?.conv?.convId || !ev.message) return s;
  const id = ev.conv.convId;
  const prev = s.convs[id];
  // Never let a stale (older) summary overwrite a newer one.
  const conv = prev && prev.updatedAt > ev.conv.updatedAt ? { ...prev, messageCount: Math.max(prev.messageCount, ev.conv.messageCount) } : ev.conv;
  let pages = s.pages;
  const page = pages[id];
  if (page?.loaded && !page.more) pages = { ...pages, [id]: { ...page, messages: mergeHeads(page.messages, [ev.message]) } };
  const parent = conv.parentConvId;
  const pp = parent ? pages[parent] : undefined;
  if (parent && pp?.loaded && !pp.children.includes(id)) pages = { ...pages, [parent]: { ...pp, children: [...pp.children, id] } };
  return { ...s, convs: { ...s.convs, [id]: conv }, pages };
}

/** Fold a loaded page (first page, or `append` for "load more"). Pure. */
export function applyPage(s: TranscriptState, page: TranscriptPage, append: boolean): TranscriptState {
  const id = page.conv.convId;
  const prev = s.pages[id];
  const convs = { ...s.convs, [id]: page.conv };
  for (const c of page.children) convs[c.convId] = c;
  const messages = append && prev ? mergeHeads(prev.messages, page.messages) : mergeHeads([], page.messages);
  const children = [...new Set([...(append && prev ? prev.children : []), ...page.children.map((c) => c.convId)])];
  return { ...s, convs, pages: { ...s.pages, [id]: { messages, children, more: page.more, loaded: true, loading: false } } };
}

/** The thread a conversation's card belongs in (unknown → Tony's main thread). Pure. */
export function cardThread(c: Pick<TranscriptConversation, "thread">): ThreadId {
  return (THREADS as readonly string[]).includes(c.thread) ? (c.thread as ThreadId) : "auto";
}

/** The chat card for a root conversation: a system turn carrying `convId`, placed where the
 * conversation started. Its text is what the phone (no transcript store) shows. Pure. */
export function cardTurn(c: TranscriptConversation): VoiceTurn {
  return { id: cardTurnId(c.convId), who: "system", text: `Agent conversation · “${c.title || "untitled"}”`, thread: cardThread(c), at: c.createdAt, convId: c.convId };
}

/** Per thread: the time of the oldest turn the cap still keeps, when the thread is full (a turn
 * placed at or before it is evicted at once). The cap is this device's (the phone keeps fewer). Pure. */
export function capCutoffs(turns: readonly Partial<Pick<VoiceTurn, "thread" | "at">>[], perThread = threadCap()): Partial<Record<ThreadId, number>> {
  const by = new Map<ThreadId, number[]>();
  for (const t of turns) if (t.thread && typeof t.at === "number") by.set(t.thread, [...(by.get(t.thread) ?? []), t.at]);
  const out: Partial<Record<ThreadId, number>> = {};
  for (const [th, ats] of by) if (ats.length >= perThread) out[th] = [...ats].sort((a, b) => b - a)[perThread - 1];
  return out;
}

/** The card turns to add: root conversations without a card yet, skipping ones whose last
 * activity predates a Clear of their thread (a cleared thread stays clear across restarts). A card
 * normally sits where its conversation started; when that spot is already past the thread's cap
 * (a long build while Nic kept talking — the card was evicted), it is placed at the conversation's
 * latest activity instead, so a live build's card comes back and stays. Pure. */
export function cardsToAdd(
  convs: readonly TranscriptConversation[],
  turns: readonly (Pick<VoiceTurn, "convId"> & Partial<Pick<VoiceTurn, "thread" | "at">>)[],
  clearedAt: Partial<Record<ThreadId, number>> = {},
): VoiceTurn[] {
  const have = new Set(turns.map((t) => t.convId).filter(Boolean));
  const cutoff = capCutoffs(turns);
  const out: VoiceTurn[] = [];
  for (const c of convs) {
    if (!c?.convId || c.parentConvId || have.has(c.convId)) continue;
    const th = cardThread(c);
    if (c.updatedAt <= (clearedAt[th] ?? 0)) continue;
    have.add(c.convId);
    const card = cardTurn(c);
    const cut = cutoff[th];
    out.push(cut !== undefined && card.at <= cut && c.updatedAt > card.at ? { ...card, at: c.updatedAt } : card);
  }
  return out;
}

/** Card turns of conversations that turned out to be nested (a hub's worker task is created —
 * and announced — a moment before it is bound to its build). Pure. */
export function nestedCardIds(turns: readonly Pick<VoiceTurn, "id" | "convId">[], convs: Record<string, Pick<TranscriptConversation, "parentConvId">>): string[] {
  return turns.filter((t) => t.convId && convs[t.convId]?.parentConvId).map((t) => t.id);
}

/** Make the chat match the cache: add missing root cards, drop cards of nested conversations. */
export function syncCards(convs: readonly TranscriptConversation[]) {
  const v = useVoice.getState();
  const add = cardsToAdd(convs, v.turns, v.clearedAt);
  if (add.length) v.mergeRemote(add);
  const drop = new Set(nestedCardIds(useVoice.getState().turns, useTranscripts.getState().convs));
  if (drop.size) useVoice.setState((s) => ({ turns: s.turns.filter((t) => !drop.has(t.id)) }));
}

// ── Memory caps (UI redesign Phase 1, item 5): an LRU of opened pages and message bodies, and a
// bounded set of conversation summaries, so a long session doesn't grow the webview's heap. ──

export const PAGE_CAP = 10;
export const BODY_CAP = 100;
export const CONV_CAP = 50;

/** `key` moved to the most-recent end of `order`; whatever falls past `cap` is evicted. Pure. */
export function lruTouch<K>(order: readonly K[], key: K, cap: number): { order: K[]; evicted: K[] } {
  const next = [...order.filter((k) => k !== key), key];
  const cut = Math.max(0, next.length - cap);
  return { order: next.slice(cut), evicted: next.slice(0, cut) };
}

/**
 * The cache within its caps. Pages and bodies keep only the keys `pageOrder` / `bodyOrder` still
 * hold (the LRU). Conversations: those an open page shows (the page itself and its nested ones)
 * always stay; of the rest, the most recently updated up to `CONV_CAP`. Pure.
 */
export function capTranscripts(
  s: TranscriptState,
  pageOrder: readonly string[],
  bodyOrder: readonly number[],
  caps = { pages: PAGE_CAP, bodies: BODY_CAP, convs: CONV_CAP },
  convOrder: readonly string[] = [],
): TranscriptState {
  const pages = capByOrder(s.pages, pageOrder, caps.pages, String);
  const bodies = capByOrder(s.bodies, bodyOrder, caps.bodies, Number);
  let convs = s.convs;
  const ids = Object.keys(convs);
  if (ids.length > caps.convs) {
    const pinned = new Set<string>();
    for (const [id, p] of Object.entries(pages)) {
      pinned.add(id);
      p.children.forEach((c) => pinned.add(c));
    }
    // A card that asked for its conversation (ensureConv) ranks above age, so a visible card
    // isn't evicted and fetched again on every event.
    const wanted = new Map(convOrder.map((id, i) => [id, i + 1]));
    const rest = ids.filter((id) => !pinned.has(id)).sort((a, b) => (wanted.get(b) ?? 0) - (wanted.get(a) ?? 0) || convs[b].updatedAt - convs[a].updatedAt);
    const keep = new Set([...ids.filter((id) => pinned.has(id)), ...rest.slice(0, Math.max(0, caps.convs - pinned.size))]);
    convs = Object.fromEntries(ids.filter((id) => keep.has(id)).map((id) => [id, s.convs[id]]));
  }
  if (pages === s.pages && bodies === s.bodies && convs === s.convs) return s;
  return { ...s, pages, bodies, convs };
}

/** `rec` with at most `cap` keys: the ones `order` used most recently win; keys the order never
 * saw count as the oldest. Unchanged (same object) when within the cap. Pure. */
function capByOrder<K extends string | number, V>(rec: Record<K, V>, order: readonly K[], cap: number, key: (k: string) => K): Record<K, V> {
  const have = Object.keys(rec).map(key);
  if (have.length <= cap) return rec;
  const known = new Set(order);
  const ranked = [...have.filter((k) => !known.has(k)), ...order.filter((k) => have.includes(k))];
  const keep = new Set(ranked.slice(-cap));
  return Object.fromEntries(Object.entries(rec).filter(([k]) => keep.has(key(k)))) as Record<K, V>;
}

let pageOrder: string[] = [];
let bodyOrder: number[] = [];
let convOrder: string[] = [];

function touchPage(convId: string) {
  pageOrder = lruTouch(pageOrder, convId, PAGE_CAP).order;
}

function touchBody(seq: number) {
  bodyOrder = lruTouch(bodyOrder, seq, BODY_CAP).order;
}

function touchConv(convId: string) {
  convOrder = lruTouch(convOrder, convId, CONV_CAP).order;
}

/** Apply a change, then trim the cache to its caps. */
function setCapped(fn: (s: TranscriptState) => TranscriptState) {
  useTranscripts.setState((s) => capTranscripts(fn(s), pageOrder, bodyOrder, undefined, convOrder));
}

/** Test hook: forget the LRU order. */
export function _resetTranscriptLru() {
  pageOrder = [];
  bodyOrder = [];
  convOrder = [];
}

function onEvent(ev: TranscriptEvent) {
  setCapped((s) => applyTranscriptEvent(s, ev));
  const c = useTranscripts.getState().convs[ev?.conv?.convId];
  if (c) syncCards([c]);
}

const missing = new Set<string>();
const MISSING_CAP = 200;
const fetching = new Set<string>();

/** A card whose conversation isn't cached (older than the newest roots `hydrateTranscripts`
 * loads): fetch just that conversation's summary, once (a pruned one stays a plain line). */
export async function ensureConv(convId: string): Promise<void> {
  if (!isDesktopApp() || !convId || useTranscripts.getState().convs[convId] || missing.has(convId) || fetching.has(convId)) return;
  fetching.add(convId);
  touchConv(convId);
  try {
    const page = await xcmd("transcript_get", { conv_id: convId, limit: 1 });
    setCapped((s) => (s.convs[convId] ? s : { ...s, convs: { ...s.convs, [convId]: page.conv } }));
  } catch {
    missing.add(convId);
    if (missing.size > MISSING_CAP) missing.delete(missing.values().next().value as string);
  } finally {
    fetching.delete(convId);
  }
}

/** Load (or reload) a conversation's first page. */
export async function loadPage(convId: string): Promise<void> {
  if (!isDesktopApp()) return;
  touchPage(convId);
  setCapped((s) => ({ ...s, pages: { ...s.pages, [convId]: { ...(s.pages[convId] ?? { messages: [], children: [], more: false, loaded: false }), loading: true, error: undefined } } }));
  try {
    const page = await xcmd("transcript_get", { conv_id: convId });
    setCapped((s) => applyPage(s, page, false));
  } catch (e) {
    useTranscripts.setState((s) => ({ pages: { ...s.pages, [convId]: { ...(s.pages[convId] ?? { messages: [], children: [], more: false, loaded: false }), loading: false, error: String(e) } } }));
  }
}

/** The next page after the last loaded message. */
export async function loadMore(convId: string): Promise<void> {
  const p = useTranscripts.getState().pages[convId];
  const last = p?.messages[p.messages.length - 1];
  if (!isDesktopApp() || !p?.loaded || !last) return;
  touchPage(convId);
  try {
    const page = await xcmd("transcript_get", { conv_id: convId, after_seq: last.seq });
    setCapped((s) => applyPage(s, page, true));
  } catch {
    /* the button stays; a retry is one click */
  }
}

/** One message's full body (cached). */
export async function loadBody(seq: number): Promise<string | null> {
  const have = useTranscripts.getState().bodies[seq];
  if (have !== undefined) {
    touchBody(seq);
    return have;
  }
  if (!isDesktopApp()) return null;
  try {
    const m = await xcmd("transcript_message", { seq });
    touchBody(seq);
    setCapped((s) => ({ ...s, bodies: { ...s.bodies, [seq]: m.body } }));
    return m.body;
  } catch {
    return null;
  }
}

/** Rebuild from Rust's persisted rows (startup, a webview reload). */
export async function hydrateTranscripts(): Promise<void> {
  const list = await xcmd("transcript_conversations", { limit: 50, roots_only: true });
  setCapped((s) => {
    const convs = { ...s.convs };
    for (const c of list) if (!convs[c.convId] || convs[c.convId].updatedAt < c.updatedAt) convs[c.convId] = c;
    return { ...s, convs };
  });
  syncCards(list);
}

let started = false;
/** Desktop: listen first, then rebuild from the store (an event that lands meanwhile is merged,
 * not lost). Phone (the Android app and the browser): nothing; there is no transcripts.db there,
 * and its mirrored card turns render as plain lines. */
export function startTranscriptFeed() {
  if (started || !isDesktopApp()) return;
  started = true;
  void onExtEvent<TranscriptEvent>("agent-transcript", onEvent).then(() => hydrateTranscripts().catch(() => undefined));
}
