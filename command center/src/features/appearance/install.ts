import { useAppearance, resolvedFor } from "./appearance-store";
import { DEFAULT_TOKENS, tokensToCss, type ThemeTokens } from "./theme";
import { useNav } from "@/stores/nav";

/**
 * Applies the look in force (theme → app-wide edits → this page's overrides) as CSS variables on
 * <html>, and again whenever it or the page changes. Returns the uninstaller.
 */
export function installAppearance(): () => void {
  if (typeof document === "undefined") return () => undefined;
  let last = "";
  const apply = () => {
    const t = resolvedFor(useAppearance.getState(), useNav.getState().section);
    const key = JSON.stringify(t);
    if (key === last) return;
    last = key;
    applyTokens(document.documentElement, t);
  };
  apply();
  const offA = useAppearance.subscribe(apply);
  const offN = useNav.subscribe((s, p) => s.section !== p.section && apply());
  return () => {
    offA();
    offN();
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
