import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ASSETS, IMG, V1, manifest, project } from "./fixtures.test-util";

vi.mock("@/stores/nav", () => ({ useNav: Object.assign(() => () => undefined, { getState: () => ({ go: () => undefined }) }) }));
vi.mock("@/features/bridge/gate", () => ({ gated: vi.fn() }));
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: vi.fn() }) } }));

const { EmptyStateView, DesktopOnlyView, GREETING } = await import("./EmptyState");
const { ProjectsBoardView, NO_PROJECTS_FILTER } = await import("./ProjectsBoard");
const { RenderPlanView } = await import("./RenderPlanCard");
const { readinessPill } = await import("./StudioBar");
const { renderOffReason } = await import("./readiness");
const { previewSource } = await import("./PreviewPlayer");
const { chatHistory, directorRequest } = await import("./director-chat");
const { buildDirectorContext } = await import("./context");
const { addClip } = await import("./manifest");

const noop = () => undefined;
const board = (projects: ReturnType<typeof project>[]) =>
  createElement(ProjectsBoardView, { projects, loaded: true, layout: "board", filter: NO_PROJECTS_FILTER, busySlug: null, onLayout: noop, onFilter: noop, onOpen: noop, onStatus: noop });

describe("Director Suite empty state", () => {
  it("greets Nic with the four quick starts and recent projects", () => {
    const html = renderToStaticMarkup(createElement(EmptyStateView, { onQuickStart: async () => undefined, board: board([project({ title: "Old teaser" })]) }));
    expect(html).toContain(GREETING);
    expect(GREETING).toBe("Hey Nic, what do you want to create today?");
    for (const q of ["New Video Edit", "Plan a Video / Channel Series", "Photo &amp; Visual Staging", "Quick Stitch + Slate"]) expect(html).toContain(q);
    expect(html).toContain("Old teaser");
  });
  it("no projects yet", () => {
    const html = renderToStaticMarkup(createElement(EmptyStateView, { onQuickStart: async () => undefined, board: board([]) }));
    expect(html).toContain("No projects yet.");
  });
  it("off the desktop: one card", () => {
    expect(renderToStaticMarkup(createElement(DesktopOnlyView))).toContain("Director Suite runs on the desktop app");
  });
});

describe("Render Plan card", () => {
  const plan = { planId: "p-1", project: "demo", manifestRevision: 4, sources: [{ assetId: "a-v1", name: "a.mp4", inSec: 1, outSec: 4.5 }], audio: [{ assetId: "a-mus", name: "song.mp3", startSec: 0, volume: 0.8 }], outputName: "demo", outputSpec: "1920×1080 · H.264/AAC · −18 LUFS", renderMode: "cpu_only" as const, proposedBy: "director" as const };
  it("shows sources, audio, output, cpu_only and the two buttons", () => {
    const html = renderToStaticMarkup(createElement(RenderPlanView, { plan, busy: false, renderReady: true, onApprove: noop, onModify: noop }));
    expect(html).toContain("a.mp4");
    expect(html).toContain("00:01.00–00:04.50");
    expect(html).toContain("song.mp3");
    expect(html).toContain("render_mode: cpu_only");
    expect(html).toContain("Approve &amp; Render");
    expect(html).toContain("Modify Plan");
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>.*Approve/);
  });
  it("Approve is disabled until media-forge is green", () => {
    const html = renderToStaticMarkup(createElement(RenderPlanView, { plan, busy: false, renderReady: false, onApprove: noop, onModify: noop }));
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*Approve/);
    expect(html).toContain("Rendering is off until the render tool on the PC is ready.");
  });
  it("shows the plain reason rendering is off", () => {
    const html = renderToStaticMarkup(createElement(RenderPlanView, { plan, busy: false, renderReady: false, offReason: "Rendering turns on in a few seconds, once the render tool on the PC has started.", onApprove: noop, onModify: noop }));
    expect(html).toContain("Rendering turns on in a few seconds");
  });
});

