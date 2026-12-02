/**
 * The phone polish, wired into the real components and the real store (phone-polish.test.ts
 * drives the pieces directly):
 *  - StudioBar starts the re-check on mount, with the readiness poll's own refresh.
 *  - MiniTimeline hides the voiceover recorder on the phone (its take would be lost at Save) and
 *    keeps it on the PC.
 *  - The real director-store: switching projects never leaves the previous project's content under
 *    the new slug, so a failed open is re-read on return; a failed project list is remembered apart
 *    from the shared error and re-read even once a project opened; a list that loads clears it.
 * Host calls are mocked; effects are collected and run by hand (the test renders on the server).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectorAdapter, DirectorRemote } from "./adapter";

let phone = true;
const effects: (() => unknown)[] = [];
const refresh = vi.fn();
const recheckStarts: { readiness: () => void }[] = [];

vi.mock("react", async (importOriginal) => {
  const real = await importOriginal<typeof import("react")>();
  // Effects don't run in a server render: collect them, the test runs them.
  return { ...real, default: real, useEffect: (fn: () => unknown) => void effects.push(fn) };
});
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: vi.fn() }) } }));
vi.mock("@/lib/platform", () => ({ onNativeEvent: vi.fn(async () => () => undefined), isTauri: () => true, isAndroidApp: () => phone }));
vi.mock("@/stores/nav", () => ({ useNav: Object.assign(() => () => undefined, { getState: () => ({ go: () => undefined }) }) }));
vi.mock("@/lib/use-poll", () => ({ usePoll: () => ({ data: null, error: null, loading: false, refresh }) }));
vi.mock("@/sections/settings/settings-tab", () => ({ requestSettingsTab: vi.fn() }));
vi.mock("./BatonPill", () => ({ BatonPill: () => null }));
vi.mock("./comfy-store", () => ({ COMFY_STATUS_POLL_MS: 5000, refreshComfy: vi.fn(async () => undefined) }));
vi.mock("./VoiceoverRecorder", () => ({ VoiceoverRecorder: () => createElement("span", null, "VOICEOVER-RECORDER") }));
vi.mock("./recheck", async (importOriginal) => {
  const real = await importOriginal<typeof import("./recheck")>();
  return {
    ...real,
    startDirectorRecheck: (deps: { readiness: () => void }) => {
      recheckStarts.push(deps);
      return () => undefined;
    },
  };
});
vi.mock("@/features/cloud/DrivePickerModal", () => ({ DrivePickerModal: () => null }));
vi.mock("./remote", () => ({ directorViaDesktop: () => phone, viaDesktop: vi.fn() }));
vi.mock("./api", () => ({
  api: { projectGet: vi.fn(), projects: vi.fn(), chatLog: vi.fn(async () => []), reviewGet: vi.fn(async () => null), deliverablesGet: vi.fn(async () => []), readiness: vi.fn(), projectSave: vi.fn() },
  fileSrc: () => "",
  ingestFile: vi.fn(),
  onDirectorEvent: vi.fn(async () => () => undefined),
}));

const React = (await vi.importActual<{ default: { useSyncExternalStore: (...a: unknown[]) => unknown } }>("react")).default;
const { registerDirectorAdapter } = await import("./adapter");
const { StudioBar } = await import("./StudioBar");
const { MiniTimeline } = await import("./MiniTimeline");
const { upgradeManifest } = await import("./manifest");
const { recheckReads } = await import("./recheck");
const { api } = await import("./api");
const store = await import("./director-store");
const { remoteThumbs, thumbKey } = await import("./remote-thumbs");
const { Thumb } = await import("./StagingBin");

const UNSURE = "Couldn't confirm the PC got that. Check the Director on the PC before trying again.";
const isConn = (m: string) => m.startsWith("Couldn't confirm") || m.startsWith("Couldn't reach");
const fakeRemote = (): DirectorRemote => ({ active: () => phone, thumbnail: vi.fn(async () => null), onReconnect: () => () => undefined, isConnectionError: isConn });
const fakeAdapter = () => ({ media: {}, storage: {}, model: {}, briefAssistant: {}, notify: vi.fn(), remote: fakeRemote() }) as unknown as DirectorAdapter;

/** A server render that reads the live zustand state (not its initial one). */
function liveRender(el: ReturnType<typeof createElement>): string {
  const real = React.useSyncExternalStore;
  React.useSyncExternalStore = (s: unknown, g: unknown) => real(s, g, g);
  try {
    return renderToStaticMarkup(el);
  } finally {
    React.useSyncExternalStore = real;
  }
}
const manifestOf = (project: string) => upgradeManifest({ version: 1, project, revision: 1, clips: [], audio: [], clipAudioVolume: 1, output: { aspect: "9:16", loudnessLufs: -14, maxSizeMb: null, name: "cut" }, shotList: [], updatedBy: "nic", updatedAt: "t" } as never);
const projectOf = (slug: string) => ({ slug, title: slug, status: "editing", root: "", createdAt: "t", updatedAt: "t", source: { from: "suite", refId: null, brief: null }, brief: null, speed: "rough" });
const loaded = (slug: string) => ({ project: projectOf(slug), assets: [], manifest: manifestOf(slug), renders: [] });

beforeEach(() => {
  phone = true;
  effects.length = 0;
  recheckStarts.length = 0;
  refresh.mockReset();
  store.resetDirectorStore();
  registerDirectorAdapter(fakeAdapter());
});
afterEach(() => {
  registerDirectorAdapter(null);
});

