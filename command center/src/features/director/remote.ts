/**
 * The phone's Director Suite runs on the desktop.
 *
 * The Android app is Tauri too, but its Rust side runs on the phone: there is no G:\ai-hub\media
 * there and no local model. Calling `media_project_create` on the phone failed with "create
 * G:\ai-hub\media\projects\…: Read-only file system", so Start on a preset never left the first
 * screen. On the phone every Director JSON command now goes to the desktop through the gateway's
 * inbox (kind `director`, `{cmd, args}`; pipeline.rs InboxAction::Director → director_remote.rs)
 * and comes back as `{value}`. Staging a file uploads it to the gateway first (the adapter), then
 * `media_ingest_upload` names that upload by id. Only the allowlist below goes (os_api.py and director_remote.rs keep
 * the same list; a Python test compares them). Rendering, Approve final, path ingest and the rest
 * stay on the PC and throw `DESKTOP_ONLY_MESSAGE` here, before anything is sent.
 */
import { isAndroidApp } from "@/lib/platform";
import { GatewayError } from "@/lib/gateway";

export const PHONE_DIRECTOR_CMDS = [
  "media_projects",
  "media_project_create",
  "media_project_get",
  "media_project_update",
  "media_manifest_save",
  "media_chat_log",
  "director_turn",
  "media_review_get",
  "media_review_write",
  "media_deliverables_get",
  "media_transcript_lines",
  "media_plan_check",
  "media_intake_status",
  "media_sides_list",
  "media_style_get",
  "media_readiness",
  "media_render_plan",
  "media_note_add",
  "media_note_resolve",
  "media_asset_update",
  "director_brief_turn",
  "media_ingest_upload",
  "media_thumb_data",
] as const;
export type PhoneDirectorCmd = (typeof PHONE_DIRECTOR_CMDS)[number];

export const DESKTOP_ONLY_MESSAGE = "That Director step needs the desktop app on the PC.";
export const NO_DESKTOP_MESSAGE = "The Director runs on the PC, and the desktop app there isn't answering. Open Gabagoul on the PC, then try again.";
export const UNREACHABLE_MESSAGE = "Couldn't reach the PC. Check the connection, then try again.";
export const UNSURE_MESSAGE = "Couldn't confirm the PC got that. Check the Director on the PC before trying again.";
export const SLOW_MESSAGE = "The PC took too long to answer. Try again in a moment.";
export const TOO_BIG_MESSAGE = "That's too big to send to the PC from the phone. Do this one on the PC.";
export const GATEWAY_TOO_OLD_MESSAGE = "The gateway on the PC needs a restart before the phone can use the Director.";
export const HARD_LOCKED_MESSAGE = "The PC is locked by the remote failsafe, so nothing was done. Release it on the PC first.";
export const STILL_WORKING_MESSAGE = "The PC is still working on that. Check the Director again in a moment before trying again.";

/** A desktop refusal as the phone shows it (pure): the failsafe in plain words. Every other
 * refusal keeps its text, codes included: the store reads them (STALE_REVISION reloads the
 * timeline; director-store isStaleError). */
export function plainDesktopError(msg: string): string {
  return /^\s*HARD_LOCKED/.test(msg) ? HARD_LOCKED_MESSAGE : msg;
}

/** How long the phone waits for one call: a Director turn runs up to 120 s on the PC. */
export const REMOTE_CAP_MS = 30_000;
export const REMOTE_TURN_CAP_MS = 180_000;
/** Staging a phone upload: ffprobe and the thumbnail of a multi-GB clip can take a while on the PC. */
export const REMOTE_STAGE_CAP_MS = 120_000;

/** How long the phone waits for one Director command on the PC. Pure. */
export function remoteCapMs(cmd: string): number {
  if (cmd === "director_turn" || cmd === "director_brief_turn") return REMOTE_TURN_CAP_MS;
  if (cmd === "media_ingest_upload") return REMOTE_STAGE_CAP_MS;
  return REMOTE_CAP_MS;
}

/** The phone's Director calls go to the desktop (the PC app and the PWA never use this). */
export const directorViaDesktop = (): boolean => isAndroidApp();

export const isPhoneDirectorCmd = (cmd: string): cmd is PhoneDirectorCmd => (PHONE_DIRECTOR_CMDS as readonly string[]).includes(cmd);

/** Run one Director command on the desktop and return its result. Throws a plain sentence. */
export async function viaDesktop<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isPhoneDirectorCmd(cmd)) throw new Error(DESKTOP_ONLY_MESSAGE);
  const { awaitDesktopItem, cancelDesktopItem, postInboxItem, postMayHaveQueued } = await import("@/features/dispatcher/dispatch");
  let posted: Awaited<ReturnType<typeof postInboxItem>>;
  try {
    posted = await postInboxItem("director", { cmd, args: args ?? {} });
  } catch (e) {
    if (e instanceof GatewayError) {
      // Not paired / locked: nothing was sent, and the gateway's own sentence says what to do.
      if (e.kind === "unpaired" || e.status === 423) throw new Error(e.message);
      // 400: the gateway refused the command (or is too old to know the `director` kind).
      if (e.status === 400) throw new Error(DESKTOP_ONLY_MESSAGE);
      if (e.status === 404) throw new Error(GATEWAY_TOO_OLD_MESSAGE);
      if (e.status === 413) throw new Error(TOO_BIG_MESSAGE);
    }
    // No answer / a 5xx: the call may have landed on the desktop.
    if (postMayHaveQueued(e)) throw new Error(UNSURE_MESSAGE);
    throw new Error(UNREACHABLE_MESSAGE);
  }
  let w: Awaited<ReturnType<typeof awaitDesktopItem>>;
  try {
    w = await awaitDesktopItem(posted.id, "director", { capMs: remoteCapMs(cmd), cancelUnclaimed: true, posted });
  } catch (e) {
    throw new Error(plainDesktopError(e instanceof Error ? e.message : String(e)));
  }
  if (w.state === "done") return (w.result as { value?: unknown }).value as T;
  if (w.state === "unclaimed") throw new Error(NO_DESKTOP_MESSAGE);
  if (w.state === "uncancelled") throw new Error(UNSURE_MESSAGE);
  // Out of time. One the PC has started may still land; one it hasn't is taken back, so a Retry
  // never runs it twice (a second project, a second save over the first).
  if (w.claimed) throw new Error(STILL_WORKING_MESSAGE);
  const c = await cancelDesktopItem(posted.id).catch(() => "failed" as const);
  if (c === "cancelled") throw new Error(SLOW_MESSAGE);
  throw new Error(c === "taken" ? STILL_WORKING_MESSAGE : UNSURE_MESSAGE);
}
