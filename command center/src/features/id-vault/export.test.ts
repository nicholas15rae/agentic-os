import { describe, expect, it } from "vitest";
import { imagePdf, watermarkLines } from "./export";

describe("watermarked copies", () => {
  it("watermark text", () => {
    expect(watermarkLines("  the bank   account ", "2026-11-28")).toEqual(["For the bank account only", "2026-11-28"]);
  });

  it("builds a valid one-image-per-page PDF", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
    const pdf = imagePdf([{ jpeg, w: 300, h: 200 }, { jpeg, w: 200, h: 300 }], "Passport (copy)");
    const text = new TextDecoder("latin1").decode(pdf);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("/Count 2");
    expect(text.match(/\/DCTDecode/g)?.length).toBe(2);
    expect(text).toContain("/Title (Passport copy)");
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    // The xref offset points at "xref".
    const start = Number(text.match(/startxref\n(\d+)/)![1]);
    expect(text.slice(start, start + 4)).toBe("xref");
    // Each object offset in the xref points at its "n 0 obj".
    const offs = [...text.matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    offs.forEach((o, i) => expect(text.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });
});
