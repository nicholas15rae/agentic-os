# UI redesign Phase 1: file-level build plan

Worktree: `G:\agentic os\.claude\worktrees\ui-mobile-pass`. Paths below are relative to `command center/` unless marked otherwise. Nothing goes to main. Every commit needs a vitest run first and a STATUS.md update, then `python scripts/update_status.py`.

## Ground rules (overrides and the "exactly as today" constraint)

- **Tony's stop.** Every existing `safety('tony-stop')` mark stays where it is: the FloatingOrb and MicButtonView. New controls are only extra ways to stop Tony. A closed bubble is unmounted only when the pill is mounted and carries the tony-stop mark.
- **Mic lock.**
  - The pill and the bubble reuse `launchToggle()` / `lockedToggleStops()` / `micLockedToast()` unchanged.
  - **`mic-gate.ts` is not edited in Phase 1.** The localhost-sweep idea of adding an Android desktop-mic path is parked under "Waiting on Nic".
  - Long-press, tap-to-arm scrolling and back never touch the mic.
- **Confirmation cards.**
  - Android back does nothing (noop) while `useVoice.pending` is set. It never approves, and it does not cancel either, so there is no new cancel path.
  - A pill tap does exactly what an orb tap does today: the same `launchToggle()`. A test pins today's `confirming` behaviour.
  - ConfirmCard stays at the top of the layer stack: GatewayPopover's z-index drops below 90.
  - Pollers that skip while the gateway is down never gate approve, deny or stop calls. Phase 1 adds no global fail-fast to `gateway()`.
- **Kill switch.** Must be visible on the phone (today it is inside `hidden md:flex`). It may only become visible together with the Android routing fix. Otherwise the phone would show a phone-local "Lockdown" while the PC stays on cloud routing.
- **Vault and Finance data.**
  - The "Local cache" state is in memory only.
  - No new localStorage or IndexedDB use for cc-api collections, `/api/vault/*` or Finance.
  - Bubble captions and the native overlay suppress Vault, ID and Finance turns.
  - Sub-tab state stores only an id string.
  - Tony gets no new path to the vault.
- **Voice.** The bubble only shows state and controls voice. ElevenLabs stays primary, Kokoro stays fallback, and `tts-fallback.ts` is untouched.
- **Locked widgets.** No locked widget may ever declare `platforms`. A test enforces this.

---

## Item status and what to build

### 1. Core rule: separate desktop and mobile settings, shared registry (status: partial)
- **Built today**
  - Per-surface layout stores and a widget registry shared by both platforms.
  - A SECTIONS registry; every section already reaches the phone through More.
  - nav-prefs are per device and not synced.
- **Problems**
  - `ui-sync.ts` pullUi defaults to Follow = ON. Every 60 s it overwrites the phone's layouts and whole appearance with no backup.
  - `lib/platform.ts` `platform` is `"desktop"` on the APK. So `forPlatform()` and `availableWidgets()` leak desktop-only widgets to the phone.
- **Build (Phase 1 minimum)**
  - `uiPlatform(): "desktop" | "mobile"`.
  - `platforms` typed by UiPlatform.
  - Follow defaults to OFF. Add one-shot "Copy desktop layout" and "Copy desktop theme" actions, each with a backup and a "Restore previous" option.
  - Fix the `cc.layout` home key in `ui-file.ts` and allow `backup=true`.
  - A test that locked widgets have no platform filter.
- **Optional, end of Unit 4:** a nav-prefs `tabs` list (per-device bottom tabs) and renaming `mobile` to `mobileTabDefault`.
- **Web or native:** all web.
- **Phone migration:** existing phones already hold desktop-synced layouts. After the update, show a one-time "Keep this phone's layout" notice.
- **Tests**
  - `ui-sync.test.ts`: follow defaults to off; a pull never replaces a phone layout or theme unless asked; `forPlatform('mobile')` strips desktop-only widgets; locked widgets survive a copy.
  - `registry.test.ts`: `availableWidgets` on mobile excludes desktop-only widgets; no `isLockedWidget` id has `platforms`.
  - Browser at 375 px: edit the phone layout, push a desktop change, check the phone layout is kept.

### 2. Localhost / direct-port sweep (status: partial)
- **Confirmed fixed**
  - Point and Ask (`vision-api.ts`, df2f364) and the stats card (`SystemStats.tsx:13`, `context.ts:59-64`).
  - 8081 stays loopback-only (`engine/serve.py:52`, `engine_route.rs:339`, `server.py:115`).
