import { engineApi } from "@/features/engine/engine-api";
import { gateway } from "@/lib/gateway";
import { isTauri } from "@/lib/platform";
import type { VisionLookRequest, VisionLookResult, VisionStatus } from "./vision";

/** Two image requests on Tony's engine (describe, then the staged step). */
const LOOK_MS = 120_000;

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

/** The Vision switch is engine.json `vision` (Tony's engine adds his projector on its next load). */
export const setVision = (on: boolean) => engineApi<{ vision: boolean }>("/api/engine/settings", { method: "PUT", body: JSON.stringify({ vision: on }) });

/** Reload Tony's model so the switch applies (~11 s without Tony). */
export const reloadTony = (modelPath: string) =>
  engineApi<unknown>("/api/engine/unload", { method: "POST" }).then(() =>
    engineApi<unknown>("/api/engine/load", { method: "POST", body: JSON.stringify({ path: modelPath }), timeoutMs: 300_000 }),
  );
