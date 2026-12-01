import { describe, expect, it, vi } from "vitest";
import { afterCopy, copyLabel, writeClipboard } from "./code-block";

describe("CodeBlock copy logic", () => {
  it("writes the exact text and reports success", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    await expect(writeClipboard('{"a":1}', { writeText })).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('{"a":1}');
  });

  it("reports failure without throwing when the clipboard refuses", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("NotAllowedError"));
    await expect(writeClipboard("x", { writeText })).resolves.toBe(false);
  });

  it("reports failure when there is no clipboard at all", async () => {
    await expect(writeClipboard("x", null)).resolves.toBe(false);
    await expect(writeClipboard("x", {} as never)).resolves.toBe(false);
  });

  it("maps the result to a button state and label", () => {
    expect(afterCopy(true)).toBe("copied");
    expect(afterCopy(false)).toBe("failed");
    expect(copyLabel("idle", "JSON body")).toBe("Copy JSON body");
    expect(copyLabel("copied")).toBe("Copied");
    expect(copyLabel("failed")).toMatch(/Couldn't copy/);
  });
});
