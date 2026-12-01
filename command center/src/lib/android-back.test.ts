// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { EXIT_WINDOW_MS, decideBack, exitArmed, installAndroidBack, type BackAction, type BackDeps, type BackState } from "./android-back";

const base = (p: Partial<BackState> = {}): BackState => ({
  overLock: false,
  pendingConfirm: false,
  overlays: 0,
  editing: false,
  section: "command",
  subPage: null,
  stackDepth: 0,
  backExit: "twice",
  exitArmedAt: null,
  now: 10_000,
  ...p,
});

describe("decideBack: the ladder", () => {
  it("1. a pending confirmation: nothing happens, whatever else is open", () => {
    for (const extra of [{}, { overlays: 2 }, { editing: true }, { subPage: "p2" }, { section: "finance" as const, stackDepth: 3 }, { exitArmedAt: 9_500 }]) {
      expect(decideBack(base({ pendingConfirm: true, ...extra }))).toEqual({ kind: "noop", why: "confirm" });
    }
  });

  it("2. the topmost overlay closes first, then Edit layout ends", () => {
    expect(decideBack(base({ overlays: 1, editing: true, subPage: "p2" }))).toEqual({ kind: "close-overlay" });
    expect(decideBack(base({ editing: true, subPage: "p2" }))).toEqual({ kind: "stop-editing" });
  });

  it("3. a sub-page goes back to the startup page (sections and home alike)", () => {
    expect(decideBack(base({ section: "finance", subPage: "start", stackDepth: 2 }))).toEqual({ kind: "sub-page", page: "start" });
    expect(decideBack(base({ section: "command", subPage: "home" }))).toEqual({ kind: "sub-page", page: "home" });
  });

  it("4. a section pops the back stack, or goes to Command", () => {
    expect(decideBack(base({ section: "finance", stackDepth: 2 }))).toEqual({ kind: "pop" });
    expect(decideBack(base({ section: "app", stackDepth: 1 }))).toEqual({ kind: "pop" });
    expect(decideBack(base({ section: "settings" }))).toEqual({ kind: "home" });
  });

  it("5. home arms 'press back again', and a second press inside 2 s exits", () => {
    expect(decideBack(base())).toEqual({ kind: "arm-exit" });
    expect(decideBack(base({ exitArmedAt: 10_000 - EXIT_WINDOW_MS + 1 }))).toEqual({ kind: "exit" });
    expect(decideBack(base({ exitArmedAt: 10_000 - EXIT_WINDOW_MS - 1 }))).toEqual({ kind: "arm-exit" });
    // A stack never pulls Command back into another section.
    expect(decideBack(base({ stackDepth: 5 }))).toEqual({ kind: "arm-exit" });
  });

  it("'never' mode: back on home does nothing", () => {
    expect(decideBack(base({ backExit: "never" }))).toEqual({ kind: "noop", why: "home-never" });
    expect(decideBack(base({ backExit: "never", exitArmedAt: 9_999 }))).toEqual({ kind: "noop", why: "home-never" });
  });

  it("the lock screen's quick launch passes through", () => {
    expect(decideBack(base({ overLock: true, overlays: 1, pendingConfirm: true }))).toEqual({ kind: "pass" });
  });

  it("never returns an approve or cancel action (only the listed kinds exist)", () => {
    const kinds = new Set<string>();
    const bools = [false, true];
    for (const pendingConfirm of bools)
      for (const overLock of bools)
        for (const editing of bools)
          for (const overlays of [0, 1])
            for (const subPage of [null, "p"])
              for (const section of ["command", "finance", "app"] as const)
                for (const stackDepth of [0, 2])
                  for (const backExit of ["twice", "never"] as const)
                    for (const exitArmedAt of [null, 9_000])
                      kinds.add(decideBack(base({ pendingConfirm, overLock, editing, overlays, subPage, section, stackDepth, backExit, exitArmedAt })).kind);
    for (const k of kinds) expect(k).not.toMatch(/approve|cancel|deny|confirm/i);
    expect([...kinds].sort()).toEqual(["arm-exit", "close-overlay", "exit", "home", "noop", "pass", "pop", "stop-editing", "sub-page"]);
  });

  it("exitArmed: only inside the window, never before the arm time", () => {
    expect(exitArmed(null, 5)).toBe(false);
    expect(exitArmed(1000, 1000 + EXIT_WINDOW_MS)).toBe(true);
    expect(exitArmed(1000, 999)).toBe(false);
  });
});

