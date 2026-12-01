import { describe, expect, it } from "vitest";
import { desktopExtras, newestUnseen, tone, tonyText, watchReach, type SystemReport } from "./report";
import { postsTonyMessage } from "./store";

const report = (p: Partial<SystemReport> = {}): SystemReport => ({
  id: "abc123",
  at: 1_700_000_000,
  kind: "pc-restart",
  source: "gateway",
  title: "Mortadella restarted",
  oneLine: "Mortadella restarted at 03:12. Needs you: Whisper.",
  what: "Mortadella restarted (a power cut, crash, Windows update or a reboot)",
  downAt: 1_699_990_000,
  lastSnapshot: "2026-11-29 03:10 · CPU 12% · everything checked was up",
  lastSnapshotAt: 1_699_990_000,
  crashLog: [{ at: 1_699_989_000, source: "desktop app panic.log", text: "thread main: WebView2 failed" }],
  recovered: ["Bionic"],
  reconnectedOnRetry: [],
  needsNic: ["Whisper"],
  connectors: [],
  note: "Read-only",
  seen: false,
  ...p,
});

describe("what-happened reports", () => {
  it("newestUnseen takes the first unseen (the list is newest first)", () => {
    expect(newestUnseen([report({ id: "a", seen: true }), report({ id: "b" }), report({ id: "c" })])?.id).toBe("b");
    expect(newestUnseen([report({ seen: true })])).toBeNull();
  });

  it("tone: needs Nic is red, a reconnect needing him amber, nothing needed ok", () => {
    expect(tone(report())).toBe("down");
    expect(tone(report({ kind: "reconnect" }))).toBe("warn");
    expect(tone(report({ needsNic: [] }))).toBe("ok");
  });

  it("Tony's message says what went down, the last snapshot, the crash log, what recovered and what needs Nic", () => {
    const t = tonyText(report());
    expect(t).toContain("Mortadella restarted");
    expect(t).toContain("Last snapshot before it: 2026-11-29 03:10");
    expect(t).toContain("Crash log: thread main: WebView2 failed.");
    expect(t).toContain("Back on its own: Bionic.");
    expect(t).toContain("Needs you: Whisper.");
    expect(tonyText(report({ needsNic: [], crashLog: [] }))).toMatch(/Nothing needs you\.$/);
  });

  it("the desktop says every report but the phone's reconnect; the phone says only its own reconnect", () => {
    expect(postsTonyMessage(report(), true)).toBe(true);
    expect(postsTonyMessage(report(), false)).toBe(false);
    expect(postsTonyMessage(report({ kind: "reconnect", source: "phone" }), false)).toBe(true);
    expect(postsTonyMessage(report({ kind: "reconnect", source: "phone" }), true)).toBe(false);
    expect(postsTonyMessage(report({ kind: "reconnect", source: "app" }), false)).toBe(false);
  });

  it("Tony lists what was already down apart from what needs Nic", () => {
    expect(tonyText(report({ stillDown: ["ComfyUI"] }))).toMatch(/Needs you: Whisper\. Still down, as before: ComfyUI\.$/);
  });
});

describe("reconnect watcher", () => {
  const AFTER = 60_000;
  it("ignores the gateway still starting before it ever answered", () => {
    let w = watchReach({ offlineSince: null }, "offline", 0, AFTER);
    expect(w.next.offlineSince).toBeNull();
    w = watchReach(w.next, "online", 120_000, AFTER);
    expect(w.fire).toBeNull();
    expect(w.next.seenOnline).toBe(true);
  });

  it("fires once with the outage start after a long enough outage; a blip files nothing", () => {
    let w = watchReach({ offlineSince: null, seenOnline: true }, "timed_out", 1_000, AFTER);
    w = watchReach(w.next, "offline", 30_000, AFTER);
    expect(w.next.offlineSince).toBe(1_000);
    const back = watchReach(w.next, "slow", 90_000, AFTER);
    expect(back.fire).toBe(1_000);
    expect(back.next.offlineSince).toBeNull();
    const blip = watchReach(watchReach(back.next, "offline", 100_000, AFTER).next, "online", 110_000, AFTER);
    expect(blip.fire).toBeNull();
  });
});

describe("desktop connector extras", () => {
  it("maps Gmail and Instagram states; no extras when unknown", () => {
    expect(desktopExtras(null, null)).toEqual([]);
    expect(desktopExtras({ configured: true, source: "script" }, { status: "blocked", detail: "token expired" })).toEqual([
      { id: "gmail", state: "configured", detail: "set up (script)" },
      { id: "instagram", state: "down", detail: "token expired" },
    ]);
    expect(desktopExtras({ configured: false, source: "none" }, { status: "ok", detail: "" })[1].state).toBe("up");
  });
});
