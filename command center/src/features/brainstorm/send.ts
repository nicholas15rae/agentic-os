import { collections } from "@/lib/cc-api";
import { native, type Idea, type PlayCard } from "@/lib/platform";
import { isDesktopApp } from "@/stores/settings";
import { confirmThen } from "@/features/bridge/gate";
import { learnedOf } from "@/features/modes/learning";
import type { BrainstormNote } from "./capture";
import type { Destination, WrapUp } from "./session-types";
import type { SendPlan, WrapChange } from "./helper-types";
import { DESTINATION_INFO, cardLabel, destinationReady, planSend } from "./destinations";
import { applyCancel, markFailed, markSending, markSent, setDestination } from "./wrapup";

/**
 * Wrap-up Send / Skip / destination pick (Section 9.2), ONE item at a time. Every Send shows the
 * standard confirmation card ("Brainstorm wrap-up · Play Place"); nothing is written before the
 * yes. A card that closes without a yes (no, timeout, superseded, "later") leaves the item
 * pending: only the Skip button marks it skipped. There is no send-all or approve-all.
 */

export type SendOutcome = { status: "sent"; refId: string } | { status: "pending" } | { status: "failed"; error: string } | { status: "refused"; error: string };

/** Read the latest note, apply one single-item change to its wrap-up, save. */
async function changeWrap(noteId: string, f: (w: WrapUp) => WrapChange): Promise<WrapUp> {
  await collections.sync("notes");
  const note = collections.snapshot<BrainstormNote>("notes").find((n) => n.id === noteId);
  if (!note?.wrapup) throw new Error("That note has no wrap-up any more");
  const r = f(note.wrapup);
  if (!r.ok) throw new Error(r.error === "bad_status" ? "That item already changed" : r.error === "bad_dest" ? "That place can't take this item" : "That item isn't on the note");
  await collections.update<BrainstormNote>("notes", noteId, { wrapup: r.wrapup });
  return r.wrapup;
}

/** The one write a confirmed Send performs. Returns the new record's id. */
export async function performSend(plan: SendPlan): Promise<string> {
  if (plan.dest === "memory") {
    const saved = learnedOf(await native<unknown>("brainstorm_memory_commit", { noteId: plan.ref.noteId, itemId: plan.ref.itemId }));
    return saved[0]?.id ?? "memory";
  }
  if (plan.dest === "director") throw new Error("The Director idea board isn't built yet");
  const savedAt = Date.now();
  const tags = ["brainstorm", plan.kind.replace("_", "-")];
  if (plan.dest === "play_place") {
    const card = await collections.create<PlayCard>("playplace", { title: plan.title, idea: plan.text, brief: plan.text, summary: plan.quote, status: "parked", tags, html: "", savedAt });
    return card.id;
  }
  const idea = await collections.create<Idea>("ideas", {
    title: plan.title,
    idea: plan.text,
    summary: plan.quote,
    tasks: plan.kind === "next_step" ? [{ id: crypto.randomUUID(), text: plan.text, done: false }] : [],
    spec: {},
    status: "parked",
    tags,
    savedAt,
  });
  return idea.id;
}

/** Tap Send on one item: its own confirmation card, then its one write. */
export async function sendItem(noteId: string, itemId: string, via: "tap" | "voice" = "tap"): Promise<SendOutcome> {
  await collections.sync("notes");
  const note = collections.snapshot<BrainstormNote>("notes").find((n) => n.id === noteId);
  const item = note?.wrapup?.items.find((i) => i.id === itemId);
  if (!note || !item) return { status: "refused", error: "That item isn't on the note any more" };
  const planned = planSend(noteId, item);
  if (!planned.ok) return { status: "refused", error: planned.error === "no_dest" ? "Pick where it goes first" : planned.error === "not_allowed" ? "Only your own words can go to memory" : "That item was already handled" };
  const ready = destinationReady(planned.plan.dest, { desktop: isDesktopApp() });
  if (!ready.ok) return { status: "refused", error: ready.why };
  const plan = planned.plan;
  const where = DESTINATION_INFO[plan.dest].label;
  const words = plan.dest === "memory" ? item.quote : plan.text;
  const result = await confirmThen(
    {
      action: `brainstorm.wrapup.${plan.dest}`,
      summary: `${cardLabel(plan.dest)}: “${words.slice(0, 120)}${words.length > 120 ? "…" : ""}”`,
      readBack: `Send this to ${where}?`,
      detail: { destination: where, kind: item.kind, text: words },
    },
    async (): Promise<SendOutcome> => {
      await changeWrap(noteId, (w) => markSending(w, itemId));
      try {
        const refId = await performSend(plan);
        await changeWrap(noteId, (w) => markSent(w, itemId, { dest: plan.dest, refId, at: Date.now(), via }));
        return { status: "sent", refId };
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        await changeWrap(noteId, (w) => markFailed(w, itemId, error)).catch(() => undefined);
        return { status: "failed", error };
      }
    },
    (r) => (r.status === "sent" ? `Sent to ${where}.` : r.status === "failed" ? `Couldn't send to ${where}: ${r.error}` : ""),
  ).catch((e: unknown) => ({ status: "failed" as const, error: e instanceof Error ? e.message : String(e) }));
  // No yes (no, timeout, superseded, later): the item stays pending.
  return result ?? { status: "pending" };
}

/** The Skip button: Nic's explicit no for this one item. */
export function skipItem(noteId: string, itemId: string): Promise<WrapUp> {
  return changeWrap(noteId, (w) => applyCancel(w, itemId, "declined"));
}

/** Pick a destination by tap (the only way to change one). */
export function chooseDestination(noteId: string, itemId: string, dest: Destination): Promise<WrapUp> {
  return changeWrap(noteId, (w) => setDestination(w, itemId, dest));
}
