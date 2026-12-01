import { useAppearance, themeOf } from "./appearance-store";
import { DEFAULT_TOKENS, accentReadable, resolveTokens, tokensToCss, type ThemeTokens } from "./theme";
import { useNav } from "@/stores/nav";
import { useSettings } from "@/stores/settings";
import { useLayout } from "@/core/widgets/layout-store";
import { activeLook, lookTokens, shownPageLook, ultraGlassVars } from "@/core/widgets/pages";

/**
 * Applies the look in force (theme → app-wide edits → this section's overrides → the shown named
 * page's accent and card glass, Section 23.4) as CSS variables on <html>, plus the ultra-glass opacity (Settings →
 * Ultra glass, or the shown page's own), again whenever any of them, the section or the page
 * changes. Returns the uninstaller.
 */
export function installAppearance(): () => void {
  if (typeof document === "undefined") return () => undefined;
  let last = "";
  let lastGlass = "";
  const apply = () => {
    const s = useAppearance.getState();
    const section = useNav.getState().section;
    const look = shownPageLook(section, activeLook(useLayout.getState()));
    const layers = [themeOf(s).tokens, s.app, s.pages[section]];
    // A page accent the cards can't show is dropped, so the app-wide accent stays (not the shipped one).
    const base = look?.accent ? resolveTokens(...layers) : null;
    const t = resolveTokens(...layers, lookTokens(look, (hex) => !base || accentReadable(hex, base)));
    const key = JSON.stringify(t);
    if (key !== last) {
      last = key;
      applyTokens(document.documentElement, t);
    }
    const glass = look?.glassOpacity ?? useSettings.getState().glassOpacity;
    const g = String(glass);
    if (g !== lastGlass) {
      lastGlass = g;
      for (const [k, v] of Object.entries(ultraGlassVars(glass))) document.documentElement.style.setProperty(k, v);
    }
  };
  apply();
  const offA = useAppearance.subscribe(apply);
  const offN = useNav.subscribe((s, p) => s.section !== p.section && apply());
  const offL = useLayout.subscribe((s, p) => (s.activePage !== p.activePage || s.pages !== p.pages) && apply());
  const offS = useSettings.subscribe((s, p) => s.glassOpacity !== p.glassOpacity && apply());
  return () => {
    offA();
    offN();
    offL();
    offS();
  };
}

/** Writes the tokens onto `el` (the page, or the control centre's preview box). */
export function applyTokens(el: HTMLElement, t: ThemeTokens): void {
  for (const [k, v] of Object.entries(tokensToCss(t))) el.style.setProperty(k, v);
  const d = el.dataset;
  if (t.motion === "full") delete d.motionPref;
  else d.motionPref = t.motion;
  if (t.iconStroke === DEFAULT_TOKENS.iconStroke) delete d.iconStroke;
  else d.iconStroke = String(t.iconStroke);
  d.cardStyle = t.cardStyle;
  // Section 23.3: Firefox has only thin / auto; anything under 10 px reads as thin there.
  if (t.scrollbar < 10) d.scrollbar = "thin";
  else delete d.scrollbar;
  // Section 23.1: body text weight / shadow only apply once changed (styles/index.css).
  if (t.fontWeight === DEFAULT_TOKENS.fontWeight) delete d.textWeight;
  else d.textWeight = String(t.fontWeight);
  if (t.textShadow > 0) d.textShadow = String(t.textShadow);
  else delete d.textShadow;
}
