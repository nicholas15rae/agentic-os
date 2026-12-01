// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { classifySettingsSwipe, createSettingsSwipe, revealContentTop, revealTopDelta, swipeStartAllowed, type SwipePt } from "./settings-swipe";
import { SWIPE_IGNORE } from "@/core/widgets/subpages";
import { SETTINGS_TAB_ORDER, SUBTABS, settingsStops, stepSettings } from "./settings-tab-store";
import { swipeAllowedFrom } from "@/shell/page-swipe";
import { pillScrollLeft } from "@/components/pill-scroll";

const P = (x: number, y: number, t = 0): SwipePt => ({ x, y, t });

describe("classifySettingsSwipe (axis lock thresholds)", () => {
  it("a sideways swipe past 60 px: finger left = next, right = prev", () => {
    expect(classifySettingsSwipe(P(300, 400), P(200, 410, 200))).toBe("next");
    expect(classifySettingsSwipe(P(100, 400), P(200, 390, 200))).toBe("prev");
  });
  it("60 px or less never counts", () => {
    expect(classifySettingsSwipe(P(300, 400), P(240, 400, 100))).toBeNull();
    expect(classifySettingsSwipe(P(300, 400), P(239, 400, 100))).toBe("next");
  });
  it("must be more than 1.5x as sideways as vertical", () => {
    expect(classifySettingsSwipe(P(300, 400), P(210, 340, 100))).toBeNull(); // 90 vs 60: exactly 1.5
    expect(classifySettingsSwipe(P(300, 400), P(209, 340, 100))).toBe("next");
    expect(classifySettingsSwipe(P(300, 400), P(250, 100, 100))).toBeNull(); // a scroll
  });
  it("a slow drag is not a swipe", () => {
    expect(classifySettingsSwipe(P(300, 400), P(100, 400, 2000))).toBeNull();
  });
});

describe("createSettingsSwipe (state machine)", () => {
  it("a clean sideways swipe fires once", () => {
    const m = createSettingsSwipe();
    m.start(P(300, 400), 1, true);
    m.move(P(280, 402, 30));
    m.move(P(220, 405, 80));
    expect(m.end(P(200, 405, 120))).toBe("next");
    expect(m.end(P(200, 405, 130))).toBeNull();
  });
  it("a vertical start locks to vertical: drifting sideways later never turns the tab", () => {
    const m = createSettingsSwipe();
    m.start(P(300, 400), 1, true);
    m.move(P(300, 380, 30)); // scrolling
    m.move(P(150, 370, 120)); // then wanders sideways
    expect(m.end(P(120, 370, 200))).toBeNull();
  });
  it("tiny jitter inside the slop does not decide the axis", () => {
    const m = createSettingsSwipe();
    m.start(P(300, 400), 1, true);
    m.move(P(303, 405, 10));
    m.move(P(220, 410, 80));
    expect(m.end(P(200, 410, 120))).toBe("next");
  });
  it("a swipe with no move events still counts (fast fling)", () => {
    const m = createSettingsSwipe();
    m.start(P(100, 400), 1, true);
    expect(m.end(P(200, 400, 90))).toBe("prev");
  });
  it("not allowed at the start (slider, text field…) never fires", () => {
    const m = createSettingsSwipe();
    m.start(P(300, 400), 1, false);
    m.move(P(200, 400, 50));
    expect(m.end(P(150, 400, 100))).toBeNull();
  });
  it("a second finger (pinch) cancels", () => {
    const m = createSettingsSwipe();
    m.start(P(300, 400), 2, true);
    expect(m.end(P(150, 400, 100))).toBeNull();
    m.start(P(300, 400), 1, true);
    m.move(P(250, 400, 30), 2);
    expect(m.end(P(150, 400, 100))).toBeNull();
  });
  it("cancel drops the touch", () => {
    const m = createSettingsSwipe();
    m.start(P(300, 400), 1, true);
    m.move(P(250, 400, 30));
    m.cancel();
    expect(m.end(P(150, 400, 100))).toBeNull();
  });
});

