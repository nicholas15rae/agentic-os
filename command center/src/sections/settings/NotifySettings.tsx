import { Card } from "@/components/ui";
import { isDesktopApp } from "@/stores/settings";
import { CATEGORIES, isOn, type NotifyCategory } from "@/features/notify/smart";
import { useNotifyPrefs } from "@/features/notify/smart-notify";
import { useLocationReminders } from "@/features/maps/location-reminders";

/** Section 27.5: the opt-in switch (off by default). */
function LocationRemindersSwitch() {
  const on = useLocationReminders((s) => s.on);
  const set = useLocationReminders((s) => s.set);
  return (
    <label className="mt-3 flex items-start gap-2 border-t border-white/5 pt-3 text-sm text-ink-2">
      <input type="checkbox" className="mt-1" checked={on} onChange={(e) => set(e.target.checked)} />
      <span>
        Phone: location reminders. Arriving at a job site or booking shows its details; leaving an audition offers to log it. Works while the app is open; your location is only compared on
        the phone and never sent anywhere.
      </span>
    </label>
  );
}

/** Settings → Comms: Section 27.2 phone notifications, per category. */
export function PhoneNotificationsCard() {
  const p = useNotifyPrefs();
  const desktop = isDesktopApp();
  return (
    <Card
      title="Phone notifications"
      hint="Agent reports, urgent trading alerts, approvals, money owed, unpaid commissions and booking emails, with quick actions (Open, Snooze 1 h, Reply). Approvals still need your fingerprint in the app; a reply waits for you to confirm it."
    >
      <ul className="space-y-1.5 text-sm text-ink-2">
        {(Object.keys(CATEGORIES) as NotifyCategory[]).map((c) => (
          <li key={c}>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={isOn(p, c)} disabled={CATEGORIES[c].locked} onChange={(e) => p.setOn(c, e.target.checked)} />
              {CATEGORIES[c].label}
              {CATEGORIES[c].locked && <span className="fs-11 text-ink-3">(always on)</span>}
            </label>
          </li>
        ))}
      </ul>
      {desktop && (
        <label className="mt-3 flex items-center gap-2 border-t border-white/5 pt-3 text-sm text-ink-2">
          <input type="checkbox" checked={p.forward} onChange={(e) => p.setForward(e.target.checked)} />
          Send agent reports and urgent trading alerts from this PC to the phone
        </label>
      )}
      <LocationRemindersSwitch />
      <p className="mt-2 fs-11 text-ink-3">Saved on each device: turn categories off on the phone itself. Android's own settings can also mute each category.</p>
    </Card>
  );
}
