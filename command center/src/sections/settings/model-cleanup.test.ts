import { describe, expect, it } from "vitest";
import { cleanupText, incompleteFolders } from "./model-cleanup";

const row = (name: string, path: string, sizeGb: number, status: string) => ({ name, path, sizeGb, status, note: `${status} note` });

describe("incomplete model folders (20.14: list only)", () => {
  const groups = {
    "Productivity & Coding LLMs": [
      row("Hermes-3-Llama-3.1-8B", "D:\\models\\Hermes-3-Llama-3.1-8B", 0.02, "incomplete"),
      row("Llama-3.1-8B-Instruct", "D:\\models\\Llama-3.1-8B-Instruct", 16.1, "needs-conversion"),
      row("qwen", "C:\\Users\\x\\.lmstudio\\models\\qwen", 4.4, "gguf"),
      row("half-done", "C:\\hf\\models--x--half", 3.2, "partial-download"),
    ],
    // The same folder can show up in two groups: listed once.
    "Embedding Models": [row("Hermes dup", "d:\\models\\hermes-3-llama-3.1-8b", 0.02, "incomplete")],
  };

  it("lists only incomplete and partial downloads, biggest first, once each", () => {
    const l = incompleteFolders(groups);
    expect(l.rows.map((r) => r.name)).toEqual(["half-done", "Hermes-3-Llama-3.1-8B"]);
    expect(l.totalGb).toBe(3.22);
    expect(l.byDrive).toEqual([
      { drive: "C:", count: 1, gb: 3.2 },
      { drive: "D:", count: 1, gb: 0.02 },
    ]);
  });

  it("is empty with no scan", () => {
    expect(incompleteFolders(null)).toEqual({ rows: [], totalGb: 0, byDrive: [] });
  });

  it("copies as plain lines that say nothing was deleted (no delete commands)", () => {
    const t = cleanupText(incompleteFolders(groups));
    expect(t).toContain("nothing was deleted");
    expect(t).toContain("D:\\models\\Hermes-3-Llama-3.1-8B\t0.02 GB\tincomplete");
    expect(t).not.toMatch(/\b(rm|del|rmdir|Remove-Item)\b/i);
  });
});
