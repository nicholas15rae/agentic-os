/**
 * Tony Vision from the lock screen: the flow, ready for Section 33 (the vision model and its
 * "look" tool aren't built yet, so `VISION_READY` is false and the quick screen says "coming soon").
 *
 *   photo → Tony says what it looks like → he offers the obvious next step → that step is STAGED
 *   (shown, nothing saved) → Nic says yes (saved / sent) or no (thrown away with the photo).
 *
 * Saving is never part of describing: `stage` only builds a card, `confirm` returns what to run,
 * and the caller runs it only then. Private next steps (Finance) still need the fingerprint when
 * the phone is locked. Pure apart from nothing; tests in vision-flow.test.ts.
 */
export const VISION_READY = false;

export type SeenKind = "receipt" | "document" | "sign" | "menu" | "job-site" | "object" | "other";

export interface NextStep {
  id: "finance-receipt" | "finance-document" | "translate" | "estimate" | "none";
  /** What Tony offers: "Want me to log this receipt in Finance?" */
  offer: string;
  /** The button on the staged card. */
  label: string;
  /** Needs the fingerprint first when the phone is locked. */
  private: boolean;
}

const STEPS: Record<SeenKind, NextStep> = {
  receipt: { id: "finance-receipt", offer: "Want me to log this receipt in Finance?", label: "Log in Finance", private: true },
  document: { id: "finance-document", offer: "Want me to file this document in Finance?", label: "File in Finance", private: true },
  sign: { id: "translate", offer: "Want me to translate it?", label: "Translate", private: false },
  menu: { id: "translate", offer: "Want me to translate the menu?", label: "Translate", private: false },
  "job-site": { id: "estimate", offer: "Want a rough estimate from this?", label: "Rough estimate", private: false },
  object: { id: "estimate", offer: "Want a rough estimate?", label: "Rough estimate", private: false },
  other: { id: "none", offer: "", label: "", private: false },
};

/** The obvious next step for what Tony saw. Pure. */
export const nextStepFor = (kind: SeenKind): NextStep => STEPS[kind] ?? STEPS.other;

export type VisionState =
  | { phase: "idle" }
  | { phase: "looking"; photoId: string }
  | { phase: "staged"; photoId: string; description: string; step: NextStep }
  | { phase: "done"; run: NextStep["id"]; photoId: string }
  | { phase: "discarded" };

export type VisionEvent =
  | { type: "photo"; photoId: string }
  | { type: "seen"; description: string; kind: SeenKind }
  | { type: "yes" }
  | { type: "no" };

/** One step of the flow. Nothing is saved until "yes" on a staged card. Pure. */
export function visionStep(s: VisionState, e: VisionEvent): VisionState {
  switch (e.type) {
    case "photo":
      return { phase: "looking", photoId: e.photoId };
    case "seen":
      return s.phase === "looking" ? { phase: "staged", photoId: s.photoId, description: e.description, step: nextStepFor(e.kind) } : s;
    case "yes":
      return s.phase === "staged" && s.step.id !== "none" ? { phase: "done", run: s.step.id, photoId: s.photoId } : s;
    case "no":
      return s.phase === "looking" || s.phase === "staged" ? { phase: "discarded" } : s;
  }
}

/** What Tony says once he's looked: the description, then the offer. Pure. */
export function visionLine(s: VisionState): string {
  if (s.phase !== "staged") return "";
  return [s.description.trim(), s.step.offer].filter(Boolean).join(" ");
}
