import type { LayoutPage, PagesState } from "@/core/widgets/pages";
import type { VariantState } from "@/core/widgets/variants";

/**
 * Fix pass 2026-12-01 item 3: Rust removes a blank duplicate mode on load (`ModesFile::dedupe_blank`)
 * and reports `merged_ids` (removed id → the same-named mode it was merged into). Rust can't see
 * what the webview keys on a mode id in localStorage, so these pure helpers repoint those links:
 * a page linked to the mode, the mode's own layout (`variants`), and its mantra lines. A link that
 * would clash with one the kept mode already has is dropped instead (one page per mode), and a
 * kept mode's own layout / mantra is never overwritten.
 */
export type MergedIds = Readonly<Record<string, string>>;

const target = (merged: MergedIds, id: string | null | undefined) => (id && Object.prototype.hasOwnProperty.call(merged, id) ? merged[id] : null);

/** Repoint `page.mode` links in one layout. Pure; returns the same object when nothing changes. */
export function repointPages<T extends PagesState>(s: T, merged: MergedIds): T {
  if (!s.pages.some((p) => target(merged, p.mode))) return s;
  const linked = new Set(s.pages.map((p) => p.mode).filter((m): m is string => !!m && !target(merged, m)));
  const pages: LayoutPage[] = s.pages.map((p) => {
    const to = target(merged, p.mode);
    if (!to) return p;
    if (linked.has(to)) return { ...p, mode: null };
    linked.add(to);
    return { ...p, mode: to };
  });
  return { ...s, pages };
}

/** Repoint a surface's live layout, every stored layout, and the per-mode layout keys. Pure. */
export function repointLayout<T extends PagesState & VariantState>(s: T, merged: MergedIds): T {
  let next: T = repointPages(s, merged);
  let variants = s.variants;
  for (const [k, v] of Object.entries(s.variants)) {
    const fixed = repointPages(v, merged);
    if (fixed !== v) variants = { ...variants, [k]: fixed };
  }
  for (const k of Object.keys(variants)) {
    const to = target(merged, k);
    if (!to) continue;
    const rest = { ...variants };
    delete rest[k];
    // The kept mode has no layout of its own (stored or live): it takes this one; else this one goes.
    variants = to in rest || next.variant === to ? rest : { ...rest, [to]: variants[k] };
  }
  const liveTo = target(merged, next.variant);
  if (liveTo && !(liveTo in variants)) next = { ...next, variant: liveTo };
  return variants === s.variants && next === s ? s : { ...next, variants };
}

/** Repoint the mantra's per-mode lines (`byMode`). Pure; the same object when nothing changes. */
export function repointByMode<V>(byMode: Readonly<Record<string, V>>, merged: MergedIds): Record<string, V> {
  if (!Object.keys(byMode).some((k) => target(merged, k))) return byMode as Record<string, V>;
  const out: Record<string, V> = {};
  for (const [k, v] of Object.entries(byMode)) if (!target(merged, k)) out[k] = v;
  for (const [k, v] of Object.entries(byMode)) {
    const to = target(merged, k);
    if (to && !(to in out)) out[to] = v;
  }
  return out;
}
