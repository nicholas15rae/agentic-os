import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SystemReport } from "./report";

const h = vi.hoisted(() => {
  const mem = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, String(v)),
      removeItem: (k: string) => void mem.delete(k),
      clear: () => mem.clear(),
    },
  });
  return {
    mem,
    down: false,
    desktop: true,
    prefs: { showOnLogin: true, tonyMessage: true, reconnectAfterSec: 60 },
    server: [] as SystemReport[],
    posts: [] as string[],
    turns: [] as { text: string }[],
  };
});

vi.mock("@/lib/gateway", () => ({
  gateway: async (path: string, init?: RequestInit) => {
    if (h.down) throw new Error("Gateway unreachable");
    if (init?.method === "POST") {
      const id = decodeURIComponent(path.split("/")[4]);
      h.posts.push(id);
      const r = h.server.find((x) => x.id === id);
      const ok = !!r && !r.seen;
      if (r) r.seen = true;
      return { ok };
    }
    return { reports: h.server.map((r) => ({ ...r })) };
  },
}));
vi.mock("@/lib/platform", () => ({ cmd: async () => null }));
vi.mock("@/stores/settings", () => ({
  isDesktopApp: () => h.desktop,
  useSettings: { getState: () => ({ systemReports: h.prefs }) },
}));
vi.mock("@/features/lifecycle/health-store", () => ({ useHealth: { subscribe: () => () => undefined } }));
vi.mock("@/features/voice/voice-store", () => ({ useVoice: { getState: () => ({ pushTurn: (t: { text: string }) => h.turns.push(t) }) } }));

import { applyDismissed, postsTonyMessage, surface, useReports } from "./store";

const report = (p: Partial<SystemReport> = {}): SystemReport => ({
  id: "abc123",
  at: 1_700_000_000,
  kind: "pc-restart",
  source: "gateway",
  title: "Mortadella restarted",
  oneLine: "Mortadella restarted. Needs you: Whisper.",
  what: "Mortadella restarted",
  downAt: null,
  lastSnapshot: "",
  lastSnapshotAt: null,
  crashLog: [],
  recovered: [],
  reconnectedOnRetry: [],
  needsNic: ["Whisper"],
  connectors: [],
  note: "",
  seen: false,
  ...p,
});

beforeEach(() => {
  h.mem.clear();
  h.down = false;
  h.desktop = true;
  h.prefs = { showOnLogin: true, tonyMessage: true, reconnectAfterSec: 60 };
  h.server = [];
  h.posts = [];
  h.turns = [];
  useReports.setState({ reports: [], loaded: false, error: null, notice: null });
});

describe("postsTonyMessage", () => {
  it("the desktop says every report except the phone's own reconnect; the phone only that one", () => {
    expect(postsTonyMessage(report(), true)).toBe(true);
    expect(postsTonyMessage(report({ kind: "reconnect", source: "app" }), true)).toBe(true);
    expect(postsTonyMessage(report({ kind: "reconnect", source: "droplet" }), true)).toBe(true);
    expect(postsTonyMessage(report({ kind: "reconnect", source: "phone" }), true)).toBe(false);
    expect(postsTonyMessage(report({ kind: "reconnect", source: "phone" }), false)).toBe(true);
    expect(postsTonyMessage(report(), false)).toBe(false);
  });
});

describe("surface", () => {
  it("shows the notice only when showOnLogin is on and the report is unseen", () => {
    surface(report());
    expect(useReports.getState().notice).toBe("abc123");
    useReports.setState({ notice: null });
    surface(report({ id: "b", seen: true }));
    expect(useReports.getState().notice).toBeNull();
    h.prefs.showOnLogin = false;
    surface(report({ id: "c" }));
    expect(useReports.getState().notice).toBeNull();
  });

  it("Tony says a report once per device, and not at all when turned off", () => {
    surface(report());
    surface(report());
    expect(h.turns).toHaveLength(1);
    h.prefs.tonyMessage = false;
    surface(report({ id: "d" }));
    expect(h.turns).toHaveLength(1);
    surface(null);
    expect(h.turns).toHaveLength(1);
  });
});

describe("dismiss", () => {
  it("a dismissal made while the gateway is down survives the next load and is sent when it is back", async () => {
    h.server = [report()];
    await useReports.getState().load();
    surface(useReports.getState().reports[0]);
    h.down = true;
    await useReports.getState().dismiss("abc123");
    expect(useReports.getState().notice).toBeNull();
    h.down = false;
    await useReports.getState().load(); // the gateway still says seen: false
    expect(useReports.getState().reports[0].seen).toBe(true);
    await vi.waitFor(() => expect(h.posts).toEqual(["abc123"]));
    await vi.waitFor(() => expect(JSON.parse(h.mem.get("gabagoul.systemReports.dismissed") ?? "[]")).toEqual([]));
  });

  it("applyDismissed drops ids the gateway has confirmed", () => {
    const out = applyDismissed([report({ id: "a" }), report({ id: "b", seen: true })], ["a", "b"]);
    expect(out.reports.map((r) => r.seen)).toEqual([true, true]);
    expect(out.pending).toEqual(["a"]);
  });
});
