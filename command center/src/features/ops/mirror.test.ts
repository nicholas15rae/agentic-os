import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Operations on the phone (12-01, item 4): businesses, the review queue, audit and digest settings
 * come from the PC's mirror through the gateway, never from the phone's own (empty) Rust copies.
 */
vi.hoisted(() => {
  const m = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 },
  });
});
const h = vi.hoisted(() => ({ native: vi.fn(), gateway: vi.fn(), listen: vi.fn(async () => () => undefined), desktop: false }));

vi.mock("@/lib/platform", () => ({ native: h.native, isTauri: () => true, isDesktopApp: () => h.desktop, onNativeEvent: h.listen }));
vi.mock("@/lib/gateway", async () => {
  // The real error classifier (pure), a mocked fetch.
  class GatewayError extends Error {
    constructor(
      message: string,
      readonly status?: number,
      readonly kind?: string,
    ) {
      super(message);
    }
  }
  const gatewayErrorKind = (e: unknown) => (e instanceof GatewayError ? (e.kind ?? (e.status != null ? "http" : "network")) : e ? "http" : null);
  return { gateway: h.gateway, GatewayError, gatewayErrorKind };
});

import { GatewayError } from "@/lib/gateway";
import { fromMirror, mirrorAgeLabel, mirrorFailure, mirrorIsStale, mirrorPending, OPS_MIRROR_PATH, OPS_MIRROR_POLL_MS } from "./mirror";
import { useOps, watchOpsMirror } from "./ops-store";
import type { Business } from "./types";

const biz = (id: string, status: Business["status"] = "active") => ({ businessId: id, displayName: id, category: "", description: "", aliases: [], workspaceSlug: id, ragNamespace: id, memoryPath: "", librarianScope: id, financeLedgerTag: id, crossDomainBlocklist: [], status, provision: { memoryDir: true, workspace: true, lastError: null, updatedAt: 1 }, createdAt: 1 });

const response = (extra: Record<string, unknown> = {}) => ({
  snapshot: {
    businesses: [biz("acting"), biz("trades_contracting"), biz("supplements_ecom")],
    review: { pending: 1, groups: [{ businessId: "acting", displayName: "acting", count: 1, reasons: [] }], recentlyResolved: [], integrity: null },
    audit: { rows: [{ seq: 1, at: 1, actor: "garbage", action: "quarantine", businessId: "acting", itemId: "q", detail: "" }], chain: { ok: true, rows: 1 } },
    integrity: { failClosed: null, files: [{ file: "security.rules.json", sha256: "x" }] },
    settings: { config: { digestHour: 9, threshold: 10, webhookEnabled: false }, webhookConfigured: false, webhookHost: null },
    errors: {},
    publishedAtMs: 1,
    ...extra,
  },
  receivedAtMs: 1,
  ageS: 42,
});

describe("fromMirror (pure)", () => {
  it("takes all three businesses and every section", () => {
    const f = fromMirror(response(), null);
    expect(f.businesses.map((b) => b.businessId)).toEqual(["acting", "trades_contracting", "supplements_ecom"]);
    expect(f.review?.pending).toBe(1);
    expect(f.audit?.chain.ok).toBe(true);
    expect(f.integrity?.failClosed).toBeNull();
    expect(f.settings?.config.digestHour).toBe(9);
    expect(f.mirrorAgeS).toBe(42);
    expect(f.error).toBeNull();
    expect(f.loaded).toBe(true);
  });

  it("keeps the Business Switcher's pick only while it is an active business", () => {
    expect(fromMirror(response(), "acting").activeBusinessId).toBe("acting");
    expect(fromMirror(response(), "gone").activeBusinessId).toBeNull();
    expect(fromMirror(response({ businesses: [biz("acting", "archived")] }), "acting").activeBusinessId).toBeNull();
  });

  it("a section the PC couldn't read is empty with the reason", () => {
    const f = fromMirror(response({ audit: null, errors: { audit: "the audit log isn't open" } }), null);
    expect(f.audit).toBeNull();
    expect(f.error).toBe("The PC couldn't read its audit: the audit log isn't open");
    expect(f.businesses).toHaveLength(3);
  });

  it("malformed input reads as empty and never throws", () => {
    for (const bad of [null, undefined, 5, "x", [], {}, { snapshot: null }, { snapshot: { businesses: "three", review: [1], audit: 3 } }, { snapshot: { businesses: [null, 4, { displayName: "no id" }] } }]) {
      const f = fromMirror(bad, "acting");
      expect(f.businesses).toEqual([]);
      expect(f.review).toBeNull();
      expect(f.audit).toBeNull();
      expect(f.activeBusinessId).toBeNull();
      expect(f.mirrorAgeS).toBeNull();
    }
  });
});

