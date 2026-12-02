/**
 * "Talk it through": brief → the Director's structured plan → project and shot list.
 *
 * The Director gets a typed plan, never prose: which quick-start template and preset, the outputs
 * and aspect, the creative brief, captions on or off, and the shot list as `populate_shot_list`
 * slots. Everything here is deterministic (pure, but for `sendBriefToDirector`), so the Director's
 * local model never has to guess what Nic meant: the shot list is filled from Nic's own edited rows
 * through the same code path a Director `populate_shot_list` uses (adapter storage.fillShotList).
 * Phone tips per shot come from the framing and aspect, so no model call is needed for them.
 */
import type { Aspect, CreativeBrief, Framing, TimelineManifest } from "./contract";
import { FORMAT_DEFAULTS, FORMAT_LABEL, type BriefFormat, type BriefPlan, type BriefShot } from "./brief-contract";
import { PLATFORM_PRESETS, setCaptions, setOutput, setOutputs, type QuickStart } from "./manifest";
import { presetById, type LauncherPresetId } from "./presets";
import type { DirectorAdapter, ShotListSlot } from "./adapter";

/** The Director's plan for one brief: a typed object, filled into the project as is. */
export interface DirectorPlan {
  title: string;
  /** The launcher preset this brief matches (null: none, e.g. an Instagram feed post). */
  preset: LauncherPresetId | null;
  quick: QuickStart;
  outputs: BriefFormat[];
  aspect: Aspect;
  captions: boolean;
  brief: CreativeBrief;
  slots: ShotListSlot[];
}

const PRESET_FOR: Record<BriefFormat, LauncherPresetId | null> = {
  tiktok: "tiktok",
  reels: "ig_reel",
  shorts: "yt_short",
  youtube: "yt_long",
  self_tape: "self_tape",
  ig_feed: null,
};

/** Shots for a brief that names none (pure): a self-tape's slate and take, else hook / body / end. */
export function defaultShots(format: BriefFormat, lengthSec: number): BriefShot[] {
  if (format === "self_tape")
    return [
      { label: "Slate", framing: "mcu", action: "Name, height, location and the role, straight to the lens.", targetSec: 8 },
      { label: "The take", framing: "mcu", action: "The scene, played to your reader just off the lens.", targetSec: Math.max(10, lengthSec - 8) },
    ];
  const hook = Math.min(3, lengthSec / 4);
  return [
    { label: "Hook", framing: "closeup", action: "The strongest moment first.", targetSec: Math.round(hook * 10) / 10 },
    { label: "Main", framing: "medium", action: "The idea itself.", targetSec: Math.round((lengthSec - hook * 2) * 10) / 10 },
    { label: "Ending", framing: "closeup", action: "A clear finish or call to action.", targetSec: Math.round(hook * 10) / 10 },
  ];
}

const FRAMING_TIP: Record<Framing, string> = {
  wide: "Step back so the whole scene fits",
  medium: "Frame from the waist up",
  mcu: "Frame from mid-chest up, eyes a third from the top",
  closeup: "Get close and tap to lock focus",
  insert: "Fill the frame with the detail",
  overhead: "Shoot straight down, keep the phone level",
  pov: "Hold the phone at eye level, as if you're looking",
};

/** Up to 3 phone tips for one shot (pure, from its framing, the aspect and the format). */
export function phoneTipsFor(s: Pick<BriefShot, "framing">, aspect: Aspect, format: BriefFormat): string[] {
  const tips = [aspect === "9:16" ? "Hold the phone upright" : aspect === "16:9" ? "Turn the phone sideways" : `Frame for ${aspect}`];
  if (s.framing) tips.push(FRAMING_TIP[s.framing]);
  tips.push(format === "self_tape" ? "Light your face from the front" : "Lock exposure on the subject");
  return tips;
}

/** Nic's own words in the chat, as the brief's idea (kept verbatim, per the contract). */
export function ideaFrom(nicLines: string[]): string {
  return nicLines
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 8000);
}

/** The brief → the Director's plan (pure). `nicWords`: Nic's lines in the chat, kept as the idea. */
export function briefToPlan(b: BriefPlan, nicWords: string[], now = new Date().toISOString()): DirectorPlan {
  const preset = PRESET_FOR[b.format];
  const quick: QuickStart = (preset && presetById(preset)?.quick) || "edit";
  const shots = b.shots.length ? b.shots : defaultShots(b.format, b.lengthSec);
  const slots: ShotListSlot[] = shots.map((s, i) => ({
    id: `s${i + 1}`,
    label: s.label.slice(0, 80),
    instructions: s.action.slice(0, 600),
    kind: "video",
    targetSec: s.targetSec,
    framing: s.framing,
    action: s.action.slice(0, 500),
    source: "film",
    phoneTips: phoneTipsFor(s, b.aspect, b.format),
  }));
  const title = b.title.trim() || FORMAT_LABEL[b.format];
  const idea = ideaFrom(nicWords) || title;
  const notes = b.notes.trim();
  const brief: CreativeBrief = {
    idea,
    goal: "",
    platform: b.format,
    lengthSec: b.lengthSec,
    aspect: b.aspect,
    tone: b.tone.trim(),
    references: notes ? [`Music / style: ${notes}`.slice(0, 300)] : [],
    guessed: [],
    approved: false,
    updatedBy: "nic",
    updatedAt: now,
  };
  return { title, preset, quick, outputs: [b.format], aspect: b.aspect, captions: b.captions, brief, slots };
}

/** The plan's outputs, aspect and captions on a manifest (pure). The primary output takes the
 * brief's aspect (Nic may have changed it from the format's default) and the format's loudness. */
export function applyPlanOutputs(m: TimelineManifest, plan: Pick<DirectorPlan, "outputs" | "aspect" | "captions">): TimelineManifest {
  const first = PLATFORM_PRESETS[plan.outputs[0]];
  const withOut = setOutputs(m, plan.outputs);
  const out = setOutput(withOut, { aspect: plan.aspect, loudnessLufs: first.loudnessLufs, ...(first.maxSizeMb != null ? { maxSizeMb: first.maxSizeMb } : {}) });
  const outputs = out.outputs.map((o, i) => (i === 0 ? { ...o, aspect: plan.aspect } : o));
  return setCaptions({ ...out, outputs }, { enabled: plan.captions });
}

export const SEND_FAILED_MESSAGE = "Couldn't hand the brief to the Director. Try again, or use the typed start below.";

/** Send the plan to the Director (only from Nic's "Send to Director" click): create and open the
 * project, save its outputs, brief and shot list. Every step goes through the adapter. False (with
 * nothing more done) the moment a step fails. */
export async function sendBriefToDirector(plan: DirectorPlan, a: DirectorAdapter): Promise<boolean> {
  const slug = await a.storage.createProject(plan.title, plan.quick);
  if (!slug) return false;
  if (!(await a.storage.saveManifest((m) => applyPlanOutputs(m, plan)))) return false;
  if (!(await a.storage.saveBrief(plan.brief))) return false;
  return a.storage.fillShotList(plan.slots);
}

/** A blank brief to edit by hand (pure), from the format's defaults. */
export function blankBrief(format: BriefFormat = "tiktok"): BriefPlan {
  const d = FORMAT_DEFAULTS[format];
  return { title: "", format, aspect: d.aspect, lengthSec: d.lengthSec, tone: "", shots: defaultShots(format, d.lengthSec), captions: d.captions, notes: "" };
}
