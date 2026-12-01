import { lazy, Suspense, useEffect } from "react";
import { WallpaperSlideshow } from "@/features/wallpaper/WallpaperSlideshow";
import { WeatherCanvas } from "@/features/weather/WeatherCanvas";
import { useWeatherRefresh } from "@/features/weather/weather-store";
import { VoiceHUD } from "@/features/voice/VoiceHUD";
import { ConfirmCard } from "@/features/orchestrator/ConfirmCard";
import { SystemReportNotice } from "@/features/snapshots/ReportViews";
import { startSystemReports } from "@/features/snapshots/store";
import { useReminderScheduler } from "@/features/reminders/scheduler";
import { useOsBoot } from "@/features/os/thread-sync";
import { useCueScheduler } from "@/features/cues/cue-runtime";
import { installSpotifyReauthNotice } from "@/features/integrations/spotify-connect";
import { Toasts } from "@/components/Toasts";
import { ShareSheet } from "@/features/share/ShareSheet";
import { FloatingMap } from "@/features/maps/FloatingMap";
import { TopBar } from "@/shell/TopBar";
import { MobileTabs, SideRail } from "@/shell/Navigation";
import { ReelDock } from "@/shell/ReelDock";
import { PageSwitcher } from "@/shell/PageSwitcher";
import { useNav, type Section } from "@/stores/nav";
import { isAndroidApp, isDesktopApp, useSettings } from "@/stores/settings";
import { startPhoneWatchers, startReportForwarder } from "@/features/notify/smart-notify";
import { startHandoffOffers } from "@/features/maps/show-route";
import { startLocationReminders } from "@/features/maps/location-reminders";
import { startIdExpiryReminders } from "@/features/id-vault/reminders";
import { startInstagramTokenReminder } from "@/features/integrations/instagram-reminder";
import { startVaultWipeWatch } from "@/features/id-vault/phone";
import { localIso } from "@/features/finance/areas";
import { useLayout } from "@/core/widgets/layout-store";
import { useMyApps } from "@/features/myapps/store";
import { cc } from "@/lib/cc-api";
import { platform } from "@/lib/platform";
import { CommandSection } from "@/sections/CommandSection";
import { useRefresh } from "@/features/lifecycle/refresh";
import { bootOps } from "@/features/ops/ops-store";
import { useKillSwitchHotkey } from "@/features/trading/kill-switch";
import { SecurityGate } from "@/features/security/SecurityGate";
import { installPageLinks } from "@/core/widgets/page-links";
import { installWallTone } from "@/features/wallpaper/wall-tone";
import { installUiPull, installUiPush } from "@/features/appearance/ui-sync";
import { CharacterLayer } from "@/features/characters/CharacterLayer";
import { installCharacterEvents } from "@/features/characters/events";
import { installDailyOffer } from "@/features/language/daily-offer-runtime";
import { useToasts } from "@/features/reminders/notify";
import { useVoice } from "@/features/voice/voice-store";
import { isOverLock, startQuickWatch, useQuick } from "@/features/quick/quick-store";
import { QuickMode } from "@/features/quick/QuickMode";
import { useQuickLaunch } from "@/features/quick/useQuickLaunch";
import { installAppBack } from "@/lib/android-back-live";
import { CoinClaimCard } from "@/features/coins/CoinClaimCard";
import { startCoinsWatch } from "@/features/coins/coins-store";
import { startGymWatch } from "@/features/coins/gym-runtime";
import { installCoinsWrapUp } from "@/features/coins/wrap-up";
import { startTradingWatch } from "@/features/trading/trading-watch-live";

// Heavier tabs load on demand.
const SECTION_VIEWS: Record<Section, React.LazyExoticComponent<() => React.JSX.Element> | (() => React.JSX.Element)> = {
  command: CommandSection,
  agents: lazy(() => import("@/sections/AgentsSection").then((m) => ({ default: m.AgentsSection }))),
  playplace: lazy(() => import("@/sections/PlayPlaceSection").then((m) => ({ default: m.PlayPlaceSection }))),
  director: lazy(() => import("@/sections/DirectorSuiteSection").then((m) => ({ default: m.DirectorSuiteSection }))),
  comms: lazy(() => import("@/sections/CommsSection").then((m) => ({ default: m.CommsSection }))),
  brainstorm: lazy(() => import("@/sections/BrainstormSection").then((m) => ({ default: m.BrainstormSection }))),
  finance: lazy(() => import("@/sections/FinanceSection").then((m) => ({ default: m.FinanceSection }))),
  // Operations Manager: business registry, Review Queue (HITL digest), audit trail.
  operations: lazy(() => import("@/sections/OperationsSection").then((m) => ({ default: m.OperationsSection }))),
  trading: lazy(() => import("@/sections/TradingSection").then((m) => ({ default: m.TradingSection }))),
  // Language Hub: translator, tutor, phrase library (its own store; on the phone via the gateway).
  language: lazy(() => import("@/sections/LanguageSection").then((m) => ({ default: m.LanguageSection }))),
  vault: lazy(() => import("@/sections/VaultSection").then((m) => ({ default: m.VaultSection }))),
  wallpapers: lazy(() => import("@/sections/WallpapersSection").then((m) => ({ default: m.WallpapersSection }))),
  // System Map: the only chunk that loads three.js (Part 5's HoloViewport).
  memorymap: lazy(() => import("@/sections/MemoryMapSection").then((m) => ({ default: m.MemoryMapSection }))),
  settings: lazy(() => import("@/sections/SettingsSection").then((m) => ({ default: m.SettingsSection }))),
  // MY APPS: a Play Place build mounted as a page (sandboxed, error-bounded).
  app: lazy(() => import("@/features/myapps/MountedAppView").then((m) => ({ default: m.MountedAppView }))),
};

