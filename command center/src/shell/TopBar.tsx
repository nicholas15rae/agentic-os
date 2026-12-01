import { useEffect } from "react";
import { AwayButton } from "@/features/arbiter/AwayButton";
import { Command, LayoutGrid, Check } from "lucide-react";
import { useNav } from "@/stores/nav";
import { useActiveSurface } from "@/core/widgets/surface-context";
import { useLayout } from "@/core/widgets/layout-store";
import { TopBarClock } from "./TopBarClock";
import { useSettings } from "@/stores/settings";
import { StatusPill } from "./StatusPill";
import { ConnectionPill } from "@/features/lifecycle/ConnectionPill";
import { useVoice } from "@/features/voice/voice-store";
import { ActiveSlotPill, ComputeModeSwitch, DropletBadge, KillSwitch, PrivacyPill } from "@/features/os/OsControls";
import { LockNowButton } from "@/features/security/SecurityGate";
import { ModePill } from "@/features/modes/ModePill";
import { BusinessSwitcher } from "@/features/ops/BusinessSwitcher";
import { useOs } from "@/features/os/os-store";
import { chipShown, type TopBarChipId } from "./top-bar-chips";

export function TopBar() {
  const section = useNav((s) => s.section);
  // The page on screen: home, or a page drawn with the shared LayoutSurface.
  const surface = useActiveSurface((s) => s.store);
  const editing = surface((s) => s.editing);
  const setEditing = surface((s) => s.setEditing);
  // Section 23.6: the status chips Nic chose (the kill switch and Lock now always show).
  const chips = useSettings((s) => s.topBarChips);
  const lockdown = useOs((s) => !!s.cfg?.privacy.killSwitch);
  const show = (c: TopBarChipId) => chipShown(chips, c, lockdown);

  // The HUD's typed input autofocuses when the panel expands.
  const openCommand = () => useVoice.getState().setExpanded(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openCommand();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <header className="flex items-center gap-2 px-4 sm:gap-3 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] md:px-6 xl:px-8">
      {/* The status pill (every width): tap to talk / stop Tony (it brings a closed bubble back),
          hold for voice settings. Below md the callsign truncates; the state word always shows. */}
      <StatusPill />

      {/* md–lg: icon only, so the clock and the callsign keep their room (the name stays as the aria-label). */}
      <button onClick={openCommand} aria-label="Command (Ctrl K)" title="Command (Ctrl K)" className="glass-thin hidden h-11 shrink-0 items-center gap-2 rounded-full px-4 text-ink-2 transition-colors hover:text-ink md:flex">
        <Command size={14} />
        <span className="label-caps hidden lg:inline">Command</span>
        <kbd className="label-caps hidden rounded border border-white/10 px-1.5 text-ink-3 lg:inline">Ctrl K</kbd>
      </button>

      {/* One right-side group: the OS pills (md+), the clock in the old atmosphere-picker slot (every width;
          the picker now lives in the Living Weather widget), then Widgets on the Command page. */}
      {/* Phones: the group may shrink (only its clock gives way), so the status word stays whole. */}
      <div className="ml-auto flex shrink-0 items-center gap-1 max-sm:min-w-0 max-sm:shrink sm:gap-3">
        <div className="hidden md:flex md:items-center md:gap-2">
          {show("business") && <BusinessSwitcher />}
          {show("away") && <AwayButton />}
          {show("gpu") && <ActiveSlotPill />}
          {show("compute") && <ComputeModeSwitch compact />}
          {show("droplet") && <DropletBadge />}
          {show("mode") && <ModePill />}
          {show("shield") && <PrivacyPill />}
          {/* Safety / security controls: never hideable (AGENTS.md). */}
          <LockNowButton />
        </div>
        {/* The outbound kill switch: every width, outside any breakpoint wrapper, never hideable
            (AGENTS.md; marked data-safety). On the phone it is a 44 px icon pill acting on the PC. */}
        <KillSwitch />
        {/* Connection status (phone): the calm Online / Reconnecting / Local cache pill, before the clock.
            An in-flow flex item in the right group, so it never covers the status pill or the kill switch.
            Below sm it steps aside while the connection is fine (quietOnPhone): at 360 px the kill switch,
            the clock and Widgets leave no room for it without squeezing Tony's status pill (his stop) to a dot. */}
        <ConnectionPill className="shrink-0 md:hidden" quietOnPhone />
        <TopBarClock />
        {(section === "command" || surface !== useLayout) && <EditToggle editing={editing} setEditing={setEditing} />}
      </div>
    </header>
  );
}

function EditToggle({ editing, setEditing }: { editing: boolean; setEditing: (v: boolean) => void }) {
  return (
    <button
      onClick={() => setEditing(!editing)}
      aria-pressed={editing}
      aria-label={editing ? "Done" : "Widgets"}
      title={editing ? "Done editing widgets" : "Edit widgets"}
      // Phones: long-press a widget (or an empty spot) enters edit mode, so the button shows only as
      // "Done" while editing. That keeps room for the status pill (Tony's stop) and the kill switch at 360 px.
      className={`flex h-11 shrink-0 items-center gap-2 rounded-full px-3.5 transition-colors sm:px-4 ${editing ? "bg-amber text-canvas glow-amber" : "glass-thin text-ink-2 hover:text-ink max-sm:hidden"}`}
    >
      {editing ? <Check size={15} /> : <LayoutGrid size={15} />}
      {/* Icon-only on phones (the aria-label keeps the name). */}
      <span className="label-caps hidden sm:inline">{editing ? "Done" : "Widgets"}</span>
    </button>
  );
}
