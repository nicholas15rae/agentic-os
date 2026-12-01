import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The phone HUD (Unit 3, read from source: MobileHud.tsx is a browser-only component):
 * background polls pause while hidden or the gateway is down, the alarms sheet doesn't scroll the
 * page behind it and its close button is a 44 px target, and the kill-switch / compute sends are
 * exactly as before.
 */
const src = readFileSync(fileURLToPath(new URL("./MobileHud.tsx", import.meta.url)), "utf-8");

describe("MobileHud calm polling and touch fixes", () => {
  it("background polls pause while hidden or the gateway is down", () => {
    expect(src).toMatch(/export const hudPollPaused = \(\): boolean => \(typeof document !== "undefined" && document\.hidden\) \|\| isGatewayDown\(\);/);
    expect(src).toContain("setInterval(() => !hudPollPaused() && load(), 10_000)");
    expect(src).toContain("setInterval(() => !hudPollPaused() && void load(), 30_000)");
    expect(src).toContain("if (hudPollPaused()) return;");
  });

  it("the alarms sheet contains its overscroll and has a 44 px close button", () => {
    const sheet = /<div className="([^"]*max-h-\[80dvh\][^"]*)">/.exec(src);
    expect(sheet?.[1]).toContain("overscroll-contain");
    const close = /aria-label="Close alarms"[^>]*className="([^"]*)"/.exec(src);
    expect(close?.[1]).toContain("size-11");
  });

  it("the kill-switch and compute sends keep their paths (desktop patch / phone inbox; the phone's kill switch via the PC)", () => {
    expect(src).toContain("if (payload.killSwitch !== undefined || payload.computeMode)");
    expect(src).toContain('await gateway("/api/os/inbox", { method: "POST", body: JSON.stringify({ kind: "command", payload }) });');
    // Away from the PC it is engage-only: turning it off is refused on the phone, never sent.
    expect(src).toContain("onClick={() => (isDesktopApp() ? void send({ killSwitch: !kill }) : kill ? refuseKillOff() : void engageFromHud())}");
  });
});