describe("StudioBar wires the re-check", () => {
  it("starts it on mount, and its readiness re-runs the readiness poll at once", () => {
    renderToStaticMarkup(createElement(StudioBar));
    expect(recheckStarts).toHaveLength(0); // only once mounted (an effect), not during render
    for (const fx of effects.splice(0)) fx();
    expect(recheckStarts).toHaveLength(1);
    expect(refresh).not.toHaveBeenCalled();
    recheckStarts[0].readiness();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("a mounted Thumb holds its thumbnail on screen", () => {
  it("asks for it and holds it while mounted; unmounting lets it go", () => {
    const a = { id: "a-1", project: "self-tape", kind: "video", name: "a-1.mp4", thumbPath: "G:/p/working/thumbs/a-1.jpg" } as never;
    const hold = vi.spyOn(remoteThumbs, "hold");
    const request = vi.spyOn(remoteThumbs, "request");
    try {
      renderToStaticMarkup(createElement(Thumb, { asset: a }));
      const cleanups = effects.splice(0).map((fx) => fx());
      expect(hold).toHaveBeenCalledWith(thumbKey(a));
      expect(request).toHaveBeenCalledTimes(1);
      const release = hold.mock.results[0].value as () => void;
      expect(cleanups).toContain(release);
    } finally {
      hold.mockRestore();
      request.mockRestore();
      remoteThumbs.clear();
    }
  });
});

describe("MiniTimeline: the voiceover recorder", () => {
  beforeEach(() => {
    store.useDirector.setState({ slug: "self-tape", manifest: manifestOf("self-tape"), assets: [], renders: [] });
  });
  it("is hidden on the phone (a take made there is lost at Save)", () => {
    const h = liveRender(createElement(MiniTimeline));
    expect(h).toContain("Clip audio");
    expect(h).not.toContain("VOICEOVER-RECORDER");
  });
  it("stays on the PC", () => {
    phone = false;
    expect(liveRender(createElement(MiniTimeline))).toContain("VOICEOVER-RECORDER");
  });
});

describe("the real store and the re-check", () => {
  const getMock = api.projectGet as unknown as ReturnType<typeof vi.fn>;
  const listMock = api.projects as unknown as ReturnType<typeof vi.fn>;

  it("switching from B to A whose open fails to connect: B's content is gone and A is re-read", async () => {
    getMock.mockResolvedValueOnce(loaded("b"));
    await store.openProject("b");
    expect(store.useDirector.getState().manifest?.project).toBe("b");

    getMock.mockRejectedValueOnce(new Error(UNSURE));
    await store.openProject("a");
    const s = store.useDirector.getState();
    expect(s).toMatchObject({ slug: "a", loading: false, manifest: null, project: null, assets: [], renders: [] });
    expect(recheckReads(s, isConn).project).toBe("a");

    // The re-read lands: A on screen, the error gone.
    getMock.mockResolvedValueOnce(loaded("a"));
    await store.openProject("a");
    expect(store.useDirector.getState()).toMatchObject({ slug: "a", error: null });
    expect(store.useDirector.getState().manifest?.project).toBe("a");
  });

  it("a cold start with the PC down: the list is re-read even after the project reopened, until it loads", async () => {
    listMock.mockRejectedValueOnce(new Error(UNSURE));
    getMock.mockRejectedValueOnce(new Error(UNSURE));
    await Promise.all([store.loadProjects(), store.openProject("a")]);
    let s = store.useDirector.getState();
    expect(recheckReads(s, isConn)).toEqual({ project: "a", projects: true });

    // Back online: the project reopens first (clearing the shared error); the list is still due.
    getMock.mockResolvedValueOnce(loaded("a"));
    await store.openProject("a");
    s = store.useDirector.getState();
    expect(s.error).toBeNull();
    expect(recheckReads(s, isConn)).toEqual({ project: null, projects: true });

    // Closing the project keeps it due too (the board would otherwise be empty with no error).
    store.closeProject();
    expect(recheckReads(store.useDirector.getState(), isConn).projects).toBe(true);

    listMock.mockResolvedValueOnce([projectOf("a")]);
    await store.loadProjects();
    s = store.useDirector.getState();
    expect(s.projects).toHaveLength(1);
    expect(s.projectsError).toBeNull();
    expect(recheckReads(s, isConn).projects).toBe(false);
  });

  it("a list that loads with no project open clears the board's error; with one open, the project's error stays", async () => {
    store.useDirector.setState({ slug: null, error: UNSURE, projectsError: UNSURE });
    listMock.mockResolvedValueOnce([]);
    await store.loadProjects();
    expect(store.useDirector.getState()).toMatchObject({ error: null, projectsError: null, projectsLoaded: true });

    store.useDirector.setState({ slug: "a", error: "no media project \"a\"", projectsError: UNSURE });
    listMock.mockResolvedValueOnce([]);
    await store.loadProjects();
    expect(store.useDirector.getState()).toMatchObject({ error: "no media project \"a\"", projectsError: null });
  });

  it("a list that fails for a real reason is not re-read", async () => {
    listMock.mockRejectedValueOnce(new Error("media root is not a folder"));
    await store.loadProjects();
    expect(recheckReads(store.useDirector.getState(), isConn).projects).toBe(false);
  });
});
