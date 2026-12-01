import { create } from "zustand";
import { persist } from "zustand/middleware";
import { isDesktopApp, onNativeEvent } from "@/lib/platform";
import { gateway } from "@/lib/gateway";
import { ocmd } from "./api";
import { keepActive } from "./logic";
import { fromMirror, mirrorFailure, OPS_MIRROR_PATH, OPS_MIRROR_POLL_MS } from "./mirror";
import type { AuditView, Business, IntegrityStatus, ReviewDigestEvent, ReviewList, ReviewSettings } from "./types";

interface OpsState {
  businesses: Business[];
  /** The Business Switcher's selection; rides on every OS turn as `activeBusinessId`. */
  activeBusinessId: string | null;
  review: ReviewList | null;
  /** Phone only (from the PC's mirror); the desktop's Audit / Digest panels ask Rust directly. */
  audit: AuditView | null;
  integrity: IntegrityStatus | null;
  settings: ReviewSettings | null;
  /** Phone: the mirror's age in seconds (null = not read yet / desktop). */
  mirrorAgeS: number | null;
  /** Set by a `review-digest` event; cleared when the Review Queue is opened. */
  digestUnseen: boolean;
  error: string | null;
  loaded: boolean;
  /** Desktop: the registry from Rust. Phone / browser: the PC's mirror through the gateway. */
  refresh: () => Promise<void>;
  refreshReview: () => Promise<void>;
  /** Phone / browser: read the PC's Operations mirror (businesses, review queue, audit, settings). */
  refreshMirror: () => Promise<void>;
  setActive: (id: string | null) => void;
  markDigestSeen: () => void;
}

let mirrorInFlight: Promise<void> | null = null;

export const useOps = create<OpsState>()(
  persist(
    (set, get) => ({
      businesses: [],
      activeBusinessId: null,
      review: null,
      audit: null,
      integrity: null,
      settings: null,
      mirrorAgeS: null,
      digestUnseen: false,
      error: null,
      loaded: false,
      refresh: async () => {
        if (!isDesktopApp()) return get().refreshMirror();
        try {
          const { businesses } = await ocmd("business_list");
          set({ businesses, activeBusinessId: keepActive(get().activeBusinessId, businesses), error: null, loaded: true });
        } catch (e) {
          set({ error: String(e), loaded: true });
        }
      },
      refreshReview: async () => {
        if (!isDesktopApp()) return get().refreshMirror();
        try {
          set({ review: await ocmd("review_list") });
        } catch (e) {
          set({ error: String(e) });
        }
      },
      refreshMirror: async () => {
        // One read at a time: the page mount, the review panel and the poll can all ask at once.
        if (mirrorInFlight) return mirrorInFlight;
        mirrorInFlight = (async () => {
          try {
            set(fromMirror(await gateway<unknown>(OPS_MIRROR_PATH), get().activeBusinessId));
          } catch (e) {
            // Keep the last copy; say why it may be old.
            set({ error: mirrorFailure(e, get().businesses.length > 0), loaded: true });
          } finally {
            mirrorInFlight = null;
          }
        })();
        return mirrorInFlight;
      },
      setActive: (id) => set({ activeBusinessId: id && get().businesses.some((b) => b.businessId === id && b.status === "active") ? id : null }),
      markDigestSeen: () => set({ digestUnseen: false }),
    }),
    { name: "cc.ops", version: 1, partialize: ({ activeBusinessId }) => ({ activeBusinessId }) },
  ),
);

/** The id the next OS turn is locked to (undefined = resolve from the text). */
export function activeBusinessForTurn(): string | undefined {
  return useOps.getState().activeBusinessId ?? undefined;
}

let booted = false;
/** Load once and follow `review-digest` events (App boot). Phone / browser: one read of the PC's
 *  mirror (the top bar's Business Switcher); Operations polls while on screen (`watchOpsMirror`). */
export function bootOps(): void {
  if (booted) return;
  booted = true;
  if (!isDesktopApp()) {
    void useOps.getState().refreshMirror();
    return;
  }
  void useOps.getState().refresh();
  void useOps.getState().refreshReview();
  void onNativeEvent<ReviewDigestEvent>("review-digest", () => {
    useOps.setState({ digestUnseen: true });
    void useOps.getState().refreshReview();
  });
}

/**
 * Phone / browser: re-read the PC's mirror every `every` ms while Operations is on screen
 * (skipped while the app is in the background). Returns the stop. Desktop: a no-op.
 */
export function watchOpsMirror(every = OPS_MIRROR_POLL_MS): () => void {
  if (isDesktopApp()) return () => undefined;
  void useOps.getState().refreshMirror();
  const t = setInterval(() => {
    if (typeof document !== "undefined" && document.hidden) return;
    void useOps.getState().refreshMirror();
  }, every);
  // Back from the background: read at once instead of showing a copy up to `every` ms older.
  const onVisible = () => {
    if (!document.hidden) void useOps.getState().refreshMirror();
  };
  const canListen = typeof document !== "undefined" && typeof document.addEventListener === "function";
  if (canListen) document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearInterval(t);
    if (canListen) document.removeEventListener("visibilitychange", onVisible);
  };
}
