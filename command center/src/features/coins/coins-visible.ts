/**
 * Whether the coins have been found (and are on), from the local copy only. No imports on purpose:
 * the widget registry loads this with every widget definition.
 */
export function coinsVisible(): boolean {
  try {
    const s = JSON.parse(localStorage.getItem("cc.gabagool-coins") ?? "null") as { discovered?: boolean; enabled?: boolean } | null;
    return !!s?.discovered && s.enabled !== false;
  } catch {
    return false;
  }
}
