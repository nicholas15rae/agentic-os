import { ChevronRight, IdCard } from "lucide-react";
import { requestSettingsTab } from "@/sections/settings/settings-tab";
import { useNav } from "@/stores/nav";

/** Where the link goes: Settings → Business → Signatures and IDs. */
export const IDS_LINK = { tab: "business", sub: "ids" } as const;

/** Open Settings on Business → Signatures and IDs. */
export function openIdsSettings(): void {
  requestSettingsTab(IDS_LINK.tab, IDS_LINK.sub);
  useNav.getState().go("settings");
}

/**
 * The Vault page's "Signatures and IDs" card (UI redesign Phase 1: nothing buried). A link only:
 * it reads no vault or ID data, holds nothing and caches nothing; the ID vault itself stays in
 * Settings behind its PIN / Windows Hello.
 */
export function IdsLinkPanel() {
  return (
    <button
      type="button"
      onClick={openIdsSettings}
      className="flex h-full min-h-11 w-full items-center gap-3 r-14 px-3 text-left text-ink-2 hover:bg-white/[0.04] hover:text-ink"
      aria-label="Open Signatures and IDs in Settings"
    >
      <IdCard size={18} className="shrink-0 text-teal" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate fs-13 font-medium text-ink">Signatures and IDs</span>
        <span className="block truncate fs-11 text-ink-3">Settings → Business. It stays locked until you open it there.</span>
      </span>
      <ChevronRight size={16} className="shrink-0" aria-hidden />
    </button>
  );
}
