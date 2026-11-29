import { lazy } from "react";
import { ScanEye } from "lucide-react";
import { defineWidget } from "@/core/widgets/types";

export default defineWidget({
  id: "point-and-ask",
  title: "Point and ask",
  description: "Tony's eyes: snap a photo, take a screenshot or upload an image and ask about it. Translate signs and menus, read receipts, rough masonry measurements, script pages, chart reads (read-only). Local model only.",
  icon: ScanEye,
  keywords: ["vision", "camera", "look", "snap", "photo", "screenshot", "ocr", "translate"],
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 3, h: 3 },
  defaultConfig: { purpose: "ask", lang: "English" },
  component: lazy(() => import("./PointAndAsk")),
});
