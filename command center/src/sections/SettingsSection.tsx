import { useEffect, useRef, useState, type TouchEvent as ReactTouchEvent } from "react";
import { isAndroidApp, isDesktopApp, useSettings } from "@/stores/settings";
import { DesktopMirrorCard } from "./settings/DesktopMirror";
import { Waveform } from "@/features/voice/Waveform";
import { VoiceOrb } from "@/features/voice/VoiceOrb";
import { BubbleSettings } from "@/features/voice/BubbleSettings";
import { isTauri } from "@/lib/platform";
import { Card, Field, Input, SubTabs } from "@/components/ui";
import { GatewayStatusCard, OrchestratorCard, VerifierCard } from "./settings/ServicesSettings";
import { AgentVoiceRoster, ConversationReflexesCard, SttCard, TtsCard } from "./settings/VoiceSettings";
import { BraveCard, CalendarCard, GmailCard, GoogleCard, InstagramCard, LocalLlmCard, MapsCard, N8nCard, SpotifyCard } from "./settings/IntegrationSettings";
import { BridgeCard, PipelinesCard } from "./settings/PipelineSettings";
import { ComputeCard, DropletCard, MarketDataCard, OsIdentityCard, OsPermissionsCard, OverseerCard, PrivacyShieldCard, WorkspacesCard } from "./settings/OsSettings";
import { McpRegistryCard, SkillsLibraryCard } from "./settings/LibrarySettings";
import { MemoryLifecycleCard, MemoryScrollsCard } from "./settings/MemorySettings";
import { AiProvidersCard, CliHubCard, ComputeRouterCard, ModelLabCard, ModelLibraryCard } from "./settings/HubSettings";
import { EngineCard } from "./settings/EngineCard";
import { EngineSwitchCard } from "./settings/EngineSwitchCard";
import { FastPathCard } from "./settings/FastPathCard";
import { JustListenCard } from "./settings/JustListenCard";
import { VisionCard } from "./settings/VisionCard";
import { TonyHonestyCard } from "./settings/TonyHonestyCard";
import { CueStudio } from "./settings/CueStudio";
import { LearnedCuesCard } from "./settings/LearnedCuesCard";
import { BusinessProfilesSettings } from "./settings/BusinessProfilesSettings";
import { VoiceDetectionCard } from "./settings/VadSettings";
import { RoutingSettings } from "./settings/RoutingSettings";
import { ModesManagerCard } from "./settings/ModesManager";
import { SwitchboardCard } from "./settings/SwitchboardSettings";
import { ClockCard, EffectsCard } from "./settings/ClockEffectsSettings";
import { DirectorSettingsCard } from "./settings/DirectorSettings";
import { SUBTABS, stepSettings, subOf, useSettingsTab } from "./settings/settings-tab-store";
import { createSettingsSwipe, revealContentTop, swipeStartAllowed } from "./settings/settings-swipe";
import { useNavPrefs, type BackExit } from "@/stores/nav-prefs";
import { useMediaQuery } from "@/lib/use-media-query";
import { useSettingsLayout } from "./settings/panels";
import { LayoutSurface } from "@/core/widgets/LayoutSurface";
import { panelShown, revealPanel } from "@/core/widgets/reveal";
import { GmailInboxCard } from "./settings/CommsSettings";
import { GlassOpacitySlider } from "@/features/os/OsControls";
import { AppearanceStudio } from "./settings/AppearanceStudio";
import { MantraModeCard, TopBarChipsCard } from "./settings/MantraAndTopBar";
import { NavigationCard } from "./settings/NavigationSettings";
import { PhoneNotificationsCard } from "./settings/NotifySettings";
import { TradingWatchCard } from "./settings/TradingWatchSettings";
import { SaverCard } from "./settings/SaverSettings";
import { CoinsCard } from "./settings/CoinsSettings";
import { IdVaultCard } from "./settings/IdVaultCard";
import { FloatingMapSetting } from "@/features/maps/FloatingMap";
import { QuickLaunchCard } from "./settings/QuickLaunchSettings";
import { ReadOnlyBanner } from "@/features/security/ReadOnlyBanner";
import { SecurityCard } from "@/features/security/SecurityCard";

