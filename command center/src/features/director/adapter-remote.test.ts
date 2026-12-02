/**
 * Gabagoul's `remote` part of the Director adapter (the phone: projects live on the PC):
 * thumbnails come from the PC's `media_thumb_data` through the Director inbox, only on the phone;
 * the reconnect signal is the app's own "gateway back" one; and only the connection failures
 * (not a refusal of the work) count as connection errors. Host calls are mocked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

let phone = true;
const viaDesktop = vi.fn(async (_cmd: string, _args?: Record<string, unknown>): Promise<unknown> => "data:image/jpeg;base64,/9j/AA==");
const onGatewayBack = vi.fn((_fn: () => void) => () => undefined);

vi.mock("@/lib/native-ext", () => ({ xcmd: vi.fn() }));
vi.mock("@/stores/settings", () => ({ useSettings: { getState: () => ({}) } }));
vi.mock("@/features/voice/engines", () => ({ transcribeWav: vi.fn() }));
vi.mock("@/features/language/audio", () => ({ useRecorder: () => ({ state: "idle", level: 0, start: vi.fn(), stop: vi.fn() }) }));
vi.mock("@/features/reminders/notify", () => ({ useToasts: { getState: () => ({ push: vi.fn() }) } }));
vi.mock("@/features/lifecycle/health-store", () => ({ onGatewayBack }));
vi.mock("./remote", async (orig) => ({ ...(await orig<typeof import("./remote")>()), directorViaDesktop: () => phone, viaDesktop }));
vi.mock("./director-chat", () => ({ sendDirectorTurn: vi.fn() }));
vi.mock("./director-store", () => ({ useDirector: { getState: () => ({}) }, createProject: vi.fn(), editManifest: vi.fn(), flushSave: vi.fn(), updateProject: vi.fn(), applyDirectorActions: vi.fn() }));

const { gabagoulDirectorAdapter: a } = await import("./adapter-gabagoul");
const remote = await import("./remote");

beforeEach(() => {
  vi.clearAllMocks();
  phone = true;
});

describe("Gabagoul adapter: remote (the phone)", () => {
  it("is active on the phone only", () => {
    expect(a.remote?.active()).toBe(true);
    phone = false;
    expect(a.remote?.active()).toBe(false);
  });

  it("asks the PC for one thumbnail by slug and asset id (never a path)", async () => {
    await expect(a.remote!.thumbnail("self-tape", "a-k3x9")).resolves.toBe("data:image/jpeg;base64,/9j/AA==");
    expect(viaDesktop).toHaveBeenCalledTimes(1);
    expect(viaDesktop).toHaveBeenCalledWith("media_thumb_data", { slug: "self-tape", assetId: "a-k3x9" });
    expect(remote.PHONE_DIRECTOR_CMDS).toContain("media_thumb_data");
  });

  it("keeps anything but an image data: URL off the screen", async () => {
    viaDesktop.mockResolvedValueOnce("http://evil.example/x.jpg");
    await expect(a.remote!.thumbnail("s", "a-1")).resolves.toBeNull();
    viaDesktop.mockResolvedValueOnce(null);
    await expect(a.remote!.thumbnail("s", "a-1")).resolves.toBeNull();
  });

  it("asks nothing on the PC (its webview reads the file itself)", async () => {
    phone = false;
    await expect(a.remote!.thumbnail("s", "a-1")).resolves.toBeNull();
    expect(viaDesktop).not.toHaveBeenCalled();
  });

  it("reconnect is the app's own gateway-back signal", () => {
    const fn = () => undefined;
    a.remote!.onReconnect(fn);
    expect(onGatewayBack).toHaveBeenCalledWith(fn);
  });

  it("only connection failures count as connection errors (a refusal of the work does not)", () => {
    for (const m of [remote.UNSURE_MESSAGE, remote.UNREACHABLE_MESSAGE, remote.SLOW_MESSAGE, remote.NO_DESKTOP_MESSAGE]) expect(a.remote!.isConnectionError(m), m).toBe(true);
    for (const m of [remote.DESKTOP_ONLY_MESSAGE, remote.HARD_LOCKED_MESSAGE, remote.STILL_WORKING_MESSAGE, "no media project \"x\"", "STALE_REVISION", ""]) expect(a.remote!.isConnectionError(m), m).toBe(false);
  });
});
