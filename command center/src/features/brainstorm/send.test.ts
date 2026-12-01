import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WrapItem, WrapUp } from "./session-types";

/**
 * Wrap-up Send (Section 9.2): one item, one confirmation card, one write. No yes = still pending.
 * Memory goes by reference only; the Director idea board has no API, so it is never written.
 */
const h = vi.hoisted(() => ({
  confirm: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  native: vi.fn(),
  desktop: true,
  notes: [] as { id: string; wrapup?: WrapUp }[],
}));

vi.mock("@/features/bridge/gate", () => ({ confirmThen: h.confirm }));
vi.mock("@/lib/platform", () => ({ native: h.native }));
vi.mock("@/stores/settings", () => ({ isDesktopApp: () => h.desktop }));
vi.mock("@/lib/cc-api", () => ({
  collections: { create: h.create, update: h.update, sync: async () => undefined, snapshot: () => h.notes },
}));

import { chooseDestination, sendItem, skipItem } from "./send";

const item = (over: Partial<WrapItem> = {}): WrapItem => ({ id: "w1", kind: "idea", text: "A pricing widget", quote: "a pricing widget", speaker: "nic", t: 1, suggested: "play_place", dest: "play_place", status: "pending", ...over });
const wrap = (...items: WrapItem[]): WrapUp => ({ at: 1, title: "T", summary: "S", items, engine: "llm", coveredSegments: 1, dropped: 0 });
const status = (id = "w1") => h.notes[0].wrapup!.items.find((i) => i.id === id)!;

/** The card says yes: run the action like the real card does. */
const yes = () => h.confirm.mockImplementation(async (_o: unknown, run: () => Promise<unknown>) => run());
/** The card closes without a yes (no / timeout / later). */
const noYes = () => h.confirm.mockResolvedValue(null);

beforeEach(() => {
  for (const f of [h.confirm, h.create, h.update, h.native]) f.mockReset();
  h.desktop = true;
  h.notes = [{ id: "n1", wrapup: wrap(item(), item({ id: "w2", text: "Ship Friday", quote: "ship friday", dest: "ledger", kind: "next_step" })) }];
  h.update.mockImplementation(async (_c: string, id: string, patch: { wrapup: WrapUp }) => {
    h.notes.find((n) => n.id === id)!.wrapup = patch.wrapup;
    return {};
  });
  h.create.mockImplementation(async (c: string) => ({ id: `${c}-1` }));
});

describe("wrap-up send", () => {
  it("shows the card first; nothing is written before the yes, and no yes leaves it pending", async () => {
    noYes();
    expect(await sendItem("n1", "w1")).toEqual({ status: "pending" });
    expect(h.confirm).toHaveBeenCalledTimes(1);
    expect(h.confirm.mock.calls[0][0].summary).toMatch(/^Brainstorm wrap-up · Play Place/);
    expect(h.create).not.toHaveBeenCalled();
    expect(status().status).toBe("pending");
  });

  it("a yes writes ONE parked Play Place card for that item only and marks it sent", async () => {
    yes();
    expect(await sendItem("n1", "w1")).toEqual({ status: "sent", refId: "playplace-1" });
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.create.mock.calls[0][0]).toBe("playplace");
    expect(h.create.mock.calls[0][1]).toMatchObject({ title: "A pricing widget", status: "parked", html: "" });
    expect(status()).toMatchObject({ status: "sent", sentTo: { dest: "play_place", refId: "playplace-1", via: "tap" } });
    expect(status("w2").status).toBe("pending");
  });

  it("the ledger gets a parked idea; a next step carries its task", async () => {
    yes();
    await sendItem("n1", "w2");
    expect(h.create.mock.calls[0][0]).toBe("ideas");
    expect(h.create.mock.calls[0][1]).toMatchObject({ status: "parked", tasks: [{ text: "Ship Friday", done: false }] });
  });

  it("memory is saved by reference only, on the desktop", async () => {
    h.notes[0].wrapup = wrap(item({ dest: "memory", suggested: "memory", memoryCategory: "preference" }));
    yes();
    h.native.mockResolvedValue([{ id: "p1", title: "x", category: "preference", confidence: "confirmed", outcome: "saved" }]);
    expect(await sendItem("n1", "w1")).toEqual({ status: "sent", refId: "p1" });
    expect(h.native).toHaveBeenCalledWith("brainstorm_memory_commit", { noteId: "n1", itemId: "w1" });
    expect(h.create).not.toHaveBeenCalled();
    h.desktop = false;
    h.notes[0].wrapup = wrap(item({ dest: "memory" }));
    expect((await sendItem("n1", "w1")).status).toBe("refused");
  });

  it("Tony's words can't go to memory, and the Director board is never written", async () => {
    yes();
    h.notes[0].wrapup = wrap(item({ speaker: "tony", dest: "memory" }));
    expect((await sendItem("n1", "w1")).status).toBe("refused");
    h.notes[0].wrapup = wrap(item({ dest: "director" }));
    expect(await sendItem("n1", "w1")).toEqual({ status: "refused", error: expect.stringMatching(/Director idea board/) });
    expect(h.confirm).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
  });

  it("a failed write marks it failed (retryable), and a sent item can't be sent again", async () => {
    yes();
    h.create.mockRejectedValueOnce(new Error("gateway down"));
    expect(await sendItem("n1", "w1")).toEqual({ status: "failed", error: "gateway down" });
    expect(status()).toMatchObject({ status: "failed", error: "gateway down" });
    expect((await sendItem("n1", "w1")).status).toBe("sent");
    expect((await sendItem("n1", "w1")).status).toBe("refused");
  });

  it("Skip is the explicit no; destinations change by tap, only to allowed ones", async () => {
    await skipItem("n1", "w1");
    expect(status().status).toBe("skipped");
    await chooseDestination("n1", "w2", "play_place");
    expect(status("w2").dest).toBe("play_place");
    h.notes[0].wrapup = wrap(item({ speaker: "tony" }));
    await expect(chooseDestination("n1", "w1", "memory")).rejects.toThrow();
  });
});
