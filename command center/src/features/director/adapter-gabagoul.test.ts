/**
 * Gabagoul's Director adapter: the brief turn goes to `director_brief_turn` (desktop: native; phone:
 * the PC through the Director inbox, so the Gemini key stays on the PC), the provider comes from
 * Settings (default Gemini), and the shot list is filled through `applyDirectorActions` with a
 * `populate_shot_list`: the same path a Director reply takes. All host calls are mocked here.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const xcmd = vi.fn(async () => ({ raw: "{}", provider: "gemini", providerId: "gemini:x", latencyMs: 1 }));
const viaDesktop = vi.fn(async () => ({ raw: "{}", provider: "gemini", providerId: "gemini:x", latencyMs: 1 }));
let phone = false;
let settings: Record<string, unknown> = {};
const store = {
  state: { slug: "pendant" as string | null, manifest: {} as unknown },
  createProject: vi.fn(async (title: string) => ({ slug: "pendant", title })),
  editManifest: vi.fn(),
  flushSave: vi.fn(async () => true),
  updateProject: vi.fn(async () => true),
  applyDirectorActions: vi.fn(async () => ["Shot list: 2 slots"]),
};

vi.mock("@/lib/native-ext", () => ({ xcmd }));
vi.mock("@/stores/settings", () => ({ useSettings: { getState: () => settings } }));
const transcribeWav = vi.fn(async (_wav: Uint8Array): Promise<string> => " a moody TikTok ");
vi.mock("@/features/voice/engines", () => ({ transcribeWav }));
/** The callback the dictation hook gave the recorder for its 90 s safety cap. */
let recorderAutoStop: ((wav: Uint8Array | null) => void) | undefined;
vi.mock("@/features/language/audio", () => ({
  useRecorder: (cb?: (wav: Uint8Array | null) => void) => {
    recorderAutoStop = cb;
    return { state: "idle", level: 0, start: vi.fn(), stop: vi.fn(async () => new Uint8Array([1])) };
  },
}));
// The hook's one useState, outside a React render.
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), useState: (v: unknown) => [v, () => undefined] }));
const pushToast = vi.fn();
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: pushToast }) } }));
vi.mock("./remote", () => ({ directorViaDesktop: () => phone, viaDesktop }));
vi.mock("./director-chat", () => ({ sendDirectorTurn: vi.fn(async () => true) }));
vi.mock("./director-store", () => ({
  useDirector: { getState: () => store.state },
  createProject: store.createProject,
  editManifest: store.editManifest,
  flushSave: store.flushSave,
  updateProject: store.updateProject,
  applyDirectorActions: store.applyDirectorActions,
}));

const { gabagoulDirectorAdapter: a, registerGabagoulDirectorAdapter, PHONE_ATTACH_BYTES, DESKTOP_ATTACH_BYTES, TRANSCRIBE_TIMEOUT_MS, TRANSCRIBE_TIMEOUT_MESSAGE } = await import("./adapter-gabagoul");
const { directorAdapter } = await import("./adapter");
const { briefRequest } = await import("./brief-contract");

beforeEach(() => {
  vi.clearAllMocks();
  phone = false;
  settings = {};
});

describe("Gabagoul Director adapter", () => {
  it("registers itself with the Director", () => {
    registerGabagoulDirectorAdapter();
    expect(directorAdapter()).toBe(a);
  });

  it("reads Brief assistant from Settings, Gemini by default", () => {
    expect(a.briefAssistant.provider()).toBe("gemini");
    settings = { director: { briefAssistant: "local" } };
    expect(a.briefAssistant.provider()).toBe("local");
    settings = { director: { briefAssistant: "openai" } };
    expect(a.briefAssistant.provider()).toBe("gemini");
  });

  it("desktop: a native director_brief_turn; phone: the same command on the PC (never Google from the phone)", async () => {
    const req = briefRequest("gemini", [{ role: "nic", text: "a TikTok" }]);
    await a.briefAssistant.turn(req);
    expect(xcmd).toHaveBeenCalledWith("director_brief_turn", { req });
    expect(viaDesktop).not.toHaveBeenCalled();
    phone = true;
    await a.briefAssistant.turn(req);
    expect(viaDesktop).toHaveBeenCalledWith("director_brief_turn", { req });
    expect(a.briefAssistant.maxAttachBytes()).toBe(PHONE_ATTACH_BYTES);
    phone = false;
    expect(a.briefAssistant.maxAttachBytes()).toBe(DESKTOP_ATTACH_BYTES);
  });

  it("fills the shot list through populate_shot_list, then saves", async () => {
    const slots = [{ id: "s1", label: "Hook", instructions: "", kind: "video" as const, targetSec: 3, framing: "closeup" as const, action: "", source: "film" as const, phoneTips: [] }];
    expect(await a.storage.fillShotList(slots)).toBe(true);
    expect(store.applyDirectorActions).toHaveBeenCalledWith([{ type: "populate_shot_list", slots }], "pendant");
    expect(store.flushSave).toHaveBeenCalled();
    store.state.slug = null;
    expect(await a.storage.fillShotList(slots)).toBe(false);
    store.state.slug = "pendant";
  });

  it("creates the project with the plan's template and saves the brief", async () => {
    expect(await a.storage.createProject("New pendant", "edit")).toBe("pendant");
    expect(store.createProject).toHaveBeenCalledWith("New pendant", "edit");
    const brief = { idea: "x" } as never;
    expect(await a.storage.saveBrief(brief)).toBe(true);
    expect(store.updateProject).toHaveBeenCalledWith({ brief });
  });

  it("dictation: a tap on stop transcribes; a recording the 90 s cap ended is transcribed too, not dropped", async () => {
    const heard = vi.fn();
    const d = a.media.useDictation(heard);
    expect(await d.stop()).toBe("a moody TikTok");
    expect(recorderAutoStop).toBeTypeOf("function");
    recorderAutoStop!(new Uint8Array([1, 2]));
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith("a moody TikTok"));
    recorderAutoStop!(null);
    await vi.waitFor(() => expect(heard).toHaveBeenLastCalledWith(null));
  });

  it("dictation: Whisper that never answers ends in a plain message, not an endless spinner", async () => {
    vi.useFakeTimers();
    try {
      transcribeWav.mockImplementationOnce(() => new Promise<string>(() => undefined));
      const p = a.media.useDictation().stop();
      const settled = expect(p).rejects.toThrow(TRANSCRIBE_TIMEOUT_MESSAGE);
      await vi.advanceTimersByTimeAsync(TRANSCRIBE_TIMEOUT_MS + 1);
      await settled;
    } finally {
      vi.useRealTimers();
    }
  });

  it("notify: a host toast (used once the panel is gone)", () => {
    a.notify("The project opened, but the shot list didn't save.");
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ body: "The project opened, but the shot list didn't save.", tone: "error" }));
  });
});
