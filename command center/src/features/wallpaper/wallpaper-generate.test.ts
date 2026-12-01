import { describe, expect, it } from "vitest";
import { DEFAULT_WALLPAPER_STYLE, WALLPAPER_SIZE, finishedJobs, topColorLook, wallpaperPrompt } from "./wallpaper-generate";
import type { ComfyJob, StyleEntry } from "@/features/director/contract";

const entry = (color: string): StyleEntry => ({ at: "", slug: "s", kind: "final", revision: 1, platform: "reels", aspect: "9:16", lengthSec: 30, clips: 3, avgClipSec: 10, captions: "off", color, fits: [], themes: [] });
const job = (id: string, status: ComfyJob["status"], image = true): Pick<ComfyJob, "id" | "status" | "outputs"> => ({
  id,
  status,
  outputs: image ? [{ path: `C:\\p\\${id}.png`, filename: `${id}.png`, kind: "image", assetId: null, gen: {} as ComfyJob["outputs"][number]["gen"] }] : [],
});

describe("wallpaper generate (17.3)", () => {
  it("renders at a size the scene-still template accepts (multiples of 64, ≤ 1024)", () => {
    expect(WALLPAPER_SIZE.width % 64).toBe(0);
    expect(WALLPAPER_SIZE.height % 64).toBe(0);
    expect(Math.max(WALLPAPER_SIZE.width, WALLPAPER_SIZE.height)).toBeLessThanOrEqual(1024);
  });

  it("builds the prompt from the scene, weather, time, Nic's look and colour grade", () => {
    const p = wallpaperPrompt({ scene: "Toronto skyline", style: "moody", atmosphere: "snow", phase: "night", colorLook: "teal-orange" });
    expect(p).toBe("Toronto skyline, falling snow, snow on the ground, night light, moody, teal-orange colour grade");
  });

  it("falls back to the default look and stays under the template's 2000 chars", () => {
    expect(wallpaperPrompt({ scene: "x", style: "  " })).toBe(`x, ${DEFAULT_WALLPAPER_STYLE}`);
    expect(wallpaperPrompt({ scene: "x".repeat(3000), style: "y" }).length).toBe(2000);
  });

  it("the colour look is the one signed off most, never 'none'", () => {
    expect(topColorLook(null)).toBeNull();
    expect(topColorLook({ version: 1, entries: [entry("none"), entry("none")] })).toBeNull();
    expect(topColorLook({ version: 1, entries: [entry("warm"), entry("teal"), entry("teal"), entry("none")] })).toBe("teal");
  });

  it("finished jobs with an image are imported; failed / cancelled / imageless ones are dropped", () => {
    const jobs = [job("a", "done"), job("b", "running"), job("c", "failed"), job("d", "done", false), job("e", "cancelled")];
    const r = finishedJobs(["a", "b", "c", "d", "e", "gone"], jobs);
    expect(r.done.map((j) => j.id)).toEqual(["a"]);
    expect(r.ended).toEqual(["c", "d", "e"]);
  });

  it("a pending job gone from the whole queue (cleared or pruned) has ended; from one event it stays pending", () => {
    const jobs = [job("a", "running")];
    expect(finishedJobs(["a", "gone"], jobs, true).ended).toEqual(["gone"]);
    expect(finishedJobs(["a", "gone"], jobs, false).ended).toEqual([]);
  });
});
