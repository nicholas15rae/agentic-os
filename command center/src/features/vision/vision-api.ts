import { engineApi } from "@/features/engine/engine-api";
import { gateway, GatewayError, isUnpairedError } from "@/lib/gateway";
import { isDesktopApp } from "@/stores/settings";
import type { VisionLookRequest, VisionLookResult, VisionStatus } from "./vision";

/** Two image requests on Tony's engine (describe, then the staged step). */
const LOOK_MS = 120_000;

/**
 * A failed look → a plain sentence (pure). Network failures never show a raw URL: on the phone it's
 * Mortadella over NetBird, on the desktop the gateway on this PC. Refusals (409: Vision off, not
 * an image…) keep the gateway's own reason.
 */
export function lookErrorMessage(e: unknown, desktop: boolean): string {
  const msg = e instanceof Error ? e.message : String(e);
  const status = e instanceof GatewayError ? e.status : Number(/^(\d{3})\b/.exec(msg)?.[1] ?? NaN);
  if (status === 409 || status === 400 || status === 413) return msg.replace(/^\d{3}\s*/, "").trim() || "Tony couldn't look at that.";
  // 401 = no / bad pairing token (the gateway's network lock); 403 = paired but not allowed here
  // (screenshots and the engine routes are desktop-only).
  // Pairing never expires: "pair it again" only when the desktop really unpaired this phone.
  if (status === 401) return desktop ? "The gateway refused the look." : isUnpairedError(e) ? "This phone was unpaired on the desktop: pair it again in Settings → Security." : "Mortadella didn't get this phone's token just now. Try again in a moment.";
  if (status === 403) return desktop ? "The gateway refused the look." : "That only works on the PC (screenshots are desktop-only).";
  if (/unreachable|timed out|timeout|failed to fetch|network|connect|refused|blocked|127\.0\.0\.1|localhost|http:\/\//i.test(msg) || !status)
    return desktop ? "Can't reach the gateway on this PC. Is it running?" : "Can't reach Mortadella. Check NetBird.";
  return desktop ? `Tony couldn't look (${status}).` : `Mortadella couldn't look (${status}).`;
}

/**
 * One look. Desktop app: `/api/engine/vision/look` through Rust (`engine_call`: the gateway on this
 * PC, else the engine sidecar), loopback only. Phone app, PWA, any remote device (the ThinkPad):
 * `/api/vision/look` on the PAIRED gateway over NetBird with the pairing token; the gateway hands
 * the image to Tony's engine locally. The engine and its 8081 sidecar stay bound to localhost.
 */
export async function visionLook(req: VisionLookRequest): Promise<VisionLookResult> {
  const body = JSON.stringify(req);
  const desktop = isDesktopApp();
  try {
    if (desktop) return await engineApi<VisionLookResult>("/api/engine/vision/look", { method: "POST", body, timeoutMs: LOOK_MS });
    return await gateway<VisionLookResult>("/api/vision/look", { method: "POST", body, timeoutMs: LOOK_MS });
  } catch (e) {
    throw new Error(lookErrorMessage(e, desktop));
  }
}

export const visionStatus = () => engineApi<VisionStatus>("/api/engine/vision/status");

/** The Vision switch is engine.json `vision` (Tony's engine adds his projector on its next load). */
export const setVision = (on: boolean) => engineApi<{ vision: boolean }>("/api/engine/settings", { method: "PUT", body: JSON.stringify({ vision: on }) });

/** Long side (px) photos are shrunk to before Tony looks (engine.json `vision_max_px`, default 1024). */
export const setVisionMaxPx = (px: number) =>
  engineApi<{ vision_max_px: number }>("/api/engine/settings", { method: "PUT", body: JSON.stringify({ vision_max_px: px }) });
export const visionMaxPx = () => engineApi<{ vision_max_px?: number }>("/api/engine/settings").then((s) => s.vision_max_px ?? 1024);

/** Reload Tony's model so the switch applies (~11 s without Tony). */
export const reloadTony = (modelPath: string) =>
  engineApi<unknown>("/api/engine/unload", { method: "POST" }).then(() =>
    engineApi<unknown>("/api/engine/load", { method: "POST", body: JSON.stringify({ path: modelPath }), timeoutMs: 300_000 }),
  );
