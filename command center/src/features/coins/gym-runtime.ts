/**
 * Fix pass 12-01 (item 5c), the gym check-in on the phone (Android app only).
 *
 * Geofence: with a gym place set (Settings → Business → Coins), the phone watches its own position
 * while the app runs (the same webview watch Section 27.5's location reminders use) and, after the
 * set minutes continuously inside, sends "gym visit" to the gateway once a day. Only the start time
 * and the minutes leave the phone; positions are compared here and never stored or sent.
 * Background geofencing with the app closed is NOT done (it needs a native GeofencingClient and
 * background location): the notification backup below covers that case.
 *
 * Backup: the LA Fitness check-in notification (GymNotifyPlugin.kt, needs Notification access).
 * The listener keeps only the times of matching notifications; they are sent here on start, on
 * focus and every five minutes. The gateway pays once per day for either source (`gym:<day>`).
 */
import { cc } from "@/lib/cc-api";
import { native } from "@/lib/platform";
import { localIso } from "@/features/finance/areas";
import { toDeviceFix } from "@/features/maps/location";
import { GYM_START, gymStep, type GymState } from "./gym";
import { afterOutcome, useCoins } from "./coins-store";

const STATE_KEY = "cc.gym-dwell";
const NOTIFY_POLL_MS = 5 * 60_000;

const readState = (): GymState => {
  try {
    const v = JSON.parse(localStorage.getItem(STATE_KEY) ?? "null") as Partial<GymState> | null;
    return { since: typeof v?.since === "number" ? v.since : null, lastAt: typeof v?.lastAt === "number" ? v.lastAt : 0, countedDay: typeof v?.countedDay === "string" ? v.countedDay : "" };
  } catch {
    return GYM_START;
  }
};
const saveState = (s: GymState) => {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
};

/** Notification access state (Android); {available: false} elsewhere. */
export const gymNotifyStatus = () => native<{ available: boolean; granted: boolean }>("gym_notify_status").catch(() => ({ available: false, granted: false }));
/** Opens Android's Notification access screen (only Nic can grant it there). */
export const openGymNotifySettings = () => native<boolean>("gym_notify_open_settings").catch(() => false);

/** Hand the listener its settings (on / package / pattern). */
async function configureListener(): Promise<void> {
  const n = useCoins.getState().s.gym.notify;
  const s = useCoins.getState().s;
  await native("gym_notify_configure", { on: n.on && s.enabled && !s.paused, package: n.package, pattern: n.text }).catch(() => undefined);
}

/** Send the check-ins the listener saw (each once). */
async function sendCheckIns(): Promise<void> {
  const s = useCoins.getState().s;
  if (!s.enabled || s.paused || !s.gym.notify.on) return;
  const times = await native<number[]>("gym_notify_pending").catch(() => [] as number[]);
  for (const t of times) {
    try {
      await afterOutcome(await cc.coinsGym("notification", 0, t));
    } catch {
      /* gateway away: this check-in is lost, the geofence may still count today */
    }
  }
}

/** Start the gym watch (App.tsx, Android only). Returns the stop function. */
export function startGymWatch(): () => void {
  let watch: number | null = null;
  let st = readState();

  const stopWatch = () => {
    if (watch != null) navigator.geolocation?.clearWatch(watch);
    watch = null;
  };
  const startWatch = () => {
    if (watch != null || !navigator.geolocation) return;
    watch = navigator.geolocation.watchPosition(
      (pos) => {
        const fix = toDeviceFix(pos);
        const s = useCoins.getState().s;
        if (!fix || !s.enabled || s.paused) return;
        const now = Date.now();
        const r = gymStep(st, fix, s.gym.places, now, localIso(now), s.gym.minutes);
        st = r.state;
        saveState(st);
        if (r.event) void cc.coinsGym("geofence", r.event.minutes, r.event.startedAt).then(afterOutcome).catch(() => undefined);
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 60_000, timeout: 30_000 },
    );
  };
  const sync = () => {
    const s = useCoins.getState().s;
    if (s.enabled && !s.paused && s.gym.places.length) startWatch();
    else stopWatch();
    void configureListener();
  };
  const look = () => void sendCheckIns();
  void useCoins.getState().load().then(() => (sync(), look()));
  const off = useCoins.subscribe((x, prev) => {
    if (JSON.stringify(x.s.gym) !== JSON.stringify(prev.s.gym) || x.s.enabled !== prev.s.enabled || x.s.paused !== prev.s.paused) sync();
  });
  window.addEventListener("focus", look);
  const t = window.setInterval(look, NOTIFY_POLL_MS);
  return () => {
    off();
    stopWatch();
    window.removeEventListener("focus", look);
    window.clearInterval(t);
  };
}
