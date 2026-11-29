import { describe, expect, it } from "vitest";
import { PURPOSES, needsReload, purposeInfo, quoteText, receiptConfirmLine, receiptFromDraft, scriptFileName, statusLine, type ReceiptDraft, type VisionStatus } from "./vision";

const status = (p: Partial<VisionStatus>): VisionStatus => ({ vision: true, ready: true, problem: null, projector: "mmproj-Qwen3.5-9B-BF16.gguf", visionLoaded: true, health: "ok", ...p });

describe("Section 33 Tony Vision helpers", () => {
  it("lists auto first, then the six uses matching the gateway's purposes", () => {
    expect(PURPOSES.map((p) => p.id)).toEqual(["auto", "ask", "translate", "receipt", "measure", "script", "chart"]);
    expect(purposeInfo("receipt").keepByDefault).toBe(true);
    expect(PURPOSES.filter((p) => p.keepByDefault).map((p) => p.id)).toEqual(["receipt"]);
    expect(purposeInfo("chart").hint).toMatch(/read-only, never places orders/i);
    expect(purposeInfo("auto").hint).toMatch(/offers the next step/);
  });

  it("says whether Tony's own model can read images, and when a reload applies the switch", () => {
    expect(statusLine(null)).toBe("Checking…");
    expect(statusLine(status({}))).toMatch(/Tony's own model reads images\. No second model\./);
    expect(statusLine(status({ vision: false, visionLoaded: false }))).toMatch(/^Off/);
    expect(statusLine(status({ ready: false, problem: "Tony's engine isn't running" }))).toBe("Tony's engine isn't running");
    expect(needsReload(status({}))).toBe(false);
    expect(needsReload(status({ visionLoaded: false }))).toBe(true);
    expect(needsReload(status({ vision: false }))).toBe(true);
    expect(needsReload(status({ visionLoaded: false, health: "down" }))).toBe(false);
  });

  it("turns a receipt draft into an unverified Finance receipt, asking first", () => {
    const d: ReceiptDraft = { fields: { vendor: "Esso", date: "2026-11-20", subtotal: 50, hst: 6.5, total: 56.5, category: "fuel", confidence: 0.9 }, check: { regime: "HST 13% (ON)", flags: [], taxTotal: 6.5 }, kind: "receipt" };
    const r = receiptFromDraft(d, "f".repeat(32));
    expect(r).toMatchObject({ vendor: "Esso", date: "2026-11-20", total: 56.5, hst: 6.5, gst: null, category: "fuel", verified: false, ocrEngine: "vision-engine", imageFileId: "f".repeat(32), regime: "HST 13% (ON)", source: "scan" });
    expect(receiptConfirmLine(d)).toBe("Log $56.50 at Esso on 2026-11-20 to Finance receipts?");
    const bad = receiptFromDraft({ fields: { vendor: 7, date: "Nov 20", total: "lots" }, check: { regime: null, flags: ["x"], taxTotal: null }, kind: "receipt" });
    expect(bad.vendor).toBe("Unknown vendor");
    expect(bad.total).toBeNull();
    expect(String(bad.date)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("writes a quote draft that always carries the caveat", () => {
    const t = quoteText({ surface: "Block wall", estimates: [{ what: "width", value: 12, unit: "ft" }, { what: "height", value: null, unit: "ft" }], quoteDraft: { items: [{ desc: "Repoint", qty: 96, unit: "sq ft" }], notes: "Efflorescence low left" }, caveat: "" });
    expect(t).toContain("- width: 12 ft");
    expect(t).not.toContain("height");
    expect(t).toContain("* Repoint — 96 sq ft");
    expect(t).toMatch(/Measure on site before quoting\.$/);
  });

  it("names the script file by date", () => {
    expect(scriptFileName(new Date("2026-11-28T10:00:00Z"))).toBe("script-from-photos-2026-11-28.txt");
  });
});
