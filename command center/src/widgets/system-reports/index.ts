import { lazy } from "react";
import { Activity } from "lucide-react";
import { defineWidget } from "@/core/widgets/types";

export default defineWidget({
  id: "system-reports",
  title: "System reports",
  description: "What happened after a crash, power cut, restart or lost connection: a history of reports from the gateway's rolling snapshots. Dev mode opens the full detail.",
  icon: Activity,
  keywords: ["what happened", "crash report", "snapshots", "outage", "reconnect"],
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 3, h: 2 },
  defaultConfig: { limit: 10 },
  // Home and the System Map page (sections/memorymap SYSTEMMAP_SURFACE).
  surfaces: ["home", "systemmap"],
  component: lazy(() => import("./SystemReports")),
});
