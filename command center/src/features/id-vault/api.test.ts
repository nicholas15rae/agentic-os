import { describe, expect, it } from "vitest";
import { daysLeft, fileToBase64, isLockedError } from "./api";
import { dueReminders } from "./reminders";

describe("ID expiry reminders", () => {
  it("inside the reminder window, expired, or not yet", () => {
    const r = dueReminders(
      [
        { category: "Passport", expiry: "2026-12-28", remindDays: 60 },
        { category: "OHIP", expiry: "2026-11-01", remindDays: 60 },
        { category: "Driver's licence", expiry: "2029-05-01", remindDays: 60 },
        { category: "HST number", expiry: null, remindDays: 60 },
        { category: "ACTRA card", expiry: "2026-11-29", remindDays: 30 },
      ],
      "2026-11-28",
    );
    expect(r.map((x) => x.title)).toEqual(["Your Passport expires in 30 days", "Your OHIP has expired", "Your ACTRA card expires in 1 day"]);
    expect(r[0].key).toBe("idexp:Passport:2026-12-28");
  });
});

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