describe("swipe order: tab list order, sub-tabs inside", () => {
  it("stops walk every tab, a tab's sub-tabs in place", () => {
    const stops = settingsStops();
    expect(stops.map((s) => (s.sub ? `${s.tab}/${s.sub}` : s.tab))).toEqual([
      "services",
      "engine",
      "voice",
      "modes",
      "comms",
      ...SUBTABS.integrations.map((s) => `integrations/${s.id}`),
      ...SUBTABS.business.map((s) => `business/${s.id}`),
      ...SUBTABS.appearance.map((s) => `appearance/${s.id}`),
      "security",
    ]);
  });
  it("next / prev between plain tabs, no wrap at the ends", () => {
    expect(stepSettings("services", {}, "next")).toEqual({ tab: "engine", sub: null });
    expect(stepSettings("engine", {}, "prev")).toEqual({ tab: "services", sub: null });
    expect(stepSettings("services", {}, "prev")).toBeNull();
    expect(stepSettings("security", {}, "next")).toBeNull();
  });
  it("into a tab with sub-tabs: forward lands on its first, back on its last", () => {
    expect(stepSettings("comms", {}, "next")).toEqual({ tab: "integrations", sub: "os" });
    expect(stepSettings("security", {}, "prev")).toEqual({ tab: "appearance", sub: "identity" });
  });
  it("walks sub-tabs from the one shown (remembered or the first)", () => {
    expect(stepSettings("integrations", {}, "next")).toEqual({ tab: "integrations", sub: "ai" });
    expect(stepSettings("integrations", { integrations: "accounts" }, "next")).toEqual({ tab: "integrations", sub: "pipelines" });
    expect(stepSettings("integrations", { integrations: "pipelines" }, "next")).toEqual({ tab: "business", sub: "profiles" });
    expect(stepSettings("business", { business: "profiles" }, "prev")).toEqual({ tab: "integrations", sub: "pipelines" });
  });
  it("an unknown tab goes nowhere", () => {
    expect(stepSettings("nope", {}, "next")).toBeNull();
  });
  it("SettingsSection's tab bar follows the store's order", () => {
    const src = readFileSync(fileURLToPath(new URL("../SettingsSection.tsx", import.meta.url)), "utf8");
    const block = src.slice(src.indexOf("export const TABS"), src.indexOf("];", src.indexOf("export const TABS")));
    const ids = [...block.matchAll(/id: "([a-z]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual([...SETTINGS_TAB_ORDER]);
  });
});

/** A small fake DOM: enough for swipeStartAllowed / swipeAllowedFrom. */
interface FakeOpts {
  tag?: string;
  attrs?: Record<string, string>;
  classes?: string[];
  editable?: boolean;
  scrollWidth?: number;
  clientWidth?: number;
  overflowX?: string;
}
function makeDoc(selection = "") {
  const doc = {
    defaultView: {
      getComputedStyle: (el: { _ox?: string }) => ({ overflowX: el._ox ?? "visible" }),
      getSelection: () => ({ isCollapsed: selection === "", toString: () => selection }),
    },
  };
  const node = (o: FakeOpts, parent: any = null): any => {
    const attrs = { ...(o.attrs ?? {}) };
    const n: any = {
      tagName: o.tag ?? "DIV",
      parentElement: parent,
      ownerDocument: doc,
      isContentEditable: !!o.editable,
      scrollWidth: o.scrollWidth ?? 100,
      clientWidth: o.clientWidth ?? 100,
      _ox: o.overflowX,
      classList: { contains: (c: string) => (o.classes ?? []).includes(c) },
      hasAttribute: (k: string) => k in attrs,
      getAttribute: (k: string) => (k in attrs ? attrs[k] : null),
      contains(other: any) {
        for (let x = other; x; x = x.parentElement) if (x === n) return true;
        return false;
      },
    };
    return n;
  };
  return { node };
}

describe("swipeStartAllowed", () => {
  const tree = (o: FakeOpts, selection = "") => {
    const { node } = makeDoc(selection);
    const zone = node({ attrs: { "data-scroll-zone": "idle" } }); // the panel's own ScrollZone (outside root)
    const root = node({ attrs: { "data-no-swipe": "", "data-settings-swipe": "" } }, zone);
    const card = node({ tag: "SECTION" }, root);
    const wrap = node(o, card);
    const leaf = node({ tag: "SPAN" }, wrap);
    return { root, card, wrap, leaf };
  };
  it("plain card text: allowed, even though the content root has data-no-swipe and sits in the panel's ScrollZone", () => {
    const { root, leaf, card } = tree({});
    expect(swipeStartAllowed(leaf, root)).toBe(true);
    expect(swipeStartAllowed(card, root)).toBe(true);
  });
  it("never from a range slider, a text field, a select, an editable or a canvas", () => {
    for (const tag of ["INPUT", "TEXTAREA", "SELECT", "CANVAS"]) {
      const { root, wrap, leaf } = tree({ tag });
      expect(swipeStartAllowed(wrap, root)).toBe(false);
      expect(swipeStartAllowed(leaf, root)).toBe(false);
    }
    const { root, leaf } = tree({ editable: true });
    expect(swipeStartAllowed(leaf, root)).toBe(false);
  });
  it("never from a role=slider, a map or a data-no-swipe row (the sub-tab pills)", () => {
    const a = tree({ attrs: { role: "slider" } });
    expect(swipeStartAllowed(a.leaf, a.root)).toBe(false);
    const b = tree({ classes: ["maplibregl-map"] });
    expect(swipeStartAllowed(b.leaf, b.root)).toBe(false);
    const c = tree({ attrs: { "data-no-swipe": "" } });
    expect(swipeStartAllowed(c.leaf, c.root)).toBe(false);
  });
  it("never from inside a ScrollZone nested in the content", () => {
    const { root, leaf } = tree({ attrs: { "data-scroll-zone": "idle" } });
    expect(swipeStartAllowed(leaf, root)).toBe(false);
  });
  it("never from a sideways scroller; a box that fits or does not scroll is fine", () => {
    const s = tree({ scrollWidth: 400, clientWidth: 300, overflowX: "auto" });
    expect(swipeStartAllowed(s.leaf, s.root)).toBe(false);
    const fits = tree({ scrollWidth: 300, clientWidth: 300, overflowX: "auto" });
    expect(swipeStartAllowed(fits.leaf, fits.root)).toBe(true);
    const clipped = tree({ scrollWidth: 400, clientWidth: 300, overflowX: "hidden" });
    expect(swipeStartAllowed(clipped.leaf, clipped.root)).toBe(true);
  });
  it("not while text is selected, and not from outside the root", () => {
    const sel = tree({}, "hello");
    expect(swipeStartAllowed(sel.leaf, sel.root)).toBe(false);
    const { root } = tree({});
    const other = tree({});
    expect(swipeStartAllowed(other.leaf, root)).toBe(false);
    expect(swipeStartAllowed(null, root)).toBe(false);
  });
  it("the Command page swipe never claims a touch inside Settings content (data-no-swipe)", () => {
    const { leaf } = tree({});
    expect(swipeAllowedFrom(leaf)).toBe(false);
  });
});

describe("the Settings surface's own sub-page swipe (LayoutSurface)", () => {
  it("ignores data-no-swipe, so it never turns the layout page from inside Settings content", () => {
    // LayoutSurface skips a touch whose target is inside SWIPE_IGNORE; the content root is data-no-swipe.
    expect(SWIPE_IGNORE.split(",")).toContain("[data-no-swipe]");
  });
});

describe("revealContentTop (a swipe from far down shows the new tab from its top)", () => {
  it("revealTopDelta: scrolls up just enough, never down", () => {
    expect(revealTopDelta(100, -400)).toBe(-400 - 8 - 100);
    expect(revealTopDelta(100, 300)).toBe(0);
    expect(revealTopDelta(100, 104)).toBe(-4);
  });
  const box = (top: number, scrollTop: number, parent: any = null): any => ({ parentElement: parent, scrollTop, getBoundingClientRect: () => ({ top }) });
  it("scrolls the panel's zone and the page up, innermost first; leaves unscrolled ones and the document alone", () => {
    const body: any = { parentElement: null, scrollTop: 50 };
    const doc = { body, documentElement: body };
    const page = box(60, 900, body);
    const idle = box(60, 0, page); // not scrolled: skipped
    const zone = box(120, 300, idle);
    let rootTop = -500;
    const root: any = { parentElement: zone, ownerDocument: doc, getBoundingClientRect: () => ({ top: rootTop }) };
    // Each scroll moves the content down by the amount scrolled.
    for (const s of [zone, page]) {
      let v = s.scrollTop;
      Object.defineProperty(s, "scrollTop", {
        get: () => v,
        set: (x: number) => {
          rootTop += v - x;
          v = x;
        },
      });
    }
    revealContentTop(root);
    expect(zone.scrollTop).toBe(0); // 300 up, clamped at 0 (needed 628): the content is then at -200
    expect(page.scrollTop).toBe(900 - 268); // the rest: -200 - 8 - 60
    expect(rootTop).toBe(68);
    expect(idle.scrollTop).toBe(0);
    expect(body.scrollTop).toBe(50);
  });
  it("no root: nothing happens", () => {
    expect(() => revealContentTop(null)).not.toThrow();
  });
});

describe("pillScrollLeft (active pill into view)", () => {
  const row = { scrollLeft: 0, width: 300, scrollWidth: 900 };
  it("a pill already in view: no move", () => {
    expect(pillScrollLeft(row, { left: 100, width: 80 })).toBe(0);
  });
  it("a pill off to the right: just enough to show it with padding", () => {
    expect(pillScrollLeft(row, { left: 400, width: 100 })).toBe(400 + 100 + 16 - 300);
  });
  it("a pill off to the left: back to it with padding, never below 0", () => {
    expect(pillScrollLeft({ ...row, scrollLeft: 500 }, { left: 200, width: 80 })).toBe(184);
    expect(pillScrollLeft({ ...row, scrollLeft: 500 }, { left: 4, width: 80 })).toBe(0);
  });
  it("never past the end", () => {
    expect(pillScrollLeft(row, { left: 850, width: 50 })).toBe(600);
  });
});
