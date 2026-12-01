import { lazy } from "react";
import { Clock } from "lucide-react";
import { defineWidget } from "@/core/widgets/types";
import { CLOCK_DEFAULTS, type ClockConfig } from "./clock-math";

export default defineWidget<Partial<ClockConfig>>({
  id: "e46-clock",
  title: "Clock faces",
  description: "Five clock faces: an E46-style cluster with the orange glow, classic, minimal, LCD and stacked. Colour, font and 24-hour per tile. Sits on the wallpaper.",
  icon: Clock,
  keywords: ["clock", "e46", "analog clock", "digital clock", "time"],
  defaultSize: { w: 3, h: 3 },
  minSize: { w: 2, h: 2 },
  maxSize: { w: 6, h: 6 },
  chromeless: true,
  defaultConfig: { ...CLOCK_DEFAULTS },
  component: lazy(() => import("./E46Clock")),
});
