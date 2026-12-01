import { describe, expect, it } from "vitest";
import { frameLoop, type FrameLoopDeps, type MotionLevel } from "@/lib/motion";
import { HOLO_FPS, holoFps } from "./holo-geometry";

/** Section 18.5: the 3D blueprint caps its frames through frameLoop and parks when calm / hidden. */
function fakeFrames(start: MotionLevel) {
  let level = start;
  let next: ((ts: number) => void) | null = null;
  const subs = new Set<(l: MotionLevel) => void>();
  const deps: FrameLoopDeps = {
    raf: (cb) => ((next = cb), 1),
    caf: () => void (next = null),
    level: () => level,
    subscribe: (fn) => (subs.add(fn), () => void subs.delete(fn)),
  };
  return {
    deps,
    /** Run display frames at `hz` for `ms`. */
    run(hz: number, ms: number) {
      for (let t = 0; t < ms; t += 1000 / hz) {
        const cb = next;
        next = null;
        cb?.(t);
      }
    },
    set(l: MotionLevel) {
      level = l;
      subs.forEach((f) => f(l));
    },
    get parked() {
      return next === null;
    },
  };
}

describe("3D blueprint frame cap", () => {
  it("draws at most 30 fps on a 144 Hz panel while in use", () => {
    const f = fakeFrames("full");
    let draws = 0;
    const loop = frameLoop(() => void draws++, holoFps, f.deps);
    f.run(144, 1000);
    expect(HOLO_FPS).toBe(30);
    expect(draws).toBeGreaterThanOrEqual(29);
    expect(draws).toBeLessThanOrEqual(31);
    loop.stop();
  });

  it("parks while calm and while hidden, and resumes when back in use", () => {
    const f = fakeFrames("full");
    let draws = 0;
    const loop = frameLoop(() => void draws++, holoFps, f.deps);
    f.set("calm");
    f.run(144, 200);
    const atCalm = draws;
    f.run(144, 1000);
    expect(draws).toBe(atCalm);
    expect(f.parked).toBe(true);
    f.set("off");
    f.run(144, 500);
    expect(draws).toBe(atCalm);
    f.set("full");
    f.run(144, 500);
    expect(draws).toBeGreaterThan(atCalm);
    loop.stop();
    expect(f.parked).toBe(true);
  });
});
