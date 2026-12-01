/**
 * The phone's bottom tab bar ([data-bottom-bar]) and the room it takes (phone fix pass 12-01).
 *
 * The bar is fixed over the bottom of the screen, so every page's last card used to end up under
 * it unless that page remembered its own `pb-32`. Instead, the bar's measured height (its tabs +
 * the safe-area inset it pads itself with) is published once as `--bottom-bar-h` on <html>, and
 * the shell's <main> pads its bottom by it: every section, LayoutSurface or not, then scrolls its
 * last card fully above the bar. On md+ the bar is display:none, so the height is 0.
 *
 * index.css carries the first-paint fallback (3.5rem + the inset on phones, 0 from md up) until
 * the first measurement lands.
 */

export const BOTTOM_BAR_VAR = "--bottom-bar-h";

/** The CSS value for a measured bar height: whole pixels, never negative. */
export function bottomBarValue(height: number): string {
  return `${Number.isFinite(height) && height > 0 ? Math.ceil(height) : 0}px`;
}

/**
 * Keep `--bottom-bar-h` on <html> equal to the bar's rendered height while `el` is mounted.
 * Returns the cleanup (stops observing and drops the measured value, so the CSS fallback applies).
 */
export function observeBottomBar(el: HTMLElement, root: HTMLElement = document.documentElement): () => void {
  const apply = () => root.style.setProperty(BOTTOM_BAR_VAR, bottomBarValue(el.getBoundingClientRect().height));
  apply();
  // A rotation / resize across md hides or shows the bar; the safe-area inset can change too.
  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(apply) : null;
  ro?.observe(el);
  window.addEventListener("resize", apply);
  return () => {
    ro?.disconnect();
    window.removeEventListener("resize", apply);
    root.style.removeProperty(BOTTOM_BAR_VAR);
  };
}
