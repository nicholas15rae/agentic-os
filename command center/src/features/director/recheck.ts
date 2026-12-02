/**
 * Back in front, or back online: check again at once (the phone).
 *
 * Android suspends the app in the background and the connection to the PC drops with it. On
 * return the Director kept showing "Can't check media tools" and "Couldn't open this project:
 * Couldn't confirm the PC got that" until something was tapped. Now, when the page is visible
 * again or the host says the connection came back (adapter `remote.onReconnect`), one debounced
 * re-check runs: the media-tools readiness at once, thumbnails that failed, and a project (or the
 * project list) that failed to load for a CONNECTION reason (adapter `remote.isConnectionError`).
 *
 * Only reads ever run here: readiness, project get, project list, thumbnails. A write (creating a
 * project, a save, a Director turn, staging a file) is never repeated: those stay taps, so
 * nothing runs twice. On the PC (`remote.active()` false) nothing runs.
 *
 * Pure of the host: the adapter is the only way out.
 */
import { directorAdapter } from "./adapter";
import { loadProjects, openProject, useDirector } from "./director-store";
import { remoteThumbs } from "./remote-thumbs";

/** A flurry (visible + online + the gateway back) becomes one re-check. */
export const RECHECK_DEBOUNCE_MS = 600;

export interface RecheckState {
  slug: string | null;
  loading: boolean;
  manifest: unknown;
  error: string | null;
  /** The project list's own failure (kept apart from `error`, which an open project clears). */
  projectsError?: string | null;
}

/** Which reads to repeat (pure): the open project when it never loaded (no manifest: nothing on
 * screen to lose; switching projects clears the previous one's) and failed for a connection
 * reason; the project list whenever its last read failed so, project open or not. */
export function recheckReads(s: RecheckState, isConnectionError: (message: string) => boolean): { project: string | null; projects: boolean } {
  const connErr = !!s.error && isConnectionError(s.error);
  return {
    project: s.slug && !s.loading && !s.manifest && connErr ? s.slug : null,
    projects: !!s.projectsError && isConnectionError(s.projectsError),
  };
}

export interface RecheckDeps {
  /** Re-run the readiness poll now. */
  readiness: () => void;
  doc?: Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;
  debounceMs?: number;
  openProject?: (slug: string) => Promise<void>;
  loadProjects?: () => Promise<void>;
  retryThumbs?: () => void;
}

/** Start listening; returns the stop function. Without the adapter's `remote` part, a no-op. */
export function startDirectorRecheck(deps: RecheckDeps): () => void {
  const remote = directorAdapter()?.remote;
  const doc = deps.doc ?? (typeof document !== "undefined" ? document : undefined);
  if (!remote || !doc) return () => undefined;
  const wait = deps.debounceMs ?? RECHECK_DEBOUNCE_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const fire = () => {
    timer = undefined;
    if (doc.hidden) return; // the visibility event brings it back
    let active = false;
    try {
      active = remote.active();
    } catch {
      active = false;
    }
    if (!active) return;
    deps.readiness();
    (deps.retryThumbs ?? remoteThumbs.retryFailed)();
    const reads = recheckReads(useDirector.getState(), (m) => {
      try {
        return remote.isConnectionError(m);
      } catch {
        return false;
      }
    });
    if (reads.project) void (deps.openProject ?? openProject)(reads.project).catch(() => undefined);
    if (reads.projects) void (deps.loadProjects ?? loadProjects)().catch(() => undefined);
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(fire, wait);
  };
  const onVisible = () => {
    if (!doc.hidden) schedule();
  };

  doc.addEventListener("visibilitychange", onVisible);
  let offReconnect: () => void = () => undefined;
  try {
    offReconnect = remote.onReconnect(schedule);
  } catch {
    /* no reconnect signal: the visibility event still re-checks */
  }
  return () => {
    clearTimeout(timer);
    doc.removeEventListener("visibilitychange", onVisible);
    offReconnect();
  };
}
