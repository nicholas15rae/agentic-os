import { lazy } from "react";
import { ScanEye } from "lucide-react";
import { defineWidget } from "@/core/widgets/types";

export default defineWidget({
  id: "point-and-ask",
  title: "Point and ask",
  description: "Tony's eyes: snap a photo, take a screenshot or upload an image. Tony says what it is and offers the next step: log a receipt, a rough masonry estimate, a translation, a script. His own model, on this PC only.",
  icon: ScanEye,
  keywords: ["vision", "camera", "look", "snap", "photo", "screenshot", "ocr", "translate"],
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 3, h: 3 },
  defaultConfig: { purpose: "auto", lang: "English" },
  component: lazy(() => import("./PointAndAsk")),
});