/**
 * Layer stack (back → front):
 *   WallpaperSlideshow (-z-10) → WeatherCanvas (-z-5) → shell + section →
 *   page dots / phone bottom bar / More sheet (z-30…z-40) → top-bar popovers
 *   (clock alarms, effects, mode pill) and the page list (z-45) →
 *   VoiceHUD / orb (z-50) → live characters and the quick switcher (z-60,
 *   corners only, never on a safety control) → what-happened notice (z-70,
 *   not full screen) → widget windows (z-71…z-84) →
 *   drawers and modals (z-75…z-85: Agents drawer, Intake / settings modals
 *   z-80, Play Place full screen and the Gateway quick look z-85) →
 *   ConfirmCard (z-90) → Toasts (z-95)
 * Only the ConfirmCard and the Toasts may sit at z-90 or above. The ConfirmCard
 * sits above every modal and popover because a modal can raise one (the
 * Brainstorm intake's "Dispatch to Play Place" does): a card under its own
 * modal can't be clicked and times out. src/lib/layers.test.ts pins this.
 * The HUD, scheduler and confirmation gate live outside the section switch,
 * so voice sessions and alarms survive navigation.
 */
const MobileHud = lazy(() => import("@/features/hud/MobileHud").then((m) => ({ default: m.MobileHud })));
const HUD_VIEW = typeof location !== "undefined" && new URLSearchParams(location.search).get("view") === "hud";

export default function App() {
  // Lock-screen quick launch (Android): while a quick launch is live over the locked phone, only
  // the quick screen exists; until the first answer about it, nothing shows (never the app over
  // the lock screen, not even for a frame).
  useEffect(startQuickWatch, []);
  const quick = useQuick((s) => s.view);
  if (isAndroidApp() && !quick) return <div className="h-dvh bg-[#07090d]" />;
  if (isOverLock(quick)) return <QuickMode />;
  // The app only mounts while the Rust session is unlocked (desktop / mobile app; the PWA
  // passes through and the gateway keeps its protected modules read-only).
  return <SecurityGate>{HUD_VIEW ? <HudApp /> : <MainApp />}</SecurityGate>;
}

/** Galaxy S22 Lockdown Command Center (/mobile-hud → /cc/?view=hud). */
function HudApp() {
  useOsBoot();
  // The HUD clock chip's temperature (decision 35). No WeatherCanvas here: particles stay off on the phone (decision 36).
  useWeatherRefresh();
  useCueScheduler();
  // Section 28 coins: the gateway's payouts and claim cards reach this screen too.
  useEffect(startCoinsWatch, []);
  return (
    <>
      <Suspense fallback={<div className="grid h-dvh place-items-center bg-black font-mono text-xs text-ink-3">loading…</div>}>
        <MobileHud />
      </Suspense>
      <CoinClaimCard />
      <ConfirmCard />
      <Toasts />
    </>
  );
}

