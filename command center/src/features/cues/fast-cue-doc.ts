import type { CueWidget } from "./types";
import type { FastCueSpec, ValidateCtx } from "@/features/voice/fast-path";

/** A fast cue stored as a cue document the widget runtime never fires (no phrases / time / startup). */
export function fastCueDoc(spec: FastCueSpec): Partial<CueWidget> {
  return {
    name: `${spec.learned ? "Learned cue" : "Fast cue"}: ${spec.phrase}`,
    enabled: true,
    phrases: [],
    time: "",
    days: [],
    startup: false,
    intro: { mode: "static", text: "" },
    soundbite: null,
    theme: null,
    action: { kind: "none", value: "" },
    fast: spec,
  };
}

/** The `validateFastCue` context from the cue documents, Tony's names and the routing table. Pure. */
export function fastCueCtx(
  cues: readonly (CueWidget & { id: string })[],
  names: readonly string[],
  agents: Readonly<Record<string, { names?: readonly string[] }>>,
  selfId?: string,
): ValidateCtx {
  return {
    existing: cues.filter((c) => c.fast && !(c as { _deleted?: boolean })._deleted).map((c) => ({ id: c.id, ...(c.fast as FastCueSpec) })),
    selfId,
    names,
    routingNames: Object.entries(agents).flatMap(([agent, t]) => (t.names ?? []).map((name) => ({ name, agent: agent.charAt(0).toUpperCase() + agent.slice(1) }))),
    cuePhrases: cues.filter((c) => !c.fast && c.enabled).flatMap((c) => c.phrases),
  };
}