- **Build:** use `isDesktopApp()` (exported from `lib/platform.ts`) for every "PC-only" decision that currently uses `isTauri()`. Offenders that run on the phone:
  - **Kill switch.** `features/os/OsControls.tsx:64-73` (engage and disengage) and `ComputeModeSwitch:32`; `os-intents.ts:192, 202-210`. On Android, queue `{killSwitch}` / `{computeMode}` through `/api/os/inbox` and show the PC's state from `/api/os/state`. Add a shared helper `features/os/os-command.ts` (`sendOsCommand`, `usePcOsState`). Desktop paths are unchanged. **Safety change:** write and test it, then mark it for Nic's review in STATUS.
  - **Intents.** `os-intents.ts:172` modelAction replies "Model switching is on the desktop". `:239` agentStatusAction, `:88/:104/:122` dev-queue and claude-fix: use `isDesktopApp()`.
  - **Comms.** `CommsSection.tsx:113`: show WhatsApp only on desktop. This edit is done by Unit 4, which owns the file.
  - **Pipelines.** `pipeline-store.ts:255, :390, :424, :530`. Done by Unit 3 (owns the file). `CommandSection.tsx:97`.
  - **Other isTauri() gates:**
    - `sysmap/diagnostics-store.ts` (:129, :158, :173, :207, :221, :229, :238)
    - `memmap/dev-queue.ts` (:60, :65, :74, :174, :186, :207, :264)
    - `PlayPlaceSection.tsx` (:130, :177, :182, :342, :591)
    - `os/spotify-intents.ts` (:29, :49, :75)
    - `ops/ops-store.ts` (:33, :42, :64)
    - `transcript/AgentConversationCard.tsx`
    - `transcript-store.ts` (:151-:217), done by Unit 3
    - `VaultSection.tsx` (:60, :129, :159, :308)
    - `vault/panels.tsx:54`, done by Unit 4
    - `finance/InvoicesPanel.tsx:397`
    - `finance/MoneyPanels.tsx:378`
  - **MobileHud.** `MobileHud.tsx` :57, :66, :71, :99, :122, :187, :191, :352, :394 (done by Unit 3, using `sendOsCommand`).
  - **Hardcoded mesh IP.** `stores/settings.ts:177`: drop the compiled-in `100.84.91.149:8443`. Use the paired gateway or `VITE_PHONE_GATEWAY_URL`, otherwise show "Pair this phone".
  - **Stale hint.** `SettingsSection.tsx:238`: the phone uses https://<NetBird IP>:8443 with the pairing token (done by Unit 4).
- **Parked, needs Nic's OK** (changes mic-lock or security behaviour):
  - `mic-gate.ts:136/:165` (Android desktop-mic lock).
  - `SecurityGate.tsx:23/:86`, `security/store.ts:38/:91`, `lib/gateway.ts:72/:81` (phone-local step-up and the companion at 127.0.0.1:8080).
- **Web or native:** all web. APK checks are needed for the kill switch, WhatsApp, PlayPlace and pipelines.
- **Tests**
  - Android-branch tests that mock `__TAURI_INTERNALS__` plus an Android user agent: the gateway inbox is called and `cmd()` is not, for KillSwitch, killSwitchAction, computeAction, the MobileHud send, and the pipeline feed.
  - The desktop branch still calls `securityApi.lockdownEngage`.
  - `vision-api.test.ts` stays green.

### 3. Status pill, top left (status: partial)
- **Built today:** TopBar pill (dot, callsign, chip), MicLockBadge dot, the `launchToggle` locked-mic rule in VoiceHUD, `requestSettingsTab('voice')`.
- **Build**
  - New `shell/StatusPill.tsx`, a button.
  - **Tap:** clear `orbHidden`, then `launchToggle()`.
  - **Long-press:** about 500 ms. Cancel on movement. Block native selection with touchstart preventDefault, `touch-action`, `user-select` and `-webkit-touch-callout`. On fire, call `requestSettingsTab('voice')` then `go('settings')`, and swallow the click that follows.
  - **Label:** `pillLabel(state, micOff)` shows Mic off / Standby / Listening / Thinking (plus Speaking / Holding) at every width. Mic off comes from `isMicOff(useMicIndicator())` and takes priority over every other label.
  - **Marking and size:** `{...safety('tony-stop')}`, an aria-label, at least 44 px tall.
  - **Exports:** `launchToggle` and `micLockedToast` move to `features/voice/voice-launch.ts` so the pill and the orb share them.
  - **Kill switch:** move `<KillSwitch />` out of `hidden md:flex` (only after the Unit 1 routing fix).
  - **Placement:** pill in the MainApp only. MobileHud (`?view=hud`) is optional and deferred.
  - STATE_LABEL is not changed.
