/**
 * 21.3: Google Calendar was shown twice (the Apps Script backend said "not set up" while n8n Route 1
 * has calendar-upcoming / create / cancel). The decision: n8n Route 1, the one that works today.
 * This reads which of its three webhooks are in the n8n map (pure).
 */
import type { WorkflowInfo } from "@/lib/platform";

export interface CalendarHook {
  name: string;
  /** Reads are read-only; create and cancel only run after the confirmation card. */
  mutating: boolean;
  what: string;
}

export const CALENDAR_HOOKS: readonly CalendarHook[] = [
  { name: "calendar-upcoming", mutating: false, what: "read upcoming events (syncs every 10 minutes)" },
  { name: "calendar-create", mutating: true, what: "add an event" },
  { name: "calendar-cancel", mutating: true, what: "cancel an event" },
];

export interface CalendarRouteState {
  /** "ready" = all three mapped (with the right read / write tier); "partial" = some; "missing" = none. */
  status: "ready" | "partial" | "missing";
  /** Per hook: mapped, and with the expected tier (a read hook marked mutating can't sync). */
  hooks: { hook: CalendarHook; mapped: boolean; tierOk: boolean }[];
  /** The read hook is mapped read-only, so the reminders sync can run. */
  canSync: boolean;
}

export function calendarRoute(wfs: readonly Pick<WorkflowInfo, "name" | "mutating">[] | null | undefined): CalendarRouteState {
  const by = new Map((wfs ?? []).map((w) => [w.name, w]));
  const hooks = CALENDAR_HOOKS.map((hook) => {
    const w = by.get(hook.name);
    return { hook, mapped: !!w, tierOk: !!w && w.mutating === hook.mutating };
  });
  const ok = hooks.filter((h) => h.mapped && h.tierOk).length;
  return {
    status: ok === hooks.length ? "ready" : hooks.some((h) => h.mapped) ? "partial" : "missing",
    hooks,
    canSync: hooks[0].mapped && hooks[0].tierOk,
  };
}
