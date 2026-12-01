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
