import { describe, expect, it } from "vitest";
import { daysLeft, fileToBase64, isLockedError } from "./api";

describe("ID vault screen helpers", () => {
  it("days to expiry", () => {
    expect(daysLeft("2026-12-28", "2026-11-28")).toBe(30);
    expect(daysLeft("2026-11-01", "2026-11-28")).toBe(-27);
    expect(daysLeft(null, "2026-11-28")).toBeNull();
  });

  it("spots the vault's own lock", () => {
    expect(isLockedError(new Error("VAULT_LOCKED: open the ID vault first"))).toBe(true);
    expect(isLockedError("LOCKED: the Command Center is locked")).toBe(false);
  });

  it("encodes a sample image without a data: prefix", async () => {
    const b = await fileToBase64(new Blob([new Uint8Array([137, 80, 78, 71])]));
    expect(b).toBe("iVBORw==");
  });
});