function MainApp() {
  const section = useNav((s) => s.section);
  const View = SECTION_VIEWS[section];
  // Phase 1 Refresh: a new epoch re-mounts only the section view (audio lives outside <main>).
  const epoch = useRefresh((s) => s.epoch);
  useReminderScheduler();
  // Weather data for the canvas, wallpapers, clock and widget: 15 min, on wake, and at once on a new saved location.
  useWeatherRefresh();
  useOsBoot();
  useCueScheduler();
  useConfigSnapshot();
  // Layout step 6: the desktop shares its layouts and themes; the phone follows them.
  useEffect(() => (isDesktopApp() ? installUiPush() : installUiPull()), []);
  useKillSwitchHotkey(); // Ctrl+Shift+X: trading E-stop from any section
  useQuickLaunch(); // lock-screen quick launch: settings to Android, the lock-screen token, a waiting private ask
  // Android back stays in the app (overlay → sub-page → previous section → "press back again" on home).
  // MainApp is unmounted while the quick screen is over the lock screen, so back is never handled behind it.
  useEffect(installAppBack, []);
  useEffect(installSpotifyReauthNotice, []); // toast when Rust opens a Spotify consent tab by itself
  useEffect(bootOps, []); // business registry + review-digest badge
  useEffect(installPageLinks, []); // page presets: a page ↔ Tony's mode, a page's own wallpaper
  useEffect(installWallTone, []); // widget text legibility follows the wallpaper's brightness
  // What-happened reports: the newest unseen one on the first screen + as Tony's message; reconnect sweeps.
  useEffect(startSystemReports, []);
  // Section 27.2: the desktop forwards agent reports / urgent trading alerts to the phone; the
  // phone watches money owed, unpaid commissions and bookings.
  useEffect(() => (isDesktopApp() ? startReportForwarder() : isAndroidApp() ? startPhoneWatchers() : undefined), []);
  // Fix pass 12-01: trading watch lines (fills, stop-outs, day P&L) in their own category, desktop and phone;
  // the phone can have Tony say them when idle. Read-only feed: it never loads trading onto Tony.
  useEffect(() => (isDesktopApp() || isAndroidApp() ? startTradingWatch({ phone: isAndroidApp() }) : undefined), []);
  // Tony + Maps: directions the PC sent to this phone (Show on map / Open in Google Maps).
  useEffect(() => (isAndroidApp() ? startHandoffOffers() : undefined), []);
  // Section 27.5: location reminders (opt-in; the position never leaves the phone).
  useEffect(() => (isAndroidApp() ? startLocationReminders() : undefined), []);
  // Section 29: ID expiry reminders (desktop; category + expiry only, no unlock).
  useEffect(() => (isDesktopApp() ? startIdExpiryReminders(() => localIso(Date.now())) : undefined), []);
  // 21.2: remind before the Instagram token lapses (status + expiry date only; the token stays in Rust).
  useEffect(() => (isDesktopApp() ? startInstagramTokenReminder() : undefined), []);
  // Section 29 step 5: the PC's remote wipe of the kept ID copy (checked on start and every 10 min).
  useEffect(() => startVaultWipeWatch(isAndroidApp()), []);
  // Live characters pop in now and then (things done, streaks, a rare hello); never on a call, typing, full screen, Trading or DND.
  useEffect(() => installCharacterEvents({ toasts: useToasts, voiceState: () => useVoice.getState().state, section: () => useNav.getState().section }), []);
  // Section 15.5: Tony offers the daily five minutes of language practice (once a day, snoozable, off in Learn).
  useEffect(() => installDailyOffer(), []);
  // Section 28 coins (fix pass 12-01): payouts from the gateway (toasts, claim cards), and on the
  // phone the gym check-in (geofence + the check-in notification) and the optional nightly wrap-up.
  useEffect(startCoinsWatch, []);
  useEffect(() => (isAndroidApp() ? startGymWatch() : undefined), []);
  useEffect(() => (isAndroidApp() ? installCoinsWrapUp() : undefined), []);
  return (
    <>
      <WallpaperSlideshow />
      <WeatherCanvas />
      <div className="flex h-dvh">
        <SideRail />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar />
          {/* Phones: <main> ends above the fixed bottom tab bar (--bottom-bar-h, measured), so every
              section's last card scrolls fully above it without a per-page bottom padding. */}
          <main key={epoch} className="above-bottom-bar min-h-0 flex-1">
            <Suspense fallback={<div className="grid h-full place-items-center font-mono text-xs text-ink-3">loading…</div>}>
              <View />
            </Suspense>
          </main>
          {section === "command" && <ReelDock />}
        </div>
      </div>
      <MobileTabs />
      {section === "command" && <PageSwitcher mobile />}
      <VoiceHUD />
      <ShareSheet />
      <FloatingMap />
      <CharacterLayer />
      <SystemReportNotice />
      <CoinClaimCard />
      <ConfirmCard />
      <Toasts />
    </>
  );
}

/**
 * Mirror this device's UI configuration (settings + every dashboard page) to the
 * gateway, so the scheduled backup captures it and you can restore it on a
 * new device. Debounced; never includes secrets (those live in the keychain).
 */
function useConfigSnapshot() {
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const push = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const { set: _set, ...settings } = useSettings.getState();
        const { pages, activePage } = useLayout.getState();
        const layout = { pages, activePage };
        const myApps = useMyApps.getState().apps;
        void cc.kvSet(`ui.${platform}`, { settings, layout, myApps, at: Date.now() }).catch(() => undefined);
      }, 5000);
    };
    push();
    const a = useSettings.subscribe(push);
    const b = useLayout.subscribe(push);
    const c = useMyApps.subscribe(push);
    return () => {
      a();
      b();
      c();
      clearTimeout(t);
    };
  }, []);
}
