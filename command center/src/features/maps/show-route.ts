/**
 * Tony + Maps: a route Tony planned ("I've got to get to the Elgin for a gig") opens the Maps widget
 * with it drawn, and a "send to my phone" hand-off puts directions on the phone (maps_api.py
 * /api/maps/handoff). The phone polls those hand-offs and offers Show on map / Open in Google Maps.
 */
import { gateway } from "@/lib/gateway";
import { cmd, type MapRoute } from "@/lib/platform";
import { useToasts } from "@/features/reminders/notify";
import { useMapRoute } from "./map-store";
import { ackHandoff, fetchPendingHandoffs } from "./handoff-listener";
import { handoffBody, handoffUrl } from "./nav";
import type { HandoffItem } from "./contract";

export const MAPS_WIDGET = "route-map";

/** Show the Maps widget on the home page (its window if it's an icon; added back if hidden).
 * Lazy imports: this module is loaded by the widget, and the stores read the page at load. */
export async function showMapsWidget(): Promise<boolean> {
  const [{ useNav }, { useLayout }, { revealPanel }] = await Promise.all([import("@/stores/nav"), import("@/core/widgets/layout-store"), import("@/core/widgets/reveal")]);
  useNav.getState().go("command");
  return revealPanel(useLayout, MAPS_WIDGET, "Maps");
}

/** Desktop: queue the route's directions for the phone. */
export async function sendRouteToPhone(route: MapRoute): Promise<void> {
  const body = handoffBody(route);
  if (!body) throw new Error("This route has no destination to send.");
  await gateway("/api/maps/handoff", { method: "POST", body: JSON.stringify(body), timeoutMs: 8000 });
  // The Maps widget's "Waiting on your phone" list picks it up straight away.
  void import("./handoff-desktop").then((m) => m.syncSentHandoffs());
}

const announced = new Set<string>();

function offer(item: HandoffItem) {
  if (announced.has(item.id)) return;
  announced.add(item.id);
  const url = handoffUrl(item);
  const push = useToasts.getState().push;
  let toastId = "";
  const done = () => useToasts.getState().dismiss(toastId);
  toastId = push({
    tone: "alarm",
    title: `Directions from your PC: ${item.label}`,
    body: "Estimated drive time; no live traffic.",
    actions: [
      {
        label: "Show on map",
        run: () => {
          done();
          void (async () => {
            try {
              const r = await cmd("map_route", { destination: `${item.lat},${item.lng}` });
              useMapRoute.getState().setOwnRoute(r, [null, item.label]);
              await showMapsWidget();
            } catch (e) {
              push({ tone: "error", title: "Couldn't plan the route", body: e instanceof Error ? e.message : String(e) });
            }
          })();
        },
      },
      ...(url
        ? [
            {
              label: "Open in Google Maps",
              run: () => {
                done();
                void ackHandoff(item.id, "opened");
                window.open(url, "_blank", "noopener,noreferrer");
              },
            },
          ]
        : []),
      {
        label: "Dismiss",
        run: () => {
          done();
          void ackHandoff(item.id, "dismissed");
        },
      },
    ],
  });
}

/** Phone: offer each pending hand-off once (every 20 s and when the app comes back). */
export function startHandoffOffers(): () => void {
  const run = async () => {
    if (document.hidden) return;
    for (const item of await fetchPendingHandoffs()) offer(item);
  };
  void run();
  const t = window.setInterval(() => void run(), 20_000);
  document.addEventListener("visibilitychange", run);
  return () => {
    window.clearInterval(t);
    document.removeEventListener("visibilitychange", run);
  };
}