/** A fake app: one back listener, a clock, timers run by hand. */
function fakeDeps(p: Partial<BackDeps> = {}, state: Partial<BackState> = {}) {
  let handler: (() => void) | null = null;
  let t = 50_000;
  const timers: { fn: () => void; ms: number }[] = [];
  const applied: BackAction[] = [];
  const stops = vi.fn();
  const listen = vi.fn(async (h: () => void) => {
    handler = h;
    return () => {
      stops();
      handler = null;
    };
  });
  const deps: BackDeps = {
    isAndroid: () => true,
    overLock: () => false,
    listen,
    read: () => ({ ...base(state) }),
    apply: (a) => applied.push(a),
    armToast: vi.fn(),
    now: () => t,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: vi.fn(),
    ...p,
  };
  return {
    deps,
    listen,
    stops,
    applied,
    press: () => handler?.(),
    listening: () => handler !== null,
    advance: (ms: number) => (t += ms),
    runTimers: () => timers.splice(0).forEach((x) => x.fn()),
    timers,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("installAndroidBack", () => {
  it("does nothing outside the Android app", async () => {
    const f = fakeDeps({ isAndroid: () => false });
    installAndroidBack(f.deps)();
    await flush();
    expect(f.listen).not.toHaveBeenCalled();
  });

  it("does nothing while the quick screen is over the lock screen (pass-through)", async () => {
    const f = fakeDeps({ overLock: () => true });
    installAndroidBack(f.deps);
    await flush();
    expect(f.listen).not.toHaveBeenCalled();
  });

  it("a press that lands while the lock screen is up is ignored", async () => {
    let locked = false;
    const f = fakeDeps({ overLock: () => locked }, { section: "finance" });
    installAndroidBack(f.deps);
    await flush();
    locked = true;
    f.press();
    expect(f.applied).toEqual([]);
  });

  it("applies the ladder's action (a section goes home)", async () => {
    const f = fakeDeps({}, { section: "finance" });
    installAndroidBack(f.deps);
    await flush();
    f.press();
    expect(f.applied).toEqual([{ kind: "home" }]);
  });

  it("a pending confirmation: the press applies nothing (no approve, no cancel)", async () => {
    const f = fakeDeps({}, { pendingConfirm: true, overlays: 1 });
    installAndroidBack(f.deps);
    await flush();
    f.press();
    expect(f.applied).toEqual([]);
  });

  it("home: the first press arms the toast and lets go for the 2 s window, then listens again", async () => {
    const f = fakeDeps();
    installAndroidBack(f.deps);
    await flush();
    f.press();
    expect(f.deps.armToast).toHaveBeenCalledWith(EXIT_WINDOW_MS);
    // Let go: the second press inside the window is Android's own back (the app goes to the background).
    expect(f.listening()).toBe(false);
    expect(f.timers[0].ms).toBe(EXIT_WINDOW_MS);
    expect(f.applied).toEqual([]);
    f.runTimers();
    await flush();
    expect(f.listening()).toBe(true);
    expect(f.listen).toHaveBeenCalledTimes(2);
  });

  it("'never' mode keeps listening and never arms", async () => {
    const f = fakeDeps({}, { backExit: "never" });
    installAndroidBack(f.deps);
    await flush();
    f.press();
    f.press();
    expect(f.deps.armToast).not.toHaveBeenCalled();
    expect(f.listening()).toBe(true);
  });

  it("no listener in this runtime: nothing breaks", async () => {
    const f = fakeDeps({ listen: async () => null });
    const off = installAndroidBack(f.deps);
    await flush();
    expect(() => off()).not.toThrow();
  });

  it("uninstall stops listening and clears the re-arm timer", async () => {
    const f = fakeDeps();
    const off = installAndroidBack(f.deps);
    await flush();
    f.press();
    off();
    expect(f.deps.clearTimer).toHaveBeenCalled();
    f.runTimers();
    await flush();
    expect(f.listening()).toBe(false);
  });

  it("an uninstall before the listener resolves drops it", async () => {
    const f = fakeDeps();
    const off = installAndroidBack(f.deps);
    off();
    await flush();
    expect(f.stops).toHaveBeenCalledTimes(1);
  });
});