export type Tab = "services" | "engine" | "voice" | "modes" | "comms" | "integrations" | "business" | "appearance" | "security";
export const TABS: { id: Tab; label: string }[] = [
  { id: "services", label: "Services" },
  { id: "engine", label: "Engine / Models" },
  { id: "voice", label: "Voice & Triggers" },
  { id: "modes", label: "Modes & Switchboard" },
  { id: "comms", label: "Comms" },
  { id: "integrations", label: "Integrations" },
  { id: "business", label: "Business" },
  { id: "appearance", label: "Appearance" },
  { id: "security", label: "Security" },
];

/**
 * Settings on the shared layout system: the tab bar and the open tab's cards are two panels
 * (move, resize, hide, add back, per mode, Reset). The tab is shared state (settings-tab-store),
 * so a deep link ("Manage modes…", the shield pill) switches it and shows the content panel.
 */
export function SettingsSection() {
  const tab = useSettingsTab((s) => s.tab);
  useEffect(() => {
    if (!panelShown(useSettingsLayout.getState(), "st-content")) revealPanel(useSettingsLayout, "st-content", "Settings");
  }, [tab]);
  return <LayoutSurface store={useSettingsLayout} label="Settings" />;
}

/** The Settings tabs and the read-only banner. */
export function SettingsTabBar() {
  const tab = useSettingsTab((s) => s.tab);
  const go = useSettingsTab((s) => s.set);
  // Phone: one row that scrolls sideways (and never turns the page) instead of wrapping.
  const compact = useMediaQuery("(max-width: 767px)");
  return (
    <div className="flex flex-wrap items-center gap-3">
      <SubTabs tabs={TABS} value={tab} onChange={(t) => go(t)} scroll={compact} label="Settings tabs" />
      <span className="ml-auto">
        <ReadOnlyBanner module="settings" />
      </span>
    </div>
  );
}

/** A tab's sub-tab row (UI redesign Phase 1: nothing buried). Scrolls sideways on the phone. */
function SubTabRow({ tab }: { tab: Tab }) {
  const subs = useSettingsTab((s) => s.sub);
  const setSub = useSettingsTab((s) => s.setSub);
  const compact = useMediaQuery("(max-width: 767px)");
  const list = SUBTABS[tab];
  const value = subOf(subs, tab);
  if (!list || !value) return null;
  const label = TABS.find((t) => t.id === tab)?.label ?? tab;
  return <SubTabs tabs={[...list]} value={value} onChange={(s) => setSub(tab, s)} scroll={compact} label={`${label} sections`} />;
}