describe("mirror wording (pure)", () => {
  it("explains a missing snapshot, an unreachable PC and other failures", () => {
    expect(mirrorFailure(new GatewayError("404 Not Found", 404, "http"), false)).toMatch(/hasn't shared Operations yet/);
    expect(mirrorFailure(new GatewayError("Gateway unreachable", undefined, "network"), true)).toBe("Can't reach the PC right now. Showing the last copy.");
    expect(mirrorFailure(new GatewayError("Gateway timed out", undefined, "timeout"), false)).toBe("Can't reach the PC right now.");
    expect(mirrorFailure(new GatewayError("Pair this phone", undefined, "unpaired"), false)).toBe("Pair this phone");
    expect(mirrorFailure(new GatewayError("500 Internal Server Error", 500, "http"), false)).toMatch(/^Couldn't load Operations from the PC: 500/);
  });

  it("labels the age and flags an old copy", () => {
    expect(mirrorAgeLabel(null)).toBe("From the PC");
    expect(mirrorAgeLabel(12)).toBe("From the PC · updated just now");
    expect(mirrorAgeLabel(150)).toBe("From the PC · updated 3 min ago");
    expect(mirrorAgeLabel(3 * 3600)).toBe("From the PC · updated 3 h ago");
    expect(mirrorAgeLabel(5 * 86400)).toBe("From the PC · updated 5 days ago");
    expect(mirrorIsStale(null)).toBe(false);
    expect(mirrorIsStale(300)).toBe(false);
    expect(mirrorIsStale(20 * 60)).toBe(true);
  });

  it("a missing part says loading, then why, never 'Loading' forever", () => {
    expect(mirrorPending("review queue", false, null)).toEqual({ text: "Loading the review queue from the PC…", alert: false });
    expect(mirrorPending("review queue", true, "Can't reach the PC right now.")).toEqual({ text: "Can't reach the PC right now.", alert: true });
    expect(mirrorPending("digest settings", true, null)).toEqual({ text: "The PC hasn't shared its digest settings yet.", alert: false });
  });
});

describe("the phone's Operations store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    h.native.mockReset();
    h.gateway.mockReset();
    h.desktop = false;
    useOps.setState({ businesses: [], review: null, audit: null, integrity: null, settings: null, mirrorAgeS: null, error: null, loaded: false, activeBusinessId: null });
  });
  afterEach(() => vi.useRealTimers());

  it("refresh and refreshReview read the gateway mirror, never the phone's Rust commands", async () => {
    h.gateway.mockResolvedValue(response());
    await useOps.getState().refresh();
    await useOps.getState().refreshReview();
    expect(h.gateway).toHaveBeenCalledWith(OPS_MIRROR_PATH);
    expect(h.native).not.toHaveBeenCalled();
    const s = useOps.getState();
    expect(s.businesses).toHaveLength(3);
    expect(s.review?.pending).toBe(1);
    expect(s.audit?.chain.ok).toBe(true);
    expect(s.loaded).toBe(true);
  });

  it("concurrent reads share one request", async () => {
    let done!: (v: unknown) => void;
    h.gateway.mockReturnValue(new Promise((r) => (done = r)));
    const a = useOps.getState().refresh();
    const b = useOps.getState().refreshReview();
    done(response());
    await Promise.all([a, b]);
    expect(h.gateway).toHaveBeenCalledTimes(1);
  });

  it("a failed read keeps the last copy and says why", async () => {
    h.gateway.mockResolvedValueOnce(response());
    await useOps.getState().refreshMirror();
    h.gateway.mockRejectedValueOnce(new GatewayError("Gateway unreachable", undefined, "network"));
    await useOps.getState().refreshMirror();
    const s = useOps.getState();
    expect(s.businesses).toHaveLength(3);
    expect(s.error).toBe("Can't reach the PC right now. Showing the last copy.");
  });

  it("polls while Operations is open, skips while hidden, stops on leave", async () => {
    h.gateway.mockResolvedValue(response());
    const hidden = { value: false };
    vi.stubGlobal("document", { get hidden() { return hidden.value; } });
    const stop = watchOpsMirror();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.gateway).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(OPS_MIRROR_POLL_MS);
    expect(h.gateway).toHaveBeenCalledTimes(2);
    hidden.value = true;
    await vi.advanceTimersByTimeAsync(OPS_MIRROR_POLL_MS);
    expect(h.gateway).toHaveBeenCalledTimes(2);
    stop();
    hidden.value = false;
    await vi.advanceTimersByTimeAsync(OPS_MIRROR_POLL_MS * 3);
    expect(h.gateway).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });

  it("reads at once when the app comes back from the background, and stops listening on leave", async () => {
    h.gateway.mockResolvedValue(response());
    const hidden = { value: false };
    const listeners = new Set<() => void>();
    vi.stubGlobal("document", {
      get hidden() {
        return hidden.value;
      },
      addEventListener: (_: string, f: () => void) => void listeners.add(f),
      removeEventListener: (_: string, f: () => void) => void listeners.delete(f),
    });
    const stop = watchOpsMirror();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.gateway).toHaveBeenCalledTimes(1);
    hidden.value = true;
    for (const f of listeners) f();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.gateway).toHaveBeenCalledTimes(1);
    hidden.value = false;
    for (const f of listeners) f();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.gateway).toHaveBeenCalledTimes(2);
    stop();
    expect(listeners.size).toBe(0);
    vi.unstubAllGlobals();
  });

  it("the desktop keeps asking Rust and never polls the mirror", async () => {
    h.desktop = true;
    h.native.mockImplementation(async (name: string) => (name === "business_list" ? { businesses: [biz("acting")] } : { pending: 0, groups: [], recentlyResolved: [], integrity: null }));
    await useOps.getState().refresh();
    await useOps.getState().refreshReview();
    const stop = watchOpsMirror();
    await vi.advanceTimersByTimeAsync(OPS_MIRROR_POLL_MS * 2);
    stop();
    expect(h.gateway).not.toHaveBeenCalled();
    expect(h.native).toHaveBeenCalledWith("business_list", undefined);
    expect(useOps.getState().businesses).toHaveLength(1);
  });
});
