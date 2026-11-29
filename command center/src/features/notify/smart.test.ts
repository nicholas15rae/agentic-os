import { describe, expect, it } from "vitest";
import { alertId, bookingReminders, categoryOfAlert, commissionReminder, isOn, paymentReminders, prune, reportAlert, shouldShow, CATEGORIES, type Prefs } from "./smart";

const NOW = Date.parse("2026-11-27T15:00:00Z");
const base: Prefs = { off: [], snoozed: {}, shown: {} };

describe("smart notifications", () => {
  it("sorts desktop alerts into categories; unknown ones are security", () => {
    expect(categoryOfAlert({ event: "agent_report", title: "", severity: "info" })).toBe("agents");
    expect(categoryOfAlert({ event: "trading_urgent", title: "", severity: "critical" })).toBe("trading");
    expect(categoryOfAlert({ event: "hard_lock", title: "", severity: "critical" })).toBe("security");
  });

  it("approvals still need the app's fingerprint card; reply never sends from the shade", () => {
    expect(CATEGORIES.approvals.actions).toContain("approve");
    expect(CATEGORIES.bookings.actions).toContain("reply");
    expect(CATEGORIES.security.locked).toBe(true);
  });

  it("per-category off, but security can't be turned off", () => {
    const p = { ...base, off: ["agents" as const, "security" as const] };
    expect(isOn(p, "agents")).toBe(false);
    expect(isOn(p, "security")).toBe(true);
  });

  it("snooze and once-a-day", () => {
    expect(shouldShow({ ...base, snoozed: { k: NOW + 1000 } }, "payments", "k", NOW)).toBe(false);
    expect(shouldShow({ ...base, snoozed: { k: NOW - 1 } }, "payments", "k", NOW)).toBe(true);
    expect(shouldShow({ ...base, shown: { k: "2026-11-27" } }, "payments", "k", NOW, true)).toBe(false);
    expect(shouldShow({ ...base, shown: { k: "2026-11-26" } }, "payments", "k", NOW, true)).toBe(true);
    const pr = prune({ off: [], snoozed: { a: NOW - 1, b: NOW + 5 }, shown: { old: "2026-11-01", new: "2026-11-26" } }, NOW);
    expect(pr).toEqual({ off: [], snoozed: { b: NOW + 5 }, shown: { new: "2026-11-26" } });
  });

  it("money owed: due today or overdue, unpaid only", () => {
    const r = paymentReminders(
      [
        { id: "a", amount: 450, date: "2026-11-27", who: "Booking Co", paid: false },
        { id: "b", amount: 90.5, date: "2026-11-20", who: "Sam", what: "Tile job", paid: false },
        { id: "c", amount: 10, date: "2026-12-01", paid: false },
        { id: "d", amount: 10, date: "2026-11-01", paid: true },
        { id: "e", amount: 10, date: "2026-11-01", paid: false, _deleted: true },
      ],
      "2026-11-27",
    );
    expect(r.map((x) => x.title)).toEqual(["Due today: $450.00 from Booking Co", "Overdue: $90.50 from Sam"]);
    expect(r[1].body).toContain("Expected 2026-11-20");
  });

  it("commissions: one summary of the ones unpaid for two weeks", () => {
    const r = commissionReminder(
      [
        { id: "1", amount: 100, date: "2026-11-01", paid: false, agentName: "Lisa" },
        { id: "2", amount: 50, date: "2026-11-02", paid: false, agentName: "Lisa" },
        { id: "3", amount: 70, date: "2026-11-25", paid: false },
        { id: "4", amount: 70, date: "2026-10-01", paid: true },
      ],
      "2026-11-27",
    );
    expect(r?.title).toBe("2 unpaid commissions ($150.00)");
    expect(r?.body).toBe("Owed to Lisa");
    expect(commissionReminder([], "2026-11-27")).toBeNull();
  });

  it("bookings since the last check (gateway seconds)", () => {
    const since = NOW - 60_000;
    const r = bookingReminders(
      [
        { id: "x", _created: NOW / 1000, kind: "booking", title: "Bell commercial", casting: "Jigsaw" },
        { id: "y", _created: NOW / 1000, kind: "audition", status: "submitted", title: "Pilot" },
        { id: "z", _created: (NOW - 3_600_000) / 1000, kind: "booking", title: "Old" },
      ],
      since,
    );
    expect(r).toEqual([{ category: "bookings", key: "booking:x", title: "Booking: Bell commercial", body: "From Jigsaw" }]);
  });

  it("desktop reports become gateway alerts the inbox accepts", () => {
    expect(alertId("abc")).toMatch(/^[A-Za-z0-9]{8}$/);
    expect(alertId("task-123_review:ready")).toBe("task123reviewready");
    const a = reportAlert({ id: "t-1", agent: "director", text: "Edit's done.", at: NOW, urgent: false });
    expect(a).toMatchObject({ event: "agent_report", title: "Director report", sig: "", ts: NOW / 1000 });
    expect(reportAlert({ id: "t-2", agent: "trading", text: "Stop hit", at: NOW, urgent: true }).event).toBe("trading_urgent");
  });
});
