import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The phone's build feed (Unit 3): the Android app polls the gateway mirror like the browser,
 * never the desktop's Rust commands; the poll skips while hidden or down; finished runs are capped. */
vi.hoisted(() => {
  const m = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 },
  });
});
const h = vi.hoisted(() => ({ cmd: vi.fn(), gateway: vi.fn(), listen: vi.fn(async () => () => undefined), down: false, desktop: false }));

vi.mock("@/lib/platform", () => ({ cmd: h.cmd, isTauri: () => true, isDesktopApp: () => h.desktop, onNativeEvent: h.listen }));
vi.mock("@/lib/gateway", () => ({ gateway: h.gateway }));
vi.mock("@/features/lifecycle/health-store", () => ({ isGatewayDown: () => h.down }));
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: vi.fn() }) } }));
vi.mock("./os-store", () => ({ useOs: { getState: () => ({ cfg: { feedback: { sensitivity: 1 } } }) }, osName: () => "Tony" }));

import { capRecent, MIRROR_POLL_MS, pollMirror, RECENT_CAP, runPipeline, startPipelineFeed, stopPipelineFeed, usePipelines, type PipelineRun } from "./pipeline-store";

const task = (id: string, status = "coding", at = 1) => ({ task_id: id, title: id, status, stage: "code", current_owner: "coder", iteration_count: 0, max_iterations: 3, project_slug: null, updated_at: at, error: null });
const run = (id: string, at: number): PipelineRun => ({ id, ideaId: null, title: id, stage: "done", pct: 100, label: "", at, status: "review_ready", owner: "coder", iteration: 0, maxIterations: 3, slug: null });

describe("phone pipeline mirror", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    h.cmd.mockReset();
    h.gateway.mockReset();
    h.listen.mockClear();
    h.down = false;
    h.desktop = false;
    usePipelines.setState({ runs: {}, recent: {}, unseen: 0 });
  });
  afterEach(() => {
    stopPipelineFeed();
    vi.useRealTimers();
  });

  it("the Android app (Tauri, not desktop) polls the gateway mirror and never calls the desktop commands", async () => {
    h.gateway.mockResolvedValue({ items: [] });
    startPipelineFeed();
    await vi.advanceTimersByTimeAsync(MIRROR_POLL_MS * 2);
    expect(h.gateway).toHaveBeenCalledWith("/api/tasks?active=1");
    expect(h.gateway.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(h.cmd).not.toHaveBeenCalled();
    expect(h.listen).not.toHaveBeenCalled();
  });

  it("the interval handle is kept: stopping the feed stops the poll", async () => {
    h.gateway.mockResolvedValue({ items: [] });
    startPipelineFeed();
    await vi.advanceTimersByTimeAsync(0);
    stopPipelineFeed();
    const n = h.gateway.mock.calls.length;
    await vi.advanceTimersByTimeAsync(MIRROR_POLL_MS * 4);
    expect(h.gateway).toHaveBeenCalledTimes(n);
  });

  it("skips a tick while the gateway is down", async () => {
    h.down = true;
    await pollMirror();
    expect(h.gateway).not.toHaveBeenCalled();
  });

  it("a phone Run goes through the desktop queue, not cmd()", async () => {
    vi.doMock("@/features/dispatcher/dispatch", () => ({ queueDesktopItem: vi.fn(async () => ({ created: true })) }));
    const line = await runPipeline("idea-1", "Tip", "general");
    expect(line).toMatch(/Queued/);
    expect(h.cmd).not.toHaveBeenCalled();
    vi.doUnmock("@/features/dispatcher/dispatch");
  });

  it("finished builds the mirror reports are capped at RECENT_CAP, newest kept", async () => {
    usePipelines.setState({ recent: Object.fromEntries(Array.from({ length: RECENT_CAP }, (_, i) => [`old-${i}`, run(`old-${i}`, i + 1)])) });
    usePipelines.setState({ runs: { "t-new": run("t-new", 999) } });
    h.gateway.mockImplementation(async (p: string) => (p === "/api/tasks?active=1" ? { items: [] } : task("t-new", "review_ready", 1000)));
    await pollMirror();
    const recent = usePipelines.getState().recent;
    expect(Object.keys(recent)).toHaveLength(RECENT_CAP);
    expect(recent["t-new"]).toBeDefined();
    expect(recent["old-0"]).toBeUndefined();
  });

  it("capRecent keeps the newest by time", () => {
    const rec = Object.fromEntries([3, 1, 2].map((at) => [`r${at}`, run(`r${at}`, at)]));
    expect(Object.keys(capRecent(rec, 2)).sort()).toEqual(["r2", "r3"]);
    expect(capRecent(rec, 5)).toBe(rec);
  });
});
