import { engineApi } from "@/features/engine/engine-api";
import { gateway } from "@/lib/gateway";
import { isTauri } from "@/lib/platform";
import type { VisionCandidate, VisionLookRequest, VisionLookResult, VisionSettings, VisionStatus } from "./vision";

/** A look can load a model (and on a 3060 swap Tony's out and back): allow a few minutes. */
const LOOK_MS = 300_000;

/**
 * One look. Desktop: `/api/engine/vision/look` through Rust (`engine_call`: the gateway, then the
 * engine sidecar), loopback only. Phone: `/api/vision/look` on the gateway with its token (no
 * screenshots there).
 */
export function visionLook(req: VisionLookRequest): Promise<VisionLookResult> {
  const body = JSON.stringify(req);
  if (isTauri()) return engineApi<VisionLookResult>("/api/engine/vision/look", { method: "POST", body, timeoutMs: LOOK_MS });
  return gateway<VisionLookResult>("/api/vision/look", { method: "POST", body, timeoutMs: LOOK_MS });
}

export const visionStatus = () => engineApi<VisionStatus>("/api/engine/vision/status");
export const visionSettings = () => engineApi<VisionSettings>("/api/engine/vision/settings");
export const saveVisionSettings = (patch: Partial<VisionSettings>) =>
  engineApi<VisionSettings>("/api/engine/vision/settings", { method: "PUT", body: JSON.stringify(patch) });
export const visionModels = () => engineApi<{ candidates: VisionCandidate[] }>("/api/engine/vision/models", { timeoutMs: 60_000 });
export const visionUnload = () => engineApi<{ unloaded: boolean }>("/api/engine/vision/unload", { method: "POST", timeoutMs: 180_000 });

/** The phone's view: is vision on at all? */
export const phoneVisionStatus = () => gateway<{ enabled: boolean; loaded: boolean; problem: string | null }>("/api/vision/status");
