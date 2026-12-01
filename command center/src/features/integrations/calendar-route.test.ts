import { describe, expect, it } from "vitest";
import { calendarRoute } from "./calendar-route";

const wf = (name: string, mutating: boolean) => ({ name, mutating });

describe("calendarRoute (21.3: n8n Route 1)", () => {
  it("is missing with no n8n map", () => {
    expect(calendarRoute(null).status).toBe("missing");
    expect(calendarRoute([wf("gmail-recent", false)]).canSync).toBe(false);
  });

  it("is ready with all three hooks on the right tier", () => {
    const r = calendarRoute([wf("calendar-upcoming", false), wf("calendar-create", true), wf("calendar-cancel", true), wf("gmail-send", true)]);
    expect(r.status).toBe("ready");
    expect(r.canSync).toBe(true);
    expect(r.hooks.every((h) => h.mapped && h.tierOk)).toBe(true);
  });

  it("is partial when some are missing, or a hook has the wrong tier", () => {
    expect(calendarRoute([wf("calendar-upcoming", false)]).status).toBe("partial");
    const wrong = calendarRoute([wf("calendar-upcoming", true), wf("calendar-create", true), wf("calendar-cancel", true)]);
    expect(wrong.status).toBe("partial");
    // A read hook marked mutating can't feed the sync (Rust refuses n8n_fetch on it).
    expect(wrong.canSync).toBe(false);
    expect(wrong.hooks[0]).toMatchObject({ mapped: true, tierOk: false });
  });
});
