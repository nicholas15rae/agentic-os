import { useLayout } from "@/core/widgets/layout-store";
import { useToasts } from "@/features/reminders/notify";
import { hasPromotedTile } from "./promoted";

/** The dashboard tile holding this build, if any. Pure. */
export function promotedInstanceId(pages: { items: { instanceId: string; widgetId: string; config: Record<string, unknown> }[] }[], buildId: string): string | null {
  for (const p of pages) for (const i of p.items) if (i.widgetId === "staged-build" && i.config.buildId === buildId) return i.instanceId;
  return null;
}

/**
 * After a successful build_promote of an internal widget: a build that already has a dashboard
 * tile updates it in place (the tile reloads on the new promoted_at, and keeps the look Nic gave
 * it); otherwise one is added. 6.11: a widget that reads as an object (`frameless`, from Rust's
 * build view) lands frameless: no box, title bar or border; the tile menu's Frame can change it.
 */
export function placePromotedTile(buildId: string, title: string, frameless = false): void {
  const toast = useToasts.getState().push;
  if (hasPromotedTile(useLayout.getState().pages, buildId)) {
    toast({ title: "Updated", body: `“${title}” is updated on the live dashboard.`, tone: "info" });
    return;
  }
  const added = useLayout.getState().add("staged-build", { buildId, title });
  if (added.ok && frameless) {
    const id = promotedInstanceId(useLayout.getState().pages, buildId);
    if (id) useLayout.getState().setLook(id, { frame: "frameless" });
  }
  toast({ title: "Promoted", body: added.ok ? `“${title}” is on the live dashboard${frameless ? ", frameless" : ""}.` : `Promoted, but the dashboard had no room: ${added.reason ?? "add it from Widgets"}.`, tone: added.ok ? "info" : "error" });
}