- **Web or native:** web. Long-press feel, safe area and the phone mic path need the APK.
- **Tests**
  - `voice-status.test.ts`: pillLabel. A locked mic always gives "Mic off"; error gives Standby; thinking and confirming give Thinking.
  - `shell/StatusPill.test.tsx`:
    - Unlocked tap toggles.
    - Locked tap at rest toasts and never starts listening.
    - Locked tap while speaking stops.
    - A tap while confirming matches today's orb behaviour.
    - Long-press opens the voice tab and does not toggle.
    - A tap clears orbHidden.
    - `data-safety="tony-stop"` is present.
  - `safety.test.ts`: the pill is marked; KillSwitch is not inside a breakpoint-hidden wrapper.
  - Browser at 375 px.

### 4. Floating Tony bubble (status: partial: centred in-app orb with a caption exists; native part missing)
- **Build, in-app (web)**
  - `features/voice/bubble.ts` with pure helpers:
    - `snapToEdge`, which avoids `[data-safety]`, the nav, the dock and the TopBar (pattern from `characters/logic.ts`).
    - `clampBubble`, which keeps the bubble wholly on screen inside the safe area (`clampFloat` locked semantics).
    - `canCloseBubble(state)`: only idle or error.
    - `isDragNotTap` with an 8 px threshold.
    - Pinch scale from 0.6 to 1.25, never below a 44 px stop target.
    - Separate storage keys per platform.
  - VoiceHUD FloatingOrb becomes a positioned bubble:
    - `touch-action: none` and a `data-voice-bubble` attribute.
    - A tap still runs `launchToggle`.
    - Haptic tick on snap.
    - Swipe off an edge, or a small X, closes it. Closing is refused while Tony is busy.
    - When closed it is **unmounted** (never CSS-hidden). The pill is the stop while it is gone.
    - The caption follows the orb and flips side near edges.
  - Caption guard `features/voice/caption-guard.ts` suppresses Vault, ID and Finance turns.
  - voice-store gets persisted per-platform `bubble {x, y, side, scale, hidden}` (this is where `orbHidden` lives), clamped on rehydrate.
  - `features/voice/BubbleSettings.tsx`: show bubble, "Keep floating over other apps", reset position. Mounted by Unit 4 in SettingsSection.
