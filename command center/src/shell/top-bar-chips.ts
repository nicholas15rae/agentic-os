/**
 * Section 23.6, top bar layout: which status chips the top bar shows (Settings → Appearance →
 * Top bar). Every chip shows by default (the shipped bar). Pure.
 *
 * Safety (AGENTS.md): the outbound kill switch and Lock now are controls, not status chips, so they
 * are not in this list and always show. The shield chip is a status view (its click only opens
 * Settings), so it can be hidden, but it comes back by itself while the kill switch's lockdown is
 * on, so a hidden shield never hides that state.
 */

export const TOP_BAR_CHIP_IDS = ["business", "away", "gpu", "compute", "droplet", "mode", "shield"] as const;
export type TopBarChipId = (typeof TOP_BAR_CHIP_IDS)[number];
export type TopBarChips = Record<TopBarChipId, boolean>;

export const TOP_BAR_CHIP_DEFAULTS: TopBarChips = { business: true, away: true, gpu: true, compute: true, droplet: true, mode: true, shield: true };

export const TOP_BAR_CHIP_LABELS: Record<TopBarChipId, { label: string; hint: string }> = {
  business: { label: "Business", hint: "Which business profile is active" },
  away: { label: "Away mode", hint: "The Arbiter's away switch" },
  gpu: { label: "GPU", hint: "Who holds the local GPU slot" },
  compute: { label: "Compute mode", hint: "Local / hybrid / cloud" },
  droplet: { label: "Droplet", hint: "The cloud droplet link" },
  mode: { label: "Tony's mode", hint: "The mode pill (switch modes)" },
  shield: { label: "Privacy shield", hint: "Shows again by itself while the lockdown is on" },
};

/** Whether `chip` shows: off only when explicitly hidden; the shield always while locked down. Pure. */
export function chipShown(chips: Partial<TopBarChips> | null | undefined, chip: TopBarChipId, lockdown = false): boolean {
  if (chip === "shield" && lockdown) return true;
  return chips?.[chip] !== false;
}
