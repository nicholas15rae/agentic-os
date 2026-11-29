import { lazy } from "react";
import { Coins } from "lucide-react";
import { defineWidget } from "@/core/widgets/types";
import { coinsVisible } from "@/features/coins/coins-visible";

// Section 28: an Easter egg. Out of the widget drawer until the coins are found.
export default defineWidget({
  id: "gabagool-coins",
  title: "Gabagool coins",
  description: "Coins for finishing things (tell Tony), streaks, and the just-for-me fund they unlock in Finance. Points only, never money.",
  icon: Coins,
  defaultSize: { w: 3, h: 4 },
  minSize: { w: 2, h: 1 },
  surfaces: ["home", "finance"],
  keywords: ["coins", "rewards", "treat", "streak", "gabagool"],
  hidden: () => !coinsVisible(),
  defaultConfig: {},
  component: lazy(() => import("./CoinsWidget")),
});
