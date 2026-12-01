import { describe, expect, it } from "vitest";
import { GatewayError } from "@/lib/gateway";
import { lookErrorMessage } from "./vision-api";
import { remoteStatsLike, systemLine } from "@/features/os/context";

describe("Point and ask from the phone (11-29 bug: 127.0.0.1:8081 unreachable)", () => {
  it("never shows a raw URL when Mortadella can't be reached", () => {
    for (const e of [new Error("http://127.0.0.1:8081: unreachable"), new GatewayError("Gateway unreachable"), new GatewayError("Gateway timed out"), new TypeError("Failed to fetch")]) {
      expect(lookErrorMessage(e, false)).toBe("Can't reach Mortadella. Check NetBird.");
      expect(lookErrorMessage(e, true)).toBe("Can't reach the gateway on this PC. Is it running?");
    }
  });

  it("keeps the gateway's reason for a refusal, and says what to do about auth", () => {
    expect(lookErrorMessage(new Error("409 Vision is off (Settings → Engine / Models → Vision)"), true)).toBe("Vision is off (Settings → Engine / Models → Vision)");
    expect(lookErrorMessage(new GatewayError("Vision is off", 409), false)).toBe("Vision is off");
    // Pairing never expires: "pair it again" only for the desktop's explicit unpair.
    const revoked = Object.assign(new GatewayError("401 Unauthorized", 401), { code: "TOKEN_REVOKED" });
    expect(lookErrorMessage(revoked, false)).toMatch(/pair it again/);
    for (const code of [undefined, "TOKEN_MISSING", "TOKEN_UNKNOWN"]) {
      const e = Object.assign(new GatewayError("401 Unauthorized", 401), { code });
      expect(lookErrorMessage(e, false)).not.toMatch(/pair/i);
    }
    // A paired phone asking for a desktop-only look (a screenshot) is not a pairing problem.
    expect(lookErrorMessage(new GatewayError("403 Forbidden", 403), false)).toBe("That only works on the PC (screenshots are desktop-only).");
    expect(lookErrorMessage(new GatewayError("500 Internal", 500), false)).toBe("Mortadella couldn't look (500).");
  });
});

describe("Tony's System line on the phone is Mortadella's", () => {
  it("maps the gateway's stats and skips a reading without CPU / RAM", () => {
    const s = remoteStatsLike({ hostname: "Mortadella", cpuPct: 12, memUsedMb: 16384, memTotalMb: 32768, gpu: { name: "RTX 3060", utilPct: 5, vramUsedMb: 9600, vramTotalMb: 12288, tempC: 44 } });
    expect(systemLine(s!)).toBe("System (Mortadella): CPU 12%, RAM 16.0/32 GB, GPU RTX 3060 5% · VRAM 9.4/12 GB · 44°C");
    expect(remoteStatsLike({ hostname: null, cpuPct: null, memUsedMb: 1, memTotalMb: 2, gpu: null })).toBeNull();
    expect(remoteStatsLike(null)).toBeNull();
  });
});
