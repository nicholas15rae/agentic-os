import { uiPlatform, type UiPlatform } from "@/lib/platform-detect";
import type { WidgetDefinition } from "./types";

// Auto-discovery: any folder under src/widgets with an index.ts that
// default-exports a WidgetDefinition becomes available in the "Add widget" tray.
const modules = import.meta.glob<{ default: WidgetDefinition<any> }>("../../widgets/*/index.ts", { eager: true });

const registry = new Map<string, WidgetDefinition<any>>();

for (const [path, mod] of Object.entries(modules)) {
  const def = mod.default;
  if (!def?.id) {
    console.warn(`[widgets] ${path} has no default WidgetDefinition export — skipped`);
    continue;
  }
  if (registry.has(def.id)) {
    console.warn(`[widgets] duplicate widget id "${def.id}" in ${path} — skipped`);
    continue;
  }
  registry.set(def.id, def);
}

export function getWidget(id: string): WidgetDefinition<any> | undefined {
  return registry.get(id);
}

/**
 * Shared layout system: a page's own panels (Play Place, Trading…) register here instead of
 * living in src/widgets. A duplicate id is ignored (hot reload re-runs a page module).
 */
export function registerWidget(def: WidgetDefinition<any>): void {
  if (!def?.id || registry.has(def.id)) return;
  registry.set(def.id, def);
}

/** Safety controls (kill switch, Tony's stop, confirmations): never hidden, removed or click-through. */
export const isLockedWidget = (id: string): boolean => !!registry.get(id)?.locked;

/** The surfaces a widget can be placed on (default: the home page only). */
export const surfacesOf = (def: WidgetDefinition<any>): readonly string[] => def.surfaces ?? ["home"];

/** Every registered widget (tests, the shared feature registry). */
export const allWidgets = (): WidgetDefinition<any>[] => [...registry.values()];

/**
 * The shared-registry predicate both platforms use: can `def` be placed on `on`? A locked widget
 * (kill switch, Tony's stop, confirmations) is available everywhere, whatever it declares.
 */
export function availableOn(def: WidgetDefinition<any>, on: UiPlatform): boolean {
  return !!def.locked || !def.platforms || def.platforms.includes(on);
}

/** The platforms a widget is limited to (undefined = everywhere; always undefined for a locked widget). */
export function widgetPlatforms(id: string): readonly UiPlatform[] | undefined {
  const def = registry.get(id);
  return def && !def.locked ? def.platforms : undefined;
}

/** Widgets usable on `on` (default: this device's UI platform) and on `surface` (default: home), sorted by title. */
export function availableWidgets(surface = "home", on: UiPlatform = uiPlatform()): WidgetDefinition<any>[] {
  return [...registry.values()].filter((w) => availableOn(w, on) && surfacesOf(w).includes(surface)).sort((a, b) => a.title.localeCompare(b.title));
}