- **Native (Kotlin; can be written now, building needs Nic's OK)**
  - `AndroidManifest.xml`: SYSTEM_ALERT_WINDOW, FOREGROUND_SERVICE, FOREGROUND_SERVICE_MICROPHONE, POST_NOTIFICATIONS, and a `<service .TonyBubbleService foregroundServiceType=microphone exported=false>`.
  - `gen/android/.../TonyBubbleService.kt` and `OverlayPlugin.kt`:
    - TYPE_APPLICATION_OVERLAY view with drag, snap, pinch, X close and a position store.
    - A tap sends `voice-toggle` / `mic-locked` back through the same gate. It never starts native capture while the mic is locked.
    - Never shown over the keyguard, never while in PiP, never persists a transcript.
    - Commands: start, stop, update, hasPermission, requestPermission.
  - `src-tauri/src/commands/overlay.rs` plus registration (pattern from `pip.rs`). No-ops on desktop.
  - TS wrappers in `lib/native-ext.ts` (a new file, so `platform.ts` doesn't need another owner).
  - Nic grants the overlay permission himself.
- **Tests**
  - `bubble.test.ts`: snap and clamp (including off-screen rehydrate and the smallest pinch), close refused while listening, thinking or speaking, separate per-platform keys, the tony-stop mark stays on the bubble.
  - A VoiceHUD test: a closed bubble only unmounts when the pill is present.
  - Browser at 375 px: drag, snap, and no page swipe.
  - Native: APK only.

### 5. Calm connection status (status: partial)
- **Build**
  - **`health.ts`**
    - `ConnectionView` and `connectionView(h, {hasCachedData, browserOnline})`.
    - One failure shows Reconnecting (amber).
    - Two or more failures, or the browser offline, with data on screen, shows Local cache.
    - A successful probe shows Online.
  - **`health-worker.ts`:** backoff with jitter (5, 10, 20 s, capped at 60 s), plus pause, resume and online messages.
  - **`health-store.ts`:** forward visibilitychange and online/offline events, a debounced resync on down-to-online, and export `isGatewayDown()`.
  - **New `features/lifecycle/ConnectionPill.tsx`**
    - Calls `startHealth()` itself (idempotent).
    - No red.
    - Tap opens GatewayPopover or reconnects.
  - **New `components/GatewayNotice.tsx`:** for network errors only, a muted "Showing local copy · reconnecting".
  - **`lib/gateway.ts`:** `GatewayError.kind` (network | timeout | blocked | http). 401, 403 and 423 stay explicit.
  - **`cc-api.ts`:** skip sync while down; fix the leaked `focus` listener at :312; `hasCachedData()`; memory only.
  - **Calm notice sites**
    - `FinanceSection.tsx:122`
    - `TradingAgentStatusCard.tsx:19`
    - `TradingDesk.tsx:108` (keeps the "kill switch still works" line)
    - `AgentPanel.tsx:53`
    - `EngineRPanel.tsx:562`
    - `RemindersPanel.tsx:61`
    - `BrainstormSection.tsx:74`
    - `ReceiptsTable.tsx:131`
    - `AgentNodes.tsx:55`
    - `SavedRoutes.tsx:62`
    - `DesktopMirror.tsx:52`
  - **Pollers**
    - `pipeline-store.ts` pollMirror: skip while hidden or down, keep the interval handle, apply RECENT_CAP at :493.
    - `thread-sync.ts`: skip while hidden or down. The `isTauri` to `isDesktopApp` switch waits for the phone check.
    - `transcript-store.ts`: LRU of 10 pages, 100 bodies, 50 convs; the phone skips the feed.
    - MobileHud `useStatus`: skip while hidden or down.
  - **voice-store:** phone PER_THREAD 60, only settled turns; card turns are never evicted. Done by Unit 2, which owns voice-store.
- **Web or native:** web. Real-network checks and WebView heap measurements need the APK.
- **Tests**
  - `health.test.ts`: connectionView table.
  - Worker backoff with fake timers.
  - `cc-api` test: one focus listener only, skip while down.
  - Pipeline RECENT_CAP test.
  - Transcript LRU test.
  - voice-store cap keeps pending confirm and memory cards.
  - `gateway.test.ts`: error kinds; 423 stays a security error.
  - Browser: block the gateway and watch Online, then Reconnecting, then Local cache, with no red banners.

### 6. Scroll / touch (status: not started)
- **Build**
  - **New `core/widgets/ScrollZone.tsx` (`useArmedScroll`)**
    - On a coarse pointer or compact width, the inner area does not scroll until tapped (`overflow hidden`, `touch-action: pan-y`), so a drag scrolls the page.
    - A tap arms it: overflow auto, `overscroll-contain`, teal ring.
    - Disarms on a tap outside, a page scroll, Escape or a section change.
    - Ignores `[data-safety]` targets and never calls preventDefault on them.
  - **`WidgetGrid.tsx`**
    - WidgetBody, compact mode: ScrollZone for panels, overflow-hidden for the rest, drop `scrollbarGutter`.
    - Cap compactHeight.
    - 44 px buttons in the WidgetWindowFrame phone header.
  - **Chat and trace panels.** `agents/`, `comms/` and `memorymap/panels.tsx` compactHeight becomes `max(320px, 55dvh)`.
  - **Chat logs.** AgentsSection and CommsSection transcripts move into ScrollZone, keeping autoscroll.
  - **PromptBox.** Inner scroll only while focused; lower max height on the phone; 44 px send button.
  - **`styles/index.css`**
    - Coarse pointer: thin or zero-width scrollbars.
    - `.scroll-armed` style and a `.tap-44` utility.
    - Any infinite animation goes in the `[data-motion]` list.
  - **Layering.**
    - GatewayPopover `z-[9999]` becomes `z-[85]`, with width `min(300px, 100vw - 24px)`.
    - TopBarClock, ModePill and PageSwitcher popovers go to z-45.
    - Update the `App.tsx` ladder comment.
    - `layers.test.ts` scans every `fixed` z value: nothing at or above 90 except ConfirmCard and Toasts.
  - **MobileHud.** Alarms sheet gets `overscroll-contain` and a 44 px close button (done by Unit 3).
- **Web or native:** web. Feel and alignment checks need the S22.
- **Tests**
  - ScrollZone unit tests: arm, disarm, a tap on a safety control does not disarm.
  - `layers.test.ts`.
  - Playwright at 375x812:
    - A drag on the chat log scrolls the page.
    - A tap arms the log with a visible border.
    - A tap outside disarms it.
    - ConfirmCard paints above GatewayPopover.

### 7. Android back button (status: not started)
- **Build**
  - **New `lib/android-back.ts`**
    - Pure `decideBack(state)`:
      1. Pending confirm: **noop**.
      2. Topmost overlay: close.
      3. Sub-page: go to the startup or previous sub-page.
      4. Section or app: pop the back stack, or go to `command`.
      5. Home non-start page: go to the startup page.
      6. Home: arm a "Press back again to exit" toast (2 s), then exit; or noop if `backExit === 'never'`.
    - `installAndroidBack()` through `onBackButtonPress`, only when `isAndroidApp()` and not `quickOverLock()`.
  - **New `stores/overlays.ts`:** register, unregister, closeTop.
  - **`stores/nav.ts`:** a back stack (capped at 20) and `goBack()`. `replaceState` stays.
  - **Overlay registration in:** QuickSwitcher, PageSwitcher, useAnchoredPopover, the Navigation More sheet, SubPageTabs, WidgetDrawer, and edit-layout mode.
  - **`layout-store.ts`:** a step-back helper plus a current-surface ref set by LayoutSurface.
  - **`nav-prefs.ts`:** `backExit: 'twice' | 'never'`, with a toggle in Settings.
  - **`App.tsx`:** install it in MainApp. The HudApp tab mapping is optional.
  - **Exit path:** default is to send the task to the background, so the voice service and bubble survive.
- **Native, needs Nic's OK for a build**
  - `gen/android/.../BackPlugin.kt` (`moveTaskToBack`) plus Rust registration.
  - Fallback: add `core:app:allow-exit` to `src-tauri/capabilities/default.json`.
- **Tests**
  - `android-back.test.ts` covers every rung and never returns an approve or cancel action while a confirm is pending.
  - "never" mode, the double-press window, and the lock-screen pass-through.
  - Nav back-stack tests.
  - On the APK: hardware back, gesture back, predictive back, PiP, QuickMode.

### 8. Sub-pages, nothing buried (status: partial: section sub-pages exist; Settings cards still buried)
- **Build**
  - **`settings-tab-store.ts`:** `sub: Record<tab, id>` plus `setSub`; the event accepts `tab/sub`.
  - **`settings-tab.ts`:** `requestSettingsTab(tab, sub?)`; old calls still work.
  - **`SettingsSection.tsx`:** a SUBTABS map:
    - Business: `profiles | coins | ids` ("Signatures and IDs").
    - Integrations: OS & privacy | AI & models | Accounts | Pipelines.
    - Appearance: Look | Navigation | Ambient | Identity.
    - ConfirmGateCard and SecurityCard stay always visible in their tabs.
    - The tab rows scroll sideways with `data-no-swipe` at compact width.
  - **`components/ui` SubTabs:** a `scroll` prop and 44 px targets.
  - **`vault/panels.tsx`:** a "Signatures and IDs" link card. It is a link only, with no vault data.
  - **`IdVaultCard.tsx`:** update the doc comment and check unmount cleanup.
  - No per-card layout panels (Nic's recorded choice).
- **Web or native:** web; the phone check needs the APK.
- **Tests**
  - `settings-tab-store.test.ts`: business includes `ids`; `('business','ids')` sets both tab and sub; unknown tabs or sub-tabs are ignored; one-argument calls still work.
  - A test that ConfirmGateCard renders under every Services sub-tab.
  - IdVaultCard unmount clears its interval.

---

## Conflicts between items (shared files) and how they are resolved

| File | Items | Resolution |
|---|---|---|
| `shell/TopBar.tsx` | pill, bubble, connection, kill switch (sweep) | Unit 2 owns it. It mounts Unit 3's ConnectionPill (`md:hidden`) last, and moves KillSwitch only after Unit 1's routing fix |
| `features/voice/VoiceHUD.tsx`, `voice-store.ts` | pill (orbHidden), bubble (prefs), connection (phone cap) | Unit 2 owns both. `orbHidden` is the same thing as `bubble.hidden`. The cap rule comes from Unit 3's spec |
| `lib/platform.ts` | core rule, sweep, bubble wrappers | Unit 1 owns it. Bubble wrappers go in a new `lib/native-ext.ts` |
| `features/hud/MobileHud.tsx` | sweep, connection, scroll, pill (optional) | Unit 3 owns it. It uses Unit 1's `sendOsCommand` |
| `pipeline-store.ts`, `transcript-store.ts`, `thread-sync.ts` | connection, sweep | Unit 3 owns them and does the sweep's `isDesktopApp` swaps too |
| `lib/gateway.ts` | connection (error kind), sweep (security step-up) | Unit 3 owns it. The security part is parked |
| `CommsSection.tsx` | scroll, sweep (:113) | Unit 4 |
| `sections/vault/panels.tsx` | sweep (:54), sub-pages (link card) | Unit 4 |
| `SettingsSection.tsx` | sub-pages, sweep (:238), back (toggle), bubble (settings) | Unit 4. The bubble card is Unit 2's `BubbleSettings.tsx`, mounted by Unit 4 |
| `stores/nav.ts`, `nav-prefs.ts`, `shell/Navigation.tsx` | back, core rule (tabs, optional), scroll (z) | Unit 4 |
| `core/widgets/subpages.ts` (SWIPE_IGNORE), `LayoutSurface.tsx`, `PageSwitcher.tsx` | bubble, back, scroll | Unit 4 adds `[data-voice-bubble]` to SWIPE_IGNORE first; Unit 2 only sets the attribute |
| `GatewayPopover.tsx` | scroll (z), connection (opened by the pill) | Unit 4 edits it; Unit 3 only opens it |
| `App.tsx` | back (install), scroll (comment), connection (startHealth) | Unit 4. ConnectionPill calls `startHealth()` itself, so Unit 3 needs no App edit |
| `lib/safety.test.ts` | pill, kill switch | Unit 2 |
| `src-tauri/src` plugin registration, `capabilities/default.json` | bubble OverlayPlugin, back BackPlugin | Native changes go in one pass at the end, both registrations in one edit |
| `mic-gate.ts` | sweep (Android desktop lock) vs "mic lock exactly as today" | Not edited. Parked for Nic |

---

## Build units and order

**Order: Unit 1 → (Unit 2, Unit 3, Unit 4 in parallel) → join step → native pass (parked).** Each unit is one branch off ui-mobile-pass, or sequential commits in the worktree. Tests run before each commit.

### Unit 1: Platform split and phone routing (core rule + localhost sweep). Runs first.
- **Depends on:** nothing.
- **Unblocks:** Unit 2 (kill switch visibility), Unit 3 (`isDesktopApp` and `sendOsCommand`), Unit 4 (`uiPlatform`).
- **Owns:**
  - Platform and settings: `lib/platform.ts`, `stores/settings.ts`.
  - Widget registry: `core/widgets/types.ts`, `core/widgets/registry.ts` (+ `registry.test.ts`), and `widgets/google-drive|n8n-pipelines|staged-build/index.ts`.
  - Appearance sync: `features/appearance/ui-sync.ts` (+test), `ui-file.ts`, `sections/settings/AppearanceStudio.tsx`.
  - OS commands: `features/os/os-command.ts` (new), `OsControls.tsx`, `os-intents.ts` (+tests).
  - Other gates and pages: `sections/CommandSection.tsx`, `sysmap/diagnostics-store.ts`, `memmap/dev-queue.ts`, `PlayPlaceSection.tsx`, `os/spotify-intents.ts`, `ops/ops-store.ts`, `transcript/AgentConversationCard.tsx`, `VaultSection.tsx`, `finance/InvoicesPanel.tsx`, `finance/MoneyPanels.tsx`.
- **Flag in STATUS "Waiting on you":** kill switch routing review; mic-gate and security step-up (parked).

### Unit 2: Voice chrome (status pill + in-app bubble + kill switch visibility)
- **Depends on:** Unit 1.
- **Internal order:** voice-launch extraction → pillLabel → StatusPill → KillSwitch move → bubble helpers → bubble UI → close (only after the pill ships) → BubbleSettings → ConnectionPill mount (after Unit 3).
- **Owns:**
  - Shell: `shell/TopBar.tsx`, `shell/StatusPill.tsx` (+test).
  - Voice: `features/voice/voice-launch.ts`, `VoiceHUD.tsx`, `voice-store.ts`, `voice-status.ts` (+test), `bubble.ts` (+test), `caption-guard.ts`, `BubbleSettings.tsx`.
  - Other: `lib/safety.test.ts`, `lib/native-ext.ts`.

### Unit 3: Connection and memory caps
- **Depends on:** Unit 1.
- **Owns:**
  - Health: `features/lifecycle/health.ts` (+test), `health-worker.ts`, `health-store.ts`, `ConnectionPill.tsx`.
  - Gateway and data: `components/GatewayNotice.tsx`, `lib/gateway.ts`, `lib/cc-api.ts`.
  - Stores: `features/os/pipeline-store.ts`, `thread-sync.ts`, `features/transcript/transcript-store.ts`.
  - HUD: `features/hud/MobileHud.tsx` (sweep swaps, poll gating, the alarms-sheet touch fixes from item 6).
  - The 11 calm-notice sites: FinanceSection, TradingAgentStatusCard, TradingDesk, AgentPanel, EngineRPanel, RemindersPanel, BrainstormSection, ReceiptsTable, AgentNodes, SavedRoutes, DesktopMirror.

### Unit 4: Navigation, touch and Settings structure (back + scroll + sub-pages + optional nav tabs)
- **Depends on:** Unit 1 for `uiPlatform` in Navigation.
- **Internal order:** overlays store → nav back stack → android-back → overlay registrations → ScrollZone and CSS → WidgetGrid and panels → z-index fixes and layers test → Settings sub-tabs → vault link card → optional nav `tabs`.
- **Owns:**
  - Nav and back: `stores/nav.ts`, `stores/nav-prefs.ts`, `stores/overlays.ts`, `lib/android-back.ts` (+test), `App.tsx`.
  - Shell: `shell/Navigation.tsx`, `QuickSwitcher.tsx`, `PageSwitcher.tsx`, `useAnchoredPopover.ts`, `TopBarClock.tsx`, `features/modes/ModePill.tsx`.
  - Layout system: `core/widgets/SubPageTabs.tsx`, `WidgetDrawer.tsx`, `layout-store.ts`, `LayoutSurface.tsx`, `subpages.ts`, `WidgetGrid.tsx`, `ScrollZone.tsx` (+test).
  - Styles and layering: `styles/index.css`, `features/lifecycle/GatewayPopover.tsx`, `lib/layers.test.ts`.
  - Chat and input: `components/PromptBox.tsx`, `sections/AgentsSection.tsx`, `sections/CommsSection.tsx`, `sections/agents|comms|memorymap/panels.tsx`.
  - Settings and vault: `sections/SettingsSection.tsx`, `sections/settings/settings-tab-store.ts` (+test), `settings-tab.ts`, `components/ui` SubTabs, `sections/vault/panels.tsx`, `sections/settings/IdVaultCard.tsx` (comment only).
  - Tests: `e2e/` mobile spec.

### Join step
- Run the full vitest suite and Playwright at 375x812 and at desktop width.
- Check in the browser at phone width:
  - The pill, the kill switch and the bubble are visible.
  - A confirm card sits above every popover.
  - No red gateway banners.
- Update STATUS.md: Done / In progress / Waiting on you / Test results. Correct the line 259 sync claim. Run `scripts/update_status.py`.

### Native pass (written, not built; each step needs Nic's OK)
- **Files:** `gen/android/app/src/main/AndroidManifest.xml`, `TonyBubbleService.kt`, `OverlayPlugin.kt`, `BackPlugin.kt`, `src-tauri/src/commands/overlay.rs` plus a single registration edit, and `capabilities/default.json` (only if `exit()` is used).
- **Waiting on you:**
  - APK build and install on the S22.
  - Granting "Display over other apps".
  - On-phone checks: back gestures, overlay with the mic in the background, overlay vs PiP, the thread-sync branch, and migrating phone layouts.