/** The open tab's cards. */
export function SettingsContent() {
  const tab = useSettingsTab((s) => s.tab) as Tab;
  const go = useSettingsTab((s) => s.set);
  const subs = useSettingsTab((s) => s.sub);
  // The open sub-tab of this tab (null when it has none).
  const sub = subOf(subs, tab);
  // The desktop app only: the Android app is Tauri too, but its Rust side runs on the phone, so these
  // cards' buttons would probe the phone ("all providers failed", "could not start python").
  const desktop = isDesktopApp();
  const swipe = useSettingsSwipe();
  return (
    // data-no-swipe: the Command page's page swipe never claims a touch in here; this one wins.
    <div className="space-y-4" data-no-swipe data-settings-swipe {...swipe}>
      <SubTabRow tab={tab} />
      {tab === "security" && <SecurityCard />}
      {tab === "services" && (
        <>
          <GatewayCard />
          {desktop ? (
            <>
              <ModelLabCard />
              <ComputeRouterCard />
              <ComputeCard />
              <DropletCard />
              <OrchestratorCard />
              <VerifierCard />
              <WorkspacesCard />
              <MemoryLifecycleCard />
              <MemoryScrollsCard />
            </>
          ) : (
            <>
              <DesktopMirrorCard />
              <DesktopOnly what="Backend, model and verifier switching" />
            </>
          )}
          <ConfirmGateCard />
        </>
      )}
      {tab === "engine" &&
        (desktop ? (
          <>
            <EngineSwitchCard />
            <FastPathCard />
            <VisionCard />
            <EngineCard />
          </>
        ) : (
          <DesktopOnly what="The built-in engine (switches, models, VRAM)" />
        ))}
      {tab === "voice" && (
        <>
          <VoiceDetectionCard />
          <BubbleSettings />
          <ConversationReflexesCard />
          <JustListenCard />
          {desktop && <TonyHonestyCard />}
          {desktop ? (
            <>
              <SttCard />
              <TtsCard />
              <AgentVoiceRoster />
              <RoutingSettings />
            </>
          ) : (
            <DesktopOnly what="Whisper / Kokoro / XTTS selection (the phone uses the browser's voice for now)" />
          )}
          <CueStudio />
          <LearnedCuesCard />
        </>
      )}
      {tab === "modes" && (
        <>
          {/* The master switchboard: the desktop edits it, the phone shows the desktop's read-only. */}
          <SwitchboardCard />
          {desktop ? <ModesManagerCard onOpenVoice={() => go("voice")} /> : <DesktopOnly what="Creating and editing Tony's modes and the switchboard" />}
        </>
      )}
      {tab === "comms" && (
        <>
          <PhoneNotificationsCard />
          <TradingWatchCard />
          {desktop ? <GmailInboxCard /> : <DesktopOnly what="Which Gmail inbox Tony reads" />}
        </>
      )}
      {tab === "integrations" && sub === "os" &&
        (desktop ? (
          <>
            <OsIdentityCard />
            <OsPermissionsCard />
            <PrivacyShieldCard />
            <OverseerCard />
          </>
        ) : (
          <DesktopOnly what="The OS identity, permissions, privacy shield and overseer" />
        ))}
      {tab === "integrations" && sub === "ai" && (
        <>
          {desktop && (
            <>
              <ModelLibraryCard />
              <CliHubCard />
              <AiProvidersCard />
              <SkillsLibraryCard />
              <McpRegistryCard />
            </>
          )}
          <LocalLlmCard />
          <DirectorSettingsCard desktop={desktop} />
        </>
      )}
      {tab === "integrations" && sub === "accounts" &&
        (desktop ? (
          <>
            <GmailCard />
            <CalendarCard />
            <SpotifyCard />
            <BraveCard />
            <InstagramCard />
            <MapsCard />
            <MarketDataCard />
            <GoogleCard />
          </>
        ) : (
          <DesktopOnly what="Gmail, Calendar, Spotify, Maps and Google credentials" />
        ))}
      {tab === "integrations" && sub === "pipelines" &&
        (desktop ? (
          <>
            <PipelinesCard />
            <BridgeCard />
            <N8nCard />
          </>
        ) : (
          <DesktopOnly what="Pipelines, the phone bridge and n8n" />
        ))}
      {tab === "business" && sub === "profiles" && <BusinessProfilesSettings />}
      {tab === "business" && sub === "coins" && <CoinsCard />}
      {tab === "business" && sub === "ids" && <IdVaultCard />}
      {tab === "appearance" && sub === "look" && (
        <>
          <AppearanceStudio />
          <Card title="Ultra glass" hint="Opacity of every widget in Ultra-glass mode. 0–5 % is a crystal-clear floating HUD over the wallpaper.">
            <GlassOpacitySlider />
          </Card>
          <WaveCard />
        </>
      )}
      {tab === "appearance" && sub === "nav" && (
        <>
          <NavigationCard />
          <BackButtonCard />
          <QuickLaunchCard />
          <Card title="Floating map" hint="Off by default. Uses Android's picture-in-picture window; it appears only while a route is showing.">
            <FloatingMapSetting />
          </Card>
        </>
      )}
      {tab === "appearance" && sub === "ambient" && (
        <>
          <SaverCard />
          <CalmCard />
          <ClockCard />
          <EffectsCard />
          <LocationCard />
        </>
      )}
      {tab === "appearance" && sub === "identity" && (
        <>
          <IdentityCard />
          <MantraModeCard />
          <TopBarChipsCard />
        </>
      )}
    </div>
  );
}

/**
 * Item 8 (mobile pass 12-01): a sideways swipe on the content moves to the previous / next tab,
 * through a tab's sub-tabs (settings-swipe.ts). Touch only, never while editing the layout; it
 * never calls preventDefault, so vertical scrolling and sliders keep their touch.
 */
function useSettingsSwipe() {
  const machine = useRef(createSettingsSwipe());
  const pt = (t: { clientX: number; clientY: number }) => ({ x: t.clientX, y: t.clientY, t: performance.now() });
  return {
    onTouchStart: (e: ReactTouchEvent<HTMLDivElement>) => {
      const allowed = !useSettingsLayout.getState().editing && swipeStartAllowed(e.target as Element, e.currentTarget);
      machine.current.start(pt(e.touches[0]), e.touches.length, allowed);
    },
    onTouchMove: (e: ReactTouchEvent<HTMLDivElement>) => machine.current.move(pt(e.touches[0]), e.touches.length),
    onTouchEnd: (e: ReactTouchEvent<HTMLDivElement>) => {
      if (e.touches.length > 0) return machine.current.cancel();
      const dir = machine.current.end(pt(e.changedTouches[0]));
      if (!dir) return;
      const { tab, sub, set } = useSettingsTab.getState();
      const to = stepSettings(tab, sub, dir);
      if (!to) return;
      // A swipe from far down a long tab: show the new tab from its top (its sub-tab row).
      revealContentTop(e.currentTarget);
      set(to.tab, to.sub ?? undefined);
    },
    onTouchCancel: () => machine.current.cancel(),
  };
}

