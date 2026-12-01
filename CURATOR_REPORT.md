# Curator report: Gabagoul Section-by-Section Pass vs the code

Checked 2026-11-30 at main 12872cf (+ 99ced12), against the old `docs/gabagoul-section-by-section-pass.txt` (now `.txt.old`; the master doc is `docs/gabagoul-section-by-section-pass.md` since 11-30) and STATUS.md.
Paths: `cc/` = `command center/`. **done** = built and tested, **partial** = some items or parts missing, **not started** = nothing in the code.

## Summary

| # | Section | Tag | Status | Main gaps |
|---|---|---|---|---|
| 1 | Comms | sent | **done** | |
| 2 | MCP and tool registry | sent | **done** | 2.2 / 2.5 overlap with 20-21 routing (7f151c2) |
| 3 | Ops and Biz Ops | sent | **done, overtaken** | Ops removed entirely (90ac158), not just frozen |
| 4 | Login and sessions | sent | **done** | phone approval not tried end to end |
| 5 | Staging hub and widgets | sent | **partial** | 5.5 one pipeline, 5.8 ComfyUI, 5.10-5.15 (Play Place redesign, parked for Nic's plan review) |
| 6 | Home page and widget edit mode | sent | **done** (2 small gaps) | 6.5 waits on routing by design; 6.11 builder doesn't pick frameless itself |
| 7 | Phone quick access to Tony | sent | **partial** | 7.2 default assistant, 7.4 pre-warm + ready buzz, 7.5 tile / home widget (Android) |
| 8 | Communications page | sent | **partial** | Android SMS / call / notification listener, IG + Messenger tabs, Meta API, dispatch taint rule |
| 9 | Brainstorming | sent | **partial** | Talk mode UI, wrap-up send-to, Listen/Talk switch, E46 clock as a widget |
| 10 | Top bar clock and weather | sent | **mostly done** | 10.4 Maps: hand-off listener, phone NavPlugin, location |
| 11 | Finance | sent | **mostly done** | 11.20 per-job self / subbed records (STATUS said all done) |
| 12 | Phone book | sent | **done** | 12.4 direct phone contacts import (Android) |
| 13 | Business Ops | sent | **mostly done** | 13.2 nothing routes by business inbox |
| 14 | Trading | sent | **partial** | 14.5 Full-auto gate, 14.8 IBKR everywhere (parked: safety / IBKR); 14.9 is actually built |
| 15 | Language | sent | **partial** | 15.2-15.4, 15.7 parked (phone / GPU / Scene Reader); 15.6 curveballs not wired into Tony |
| 16 | Vault, backups and memory | sent | **mostly done** | 16.2 encrypted cloud copy, 16.3 recovery key (parked), 16.5 toggles not locked before first harvest |
| 17 | Wallpapers and side panel | sent | **partial** | 17.1 drag / pin / groups / labels, 17.2 gateway sync, 17.3 ComfyUI generate |
| 18 | Flowchart / Blueprint / Orbital | sent | **mostly not started** | one status model, one visual language + detail panel, architecture, hop timings, tokens |
| 19 | Power, standby and settings | sent | **mostly done** | 19.3 gateway start at boot without the app |
| 20 | Settings audit | sent | **mostly done** | 20.5 caption model test (GPU), 20.12 Librarian Query mode code, 20.14 incomplete model cleanup |
| 21 | Integrations | sent | **partial** | 21.2 reconnect flow, 21.3 Calendar shown twice, 21.6 Maps home setting, 21.7 IBKR-first, 21.8 n8n walkthrough, 21.9 Drive check |
| 22 | Business settings | sent | **done** | needs real HST number |
| 23 | Appearance | sent | **partial** | 23.1 bold / shadow, 23.2 presets, 23.3 scrollbar size, 23.4 looks per named page, 23.5 mode mantras, 23.6 top bar chips |
| 24 | Security | sent | **done** | phone QR pairing not checked live |
| 25 | Quick login screen | sent | **done** | |
| 26 | Remove AnythingLLM, built-in engine | sent | **partial** | desktop bridge, vault / docstore join, AnythingLLM uninstall (Nic), launcher (F26.7b) |
| 27 | Mobile app | sent | **partial** | 27.3 offline (= 27C), 27.4 driving (= Section 30, parked), 27.5 background location |
| 27B | Launcher presets, outside apps | NOT SENT YET | **mostly not started** | quick-launch gestures done; presets / outside apps / wallet need the launcher |
| 27C | Phone offline mode | NOT SENT YET | **not started** | needs the engine on the phone; Android |
| 28 | Gabagool coins | sent | **done** (1 gap) | 28.5 mascot level-ups |
| 29 | Signatures and ID vault | NOT SENT YET (built, plan approved) | **mostly done** | 29.1 inserting signatures into PDFs / invoices / email |
| 7B | Movable layouts on every page | sent | **mostly done** | Brainstorm + Director pages, native pop-out windows (parked) |
| AR | Everything customizable | sent | **partial** | per-section "still hard-coded" list, Brainstorm templates editable |
| 30 | Car mode | PARKED | not started | |
| 31 | App-builder playbook | FUTURE | not started | |
| 32 | Trading bird's-eye chart workspace | NOT SENT YET | **mostly not started** | linked charts, zoom, tables, Engine R overlay, playlists |
| 33 | Tony vision | NOT SENT YET (built) | **done** | built on Tony's own model + projector (Nic's call 11-29) |
| x | Tony latency: cached stats + Dev mode | NOT SENT YET (built) | **done** | |
| x | Droplet control + system snapshot report | NOT SENT YET | **partial** | only the read-only status tier exists |
| x | Learned instant cues | NOT SENT YET | **not started** | manual cues exist |
| x | UI fixes | FUTURE | 3 of 4 done | master UI pass waits on Nic's Gemini review |
| x | Call screening, Remote power, Backup drives | FUTURE | not started | |
| x | Tony + Finance approval tiers | NOT SENT YET | **not started** | money: needs Nic's go (tier 3 = money out) |
| x | Silero VAD add-on | NOT SENT YET (built) | **mostly done** | live mic before/after never measured; smartEnd ships off (Nic's call) |
| x | Tony test-drive fixes | top priority (built 11-28) | **mostly done** | 3b "Just listen" not started; phone check of fix 5 |
| x | Gym check-in, Weekly brief | NOT SENT YET | **not started** | gym needs Android background location; brief needs Nic's source list |
| x | Phone navigation and design mode | NOT SENT YET | **mostly not started** | back stack, edge-swipe back, double-tap tab, design mode (overlaps UI redesign Phase 1/2) |
| x | "The bottle" security pass | NOT SENT YET | **partial** | agents can fs.read cc.db via the workdir root; grants default to "all"; no never-speak filter before TTS; Wallet, vault request flow |
| x | Efficiency pass | NOT SENT YET | **mostly not started** | KV q8_0 bench (GPU), startup audit (report first), one config / tool registry |
| x | Dev drive cleanup audit | NOT SENT YET | **not started** | after merges; report sizes, Nic OKs every delete |
| x | Puzzle factory (local build pipeline) | TOP PRIORITY | **not started** (precursors: `claude_fix.rs` worktree runner + verify gate, `devqueue.rs`, `arbiter.rs`) | software side being built last in this run |
| x | Mobile and desktop UI redesign | NOT SENT YET | Phase 1 in progress (worktree `ui-mobile-pass`) | Phases 2-4 wait for Nic's OK |

**STATUS.md fixes made with this report:** Section 6 is done (only 6.5, by design, and 6.11 are open). Section 23 is partial, not missing: its tokens and themes landed as "Layout step 2". Section 11.20 is partial (STATUS said all done). 14.9 is built (STATUS said parked). Section 17 and 18 are partial, not "not started".

## Detail by section

### 1 Comms: done
- 1.1 frozen tabs: `cc/src/features/modes/frozen-tabs.ts`, `sections/AgentsSection.tsx`
- 1.2 chatter off: `stores/settings.ts` (v8), `features/voice/narrator.ts`
- 1.3 report inbox: `AgentsSection.tsx`, `features/voice/agent-reports.ts`
- 1.4 time to first word: `features/voice/voice-controller.ts` (`ttfw`), `speech-start.ts`
- 1.5 help desk: `features/helpdesk/HelpDesk.tsx`, `helpdesk-review.ts`, `review-cost.ts`
- 1.6 dropped tasks: `features/voice/dropped-tasks.ts`
- 1.7 right source: `features/dispatcher/router.ts` (`DIRECT_GMAIL`), Rust + `gateway_tony.py` mirror
- 1.8 ElevenLabs 429s: `src-tauri/src/commands/elevenlabs.rs` (`LANE`, `log_rate_limit`)
- 1.9 darker chat: `styles/index.css` (`glass-chat`)

### 2 MCP and tool registry: done
- 2.1 tools by mode: `features/os/tool-load.ts` (`tonyModeTools`), `sections/settings/SwitchboardSettings.tsx`, `commands/mcp.rs`
- 2.2 frozen get no tools: `features/modes/modes-store.ts`, migration in f672898
- 2.3 Librarian Query mode: `commands/allm.rs` (`librarian_lock_query`)
- 2.4 counts + warning: `tool-load.ts` (`loadOf`, `TOOL_WARN`)
- 2.5 one owner: `tool-load.ts` (`sharedServers`). Overlaps 7f151c2 (Section 20-21 routing side)

### 3 Ops and Biz Ops: done, then overtaken
- 3.1 explained in commit 06e958c; Biz Ops prompt draft `docs/section-26-bizops-prompt.md`
- 3.2 Ops frozen, then removed: `commands/os_core.rs` (`REMOVED_OPS_ROLE`, `ops-removed` migration)
- 3.3 rename: not done; Ops is gone, Biz Ops name kept

### 4 Login and sessions: done
- 4.1 `src-tauri/src/security/session.rs`, `security/persist.rs`, `features/security/SecurityCard.tsx`
- 4.2 phone approval: `security/companion.rs`, `features/security/LockScreen.tsx` (not tried end to end)
- 4.3 devices: `device_registry.py`, `features/security/Devices.tsx`, `tests/test_device_registry.py`

### 5 Staging hub and widgets: partial
- done: 5.1 `commands/buildhub.rs` (`build_archive`), `features/buildhub/StagingHub.tsx`; 5.3 `features/buildhub/build-truth.ts`; 5.4 `commands/taskworker.rs` (`worker.librarianAudit` off); 5.6 `components/ui.tsx`; 5.7 `features/buildhub/brief-points.ts`, `BriefChecklistCard.tsx`; 5.9 `features/appearance/theme.ts` (`styleKitVars`), `core/widgets/look.ts`
- partial: 5.2 fortune cookie: checker side passes, live rerun waits on Nic; 5.10 Play Place: promote works, no park-to-card, prototype, rollback, shelve; 5.11 quick widgets skip the pipeline (`sections/CommandSection.tsx` `addCustom`); 5.13 taste profile `features/steer/taste-store.ts` used by Steer only (Director keeps its own `features/director/style.ts`); 5.15 standalone kind only, no export path
- not started: 5.5 one pipeline (Play Place redesign, parked: Nic wants to see the plan), 5.8 Designer + ComfyUI (GPU), 5.12 A/B/C/D variations, 5.14 mock-up functions

### 6 Home page and widget edit mode: done (two small gaps)
- 6.1 `core/widgets/layout-store.ts` (`placePushing`); 6.2 `features/wallpaper/wall-tone.ts`; 6.3 `core/widgets/WidgetDrawer.tsx`; 6.4 `widgets/n8n-pipelines/Pipelines.tsx`; 6.6 `styles/index.css`; 6.7 `WidgetGrid.tsx`; 6.8 `core/widgets/pages.ts`, `shell/PageSwitcher.tsx`; 6.9 `pages.ts`, `App.tsx`; 6.10 `commands/trash.rs`, `features/buildhub/trash.ts`, `recovered-widgets/e46-clock-faces.html`; 6.12 `look.ts`
- 6.5 Audition pipeline auto-fill: not started, by design (the doc says wait for the routing fixes)
- 6.11 frameless: the mode exists (`look.ts`), the builder never chooses it

### 7 Phone quick access to Tony: partial (Android)
- 7.1 `gen/android/.../QuickLaunch.kt`, manifest aliases, `features/quick/useQuickLaunch.ts`
- 7.3 `QuickLaunch.kt` (`requestDismissKeyguard`), `features/quick/private.ts`, `lockscreen.py`
- 7.4 partial: listening UI, no pre-warm and no ready buzz
- 7.2 default assistant, 7.5 tile + home widget: not started
- Follow-up hold-to-switch: done (`shell/QuickSwitcher.tsx`, `stores/nav-prefs.ts`); hold on Tony's button parked (safety control)

### 8 Communications page: partial
- 8.1 gateway done (`os_api.py` `/api/comms/ingest`, leased outbox, `comms_whatsapp_ingest.py`); no Android SMS / call-log plugin
- 8.2 gateway accepts `android-notif` (`os_api.py`); no NotificationListenerService, no IG / Messenger tabs in `sections/CommsSection.tsx`
- 8.3 Meta API: not started (needs Meta business verification)
- 8.4 search marked untrusted, sends behind ConfirmCard; dispatch taint rule (`commands/tony_dispatch.rs`) parked as safety

### 9 Brainstorming: partial
- 9.1 helpers only: `features/brainstorm/talk-intent.ts`, `talk-digest.ts`, not used by `sections/BrainstormSection.tsx`
- 9.2 backend only: `command_center_api.py` `brainstorm_wrapup`, `features/brainstorm/wrapup.ts`, `destinations.ts`
- 9.3 Listen / Talk switch: not started
- 9.4 E46 clock: recovered HTML, not an app widget

### 10 Top bar clock and weather: mostly done
- 10.1 `features/weather/weather-store.ts` (`resolveAtmosphere`), `WeatherPanel.tsx`; 10.2 `shell/TopBarClock.tsx`; 10.3 effects popover in the same pill
- 10.4 partial: `widgets/map/*`, `features/maps/*`, `maps_api.py`, `commands/trips.rs`; `handoff-listener.ts` not called, no Android NavPlugin, no location permission

### 11 Finance: mostly done
- 11.1-11.19 done: `features/finance/{areas,commission,reminders,filter-store,tax,mileage,csv-import,qbo}.ts`, `sections/finance/{AreaBar,ActingFields,MoneyPanels,ScanPanel,LedgerPanels,TaxPanel,InvoicesPanel,BankImportPanel,fields}.tsx`, `finance_summary.py`, `commands/mcp.rs` `finance.ask`
- 11.20 partial: only a default self / subbed + sub rate (`ContractingCard` in `BusinessProfilesSettings.tsx`); no per-job who / pay / paid / profit; `widgets/contracting/Contracting.tsx` has client / job / estimate only

### 12 Phone book: done
- `features/contacts/PhoneBookPanel.tsx`, `phonebook.ts`, `ContactSelect.tsx`; `os_api.py` `comms_phonebook`
- 12.4 .vcf import only; direct phone import needs Android contacts permission

### 13 Business Ops: mostly done
- 13.1 `commands/business_registry.rs` (`acting_seed`); 13.3-13.5 `sections/OperationsSection.tsx`
- 13.2 partial: per-business emails stored (`business_registry.rs` `emails_for`), nothing routes by them
- Duplicate: business details in `features/business/profiles.ts` and in `business_registry.rs`

### 14 Trading: partial
- 14.1 `scripts/start-tws.ps1`, `trading/ibkr_bridge.py` reconnect, `trading_api.py` `offline_status` (no IBKR auto-login exists)
- 14.2 `features/trading/health-live.ts`; 14.3 `trading/failures.py`; 14.4 `trading/market_calendar.py`; 14.6 `trading/track_record.py`; 14.7 `trading/callbook.py`, `IntelPanel.tsx`
- 14.9 built: `trading/analyst.py`, `EngineRPanel.tsx` `PendingCard` (STATUS said parked)
- 14.5 Full-auto gate: PARKED (safety). 14.8 IBKR everywhere: PARKED; `IbkrBarsChart.tsx` exists, the zones chart is still on Yahoo

### 15 Language: partial
- 15.1 `features/language/srs.ts`, `LearnView.tsx`, `language_hub_api.py`; 15.5 `features/language/daily.ts` (Tony doesn't offer it)
- 15.6 `features/language/curveballs.ts` not wired into Tony (parked)
- 15.2, 15.3, 15.4, 15.7 not started, PARKED (phone, GPU, Scene Reader, ComfyUI)

### 16 Vault, backups and memory: mostly done
- 16.1 `command_center_api.py` backup self-check, `tests/test_backup_verify.py`; 16.4 `commands/garbage.rs`, `hygiene.rs`; 16.6 `VAULT_FIELDS`, Tony's `vault.search` in `mcp.rs`
- 16.2 second drive done (`tests/test_backup_mirror.py`); no encrypted cloud copy
- 16.3 banner + checklist (`VaultPasswordBanner.tsx`); recovery key PARKED
- 16.5 order enforced (`hygiene.rs` `destructive_plan`); toggles not locked until a first verified harvest

### 17 Wallpapers and side panel: partial
- 17.1 partial: `sections/settings/NavigationSettings.tsx`, `stores/nav-prefs.ts` (reorder by buttons, hide); no drag, pins, groups, label mode
- 17.2 not started: `features/wallpaper/wallpaper-store.ts` is IndexedDB only
- 17.3 not started (ComfyUI)
- 17.4 done: `WallpaperSlideshow.tsx`, `backdrop-store.ts`, `core/widgets/pages.ts` (`wallpaper`)

### 18 Flowchart, Blueprint and Orbital: mostly not started
- 18.1 partial: Blueprint reads `features/os/os-store`, the other two `features/sysmap/sysmap-store.ts`; no shared status model
- 18.2 not started: each view has its own `NS_OF`; `DeepInspector` shared by two views only
- 18.3 not started (frozen dimming, Librarian as background, Acting)
- 18.4 partial: `features/memmap/RoutingFlowchart.tsx` animates hops, no timings
- 18.5 mostly done: `OrbitalEcosystem.tsx` fps cap / stop when hidden, phone gets the flowchart
- 18.6 done (af2d427); 18.7 not started

### 19 Power, standby and settings: mostly done
- 19.1-19.2 `src-tauri/src/lib.rs` tray + CloseRequested, `commands/lifecycle.rs`, `features/lifecycle/LifecycleRail.tsx`
- 19.3 partial: gateway detached, but no start at boot without the app (the logon task in `G:\ai-startup` is outside the repo)
- 19.4 `features/modellab/brain-fit.ts`; 19.5 `ServicesSettings.tsx` (NetBirdPhoneStatus)

### 20 Settings audit: mostly done
- done: 20.1-20.4, 20.6, 20.7, 20.9-20.11, 20.13, 20.15 (`commands/routing.rs`, `router.ts`, `RoutingSettings.tsx`, `commands/voice.rs`, `tts-fallback.ts`, `dispatch.rs`, `os_core.rs`, `plan-verifier.test.ts`, `fast-path.ts`, `tool-load.ts`, `review-cost.ts`)
- partial: 20.5 caption model test (GPU), 20.8 timeouts only noted, 20.12 granted-only MCP done, Query-mode lock is in 2.3, 20.14 incomplete model folders not cleaned

### 21 Integrations: partial
- done: 21.1, 21.4 (1235 everywhere), 21.5, 21.11
- partial: 21.2 auto-renew (`commands/instagram.rs`) without a reconnect flow or expiry reminder; 21.6 MAP_HOME from .env only; 21.9 secrets never uploaded, no landing check; 21.10 = 20.6
- not started: 21.3 Calendar shown twice in `IntegrationSettings.tsx`; 21.7 IBKR-first market data (parked with 14.8); 21.8 n8n walkthrough (needs Nic's key)

### 22 Business settings: done
- `features/business/profiles.ts`, `BusinessProfilesSettings.tsx`, `tests/test_business_profiles.py`; HST placeholder never printed

### 23 Appearance: partial
- 23.1 `fontScale` token (`features/appearance/theme.ts`, `AppearanceStudio.tsx`); no bold / shadow
- 23.2 accent tokens + saved themes; no Stitch / Teal-amber presets; system views don't read tokens
- 23.3 motion token; scrollbar size fixed in `index.css`
- 23.4 per-section overrides (`appearance-store.ts`), not tied to named page presets
- 23.5 mantras follow mode: not started (`widgets/mantra/Mantra.tsx`)
- 23.6 top bar chips: not started (`shell/TopBar.tsx`)

### 24 Security: done
- `security/config.rs`, `features/security/SecurityCard.tsx`, `qr.ts`, `companion.rs`, `audit-filter.ts`, `alerts.rs`, `security_api.py`

### 25 Quick login: done
- `features/security/PinPad.tsx`, `pin-pad.ts`, `LockScreen.tsx`, `security/pin.rs`, `security/commands.rs`

### 26 Built-in engine: partial
- done: 26.1 `docs/section-26-*.md`; 26.4 `engine/llama_engine.py`, `baton.py`, `models.py`; 26.6; F26.1 `EngineCard.tsx`, `engine/download.py`; F26.4 `engine/docstore.py`; F26.5 `engine/watchdog.py`; F26.6-7
- partial: 26.2 `engine/agent_runner.py` (route_agents off, no desktop bridge); 26.3 docstore not joined to the vault (Nic); 26.5 AnythingLLM not uninstalled (Nic), Bionic entries in providers.json; F26.2 no Model Lab run on the engine; F26.3 embedder still Bionic's
- not started: per-agent LoRA (later), F26.7b Gabagoul launcher

### 27 Mobile app: partial
- 27.1 `ShareTargetPlugin.kt`, `commands/share_target.rs`, `features/share/ShareSheet.tsx` (Scene Reader / Director don't list shared files)
- 27.2 `features/notify/smart.ts`, `NotifySettings.tsx`; 27.6 `lib/saver.ts`
- 27.5 `features/maps/geofence.ts` (app open only)
- 27.3 offline: not started (= 27C); 27.4 driving: not started (= Section 30, parked)

### 27B Launcher presets: mostly not started
- quick-launch gestures done (`QuickLaunch.kt`, `QuickLaunchSettings.tsx`); two-way translate partial (`features/language/TranslateView.tsx`)
- presets, outside apps, phone wallet: not started (needs the launcher)

### 27C Phone offline: not started

### 28 Gabagool coins: done (one gap)
- `features/coins/coins.ts`, `coins-store.ts`, `CoinsSettings.tsx`, `widgets/gabagool-coins/CoinsWidget.tsx`
- 28.5 mascot drawn by hand (`features/characters/drawings.tsx`), no level-ups

### 29 Signatures and ID vault: mostly done
- `commands/id_vault.rs`, `vault_phone.rs`, `VaultStorePlugin.kt`, `features/id-vault/*`, `IdVaultCard.tsx`, `commands/gdrive.rs` refusal
- 29.1 partial: signatures stored, not inserted into PDFs / invoices / email
- 29.6 deviation to confirm: opt-in "Keep on this phone" cache vs the doc's "no offline cache" (and 27C.3)

### 7B and the customizable rule: partial
- `core/widgets/LayoutSurface.tsx` on 12 pages; missing Brainstorm, Director (other sessions) and Scene Reader
- Window options in `floating.ts`; native pop-out parked (needs an app build)
- AR: no per-section "still hard-coded" list; Brainstorm templates code-defined

### 32 Trading chart workspace: mostly not started
- Zones panel still a minimized icon (`sections/trading/panels.tsx`), on Yahoo (`TradingSection.tsx` `TradingZones` → `commands/market.rs`), though `features/trading/IbkrBarsChart.tsx` already draws `CompanionChart` on IBKR bars
- range select only; no linked charts, tables, Engine R overlay, per-strategy workspaces, drawing chart, link toggle or playlists

### 33 Tony vision: done
- `engine/vision.py`, `engine/vision_api.py`, `commands/vision_look.rs`, `widgets/point-and-ask/PointAndAsk.tsx`, `features/vision/vision.ts`, `sections/settings/VisionCard.tsx`

### Extras
- Latency cached stats + Dev mode: done (`commands/fastpath.rs`, `modes.rs` `DEVELOPMENT_ID`, `FastPathCard.tsx`); duplicate of S26 fast path row
- Droplet control + snapshots: partial. Read-only `commands/infra_status.rs` done; restart behind a card, rolling snapshots, what-happened report, history, reconnect sweep not started (panic log only written: `src-tauri/src/lib.rs` `install_panic_log`)
- Learned instant cues: not started (manual `FastCues.tsx`, `features/voice/fast-path.ts` exist)
- UI fixes (FUTURE): items 1, 2, 4 done; master UI pass waits on Nic
- Call screening, Remote power, Backup drives (FUTURE): not started; nightly / mirror backups exist (`scripts/nightly-backup.ps1`, `command_center_api.py` `mirror_backup`)

## Duplicates
- 27.3 = 27C; 27.4 = Section 30
- 16.2 = 21.9 (off-machine copy); 20.6 = 20.7 = 21.10 (droplet / Hybrid); 18.6 = 21.2 (Instagram); 21.11 = 23.3 (scrollbars); 17.4 = 23.4 (per-page wallpaper); 19.4 = 20.14
- 20.10 instant cues and the S26 `fastpath.json` cues: two cue paths (TS `fast-path.ts` + Rust `fastpath.rs`)
- Business details in two stores (`profiles.ts` and `business_registry.rs`)
- Taste: `features/steer/taste-store.ts` and the Director's `style.ts`
- Section 26 follow-up numbers "7" twice

## Needs Nic or hardware
- Phone / APK: 7.2, 7.4, 7.5, 8.1, 8.2, 10.4, 12.4, 15.2, 27B, 27C, 27.5 background
- GPU / ComfyUI: 5.8, 15.3, 15.7, 17.3, 20.5
- Keys / real values: Instagram token, n8n key, Meta verification, HST number, home address, vault password, mirror folder
- Decisions: Play Place redesign plan (5.5+), hold on Tony's button, dispatch taint rule, Full-auto gate (14.5), vault phone cache (29.6), AnythingLLM uninstall, docstore / vault join


## Sections new in the 11-30 doc (checked 11-30)

## Tony + Finance: approval tiers [NOT SENT YET] — not started (only one one-off precursor exists)

Doc: docs/gabagoul-section-by-section-pass.md:504-511. STATUS.md:296 says so too: "the Finance approval tiers aren't built yet", so Point-and-ask receipts always ask first. It also asks Nic whether to keep that until the tiers land. Code confirms this. No tier model, no tier settings and no Finance change log exist anywhere (grep for approval tier / finance change log / FinanceTier: no hits in features/finance, sections/finance, src-tauri). The "tier" hits elsewhere are unrelated: GPU tiers in src-tauri/src/commands/policy.rs and P3 dialogue tiers in features/dialogue/tier.ts and features/orchestrator/plan.ts.

- 1. Small (auto + undo): receipts, categorize, tag, notes — **not started** (one partial precursor). Evidence: Tony has no Finance write tool. His only tool is the read-only `finance.ask` (src-tauri/src/commands/mcp.rs `FINANCE_ASK`, `finance_reader_refusal`; os_core.rs:388 "read-only `finance.ask`, Section 11.10"; finance_summary.py is GET only). The one Tony-side write is widgets/point-and-ask/PointAndAsk.tsx:229-295. It shows a confirm card, then `collections.create("receipts", receiptFromDraft(...))` (features/vision/vision.ts:119, `verified:false`), then an Undo2 button that calls `collections.remove`. That is confirm + undo, not auto + undo, and it covers receipts only. Missing: auto-apply path for tier-1 actions, Tony tools to categorize, tag or add notes, and an undo toast.
- 2. Bigger (ask first): edit totals, delete entries, create/change invoices — **not started**. Tony has no tools for editing, deleting or invoicing. The generic confirm card exists and could be reused: features/orchestrator/ConfirmCard.tsx, plus the MCP tier + destructive gate noted in plan.ts:107. No Finance actions are wired to it.
- 3. Money out / filings (always approve, every time): payments, transfers, sending invoices, tax/HST — **not started**. No such Tony actions exist, so nothing goes out today, which is safe by absence. Flag: **money/trading-safety**. This needs a hard lock that can't be lowered. Under the app-wide rule, confirmation cards are locked safety controls.
- 4. Finance change log for all Tony edits; tiers adjustable in Settings; tier 3 can't be lowered — **not started**. There is no change-log collection or UI in sections/finance/* or features/finance/*, and no Settings entry for tiers. Related precedent only: features/coins/coins-store.ts:122 writes a "Just for me" receipt after a confirm (STATUS.md:275). It is not logged to any change log either.

Flags / decisions for Nic:
- STATUS.md:296 has an open question: keep "receipt always asks first" until the tiers land? That needs Nic's decision. Once tier 1 is built, receipts would become auto + undo.
- Doc line 599 sets the order: tiers come after Section 29 (ID vault) and 27B.
- Any tier-3 work touches money safety. Per STATUS.md:311, Nic said money code is off limits without his OK, so get his explicit go-ahead before building.
- Phone: the lock-screen fingerprint gate for Finance (STATUS.md:165) applies to any new Tony Finance write tools. Verifying that needs the APK on the S22.

## Add-on: Silero voice activity detection [NOT SENT YET in doc, but mostly built already] — overall: partial (built and unit-tested; the live before/after measurement on the mic was never taken)

- Replace the loudness detector with Silero VAD on the app's existing audio frames — **done** (Silero now sits alongside the loudness gate rather than replacing it, which is what "keep loudness as fallback" asks for) — `command center/src/features/voice/silero.ts` (`SileroStream`, `preloadSilero`, Silero v6 model in `command center/public/vad/silero_vad_v6.onnx`, `onnxruntime-web` ^1.31.1 in package.json); hooked in at `features/voice/engines.ts` ~L299-313 (`silero.push(pcm)` on the worklet frames, `prob` goes to the gate) and preloaded at ~L577; `features/voice/vad-gate.ts` (Silero must agree AND the level gate must pass); commit 5e8696c — missing: nothing in code.
- Runs on the CPU, no VRAM — **done** — `silero.ts` `executionProviders: ["wasm"]`, `numThreads = 1`; STATUS.md L55 says the same — missing: nothing.
- Keep the mic meter, sensitivity slider and pre-roll — **done** — `ThresholdMeter.tsx` (shows the capture's own gate including Silero), `meter-scale.ts`, `sections/settings/VadSettings.tsx` (slider plus an X-Ray row showing "Silero must agree (AND)" or "level only"), pre-roll of about 300 ms at `engines.ts` ~L361 — missing: nothing.
- Loudness detector as fallback — **done** — `preloadSilero` and the inference path both log "Silero unavailable/failed, using the energy detector"; `engines.ts` L310 `neural = silero.ready && !silero.failed`, otherwise the gate decides on level alone — missing: nothing.
- Fewer false triggers / cleaner barge-in — **partial** — the AND gate is used for barge-in too (`speechHandlers`/`startBargeIn` in `voice-controller.ts`, per `docs/phase2-voice-reflexes.md`); unit tests `vad-gate.test.ts`, `mic-gate.test.ts`, `barge-duck.test.ts` — missing: never checked with a real mic and background noise (OVERNIGHT_BUILD_REPORT.md L385 lists "Silero in the webview" as unverified). **Needs Nic at the mic, on desktop and on the phone/APK.**
- Faster end-of-turn detection — **partial** — `latency.smartEnd` / `smartEndMs` (500 ms, adjustable 300-650) ends the turn sooner only when Silero heard clear silence in every frame (prob ≤ 0.15, `vad-gate.ts` ~L62-99, DEEP_QUIET_PROB); `end-of-turn.ts` adds a check on the words so far; settings UI in `VoiceLatencyFields.tsx`; commit 3a94d29 — missing: **it ships OFF** (`stores/settings.ts` L217 `smartEnd: false`; `vad.endSilenceMs` stays 700). Turning it on by default is **Nic's decision** (STATUS L155 flags the risk of cutting him off).
- First check what's already wired up (faster-whisper's Silero VAD filter) so nothing is built twice — **done / no duplicate** — `stt/fw_server.py` L285/347/356: the server's `vad_filter` is off for partials and optional per request (`vad` flag), tested in `tests/test_fw_server.py` L181, L841-842; it trims audio after capture and does not detect the turn, so it doesn't overlap with the in-app Silero. `media-forge/analyze.py` uses it only for offline clips.
- Start fresh on main, not the old fork — **done** — the work is already in commits 5e8696c and 3a94d29 on the main line; no fork branch is needed.
- Measure end-of-turn time before and after — **not started on a live mic** — STATUS.md L110 says the faster ending is "unit-tested gate; not yet on your mic"; L148 shows 0.70 s live (smartEnd off); `scripts/bench_voice_latency.py --end` simulates only the Whisper overlap — missing: a real before/after timing with smartEnd on and off. **Needs Nic at the mic (hardware) and his OK to turn smartEnd on.**

Flags: phone/APK check of Silero in the Android webview (WASM loading from `public/vad/`) has not been done; the smartEnd default is Nic's call; the doc's "NOT SENT YET" label is out of date because the build already exists.

## Tony test-drive fixes (Gemini review, Nov 27) [Tony honesty] — mostly DONE (built, merged to main 528fcd0, live-evaluated 11-28). 3b "Just listen" NOT STARTED. Small gaps in 3, 4, 4b and 5.

Verified in worktree ui-mobile-pass (c131050). Switches: `command center/src-tauri/src/commands/honesty.rs` (`TonyFixes`, `tony_fixes_get/set`, `tony-fixes.json`), mirrored in `command center/src/features/honesty/tony-fixes.ts` and `command center/src/sections/settings/TonyHonestyCard.tsx`. Design notes: `docs/tony-honesty.md`. Note: the doc numbers these differently (its fix 2 = threads, 3 = confirms, 4 = end of turn, 5 = names, 6 = TTS).

**1. No pretend tool calls — done**
- Rule plus guard: done. `honesty.rs` `fact_domain`, `claims`, `honest_line`, `unbacked_note`. Wired in `agents.rs` ~1565-1661, 2108 (fallback read), 2968, and 3409 (the reply is held and replaced, with an `os-turn-guard` log).
- Find the cause: done. The diagnosis is in `docs/tony-honesty.md` §Fix 1. Tony uses a regex planner plus a JSON router rather than native tool calls, so jinja is not the cause. The real cause is trigger-word gaps. Learning mode runs no tools.
- Timeouts: done. `honesty::still_line` fires at 4 s (`agents.rs:1661`). A timeout is reported as "the check timed out".
- Log every turn: done. `honesty::tool_log` / `tool_log_line` write `os-turn-tools` (`agents.rs:2972-2973`). Names and sizes only.
- Test: done per the STATUS.md eval (11-28). Invented facts went 5/6/6/7/8 → 0 with real Gmail read-only, on a config copy. The Gmail-disconnected run is "Gmail + Calendar off" 7→0.
- Phone path: `gateway_tony.py` `fact_domain`/`asks`/`claims` (~1330-1474), switch `honestyGuard`.
- Missing: nothing in code. Calendar is not connected on the PC (Settings → Integrations), so calendar answers were only checked as "can't check". Tony's live mode is Learning (no tools). Nic decides which mode he runs in.

**2. Stop the confirmation loops — done**
- Reads never ask: `isReadRequest` (`command center/src/features/honesty/confirm-rules.ts`, used in `features/orchestrator/plan.ts`). `honesty::drop_read_asks` runs at `agents.rs:3414`.
- One card, no re-ask after approval: the turn context is told the card is approved (`docs/tony-honesty.md` §Fix 3).
- A spoken yes never replaces the tap: `confirm-rules.ts` (tap-only cards, `TAP_LINE`). A bare yes to his offer reruns the read (`honesty::bare_yes`/`offered_read`, `agents.rs:2932`).
- Deviation: Gmail drafts and calendar adds still accept a spoken yes, since nothing is sent or spent. Nic should OK this.

**3. Hands-free cut-offs — done (needs a live mic check)**
- Smart end of turn: `command center/src/features/voice/end-of-turn.ts` (`turnVerdict`, `endPauseMs`, `UNFINISHED_WAIT_MS` 1500). Wired in `vad-gate.ts` / `voice-controller.ts`.
- Slider and Patient mode: `END_PAUSE_MIN_MS` 400 / `END_PAUSE_MAX_MS` 2000, Patient mode via `PATIENT_*`.
- Barge-in join: `joinBarge` (`voice-controller.ts:345`).
- Hold-to-talk is untouched.
- The "hold the 0.7→0.5 s change" item: the latency pass's `latency.smartEndMs` 500 (clear silence only) is merged alongside it (STATUS.md ~104). That is acceptable now that fix 3 has landed, but STATUS says it has not been tried on Nic's mic.
- Missing: a real-mic test on desktop and phone (needs hardware and the APK).

**4. Names misheard — mostly done**
- Hint words: `command center/src-tauri/src/commands/names.rs` (`hint_words`, `current_hints`, `refresh`, `spawn` daily refresh). Used in `voice.rs:411`. Stored locally in `name-hints.json`.
- Match before search: `names::match_name` (Jaro-Winkler plus a sound key) at `agents.rs:2164-2169`. It handles a close match, offers the top two when unsure, and asks "who do you mean" when nobody matches.
- Search by sender address: `names::sender_query` (`from:addr`).
- Spelled corrections: `spelled_name` / `add_correction` (`agents.rs:2939`). There is a Settings list in `TonyHonestyCard.tsx` (`names_set_corrections`).
- Missing: the sources are phone-book contacts, 30-day senders, Tony's agents and the businesses registry. Casting directors, clients and job sites are only included if they appear as contacts, senders or businesses. Nic's talent "agents" may also have been read as Tony's AI agents. There are no dedicated sources for these.

**3b. "Just listen" mode — NOT STARTED**
- No trigger phrase, no cue list in Settings, and no uncapped hands-free listen anywhere. grep finds no justListen or cue code; `reflex-parse.ts` only has idle stand-down.
- Reusable pieces: `features/brainstorm/listen-profiles.ts` `continuous` (endSilence and maxUtterance = Infinity), and `engines.ts:150` `maxUtteranceMs` (Infinity disables the cap).
- Needs: the trigger phrase, the editable end cues, a voice-controller mode that bypasses end-of-turn and the 30 s cap, and a phone/APK test. Per the doc, the curator still has to add it to the fix list.

**4b. Read whole threads — mostly done**
- Full-thread tool: `gmail.rs` `read_thread` with the `full_threads` switch (~250). `message_words` (~509) trims quotes and signatures, and messages are numbered `[#N]`. The prompt cap is 9,000 chars.
- Pointers: ordinals 1-31, "the one where…", "last week's", reopening the last thread (`gmail::thread_ref`/`last_thread`, `agents.rs:2004, 2107, 2134`).
- "Say so if not in thread": enforced by the tool's note. Eval went 0/6 → 6/6.
- Missing: long threads use an extractive pick (an index of every message plus full text of the pointed-at ones) rather than "summarize in chunks locally". This is a deliberate deviation with no model summary, so Nic should OK it. Known misreads the guard can't catch are listed in `docs/tony-honesty.md`.

**5. From the phone screenshot — partial**
- Strip emoji and markdown before ElevenLabs: done. `honesty::speech_clean` (`honesty.rs:549`) is applied at `elevenlabs.rs:385` (text and `previous_text`). The webview's `stripForSpeech` also drops emoji.
- Phone stats card: code looks fixed. `command center/src/widgets/system-stats/SystemStats.tsx` `MortadellaStats` reads gateway `/api/system/stats`. Tony's phone context uses `features/os/context.ts:62` (STATUS line 34).
- Missing: the doc's "confirm it's fixed in the rebuild" has not been checked on the phone (needs the APK rebuild and the device). STATUS also notes other isTauri-gated Rust calls on phone screens were not reviewed.

**Flags**
- Phone/APK and real mic: 3, 3b, 5 (stats).
- Nic's decisions: which mode Tony runs in (Learning has no tools); spoken yes for drafts and calendar adds; extractive pick versus a chunk summary.
- A key/connection is needed: Google Calendar is not connected on the PC.
- No money or trading impact.

## Gym check-in points (doc ~721) [NOT SENT YET] — not started (building blocks exist)
- LA Fitness has no public API, so no direct link — n/a (a note, nothing to build) — no LA Fitness code anywhere in the repo — none
- Main: phone geofence, 20+ min at Nic's LA Fitness = gym visit logged + coins, minimum editable, one award per day — not started — related pieces only: `command center/src/features/maps/geofence.ts` (`step`, `fencesFrom`, `ENTER_M`/`EXIT_M` hysteresis, `MIN_VISIT_MS` = 5 min, events only "arrive"/"leave"), `maps/location-reminders.ts` (`useLocationReminders`, opt-in, works only while the app is open). The fences are built only from calendar trips (`fencesFrom(trips)`); there is no saved "gym place" fence. `coins/coins.ts` has `CoinKind "workout"` (3 coins by default) and `award()`, but it is only triggered by chat text (`detectCompletion` regex matches "gym"). Missing: a fixed gym location fence (setting), a dwell-time rule with editable minutes (default 20), calling `award(…,"workout")` once per day when the dwell is reached, and a log entry of visit/time/duration. Real background geofencing needs Android work: there is no `ACCESS_BACKGROUND_LOCATION` or `GeofencingClient` in `src-tauri/gen/android`. Needs phone/APK testing and Nic's gym address.
- Backup: notification access reads the LA Fitness app's check-in notification — not started — no `NotificationListenerService` or `BIND_NOTIFICATION_LISTENER_SERVICE` in `src-tauri/gen/android` or `src-tauri/src`. Missing: an Android NotificationListener plugin, a filter for the LA Fitness package and a bridge into coins. Needs APK, phone, and Nic to grant notification access; the privacy scope is Nic's decision.
- Streaks/milestones trigger the coin mascot pop-in; only "gym visit, time, duration" logged, location stays on phone — partial (generic) — streaks and bonuses exist in `coins/coins.ts` (`STREAK_BONUS`, `DAILY_POWERUPS`, `award`), and the mascot pop-in exists only for the teaser's first coin (`coins/coins-store.ts:98`). The geofence code already keeps location on the phone (geofence.ts header). Missing: gym-specific streaks and milestones, a mascot pop-in on streaks and milestones, and the visit/time/duration log record.

## Weekly "System upgrade" brief (doc ~728) [NOT SENT YET] — not started
- Weekly read of the sources (r/LocalLLaMA, HF trending, llama.cpp releases, Anthropic/Google AI news, Home Assistant, Hackaday/Seeed, Simon Willison), then a short brief — not started — no feed, RSS or reddit fetcher and no weekly job anywhere (grep for reddit/rss/hackaday/willison/trending/weekly in the py/ts/rs files: no hits). The only web-search reference is in `engine/agent_runner.py`. Missing: a source list config, a fetcher, a weekly scheduler job and a summarizer prompt. The sources may need an API key (Brave, reddit) or rate limits; which sources is Nic's call.
- Each item: what it is, why it matters for Gabagoul / "you already do this", suggested pass — not started — no code. Missing: a relevance check against the existing features (for example STATUS.md or the section doc) and a pass-suggestion template.
- Filter hype; spoken version under 2 min, full version in the app; suggestions go to the Passes doc only on Nic's approval — not started — no brief UI page, no TTS length cap for it, no approve-to-Passes flow. Needs an approval card (Nic's decision gate).

Flags: gym needs phone/APK (background location plus notification listener), Nic's gym location(s) and his consent to notification access. The brief may need search/API keys, and which sources to use is Nic's choice. Neither section touches money or trading safety (coins are a pretend-currency reward system).

## Phone navigation and design mode (doc line 765) [UI pass, NOT SENT YET]: mostly not started, with a few related pieces already built

Paths below are relative to `G:\agentic os\.claude\worktrees\ui-mobile-pass\command center\`. This was a read-only check of the code. I did not install or test anything on the phone or the APK.

- **Back button stays in the app** (sub-page → section → home; "press back again to exit" or a never-exit setting): **not started**
  - Evidence: `src/stores/nav.ts` `useNav.go()` and `openApp()` both call `history.replaceState`, so moving between sections never adds a history entry. The only listener is `hashchange`, and there is no `popstate` handler.
  - `src-tauri/gen/android/app/src/main/java/os/agentic/commandcenter/MainActivity.kt` (extends `TauriActivity`) has no `OnBackPressedCallback` or `onBackPressed` override.
  - The frontend has no back handling: no `backButton` listener, no "press back again" toast, no exit-on-back setting in `src/stores/nav-prefs.ts` or `src/sections/settings/NavigationSettings.tsx`.
  - Sub-page tabs (`src/core/widgets/SubPageTabs.tsx`, `subpages.ts`) are not part of any back stack.
  - My inference: the WebView history is empty, so Android back most likely closes the app straight away. This needs confirming on the phone.
  - Missing:
    - `pushState` for section and sub-page changes, with a `popstate` handler that maps them back.
    - Back handling in `MainActivity` for the home screen (or a JS bridge to it), plus a double-back-to-exit toast.
    - A "never exit on back" setting in nav-prefs.
    - Making back close open sheets first (More menu, QuickSwitcher, widget windows).
  - Needs an APK build and a phone test.

- **Quick navigation gestures** (edge-swipe back, swipe between pages, long-press nav for the section switcher, double-tap a tab to jump to top or home, haptic ticks): **partial**
  - Done:
    - Swipe left or right between named pages: `src/shell/page-swipe.ts` (`classifySwipe`, `stepPage`, `swipeAllowedFrom`, has tests in `page-swipe.test.ts`) and `src/shell/PageSwitcher.tsx`. It is mounted only when `section === "command"` (`src/App.tsx:164`).
    - Hold-to-switch on the bottom bar with haptic ticks: `src/shell/QuickSwitcher.tsx`, `quick-switch.ts`, `src/lib/haptics.ts` and the native `HapticsPlugin.kt`.
    - Settings for it: `nav-prefs.ts` (`hold`, `haptics`, `order`, `hidden`) and `NavigationSettings.tsx`.
  - Missing:
    - Edge-swipe back. The only edge swipe today is from the right edge, and it opens the page list (`classifySwipe` returns `"edge"`); it doesn't go back. This also depends on the back stack in the first item.
    - Page swipe on sections other than Command.
    - Double-tap a tab to jump to the top or home. `MobileTabs` in `src/shell/Navigation.tsx` only has `onClick → go(id)`, and the only `onDoubleClick` handlers are for renaming pages (`PageSwitcher.tsx:119/205`, `SubPageTabs.tsx:72`).
    - Haptic ticks on page swipe (`PageSwitcher.tsx` never calls `haptic`).
  - Needs a phone test of the gestures and haptics.

- **Design mode** (click any element, drag or resize it, sliders for colour, spacing and font size, phone and desktop preview, save to layout or theme, undo and reset; optionally Onlook-style editing of the real code): **partial (the parts it would build on exist; the editor itself does not)**
  - Exists:
    - Layout edit mode for widgets and panels (drag, resize, hide, add, reset, undo): `src/core/widgets/LayoutSurface.tsx` (`setEditing`) and `layout-store.ts` (`undoReset`).
    - Appearance controls with live preview, per-page overrides, saved themes, reset with undo, and export/import: `src/sections/settings/AppearanceStudio.tsx` (`Preview`, `undoReset`).
  - Missing:
    - Picking any element on the page directly (there is no element picker or inspector overlay; the "inspector" hits in `src/features/memmap/*` and `sysmap/DeepInspector.tsx` are unrelated system views).
    - Sliders attached to the selected element.
    - A phone/desktop viewport toggle (the Appearance preview is a single sample card with no device sizes).
    - General undo/redo history (only undo of a reset exists).
    - Any Onlook or code-level visual editing.
  - The interim check (localhost:1430 in Chrome with DevTools phone view) needs nothing new.
  - Needs Nic's decision: is design mode a runtime editor that saves to layout and theme tokens, or Onlook-style editing that writes the source code? The second needs a dev server and git safety rails.

**Overlap to flag:** "Mobile and desktop UI redesign" Phase 1 (doc ~815) likely covers back and gestures too. The redesign overrides win on any conflict, so check them before building these.

## "The bottle" security pass [NOT SENT YET] — partial

Worktree checked: G:\agentic os\.claude\worktrees\ui-mobile-pass at c131050. Live config read: %APPDATA%\os.agentic.commandcenter\os.json. Nothing was edited.

- **Least privilege** — partial — Per-agent role gate in `command center/src-tauri/src/commands/roles.rs` (`RolePolicy::{TONY,LIBRARIAN,CODER,DIRECTOR,READ_ONLY}`, `policy_for`), enforced in `mcp.rs` `role_refusal_with`. Finance is refused to everyone except Tony and the finance role (`finance_reader_refusal`). The vault is refused to everyone except Tony (`vault_reader_refusal`). Shotcut and media-forge are the Director's only, and Instagram is read-only for Tony (`tony_owner_refusal`, `os_core::DIRECTOR_ONLY_SERVERS` / `TONY_READ_ONLY_SERVERS`). — Missing:
  - **(a) Coder and other agents can reach Finance through the filesystem.** In the desktop `mcp.rs::roots()`, the allowed folders are `fsRoots` plus the **gateway workdir (G:\agentic os)**, and they are the same for every agent. So Coder, Designer, Director, Librarian and Prompter (all granted `filesystem`) can `fs.read` `data/command-center/cc.db`, where Finance and the vault collections live (it returns the first 8,000 characters, lossy). They can also read `data/command-center/files/`, `data/security/security_audit.jsonl` and `data/trading/`. `confine()` only blocks `.env`, `.key`, `.token` and similar names.
  - **(b) Tony has no hard block on raw commands.** `RolePolicy::TONY` has `tool_allowlist: None, may_mutate: true`. Live os.json has `permissions.mcp = "allow"`, so no generic confirmation card shows. Today there is no shell server, so "Tony can't run raw system commands" holds by config only. If a server like serena (`execute_shell_command`) or desktop-commander were added, Tony would get it. There is no deny list for shell or exec tools.
- **Allow-lists (tools / folders / sites, default-deny)** — partial — The tool allow-list is the per-server grant list (`McpServer.grants`, `os_core::default_mcp_grants`). In live os.json every one of the 19 servers has an explicit grant list. The Librarian has an exact tool list (`LIBRARIAN_TOOLS`). — Missing:
  - It is **not default-deny**. `default_mcp_grants` falls back to `_ => ["all"]`, and `grants()` treats `agents: None` or `[]` as "everyone", so any new or user-added server goes to every agent.
  - Folders are not per agent on the desktop path (see a). Per-agent folder lists exist only in the gateway runner.
  - There is **no per-agent site allow-list**: Coder and Prompter's `fetch.url` can reach any URL.
- **Confirmation cards (send / spend / trade / delete)** — done for the tools that exist — Cards for `gmail.create_draft` (drafts only, `mcp.rs:1645`), calendar add, and Instagram reply and publish. The destructive gate covers Spotify removals (`privacy.destructiveGate`). WhatsApp is forced read-only (`read_only: true`). Trading intents need approve / reject (`trading_api.py`). Finance writes sit behind PIN step-up. Gateway agents never run writes (`agent_runner.execute` raises `NeedsDesktop`). — Missing: no generic card for other mutating MCP tools while `permissions.mcp = allow` (ties to b).
- **Network fence** — done in the repo — `server.py:2128` binds loopback plus the NetBird IP, never 0.0.0.0. The engine is fixed to 127.0.0.1 (`engine/llama_engine.py:57`, `engine/serve.py:52`). — Not verified: services outside the repo (Docker n8n, Bionic, Kokoro, AnythingLLM, the STT `DEFAULT_HOST` value).
- **Kill switch and logs** — done (already built) — `privacy.killSwitch` blocks remote MCP and tool calls (`mcp.rs:358, 1390`; `agent_runner.decide`). The trading kill switch is `/api/trading/kill-switch` plus `trading/kill_switch.py`. Logging: `trace_tool` / `bridge.log`, `data/security/security_audit.jsonl`, and `data/engine/logs/agents.jsonl`.
- **Tony's own accounts (separate email, prepaid card with a cap)** — not started — nothing in the code. Needs Nic's decision, money and new accounts.

### Per-agent check (desktop Rust gate + live os.json grants)
- **Tony (`general`)** — Granted weather, time, kg, brave, gmail, spotify, maps, whatsapp (read-only), calendar, finance (`finance.ask` gives summaries only), system, vault (`vault.search` without finance; `vault.ids` gives category and expiry only), vision. No filesystem, git or fetch except as mode extras: `tonyModeTools` adds git and filesystem in "builder" mode and fetch in "executive" and "operations". Gaps: (b), plus filesystem in builder mode inherits (a), so Tony can also read cc.db raw.
- **Coder** — filesystem, git, fetch. No mutation; writes go only to `staging::write_artifact`. Vault and finance servers are refused. **Gap (a): it can read cc.db and Finance files through the workdir root.** No site allow-list.
- **Director** — shotcut and media-forge (may change data, only on these servers) plus filesystem read. Gateway roots are limited to `G:\ai-hub\media\projects`, but the desktop root is not (a).
- **Designer** — filesystem read only. Gateway roots are the widget folders (`agents_migrate.TOOL_POLICY`); the desktop roots are everything (a).
- **Booking** — frozen (`switchboard.frozenAgents`), `READ_ONLY`. If unfrozen it gets WhatsApp read and Gmail draft (`WHEN_UNFROZEN`). OK.
- **Librarian** — frozen, exact 11-tool allow-list, AnythingLLM read-only. `fs.read` has the same workdir exposure (a).
- **Prompter** — fetch, filesystem, kg, read-only role. Same (a), and no site allow-list.
- **Biz Ops** — instagram, `READ_ONLY` role (publishing goes through Nic's card).
- **Gateway agents (`engine/agent_runner.py`)** — best match for the rule. `decide()` refuses by default: unknown tools, servers not in the agent's `toolAccess`, and paths outside that agent's own folder list. The read / draft / write levels and the kill switch are honoured, finance is in `NEVER_OFFERED`, the vault is not in `CATALOG`, results are marked untrusted, and every call is logged to agents.jsonl. The whole runner is off by default (`route_agents=false`).

### Vault rule (Section 29) — partial
- **Secret never enters Tony** — done — Tony's only vault tools are `vault.ids` (category and expiry, `id_vault::vault_ids_expiries`) and `vault.search` (notes, never the ID vault or finance).
- **Secure view** — done — Window kept out of capture with `vault_ids_screen_guard` (`WDA_EXCLUDEFROMCAPTURE`) on the desktop and FLAG_SECURE in `VaultStorePlugin.kt` on the phone. Decrypted data is held in memory (`Zeroizing`) and locks after 120 s idle (`IDLE_SECS`). Opening requires PIN or Hello (`security::commands::vault_factor`); the phone uses fingerprint or phone PIN plus a signed request (`vault_phone.rs`, `features/id-vault/phone.ts`). Access is audited (`id_vault::audit`).
- **Tony requests, Nic approves, Tony learns only "approved and shown" / "denied"** — not started — there is no request tool and no approval-to-result flow. Tony cannot ask for vault access at all. Autofill is not started.

### Sensitive data rule (app-wide) — partial
- **Data kept from Tony at the source** — done — `finance.ask` returns summaries, never raw rows. `vault.ids` never returns numbers, labels or images. Vision never opens the ID vault.
- **Never spoken / sent to ElevenLabs** — not started — no filter before TTS. `elevenlabs.rs` `synthesize` / `tts_request` send the text as-is. `privacy.rs` `Redactor` only covers prompts going to cloud models, the droplet or the overseer, and it does not catch card, ID or PIN numbers. There is no "it's on your screen" reply and no safe-summary rule (e.g. "Visa ending in 42"). There is no "marked sensitive" flag for health or ring data or the ID section.

### Wallet (mobile UI pass) [NOT SENT YET] — mostly not started
- **Quick-access Wallet screen (nav shortcut or gesture)** — not started — the only wallet items are a `Wallet` icon in `features/myapps/store.ts` and an "Open Google Wallet" web link (`https://wallet.google.com`) in `sections/settings/IdVaultCard.tsx:106`. There is no Android wallet intent.
- **Tier 1 (one fingerprint) / Tier 2 (fingerprint plus PIN every time)** — not started — `id_vault.rs` `Entry` has no tier field. The phone key opens with fingerprint OR device PIN, and the authorisation lasts 120 s (`AUTH_BIOMETRIC_STRONG or AUTH_DEVICE_CREDENTIAL`, `AUTH_WINDOW_S=120`), so it is one factor, not both.
- **Swipeable card stack, full-screen with brightness up** — not started.
- **Screenshots blocked** — partial — FLAG_SECURE and screen guard already exist for any ID on screen (reusable).
- **Shown only, never spoken** — not started (same gap as the sensitive data rule).
- Needs the phone / APK to test, and Nic's decision on which cards belong to each tier.

### Floating Tony voice bubble (mobile UI pass) [NOT SENT YET] — partial
- **Floating orb plus live transcript line** — done — `features/voice/VoiceHUD.tsx` `FloatingOrb`: a portal, the orb with a one-line caption showing the partial or the reply, tap to talk, a chevron to expand. It is fixed bottom-centre.
- **Drag anywhere, snap to edges, pinch to shrink, swipe or X to close, position remembered** — not started — no drag, snap, pinch, dismiss or saved position in VoiceHUD or voice-store.
- **Float over other apps (overlay, chat-head style)** — not started — no `SYSTEM_ALERT_WINDOW` and no overlay service. `PipPlugin.kt` does picture-in-picture for the map only. Needs the phone / APK, Android's overlay permission, and Nic's OK.

### Flags
- **Nic's decision:**
  - Tony's own accounts (a prepaid card, money).
  - Whether to remove the gateway workdir from the desktop fs roots, or give each agent its own folders (fixes a).
  - Hard-deny shell and exec tools for Tony (b).
  - Make new servers default to no grants instead of "all".
  - Site allow-lists for fetch.
  - Wallet tier assignments.
- **Phone / APK:** Wallet, the voice bubble overlay, the phone vault's 2-factor Tier 2.
- **Cloud / ElevenLabs:** the never-speak filter belongs on the TTS path in `elevenlabs.rs`.
- **Not verified:** what actually leaks when `fs.read` hits cc.db. It's inferred from `mcp.rs::roots` / `confine`, not run.

## Efficiency pass (doc 853-880) [NOT SENT YET]: mostly not started. Some pieces exist from earlier sections (engine KV setting, keyword tool router, engine watchdog, model fit check).
Checked against worktree ui-mobile-pass @ c131050. Read only, nothing edited.

### Main list (each change behind its own switch)
- KV cache q8_0: **partial**. `engine/llama_engine.py` `EngineSettings.kv_type_k/kv_type_v` (default "f16"), passed as `-ctk/-ctv`. `validate()` requires flash-attn when V is not f16, and `engine/gguf_meta.py` `KV_BYTES` sizes q8_0. Missing: it was never switched to q8_0 and never benched for quality or speed. Needs the GPU (Tony unloads about 3 min per run, STATUS "Engine tuning").
- Slimmer prompt / tool routing: **partial, mostly done for tools**. `command center/src-tauri/src/commands/agents.rs` `router_offer` → `router_line_needs`/`router_keyword_ok` offers only the tools the keyword gate matches. `run_tool_router` skips greetings (test `a_whats_up_greeting_never_wakes_the_tool_router`). Missing: no trim of the system prompt itself. STATUS says it is held at a 3,500-char budget and new rules ride only on matching turns, but nothing has been cut. The gateway side (`gateway_tony.py` `needs_desktop_tools`) is a hand-off, not a per-turn tool subset.
- Lighter Whisper: **partial**. Voice already runs faster-whisper large-v3-turbo (STATUS latency tables). `services.rs` (~l.1071 test) shows the STT model can be switched in Settings, distil-large-v3 included. Missing: no recorded speed/VRAM comparison of distil or quantised turbo, and no keep/revert decision. Needs the GPU.
- Tiny router model: **not started**. No small classifier model anywhere; routing is regex/keyword plus an optional LLM routing call.
- Later, MTP / speculative decoding: **not started** (expected). No `--model-draft` or draft-model code. Blocked by Vision's `--mmproj`, as the doc says.
- Claude usage (2 chats, Medium effort): **N/A in code**. This is Nic's working habit, so it can't be checked.

### Cutting the fat
- Retire AnythingLLM; LM Studio out of startup; check n8n: **partial**. S26 export/import and the 14-function inventory are done (`engine/allm_import.py`, docs/section-26-allm-inventory.md). But `scripts/start-command-center.ps1` still starts AnythingLLM (:3001), Bionic/LM Studio (+verifier) and n8n (:5678). About 100 code files still mention AnythingLLM (`commands/allm.rs`, Calendar keychain import, settings pages). STATUS says the Bionic logon load is stopped only in `G:\ai-startup\start-ai-stack.ps1`, which is not in git. Uninstalling AnythingLLM and deleting its `ops` workspace wait on **Nic**. No n8n redundancy check exists.
- Startup audit, report first: **not started**. No report exists. Logon items live in `G:\ai-startup` outside the repo, plus a Task Scheduler entry. Report first and wait for **Nic's OK**.
- Run only changed tests during a pass: **not started**. No affected-tests script. `command center/package.json` has only `vitest run`, `playwright test` and `node --test scripts/`.
- Trim AGENTS.md / STATUS.md: **not started**. AGENTS.md is 29.6 KB and STATUS.md is 106.5 KB with about 10 HANDOFF/RESTART blocks still at the top. Neither has had a trim commit.
- Dead-code sweep: **not started**. No sweep commits. Legacy AnythingLLM/Bionic paths and old switches are still in place.
- One front door, no direct 8081: **partial**. The phone goes through the gateway. On desktop, `src/lib/platform.ts:342` and `src/features/engine/engine-api.ts` still fall back to the engine sidecar on 127.0.0.1:8081 through Rust. `src/stores/settings.ts:169` hardcodes `http://127.0.0.1:8080`, and other loopback ports are reached directly (Whisper :8179, Kokoro, n8n webhook). Needs the phone/APK to check after any change.

### Tighter architecture ideas
- One config file, no hardcoded paths/IPs: **not started**. Config is spread across `data/settings.json`, `providers.json`, `os.json`, `data/engine/engine.json` and `fastpath.json`. Drive paths are hardcoded, for example `engine/llama_engine.py` `TONY_GGUF` (`D:\LM Studio`), `os_core.rs` (~43 hits), `exe_resolve.rs` (~31), `services.rs`, `comfy.rs`, and `media_forge/config.py` (`C:\ai-hub\...`).
- One model manager: **partial**. `engine/models.py` does the VRAM/GGUF fit check and refuses loads that don't fit. The GPU token is `engine/baton.py` + `commands/arbiter.rs` (`GpuSlot`). Missing: Bionic/LM Studio, Ollama, ComfyUI and the Whisper sidecars load outside it, so a duplicate load (the Bionic lesson) is still possible.
- One tool registry: **not started**. The desktop MCP tool list (`commands/mcp.rs` `ToolInfo` + router gate in `agents.rs`) and the gateway's own handling in `gateway_tony.py` are separate. There is no shared tool/permission list for phone, widgets or the orchestrator.
- Event bus: **partial, UI only**. `commands/events.rs` is a typed `agent-event` stream for narration, the System Map and the phone HUD mirror. Arbiter and scheduler also emit events. Missing: modules don't post domain events (receipt scanned, email arrived, coin earned); they still call each other directly.
- Watchdog: **partial**. `engine/watchdog.py` covers the engine only, with a restart limit and baton-aware. `gateway_tony.py` `_watchdog_claim` covers stuck Tony turns. `start-command-center.ps1` health-checks services at start only. Missing: one service that checks gateway, engine, Whisper and TWS together, restarts what's stuck and shows one status. TWS restarts touch trading safety.
- Self-report (version, tests, pass/fail per module): **not started**. Only `memory_scrolls/__init__.py` has a `__version__`; there is no per-module report endpoint.

### Day mode / Night mode: FUTURE
Needs a second RTX 3060 plus an 850W PSU (hardware and money, Nic's call) and depends on the model manager above. Nothing built, as expected.

### Flags
- **GPU/hardware:** the KV q8_0 bench, the Whisper bench and the tiny router.
- **Nic's decision:** AnythingLLM uninstall, the startup-audit OK, and what to cut from startup.
- **Phone/APK:** the front-door change.
- **Trading safety:** a TWS watchdog restart.
- **Outside git:** the startup scripts in `G:\ai-startup`.

## Puzzle factory "Local build pipeline" (doc ~734) [NOT SENT YET] — not started as a pipeline; strong reusable precursors exist
- Coder (Aider or OpenCode + local coder model, model as a setting): not started. No Aider anywhere: no code, and `aider` is not on PATH. OpenCode CLI is installed (`C:\Users\nicho\AppData\Roaming\npm\opencode`). `command center/src-tauri/src/commands/clihub.rs` (`Cli { name: "opencode" … }`) only covers status and install. `dispatch.rs` routes "Agentic OS (opencode)" to server.py `/api/chat`, which is chat and not a headless job runner. No coder-model setting exists. Qwen3-Coder-30B-A3B is only proposed in `command center/docs/proposals/agent-isolation-proposal.md:167` (Q5 asks whether to download it, about 18.6 GB to D:). Local coder models already on disk: Qwen2.5-Coder-7B and 14B, deepseek-coder-6.7B (LM Studio, C: and D:). These are enough for the small-model Mortadella test. Missing: choosing between Aider and OpenCode (Nic's call after a test), a headless invocation wrapper, and a coder config file (model, endpoint, context, timeout).
- Spec format (small specs, one module each, fixed interfaces, own tests): not started. Nothing in code defines a module spec. The closest is the HTML-widget build path in `taskworker.rs` (`prompt_spec`, `contract_criteria`, `build_criteria`). It is a different domain (single-page widgets, model-judged criteria) and not a code-module spec.
- Job queue: partial (precursor). `devqueue.rs` is a Rust-owned SQLite dev task queue (`devqueue.db`, `DevTask`, a context snapshot for each row). `buildhub.rs` and `taskworker.rs` (TaskEnvelope worker, `create_task`, `retry_task`, `cancel_task`, `worker_loop`) are the widget build queue. Missing: a puzzle-job type with spec, locked-file list, attempt cap and coder choice.
- Fences, worktree runner: partial and reusable. `claude_fix.rs` already runs one queued fix in its own git worktree (`ensure_worktree`, `worktree_path` → `<app local data>/claude-worktrees/fix-<short>`, branch `fix/<short>`). It has fixed argv, a tool allowlist and denylist, scrubbed env, a 20 min timeout (cap 45), one run at a time, and a `.agenticos/runs/<id>.jsonl` log. It is hard-wired to the Claude Code CLI (`claude_program`, `build_argv`). Missing: a runner for the local coder, and locked-file enforcement (no "locked modules" concept exists anywhere). Missing too: contract tests that re-check that the pieces still fit together.
- Referee, test gate: partial and reusable. `claude_fix.rs` `verify_plan`/`verify_outcome` runs typecheck, vitest, `cargo test --lib` and `tests/run_all.py` when Python changed. "Rust decides Done": a failure puts the job back to Queued with a note. Missing: per-spec test commands, automatic retry with the error fed back, and a capped number of tries before it is flagged for review. The cap and flag exist only for widget builds: `buildhub.rs` `AUTO_REPAIR_AFTER = 2` → `to_repair` (Repair Queue).
- Scheduler (share the GPU with Tony, idle/overnight, pause when Nic talks): partial (infrastructure exists). `arbiter.rs` has the GPU token; Tony is foreground and preempts background work, and Away Mode is in place. Supporting pieces are `lease.rs` (loopback GPU lease), `downtime.rs` (idle-gated scripts) and `modes.rs` `DispatchKind::BuildPipeline`/`check_dispatch` (frozen-agent gate). Missing: a puzzle-job node on the arbiter, and a guarantee that the coder model unloads when it pauses. That guarantee is required by the user's "don't leave anything running on the GPU".
- Review and merge (morning report per job, nothing to main): partial. `claude_fix.rs` never commits or pushes, and Nic reviews the branch. Missing: a morning report (what changed, tests, diff) for each job.
- Logs and learning (split oversized specs): partial. Per-run jsonl progress exists in claude_fix. Missing: a log of attempts and errors, and the learning that splits specs that are too big.
- First test (one small real item, compared with Claude): not started.
- Blueprint system: process only, no code needed. Two-machine layout and builder rig: hardware, not bought yet (money, Nic's decision).
- Flags: picking Aider or OpenCode is Nic's call. Downloading Qwen3-Coder-30B needs Nic's OK (proposal Q5). Testing must use a small model already on disk and unload it afterwards. Buying the builder rig is a money decision.

## Dev drive cleanup audit (doc ~798) [NOT SENT YET] — not started
- G: usage (about 175 of 299 GB): not started. No code reads G: usage. `sysinfo` disk APIs are not used anywhere in src-tauri. `shutil.disk_usage` only appears in `engine/download.py:82` and `memory_scrolls/config.py:72` as free-space guards.
- List worktrees and remove merged ones, never dirty ones: not started. Nothing runs `git worktree list` or `git worktree remove`. `claude_fix.rs:209` only runs `worktree prune`, for its own fix worktrees. `git worktree list` currently shows about 30 entries.
- Clear scratch, temp, test output, Tauri target, dist, node_modules and pycache in old worktrees: not started. `garbage.rs` is hard-allowlisted to `<config>/packets`, `security/dumps` and `memory-tiers` only, so it does not cover the repo or worktrees. `scripts/nightly-backup.ps1` only mirrors the worktree.
- Report sizes first and wait for Nic's OK; models stay on D:: not started. This step must be a size report followed by an approval card, because deletes need Nic's yes.
- Monthly app reminder showing G: usage with the same cleanup: not started. No monthly disk reminder exists. `hygiene.rs` has a monthly cadence, but only for memory.
- Flags: every delete needs Nic's OK. Do this only after current work is merged, as the doc's tag says.
