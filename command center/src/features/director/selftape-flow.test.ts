/**
 * URGENT (2026-12-01): "Self-tape audition" → title → Start never left the first screen on the S22.
 *
 * Cause: the Android app is Tauri too, so the Director page called `media_project_create` on the
 * PHONE's own Rust, which builds the project under os_core::MEDIA_ROOT (`G:\ai-hub\media`): a
 * relative path on Android that can't be created ("Read-only file system"). The rejection was
 * swallowed by the Start form (try/finally, no catch), so the spinner stopped and nothing else
 * happened: a dead button. The phone now runs every Director command on the desktop through the
 * gateway inbox (remote.ts), and Start shows a plain error with Retry, a busy state and a timeout.
 *
 * These run the real api.ts → remote.ts → inbox path against a fake desktop (the phone), and the
 * same flow through the desktop's own invoke (the PC app).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaProject, TimelineManifest } from "./contract";
import { manifest as mkManifest, project as mkProject } from "./fixtures.test-util";

let phone = true;
const native = vi.fn();
vi.mock("@/lib/platform", async (orig) => ({
  ...(await orig<typeof import("@/lib/platform")>()),
  isTauri: () => true,
  isAndroidApp: () => phone,
  native: (cmd: string, args?: Record<string, unknown>) => native(cmd, args),
  onNativeEvent: vi.fn(async () => () => undefined),
}));
vi.mock("@/lib/native-ext", async (orig) => ({
  ...(await orig<typeof import("@/lib/native-ext")>()),
  onExtEvent: vi.fn(async () => () => undefined),
}));
const toast = vi.fn();
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: toast }) } }));

// The gateway inbox, as the phone sees it.
const posted: { kind: string; payload: { cmd: string; args?: Record<string, unknown> } }[] = [];
let desktopUp = true;
let postError: unknown = null;
// What the phone's wait for the desktop comes to, when a test sets it (else the fake desktop runs).
let waitOverride: Record<string, unknown> | null = null;
let cancelAnswer: "cancelled" | "taken" | "failed" = "cancelled";
const cancelled: string[] = [];
vi.mock("@/features/dispatcher/dispatch", async (orig) => {
  const real = await orig<typeof import("@/features/dispatcher/dispatch")>();
  return {
    postMayHaveQueued: real.postMayHaveQueued,
    postInboxItem: vi.fn(async (kind: string, payload: { cmd: string; args?: Record<string, unknown> }) => {
      if (postError) throw postError;
      posted.push({ kind, payload });
      return { id: `q-${posted.length}`, status: "pending" };
    }),
    cancelDesktopItem: vi.fn(async (id: string) => {
      cancelled.push(id);
      return cancelAnswer;
    }),
    awaitDesktopItem: vi.fn(async (id: string) => {
      if (waitOverride) return waitOverride;
      if (!desktopUp) return { state: "unclaimed" };
      const { payload } = posted[Number(id.slice(2)) - 1];
      try {
        return { state: "done", result: { value: await desktop(payload.cmd, payload.args ?? {}) } };
      } catch (e) {
        throw e instanceof Error ? e : new Error(String(e));
      }
    }),
  };
});

const block = (o: unknown) => "```director-action\n" + JSON.stringify(o) + "\n```";
const SHOTS = {
  type: "populate_shot_list",
  slots: [
    { id: "s1", label: "Slate", kind: "video", targetSec: 5, framing: "medium", action: "name, role, agency to camera", source: "film", phoneTips: ["eye level", "window light"] },
    { id: "s2", label: "The take", kind: "video", targetSec: 80, framing: "closeup", action: "the scene, reader off camera left", source: "film", phoneTips: ["lock focus", "1080p 30"] },
  ],
};

// A fake desktop: the PC's projects, in memory.
let projects: MediaProject[] = [];
let manifests: Record<string, TimelineManifest> = {};
let turnReply = "Here's your self-tape plan.\n" + block(SHOTS);
let turnHang = false;
let createError: string | null = null;
async function desktop(cmd: string, a: Record<string, unknown>): Promise<unknown> {
  const slug = a.slug as string;
  switch (cmd) {
    case "media_projects":
      return projects;
    case "media_project_create": {
      if (createError) throw new Error(createError);
      const s = String(a.title).toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const p = mkProject({ slug: s, title: String(a.title), status: "brief" });
      projects.push(p);
      manifests[s] = mkManifest({ project: s, revision: 1 });
      return p;
    }
    case "media_project_get":
      return { project: projects.find((p) => p.slug === slug), assets: [], manifest: manifests[slug], renders: [] };
    case "media_manifest_save": {
      const m = a.manifest as TimelineManifest;
      manifests[slug] = { ...m, revision: m.revision + 1 };
      return manifests[slug];
    }
    case "media_project_update": {
      const p = projects.find((x) => x.slug === slug)!;
      Object.assign(p, a.brief ? { brief: a.brief } : {});
      return p;
    }
    case "media_chat_log":
      return [];
    case "media_review_get":
      return { rounds: [], openDecisions: [] };
    case "media_deliverables_get":
    case "media_transcript_lines":
      return [];
    case "media_style_get":
      return { version: 1, entries: [] };
    case "director_turn":
      if (turnHang) return new Promise(() => undefined);
      return { answer: turnReply, providerId: "local", latencyMs: 5, answeredBy: "director" };
    default:
      throw new Error(`fake desktop: ${cmd} not expected`);
  }
}

const store = await import("./director-store");
const { startFromPreset } = await import("./launcher");
const { sendDirectorTurn, TURN_TIMEOUT_MS } = await import("./director-chat");
const { EmptyStateView, StartCard, runStart, START_FAILED_MESSAGE, START_NATIVE_MESSAGE, START_TIMEOUT_MESSAGE, startErrorText } = await import("./EmptyState");
const remote = await import("./remote");
const { api } = await import("./api");
const st = () => store.useDirector.getState();

beforeEach(() => {
  phone = true;
  desktopUp = true;
  postError = null;
  waitOverride = null;
  cancelAnswer = "cancelled";
  cancelled.length = 0;
  createError = null;
  turnHang = false;
  turnReply = "Here's your self-tape plan.\n" + block(SHOTS);
  posted.length = 0;
  projects = [];
  manifests = {};
  native.mockReset();
  native.mockImplementation((cmd: string, args?: Record<string, unknown>) => desktop(cmd, args ?? {}));
  toast.mockReset();
  store.resetDirectorStore();
});
afterEach(() => vi.useRealTimers());

const shotLabels = () => st().manifest?.shotList.map((s) => s.label) ?? [];

describe("Self-tape audition: title → Start → shot list → film it", () => {
  it("phone: every call goes to the desktop through the inbox, none to the phone's own Rust", async () => {
    expect(await startFromPreset("self_tape", "Sam audition")).toBe(true);
    // The project opened at once with the self-tape template's slots …
    expect(st().slug).toBe("sam-audition");
    expect(st().manifest?.outputs.map((o) => o.platform)).toEqual(["self_tape"]);
    // … and the Director's reply replaces them with its shot list.
    await vi.waitFor(() => expect(shotLabels()).toEqual(["Slate", "The take"]));
    expect(st().chatBusy).toBe(false);
    expect(native).not.toHaveBeenCalled();
    expect(posted.every((p) => p.kind === "director" && remote.isPhoneDirectorCmd(p.payload.cmd))).toBe(true);
    expect(posted.map((p) => p.payload.cmd)).toEqual(expect.arrayContaining(["media_project_create", "media_project_get", "media_manifest_save", "media_project_update", "director_turn"]));
    expect(projects[0].brief).toMatchObject({ idea: "Sam audition", platform: "self_tape" });
    // Continue: the filming checklist (recording) saves through the desktop too.
    posted.length = 0;
    store.toggleShotFilmed("s1");
    expect(await store.flushSave()).toBe(true);
    expect(posted.map((p) => p.payload.cmd)).toEqual(["media_manifest_save"]);
    expect(manifests["sam-audition"].shotList.find((s) => s.id === "s1")?.filmed).toBe(true);
  });

  it("desktop: the same flow on the PC's own invoke, never the inbox", async () => {
    phone = false;
    expect(await startFromPreset("self_tape", "Sam audition")).toBe(true);
    await vi.waitFor(() => expect(shotLabels()).toEqual(["Slate", "The take"]));
    expect(posted).toEqual([]);
    expect(native.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(["media_project_create", "director_turn"]));
  });

  it("a Director turn that fails leaves the project open with a plain error and a Retry that works", async () => {
    turnReply = "";
    expect(await startFromPreset("self_tape", "Sam audition")).toBe(true);
    await vi.waitFor(() => expect(st().chatBusy).toBe(false));
    const failed = st().chat.find((m) => m.role === "director")!;
    expect(failed.text).toMatch(/no reply/i);
    expect(failed.retry).toMatch(/self-tape/);
    turnReply = "Got it.\n" + block(SHOTS);
    expect(await sendDirectorTurn(failed.retry!)).toBe(true);
    expect(shotLabels()).toEqual(["Slate", "The take"]);
  });

  it("a Director turn that never answers times out instead of spinning forever", async () => {
    turnHang = true;
    expect(await startFromPreset("self_tape", "Sam audition")).toBe(true);
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(TURN_TIMEOUT_MS + 10);
    vi.useRealTimers();
    await vi.waitFor(() => expect(st().chatBusy).toBe(false));
    const failed = st().chat.find((m) => m.role === "director")!;
    expect(failed.text).toMatch(/^The Director couldn't answer: it took too long/);
    expect(failed.retry).toBeTruthy();
    // The template's slots are still there to film from.
    expect(shotLabels()).toEqual(["Clip A", "Clip B", "Slate"]);
  });
});

describe("the phone's failure paths say what happened", () => {
  it("no desktop app: Start rejects with a plain sentence and nothing opens", async () => {
    desktopUp = false;
    await expect(startFromPreset("self_tape", "Sam audition")).rejects.toThrow(remote.NO_DESKTOP_MESSAGE);
    expect(st().slug).toBeNull();
    expect(startErrorText(new Error(remote.NO_DESKTOP_MESSAGE))).toBe(remote.NO_DESKTOP_MESSAGE);
  });

  it("the old bug's error reads as plain words", () => {
    expect(startErrorText(new Error("create G:\\ai-hub\\media\\projects\\sam\\raw: Read-only file system (os error 30)"))).toBe(START_NATIVE_MESSAGE);
    expect(startErrorText("give the project a title (up to 120 characters)")).toBe("Couldn't start the project: give the project a title (up to 120 characters).");
  });

  it("a desktop-only step is refused on the phone before anything is sent", async () => {
    await expect(api.renderExecute({ slug: "s", planId: "p" } as never)).rejects.toThrow(remote.DESKTOP_ONLY_MESSAGE);
    await expect(api.reveal({ path: "C:\\" })).rejects.toThrow(remote.DESKTOP_ONLY_MESSAGE);
    await expect(api.voiceoverSave({ slug: "s", bytes: new Uint8Array(1), mime: "audio/webm" })).rejects.toThrow(remote.DESKTOP_ONLY_MESSAGE);
    // PC paths and the PC's own in-memory upload stay off the phone (it stages by upload id).
    await expect(api.ingestPaths({ slug: "s", paths: ["C:\\x.mp4"], role: "clip" })).rejects.toThrow(remote.DESKTOP_ONLY_MESSAGE);
    await expect(api.ingestBegin({ slug: "s", name: "a.mp4", sizeBytes: 3, role: "clip" })).rejects.toThrow(remote.DESKTOP_ONLY_MESSAGE);
    await expect(api.ingestFinish({ uploadId: "u" })).rejects.toThrow(remote.DESKTOP_ONLY_MESSAGE);
    expect(posted).toEqual([]);
    expect(native).not.toHaveBeenCalled();
  });

  it("staging a phone upload is allowed and waits longer for the PC", () => {
    expect(remote.isPhoneDirectorCmd("media_ingest_upload")).toBe(true);
    expect(remote.remoteCapMs("media_ingest_upload")).toBe(remote.REMOTE_STAGE_CAP_MS);
    expect(remote.REMOTE_STAGE_CAP_MS).toBeGreaterThanOrEqual(120_000);
    expect(remote.remoteCapMs("director_turn")).toBe(remote.REMOTE_TURN_CAP_MS);
    expect(remote.remoteCapMs("media_projects")).toBe(remote.REMOTE_CAP_MS);
  });

  it("an unreachable gateway and a refused command map to plain sentences", async () => {
    const { GatewayError } = await import("@/lib/gateway");
    postError = new GatewayError("network", undefined, "network");
    await expect(remote.viaDesktop("media_projects")).rejects.toThrow(remote.UNSURE_MESSAGE);
    postError = new GatewayError("400 Bad Request", 400, "http");
    await expect(remote.viaDesktop("media_projects")).rejects.toThrow(remote.DESKTOP_ONLY_MESSAGE);
    postError = new GatewayError("404 Not Found", 404, "http");
    await expect(remote.viaDesktop("media_projects")).rejects.toThrow(remote.GATEWAY_TOO_OLD_MESSAGE);
  });

  it("out of time: an item the PC never started is taken back, so a Retry can't run it twice", async () => {
    waitOverride = { state: "timeout", claimed: false, polled: true, lastPollOk: true, busy: true };
    await expect(api.projectCreate({ title: "Sam audition" })).rejects.toThrow(remote.SLOW_MESSAGE);
    expect(cancelled).toEqual(["q-1"]);
    cancelAnswer = "taken";
    await expect(api.projectCreate({ title: "Sam audition" })).rejects.toThrow(remote.STILL_WORKING_MESSAGE);
    cancelAnswer = "failed";
    await expect(api.projectCreate({ title: "Sam audition" })).rejects.toThrow(remote.UNSURE_MESSAGE);
    // One the PC already started is never taken back: it may still land.
    cancelled.length = 0;
    waitOverride = { state: "timeout", claimed: true, polled: true, lastPollOk: true, busy: true };
    await expect(api.turn({ req: { text: "x", history: [], context: "", streamId: "s" } } as never)).rejects.toThrow(remote.STILL_WORKING_MESSAGE);
    expect(cancelled).toEqual([]);
  });

  it("the PC's failsafe reads as plain words; other refusal codes stay for the store", async () => {
    expect(remote.plainDesktopError("HARD_LOCKED: the remote failsafe locked the app on the PC; nothing was done.")).toBe(remote.HARD_LOCKED_MESSAGE);
    expect(remote.plainDesktopError("STALE_REVISION: manifest is at 5, got 3")).toBe("STALE_REVISION: manifest is at 5, got 3");
    createError = "HARD_LOCKED: the remote failsafe locked the app on the PC; nothing was done.";
    expect(await runStart(() => startFromPreset("self_tape", "Sam audition"))).toBe(remote.HARD_LOCKED_MESSAGE);
  });

  it("a desktop refusal comes back as its own text", async () => {
    createError = "give the project a title (up to 120 characters)";
    await expect(api.projectCreate({ title: "x" })).rejects.toThrow(createError);
  });
});

describe("Start form: busy, error + Retry, timeout", () => {
  const card = (p: Partial<Parameters<typeof StartCard>[0]> = {}) =>
    renderToStaticMarkup(createElement(StartCard, { label: "Self-tape audition", hint: "16:9", open: true, busy: false, title: "Sam audition", onToggle: () => undefined, onTitle: () => undefined, onSubmit: () => undefined, ...p }));

  it("idle shows Start; busy shows Starting… and is disabled; an error shows it with Retry", () => {
    expect(renderToStaticMarkup(createElement(EmptyStateView, { onQuickStart: async () => undefined, onPreset: async () => true, board: null }))).toContain("Self-tape audition");
    expect(card()).toMatch(/>Start<\/button>/);
    const busy = card({ busy: true });
    expect(busy).toContain("Starting…");
    expect(busy).toMatch(/<button type="submit" disabled=""/);
    expect(busy).toContain('aria-busy="true"');
    const failed = card({ error: remote.NO_DESKTOP_MESSAGE, note: "Start sends the Director: …" });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("isn&#x27;t answering");
    expect(failed).toMatch(/>Retry<\/button>/);
    expect(failed).not.toContain("Start sends the Director"); // the error replaces the note
  });

  it("runStart: opened → null; refused / thrown / false → a sentence; a hang → the timeout line", async () => {
    expect(await runStart(async () => true)).toBeNull();
    expect(await runStart(async () => undefined)).toBeNull(); // a quick start resolves with the project
    expect(await runStart(async () => false)).toBe(START_FAILED_MESSAGE);
    expect(await runStart(async () => Promise.reject(new Error(remote.NO_DESKTOP_MESSAGE)))).toBe(remote.NO_DESKTOP_MESSAGE);
    expect(
      await runStart(() => {
        throw new Error("create G:\\ai-hub\\media\\projects\\x\\raw: Read-only file system (os error 30)");
      }),
    ).toBe(START_NATIVE_MESSAGE);
    vi.useFakeTimers();
    const hang = runStart(() => new Promise(() => undefined), 1000);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await hang).toBe(START_TIMEOUT_MESSAGE);
  });

  it("the phone's full Start through runStart with no desktop gives the plain line, then Retry works once it's up", async () => {
    desktopUp = false;
    expect(await runStart(() => startFromPreset("self_tape", "Sam audition"))).toBe(remote.NO_DESKTOP_MESSAGE);
    desktopUp = true;
    expect(await runStart(() => startFromPreset("self_tape", "Sam audition"))).toBeNull();
    await vi.waitFor(() => expect(shotLabels()).toEqual(["Slate", "The take"]));
  });
});