/** Settings → Appearance → Navigation: what Android back does on the home page (saved per device). */
export function BackButtonCard() {
  const backExit = useNavPrefs((s) => s.backExit);
  const setBackExit = useNavPrefs((s) => s.setBackExit);
  const opts: { id: BackExit; label: string; hint: string }[] = [
    { id: "twice", label: "Press back twice to leave", hint: "On the home page, back shows “Press back again to exit”; a second press within 2 seconds sends the app to the background (Tony keeps running)." },
    { id: "never", label: "Never leave with back", hint: "Back never leaves the app; use the phone's home button." },
  ];
  return (
    <Card title="Back button" hint="Android back stays in the app: it closes the open popup first, then goes to the previous page or section. It never answers a confirmation card.">
      <div role="radiogroup" aria-label="Back on the home page" className="flex flex-col gap-2">
        {opts.map((o) => (
          <label key={o.id} className="flex min-h-11 cursor-pointer items-start gap-3 r-12 border border-white/[0.06] p-3 fs-13 text-ink-2">
            <input type="radio" name="back-exit" className="mt-0.5 accent-teal" checked={backExit === o.id} onChange={() => setBackExit(o.id)} />
            <span>
              <span className="block text-ink">{o.label}</span>
              <span className="block fs-12 text-ink-3">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </Card>
  );
}

function DesktopOnly({ what }: { what: string }) {
  return (
    <Card title="Desktop app">
      <p className="text-sm text-ink-2">{what} lives in the desktop app, where the keychain and local services are. Changes there apply to this phone automatically through the gateway.</p>
    </Card>
  );
}

function GatewayCard() {
  const s = useSettings();
  return (
    <Card title="Gateway" hint="The Agentic OS server (server.py): sync hub for phone ↔ desktop, OCR, vault and backups. The desktop app starts it automatically. The phone app uses https://<desktop NetBird IP>:8443 with the pairing token below (desktop → Settings → Integrations → New phone token).">
      <Input className="font-mono" value={s.gatewayUrl} onChange={(e) => s.set({ gatewayUrl: e.target.value })} spellCheck={false} aria-label="Gateway URL" />
      {/* The desktop app reaches the gateway on loopback (no token); the PWA and the Android
          app come in over NetBird, where the network lock wants the token. */}
      {(!isTauri() || isAndroidApp()) && (
        <Field label="Gateway token (network lock)" className="mt-2">
          <Input type="password" value={s.gatewayToken} onChange={(e) => s.set({ gatewayToken: e.target.value })} placeholder="From desktop → Settings → Integrations → New phone token" className="font-mono" autoComplete="off" />
          <p className="mt-1 text-xs text-ink-3">
            {isAndroidApp()
              ? "Kept on this phone, encrypted with an Android Keystore key (never in plaintext)."
              : "Not saved to this device — re-enter it each session so it never sits in plaintext storage."}
          </p>
        </Field>
      )}
      <GatewayStatusCard />
    </Card>
  );
}

function ConfirmGateCard() {
  const s = useSettings();
  return (
    <Card title="Confirmation gate" hint="Anything that changes, sends, books, pays or deletes is read back and waits for your “yes” or a tap. If you don't answer in time it cancels itself. This can't be turned off.">
      <label className="flex items-center gap-3 text-sm text-ink-2">
        Auto-cancel after
        <input type="range" min={10} max={120} step={5} value={s.confirmTimeoutSec} onChange={(e) => s.set({ confirmTimeoutSec: Number(e.target.value) })} className="accent-amber" />
        <span className="w-12 font-mono text-ink tabular">{s.confirmTimeoutSec}s</span>
      </label>
    </Card>
  );
}

/** lib/motion.ts: ambient motion pauses while the window is unfocused or idle for a minute. */
function CalmCard() {
  const on = useSettings((s) => s.calmWhenIdle);
  const set = useSettings((s) => s.set);
  return (
    <Card title="Calm when idle" hint="Pause the wallpaper drift, weather, pulses and spinners while this window is unfocused or untouched for a minute. Every frame here is drawn on the same GPU as speech-to-text and the local model. Voice feedback keeps moving at a lower frame rate.">
      <label className="flex items-center gap-3 fs-13 text-ink-2">
        <input type="checkbox" checked={on} onChange={(e) => set({ calmWhenIdle: e.target.checked })} className="accent-teal" />
        Pause ambient motion when idle
      </label>
    </Card>
  );
}

function WaveCard() {
  const s = useSettings();
  return (
    <Card title="Voice waveform & orb" hint="Colour ramp and stroke weight for the waveform and the floating orb.">
      <div className="mb-3 flex items-center gap-4">
        <div className="well flex-1 r-14 px-3">
          <Waveform state="speaking" height={72} />
        </div>
        <div className="grid size-24 shrink-0 place-items-center">
          <VoiceOrb state="speaking" size={64} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {s.waveColors.map((c, i) => (
          <label key={i} className="flex items-center gap-2 font-mono text-xs text-ink-2">
            <input
              type="color"
              value={c}
              onChange={(e) => {
                const next = [...s.waveColors] as [string, string, string];
                next[i] = e.target.value;
                s.set({ waveColors: next });
              }}
              className="size-8 cursor-pointer rounded-full border border-white/10 bg-transparent"
              aria-label={`Waveform colour ${i + 1}`}
            />
            {c.toUpperCase()}
          </label>
        ))}
        <label className="flex items-center gap-2 text-sm text-ink-2">
          Weight
          <input type="range" min={1.5} max={6} step={0.5} value={s.waveThickness} onChange={(e) => s.set({ waveThickness: Number(e.target.value) })} className="accent-amber" />
        </label>
        <button className="pill-glass !h-8 text-xs" onClick={() => s.set({ waveColors: ["#00F0FF", "#A855F7", "#FF6B4A"], waveThickness: 3 })}>
          Stitch default
        </button>
        <button className="pill-glass !h-8 text-xs" onClick={() => s.set({ waveColors: ["#75FFE0", "#00E5C3", "#FF7A2F"] })}>
          Teal / amber
        </button>
      </div>
    </Card>
  );
}

function LocationCard() {
  const { weatherLocation, set } = useSettings();
  const [lat, setLat] = useState(weatherLocation?.lat?.toString() ?? "");
  const [lon, setLon] = useState(weatherLocation?.lon?.toString() ?? "");
  const [label, setLabel] = useState(weatherLocation?.label ?? "");
  return (
    <Card
      title="Weather location"
      hint={
        isAndroidApp()
          ? "The Android app has no location permission: save a location here for the clock's temperature, the forecast and live weather effects."
          : "Leave empty to use this device's location. The Android app has no location permission, so set one there too."
      }
    >
      <form
        className="grid gap-3 sm:grid-cols-[1fr_1fr_1.4fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          const la = Number(lat), lo = Number(lon);
          set({ weatherLocation: lat && lon && Number.isFinite(la) && Number.isFinite(lo) ? { lat: la, lon: lo, label: label || "Saved location" } : null });
        }}
      >
        <Input className="font-mono" placeholder="Lat 43.65" value={lat} onChange={(e) => setLat(e.target.value)} aria-label="Latitude" inputMode="decimal" />
        <Input className="font-mono" placeholder="Lon -79.38" value={lon} onChange={(e) => setLon(e.target.value)} aria-label="Longitude" inputMode="decimal" />
        <Input placeholder="Label (Toronto)" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Location label" />
        <button className="pill-glass" type="submit">
          Save
        </button>
      </form>
    </Card>
  );
}

function IdentityCard() {
  const s = useSettings();
  return (
    <Card title="Identity & mantra">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Callsign">
          <Input className="font-mono" value={s.identity.callsign} onChange={(e) => s.set({ identity: { ...s.identity, callsign: e.target.value } })} />
        </Field>
        <Field label="Status line">
          <Input className="font-mono" value={s.identity.subtitle} onChange={(e) => s.set({ identity: { ...s.identity, subtitle: e.target.value } })} />
        </Field>
        {s.mantra.lines.map((line, i) => (
          <Field key={i} label={`Mantra ${i + 1}`}>
            <Input
              value={line}
              onChange={(e) => {
                const lines = [...s.mantra.lines] as [string, string, string];
                lines[i] = e.target.value;
                s.set({ mantra: { ...s.mantra, lines } });
              }}
            />
          </Field>
        ))}
      </div>
    </Card>
  );
}
