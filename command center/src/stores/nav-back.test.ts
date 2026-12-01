import { beforeEach, describe, expect, it, vi } from "vitest";

// nav.ts reads the hash and listens for changes at load (node test env: no window / history).
const h = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  const urls: string[] = [];
  g.location ??= { hash: "" };
  g.history = { replaceState: (_: unknown, __: string, url: string) => urls.push(url) };
  const store: Record<string, string> = {};
  const ls = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v), removeItem: (k: string) => void delete store[k] };
  // zustand's persist reads window.localStorage; Node's own experimental one is an undefined getter.
  g.window ??= { addEventListener: () => undefined };
  (g.window as Record<string, unknown>).localStorage = ls;
  Object.defineProperty(g, "localStorage", { configurable: true, value: ls });
  return { urls };
});

import { BACK_STACK_MAX, popBack, pushBack, useNav, type NavEntry } from "./nav";
import { DEFAULT_NAV_PREFS, useNavPrefs } from "./nav-prefs";
import { useOverlays } from "./overlays";

const e = (section: NavEntry["section"], appId: string | null = null): NavEntry => ({ section, appId });

describe("nav back stack (pure)", () => {
  it("pushes where we came from, never the same place twice in a row", () => {
    let s = pushBack([], e("command"), e("finance"));
    expect(s).toEqual([e("command")]);
    s = pushBack(s, e("finance"), e("finance"));
    expect(s).toEqual([e("command")]);
    s = pushBack(s, e("command"), e("agents"));
    expect(s).toEqual([e("command")]);
  });

  it("is capped at 20 (oldest dropped)", () => {
    let s: NavEntry[] = [];
    const secs = ["command", "finance"] as const;
    for (let i = 0; i < 50; i++) s = pushBack(s, e(secs[i % 2]), e(secs[(i + 1) % 2]));
    expect(s.length).toBeLessThanOrEqual(BACK_STACK_MAX);
    s = [];
    for (let i = 0; i < 30; i++) s = pushBack(s, e("app", `a${i}`), e("app", `a${i + 1}`));
    expect(s).toHaveLength(BACK_STACK_MAX);
    expect(s[0]).toEqual(e("app", "a10"));
  });

  it("apps are told apart by id; sections ignore a stray appId", () => {
    expect(pushBack([], e("app", "x"), e("app", "y"))).toEqual([e("app", "x")]);
    expect(pushBack([], e("finance", "junk"), e("agents"))).toEqual([e("finance")]);
  });

  it("pop skips entries equal to here", () => {
    expect(popBack([e("agents"), e("finance")], e("finance"))).toEqual({ to: e("agents"), stack: [] });
    expect(popBack([e("finance")], e("finance"))).toEqual({ to: null, stack: [] });
    expect(popBack([], e("command"))).toEqual({ to: null, stack: [] });
  });
});

describe("useNav.goBack", () => {
  beforeEach(() => {
    useNav.setState({ section: "command", appId: null, stack: [] });
    h.urls.length = 0;
  });

  it("go() records the trail and goBack() walks it, keeping replaceState", () => {
    const n = useNav.getState();
    n.go("finance");
    n.go("agents");
    useNav.getState().openApp("build-1");
    expect(useNav.getState().stack.map((x) => x.section)).toEqual(["command", "finance", "agents"]);
    expect(useNav.getState().goBack()).toBe(true);
    expect(useNav.getState().section).toBe("agents");
    expect(useNav.getState().goBack()).toBe(true);
    expect(useNav.getState().section).toBe("finance");
    expect(useNav.getState().goBack()).toBe(true);
    expect(useNav.getState().section).toBe("command");
    expect(useNav.getState().goBack()).toBe(false);
    expect(h.urls).toEqual(["#/finance", "#/agents", "#/app/build-1", "#/agents", "#/finance", "#/command"]);
  });

  it("goBack() back to a mounted app restores its id", () => {
    useNav.getState().openApp("a b");
    useNav.getState().go("settings");
    useNav.getState().goBack();
    expect(useNav.getState()).toMatchObject({ section: "app", appId: "a b" });
    expect(h.urls.at(-1)).toBe("#/app/a%20b");
  });
});

describe("nav-prefs backExit", () => {
  it("defaults to 'twice' and only takes known values", () => {
    expect(DEFAULT_NAV_PREFS.backExit).toBe("twice");
    useNavPrefs.getState().setBackExit("never");
    expect(useNavPrefs.getState().backExit).toBe("never");
    useNavPrefs.getState().setBackExit("sometimes" as never);
    expect(useNavPrefs.getState().backExit).toBe("never");
    useNavPrefs.getState().reset();
    expect(useNavPrefs.getState().backExit).toBe("twice");
  });

  it("a prefs blob saved before backExit existed rehydrates with the default", async () => {
    localStorage.setItem("cc.nav-prefs", JSON.stringify({ state: { order: [], hidden: ["vault"], pages: true, hold: false, haptics: true }, version: 0 }));
    await useNavPrefs.persist.rehydrate();
    expect(useNavPrefs.getState()).toMatchObject({ hidden: ["vault"], hold: false, backExit: "twice" });
  });
});

describe("overlays store", () => {
  beforeEach(() => useOverlays.setState({ stack: [] }));

  it("closes the topmost overlay first and unregisters it", () => {
    const closed: string[] = [];
    const { register, closeTop } = useOverlays.getState();
    register("a", () => closed.push("a"));
    const offB = register("b", () => closed.push("b"));
    expect(closeTop()).toBe(true);
    expect(closed).toEqual(["b"]);
    offB(); // already gone: harmless
    expect(closeTop()).toBe(true);
    expect(closeTop()).toBe(false);
    expect(closed).toEqual(["b", "a"]);
  });

  it("re-registering moves an overlay to the top; a throwing close still leaves the stack", () => {
    const { register, closeTop } = useOverlays.getState();
    register("a", () => {
      throw new Error("boom");
    });
    register("b", () => undefined);
    register("a", () => {
      throw new Error("boom");
    });
    expect(useOverlays.getState().stack.map((o) => o.id)).toEqual(["b", "a"]);
    expect(closeTop()).toBe(true);
    expect(useOverlays.getState().stack.map((o) => o.id)).toEqual(["b"]);
  });
});
