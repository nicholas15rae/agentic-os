import { lazy } from "react";
import { ClipboardCheck, FileText, ListTree, Mic } from "lucide-react";
import { registerWidget } from "@/core/widgets/registry";
import { surfaceStore } from "@/core/widgets/layout-store";
import type { WidgetDefinition, WidgetInstance, WidgetProps } from "@/core/widgets/types";

/**
 * The Brainstorm page on the shared layout system (AGENTS.md, "Everything Is Customizable"): the
 * notes list, the session controls (Listen / Talk), the open note and its wrap-up are panels on
 * the same grid as the home page: move, resize, hide, add back, per mode, Reset to default.
 */
export const BRAINSTORM_SURFACE = "brainstorm";

const panel = (id: string, title: string, description: string, icon: WidgetDefinition["icon"], load: () => Promise<React.ComponentType<WidgetProps>>, size: { w: number; h: number }, compactOrder: number): WidgetDefinition => ({
  id,
  title,
  description,
  icon,
  defaultSize: size,
  minSize: { w: 3, h: 2 },
  defaultConfig: {},
  surfaces: [BRAINSTORM_SURFACE],
  panel: true,
  compactOrder,
  component: lazy(async () => ({ default: await load() })),
});

const mod = () => import("@/sections/BrainstormSection");

export const BRAINSTORM_PANELS: WidgetDefinition[] = [
  panel("bs-session", "Session", "Start Listen or Talk it through, switch modes with one tap, cut or hold Tony, end and wrap up.", Mic, async () => (await mod()).BrainstormSessionPanel, { w: 9, h: 2 }, 1),
  panel("bs-notes", "Brainstorms", "Every brainstorm note: search, new, select several to push to Play Place or the Director Suite.", ListTree, async () => (await mod()).BrainstormNotesPanel, { w: 3, h: 8 }, 2),
  panel("bs-note", "Note", "The open note: title, summary, organized ideas, action items and the raw transcript.", FileText, async () => (await mod()).BrainstormNotePanel, { w: 5, h: 6 }, 3),
  panel("bs-wrapup", "Wrap-up", "The session's ideas, decisions and next steps, each sent on its own after you approve it.", ClipboardCheck, async () => (await mod()).BrainstormWrapUpPanel, { w: 4, h: 6 }, 4),
];
for (const p of BRAINSTORM_PANELS) registerWidget(p);

export const BRAINSTORM_DEFAULT: WidgetInstance[] = [
  { instanceId: "notes", widgetId: "bs-notes", col: 1, row: 1, w: 3, h: 8, config: {} },
  { instanceId: "session", widgetId: "bs-session", col: 4, row: 1, w: 9, h: 2, config: {} },
  { instanceId: "note", widgetId: "bs-note", col: 4, row: 3, w: 5, h: 6, config: {} },
  { instanceId: "wrapup", widgetId: "bs-wrapup", col: 9, row: 3, w: 4, h: 6, config: {} },
];

export const useBrainstormLayout = surfaceStore({ surface: BRAINSTORM_SURFACE, defaults: BRAINSTORM_DEFAULT });