describe("readiness pill", () => {
  const ok = { enabled: true, healthy: true, tools: 4, error: null, status: "ok" as const };
  const starting = { enabled: true, healthy: false, tools: 0, error: null, status: "starting" as const };
  const unknown = { enabled: true, healthy: false, tools: 0, error: null, status: "unknown" as const };
  const failed = (error: string) => ({ enabled: true, healthy: false, tools: 0, error, status: "error" as const });
  const noMcp = (p: { label: string; detail: string | null }) => expect(`${p.label} ${p.detail ?? ""}`).not.toMatch(/\bMCP\b|not healthy/);

  it("ok: green, plain words", () => {
    const p = readinessPill({ shotcut: ok, mediaForge: ok, ffmpegFound: true }, null);
    expect(p).toMatchObject({ tone: "green", label: "Media tools ready" });
    expect(p.detail).toContain("render tool is ready (4 tools)");
    noMcp(p);
    // Shotcut off is fine: nothing needs it.
    expect(readinessPill({ shotcut: { ...ok, enabled: false, tools: 0, status: "off" }, mediaForge: ok, ffmpegFound: true }, null).tone).toBe("green");
  });

  it("starting / unknown: neutral, never red", () => {
    for (const s of [starting, unknown]) {
      const p = readinessPill({ shotcut: s, mediaForge: s, ffmpegFound: true }, null);
      expect(p).toMatchObject({ tone: "unknown", label: "Starting media tools…" });
      noMcp(p);
    }
    // The live PC answer before this fix (no status field, error null, healthy false): neutral too.
    const old = { enabled: true, healthy: false, tools: 0, error: null };
    expect(readinessPill({ shotcut: old, mediaForge: old, ffmpegFound: true }, null).tone).toBe("unknown");
    // Shotcut still starting while the render tool is ready: green.
    expect(readinessPill({ shotcut: unknown, mediaForge: ok, ffmpegFound: true }, null).tone).toBe("green");
  });

  it("a Shotcut-only problem is a calm note, never red", () => {
    const p = readinessPill({ shotcut: failed("melt crashed"), mediaForge: ok, ffmpegFound: true }, null);
    expect(p.tone).toBe("amber");
    expect(p.detail).toContain("Shotcut isn't running. Nothing in the Director needs it.");
    expect(readinessPill({ shotcut: failed("x"), mediaForge: starting, ffmpegFound: true }, null).tone).toBe("unknown");
  });

  it("render tool failure: red with a plain explanation", () => {
    const p = readinessPill({ shotcut: ok, mediaForge: failed("spawn failed"), ffmpegFound: true }, null);
    expect(p).toMatchObject({ tone: "red", label: "Render tool didn't start" });
    expect(p.detail).toMatch(/^The render tool on the PC didn't start, so transcripts and renders are off\. Check Settings → Integrations\. Details: spawn failed$/);
    // An older PC (no status) with an error is still a failure.
    expect(readinessPill({ shotcut: ok, mediaForge: { enabled: true, healthy: false, tools: 0, error: "boom" }, ffmpegFound: true }, null).tone).toBe("red");
    expect(readinessPill({ shotcut: ok, mediaForge: { ...ok, enabled: false, tools: 0, status: "off" }, ffmpegFound: true }, null)).toMatchObject({ tone: "amber", label: "Render tool off" });
  });

  it("ffmpeg missing: red, plain", () => {
    const p = readinessPill({ shotcut: ok, mediaForge: ok, ffmpegFound: false }, null);
    expect(p).toMatchObject({ tone: "red", label: "ffmpeg not found" });
    expect(p.detail).toContain("ffmpeg isn't installed on the PC");
  });

  it("the readiness call failing, and not asked yet", () => {
    const p = readinessPill(null, "The PC didn't answer.");
    expect(p).toMatchObject({ tone: "red", label: "Can't check media tools" });
    expect(p.detail).toContain("Couldn't ask the PC about its media tools.");
    expect(p.detail).toContain("The PC didn't answer.");
    expect(readinessPill(null, null).tone).toBe("unknown");
  });

  it("why rendering is off", () => {
    expect(renderOffReason({ shotcut: failed("x"), mediaForge: ok, ffmpegFound: true })).toBeNull();
    expect(renderOffReason({ shotcut: ok, mediaForge: starting, ffmpegFound: true })).toMatch(/turns on in a few seconds/);
    expect(renderOffReason({ shotcut: ok, mediaForge: unknown, ffmpegFound: true })).toMatch(/turns on in a few seconds/);
    expect(renderOffReason({ shotcut: ok, mediaForge: failed("x"), ffmpegFound: true })).toMatch(/didn't start/);
    expect(renderOffReason({ shotcut: ok, mediaForge: ok, ffmpegFound: false })).toMatch(/ffmpeg isn't installed/);
    expect(renderOffReason(null)).toMatch(/Checking/);
  });

  it("blocked (tool use set to Deny / kill switch): a plain reason, never 'starting' forever", () => {
    const why = "The kill switch is on, so the media tools on the PC aren't started.";
    const blocked = { enabled: true, healthy: false, tools: 0, error: why, status: "blocked" as const };
    const p = readinessPill({ shotcut: blocked, mediaForge: blocked, ffmpegFound: true }, null);
    expect(p).toMatchObject({ tone: "amber", label: "Media tools paused" });
    expect(p.detail).toContain(why);
    expect(p.label).not.toMatch(/Starting/);
    noMcp(p);
    expect(renderOffReason({ shotcut: ok, mediaForge: blocked, ffmpegFound: true })).toBe(`Rendering is off. ${why}`);
    // No reason sent: still plain.
    expect(renderOffReason({ shotcut: ok, mediaForge: { ...blocked, error: null }, ffmpegFound: true })).toMatch(/^Rendering is off\. Tool use is paused on the PC/);
    // Shotcut blocked alone: green, called off, not "starting".
    const g = readinessPill({ shotcut: blocked, mediaForge: ok, ffmpegFound: true }, null);
    expect(g.tone).toBe("green");
    expect(g.detail).toContain("Shotcut is off");
  });
});

describe("preview source", () => {
  const m = addClip(addClip(manifest(), V1), IMG);
  const base = { assets: ASSETS, manifest: m, renders: [], previewMode: "working" as const, selection: null };
  it("working: selected asset, else selected clip (with its timeline start), else the first clip", () => {
    expect(previewSource({ ...base, selection: { kind: "asset", id: "a-mus" } })).toMatchObject({ kind: "asset", asset: { id: "a-mus" } });
    expect(previewSource({ ...base, selection: { kind: "clip", id: m.clips[1].id } })).toMatchObject({ kind: "clip", clipStart: 10, asset: { id: "a-img" } });
    expect(previewSource(base)).toMatchObject({ kind: "clip", clipStart: 0 });
    expect(previewSource({ ...base, manifest: manifest() })).toBeNull();
  });
  it("final: selected render, else the latest; none → null", () => {
    const r = (id: string) => ({ id, project: "demo", planId: "p", path: `C:\\r\\${id}.mp4`, durationSec: 1, width: 1, height: 1, sizeBytes: 1, loudnessLufs: null, verify: { ok: true as const, checks: [] }, createdAt: "t" });
    expect(previewSource({ ...base, previewMode: "final" })).toBeNull();
    expect(previewSource({ ...base, previewMode: "final", renders: [r("new"), r("old")] })).toMatchObject({ kind: "render", render: { id: "new" } });
    expect(previewSource({ ...base, previewMode: "final", renders: [r("new"), r("old")], selection: { kind: "render", id: "old" } })).toMatchObject({ render: { id: "old" } });
  });
});

describe("director chat request", () => {
  it("history = last 10 finished turns as user/assistant", () => {
    const chat = Array.from({ length: 14 }, (_, i) => ({ id: String(i), role: (i % 2 ? "director" : "nic") as "nic" | "director", text: `m${i}`, at: "t" }));
    chat.push({ id: "live", role: "director", text: "partial", at: "t", streaming: true } as (typeof chat)[number]);
    const h = chatHistory(chat);
    expect(h).toHaveLength(10);
    expect(h[0]).toEqual({ role: "user", content: "m4" });
    expect(h[9]).toEqual({ role: "assistant", content: "m13" });
  });
  it("the director_turn request carries the line, history, context and stream id only (no Tony routing)", () => {
    expect(directorRequest("hi", [{ role: "user", content: "a" }, { role: "assistant", content: "b" }], "ctx", "sid")).toEqual({ text: "hi", history: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }], context: "ctx", streamId: "sid" });
    const r = directorRequest("hi", [], "ctx", "sid") as unknown as Record<string, unknown>;
    for (const k of ["role", "explicit", "routeKind", "noDelegate", "askCards"]) expect(r[k]).toBeUndefined();
  });
  it("context carries the project, assets, the manifest and the action contract", () => {
    const c = buildDirectorContext(project({ source: { from: "brainstorm", refId: "n1", brief: "30s teaser" } }), ASSETS, manifest());
    expect(c).toContain("PROJECT: Demo (slug demo) · status editing");
    expect(c).toContain("Brief (from brainstorm): 30s teaser");
    expect(c).toContain("a-v1 · a-v1.mp4 · video · role clip · 10s · 1920×1080");
    expect(c).toContain('"revision":3');
    expect(c).toContain("```director-action");
    expect(c).toMatch(/Never claim a render ran/);
    expect(c).toMatch(/CPU-only/);
  });
});
