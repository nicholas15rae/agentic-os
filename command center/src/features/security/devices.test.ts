import { describe, expect, it } from "vitest";
import { canSignOut, canUnpairShared, seenAgo, unpairLabel, unpairPrompt, unpairSharedPrompt } from "./Devices";

describe("where you're logged in", () => {
  it("phones get the Unpair this phone kill switch; the lock-screen row and others say Sign out", () => {
    expect(unpairLabel({ kind: "phone" })).toBe("Unpair this phone");
    expect(unpairLabel({ kind: "phone", scope: "lockscreen" })).toBe("Sign out");
    expect(unpairLabel({ kind: "laptop" })).toBe("Sign out");
    expect(unpairPrompt({ kind: "phone", name: "S22" })).toMatch(/Pair this phone/);
    expect(canSignOut({ kind: "phone", revokedAt: null })).toBe(true);
    expect(canSignOut({ kind: "shared", revokedAt: null })).toBe(false);
  });

  it("a phone on the shared token still has an Unpair this phone kill switch (a new shared token)", () => {
    expect(canUnpairShared({ kind: "shared", revokedAt: null })).toBe(true);
    expect(canUnpairShared({ kind: "phone", revokedAt: null })).toBe(false);
    expect(canUnpairShared({ kind: "local", revokedAt: null })).toBe(false);
    expect(unpairSharedPrompt({ lastIp: "100.84.84.190" })).toMatch(/100\.84\.84\.190.*new shared token/);
  });

  it("says how long ago a device was seen", () => {
    const now = 1_000_000;
    expect(seenAgo(null, now)).toBe("never");
    expect(seenAgo(now - 30, now)).toBe("just now");
    expect(seenAgo(now - 600, now)).toBe("10 min ago");
    expect(seenAgo(now - 7200, now)).toBe("2 h ago");
    expect(seenAgo(now - 3 * 86_400, now)).toBe("3 days ago");
  });
  it("only real per-device rows can be signed out one by one", () => {
    expect(canSignOut({ kind: "phone", revokedAt: null })).toBe(true);
    expect(canSignOut({ kind: "phone", revokedAt: 5 })).toBe(false);
    expect(canSignOut({ kind: "local", revokedAt: null })).toBe(false);
    expect(canSignOut({ kind: "shared", revokedAt: null })).toBe(false);
  });
});
