/**
 * The Director's media readiness in plain words (pure). The PC answers `media_readiness`; the
 * phone gets the same answer from the PC, so both show the same text.
 *
 * What the Director needs: the render tool (media-forge, for transcripts and renders) and ffmpeg.
 * Shotcut is optional: nothing in the Director calls it, so a Shotcut problem is a calm note at most.
 */
import type { DirectorCommands, McpReady, McpReadyStatus } from "./contract";

export type Readiness = DirectorCommands["media_readiness"]["result"];
export type PillTone = "green" | "amber" | "red" | "violet" | "unknown";
export type Pill = { tone: PillTone; label: string; detail: string | null };

/** The server's status; a PC on an older build sends no `status`, so derive it. */
export function mediaStatus(s: McpReady): McpReadyStatus {
  if (!s.enabled) return "off";
  if (s.status) return s.status;
  if (s.error) return "error";
  return s.healthy ? "ok" : "unknown";
}

const SETTINGS = "Check Settings → Integrations.";
const details = (e: string | null) => (e ? ` Details: ${e}` : "");
/** The PC's plain reason a server wasn't started (tool use set to Deny, or the kill switch). */
const blockedWhy = (s: McpReady) => s.error?.trim() || "Tool use is paused on the PC, so the media tools aren't started.";

/** Readiness → pill tone, short label and a plain explanation (the tooltip, and a line under the bar). */
export function readinessPill(r: Readiness | null, err: string | null): Pill {
  if (err) return { tone: "red", label: "Can't check media tools", detail: `Couldn't ask the PC about its media tools. Making things may not work until it answers.${details(err)}` };
  if (!r) return { tone: "unknown", label: "Checking media tools…", detail: null };
  const forge = mediaStatus(r.mediaForge);
  if (forge === "error") return { tone: "red", label: "Render tool didn't start", detail: `The render tool on the PC didn't start, so transcripts and renders are off. ${SETTINGS}${details(r.mediaForge.error)}` };
  if (!r.ffmpegFound) return { tone: "red", label: "ffmpeg not found", detail: "ffmpeg isn't installed on the PC, so clips can't be checked or rendered. Install ffmpeg and add it to PATH." };
  if (forge === "off") return { tone: "amber", label: "Render tool off", detail: `The render tool is turned off, so transcripts and renders are off. Turn on Media Forge in Settings → Integrations.` };
  if (forge === "blocked") return { tone: "amber", label: "Media tools paused", detail: `${blockedWhy(r.mediaForge)} Transcripts and renders are off until that's turned back on.` };
  if (forge !== "ok") return { tone: "unknown", label: "Starting media tools…", detail: "The media tools on the PC are starting. This takes a few seconds." };
  if (r.mediaForge.tools === 0) return { tone: "amber", label: "Render tool not ready", detail: `The render tool started but offered nothing to use. ${SETTINGS}` };
  const shot = mediaStatus(r.shotcut);
  if (shot === "error") return { tone: "amber", label: "Ready · Shotcut not running", detail: `Shotcut isn't running. Nothing in the Director needs it.${details(r.shotcut.error)}` };
  const shotNote = shot === "ok" ? ` Shotcut is running too (${r.shotcut.tools}).` : shot === "off" || shot === "blocked" ? " Shotcut is off; nothing in the Director needs it." : " Shotcut is starting; nothing in the Director needs it.";
  return { tone: "green", label: "Media tools ready", detail: `The render tool is ready (${r.mediaForge.tools} tools) and ffmpeg was found.${shotNote}` };
}

/** Why Approve & Render is off, in plain words; null when it can run. */
export function renderOffReason(r: Readiness | null): string | null {
  if (!r) return "Checking the media tools on the PC…";
  const forge = mediaStatus(r.mediaForge);
  if (forge === "error") return `Rendering is off because the render tool on the PC didn't start. ${SETTINGS}`;
  if (!r.ffmpegFound) return "Rendering is off because ffmpeg isn't installed on the PC.";
  if (forge === "off") return "Rendering is off because the render tool is turned off. Turn it on in Settings → Integrations.";
  if (forge === "blocked") return `Rendering is off. ${blockedWhy(r.mediaForge)}`;
  if (forge !== "ok") return "Rendering turns on in a few seconds, once the render tool on the PC has started.";
  if (r.mediaForge.tools === 0) return `Rendering is off because the render tool offered nothing to use. ${SETTINGS}`;
  return null;
}
