/**
 * Section 27.5, location reminders (phone, opt-in, off by default). While the app is open it
 * watches this phone's position and compares it, on the phone only, with today's bookings,
 * auditions and job sites (the Maps trips): arriving at a job site or booking shows its details;
 * leaving an audition offers to log it in Audition & production (written only on "Log it").
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { cc, collections } from "@/lib/cc-api";
import { useToasts } from "@/features/reminders/notify";
import { smartNotify } from "@/features/notify/smart-notify";
import { useTrips } from "./trips-store";
import { toDeviceFix } from "./location";
import { fencesFrom, reminderFor, step, type Fence, type FenceState } from "./geofence";

export const useLocationReminders = create<{ on: boolean; set: (on: boolean) => void }>()(
  persist((set) => ({ on: false, set: (on) => set({ on }) }), { name: "cc.location-reminders" }),
);

const TRIPS_REFRESH_MS = 10 * 60_000;

/** Audition & production: mark the audition done (the matching open row, else a new one). */
export async function logAudition(f: Pick<Fence, "title" | "startMs">): Promise<"updated" | "created"> {
  const rows = (await cc.list<{ title?: string; kind?: string; status?: string; notes?: string }>("pipeline")).items.filter((r) => !r._deleted);
  const key = f.title.trim().toLowerCase();
  const day = new Date(f.startMs).toLocaleDateString();
  const open = rows.find((r) => (r.title ?? "").trim().toLowerCase() === key && r.status !== "passed" && r.status !== "booked");
  const note = `Auditioned in person ${day}.`;
  if (open) {
    await collections.update("pipeline", open.id, { status: "submitted", notes: [open.notes, note].filter(Boolean).join("\n") });
    return "updated";
  }
  await collections.create("pipeline", { title: f.title, kind: "audition", status: "submitted", dueAt: f.startMs, notes: note });
  return "created";
}

function prompt(kind: "details" | "log", title: string, body: string, fence: Fence) {
  const push = useToasts.getState().push;
  let id = "";
  const done = () => useToasts.getState().dismiss(id);
  id = push({
    tone: "alarm",
    title,
    body,
    actions:
      kind === "log"
        ? [
            {
              label: "Log it",
              run: () => {
                done();
                void logAudition(fence)
                  .then((r) => push({ tone: "info", title: r === "updated" ? "Audition marked done" : "Audition logged", body: fence.title }))
                  .catch((e) => push({ tone: "error", title: "Couldn't log it", body: e instanceof Error ? e.message : String(e) }));
              },
            },
            { label: "Not now", run: done },
          ]
        : [
            { label: "Show on map", run: () => (done(), void import("./show-route").then((m) => m.showMapsWidget())) },
            { label: "OK", run: done },
          ],
  });
}

/** Start watching (returns a stop function). Does nothing while the switch is off. */
export function startLocationReminders(): () => void {
  let watch: number | null = null;
  let state: FenceState = { inside: {} };
  let refresh: number | undefined;

  const stopWatch = () => {
    if (watch != null) navigator.geolocation?.clearWatch(watch);
    watch = null;
    window.clearInterval(refresh);
  };

  const startWatch = () => {
    if (watch != null || !navigator.geolocation) return;
    if (!useTrips.getState().view) void useTrips.getState().load();
    refresh = window.setInterval(() => void useTrips.getState().load(), TRIPS_REFRESH_MS);
    watch = navigator.geolocation.watchPosition(
      (pos) => {
        const fix = toDeviceFix(pos);
        if (!fix) return;
        const now = Date.now();
        const fences = fencesFrom(useTrips.getState().view?.trips ?? [], now);
        const r = step(state, fix, fences, now);
        state = r.state;
        for (const e of r.events) {
          const rem = reminderFor(e);
          if (!rem) continue;
          const key = `place:${e.type}:${e.fence.id}`;
          void smartNotify("places", { key, title: rem.title, body: rem.body });
          prompt(rem.kind, rem.title, rem.body, e.fence);
        }
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 60_000, timeout: 30_000 },
    );
  };

  const sync = () => (useLocationReminders.getState().on ? startWatch() : stopWatch());
  sync();
  const off = useLocationReminders.subscribe(sync);
  return () => {
    off();
    stopWatch();
  };
}
