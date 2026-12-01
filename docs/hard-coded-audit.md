# Hard-coded audit (the "everything is customizable" rule)

Written 2026-11-30 from reading the code on `section-pass` (df06d3d plus the integrations pass).
The rule (AGENTS.md, "App-Wide Rule: Everything Is Customizable"): every page ships finished, but
layout, content, labels, look and behaviour can be changed by Nic, on the shared layout system,
with defaults and Reset. Safety controls (the trading kill switch, Tony's stop, send / action
confirmation cards) stay locked on purpose and are **not** listed as gaps.

How to read it: each section lists what is already customizable (so nobody rebuilds it), then
what is still hard-coded, by kind: **Labels / content**, **Layout**, **Look**, **Behaviour**.
Paths are under `command center/src/` unless they start with a repo-root file. Priority: **P1**
= Nic sees it every day, **P2** = visible but rare, **P3** = internal or developer-facing.

## Shared / app-wide

Already customizable: panel layout on every section except Brainstorm and Director (the shared
`core/widgets/LayoutSurface` with Edit layout, hide / add back, Reset); widget frame, font, scale,
colour, align, opacity, tap animation per widget (`core/widgets/look.ts`); theme tokens in
Settings → Appearance (`features/appearance/theme.ts`, `AppearanceStudio.tsx`); section order and
show / hide (`stores/nav-prefs.ts`, `NavigationSettings.tsx`); callsign and subtitle
(`settings.identity`); mantra lines.

Still hard-coded:
- **Labels (P1)**: section names and icons (`stores/nav.ts` `SECTIONS`). Order and visibility
  can change, names can't be renamed.
- **Behaviour (P2)**: keyboard shortcuts are fixed in code: Ctrl K opens Command
  (`shell/TopBar.tsx`), Ctrl Alt ←/→ switches pages (`shell/PageSwitcher.tsx`). No shortcut
  settings.
- **Look (P2)**: about 110 literal hex colours in 22 `.tsx` files bypass the theme tokens. Most are
  canvases and 3D (`features/sysmap/OrbitalEcosystem.tsx` 16, `SchematicFlowchart.tsx` 16,
  `features/characters/drawings.tsx` 19, `sysmap/space/fleet/Fleet3D.tsx` 9,
  `features/trading/CompanionChart.tsx` 8, `features/memmap/HoloViewport.tsx` 7,
  `features/weather/WeatherCanvas.tsx` 6, `widgets/map/MapCanvas.tsx` 3). Charts and the System
  Map don't follow an accent change.
- **Look (P3)**: `core/RootErrorBoundary.tsx` (6 hex) is fine to keep fixed: it must render even
  when the theme is broken.
- **Behaviour (P2)**: background timings are constants: calendar sync 10 min
  (`features/reminders/scheduler.ts`), trips refresh 10 min (`features/maps/location-reminders.ts`),
  ID and Instagram expiry checks every 6 h, the phone hand-off poll 20 s
  (`features/maps/show-route.ts`). Reasonable defaults; none are in Settings.
- **Content (P2)**: notification categories and their Android channel names
  (`features/notify/smart.ts` `CATEGORIES`) are fixed; each can be turned off, not renamed or
  added to. The Instagram token reminder borrows "ID expiry reminders" (`documents`).

## Command (home)

Already customizable: the whole grid (`CommandSection.tsx`, `core/widgets/WidgetGrid.tsx`),
custom widgets, the widget library, page presets and wallpapers per page.

Still hard-coded:
- **Content (P2)**: the "quick custom widget" starter list (`CommandSection.tsx` `TEMPLATES`:
  Unpaid invoices, Uncashed cheques, HST paid, Brainstorm notes, Bookings). Can't be edited or
  extended; a user-made custom widget can't be saved as a new template.
- **Look (P3)**: `WidgetGrid.tsx` keeps one literal colour for the edit outline.

## Agents

Already customizable: panels (`sections/agents/panels.tsx` on `LayoutSurface`), agent voices
(providers.json roster), modes and switchboard.

Still hard-coded:
- **Labels (P2)**: role order and display names in Settings (`sections/settings/OsSettings.tsx`
  `ROLE_ORDER`, `ROLE_LABEL_OVERRIDES`; `VoiceSettings.tsx` `ROSTER_ORDER`), and the role id list
  in `features/ops/logic.ts` `ROLE_IDS`. Agents can't be renamed from the UI (Tony's own name can:
  `settings.osName`).

## Play Place

Already customizable: panels (`sections/playplace/panels.tsx`), build briefs, frame per tile.

Still hard-coded:
- **Labels (P3)**: stage owner names (`PlayPlaceSection.tsx` `OWNER_LABEL`: Tony, Prompter,
  Librarian, Designer, Coder, Staging, Checks).
- **Behaviour (P2)**: the frameless choice for object widgets is a word list in Rust
  (`src-tauri/src/commands/taskworker.rs` `OBJECT_WORDS`, `PANEL_WORDS`). The tile's Frame menu
  can change it afterwards; the list itself isn't editable.
- **Behaviour (P3)**: the style kit prompt text and defaults (`taskworker.rs` `STYLE_KIT`) mirror
  the theme defaults by hand; they must be kept in step with `features/appearance/theme.ts`.

## Director Suite

Already customizable: projects, briefs, shot lists, render policy (idle / overnight / manual).

Still hard-coded:
- **Layout (P1)**: `DirectorSuiteSection.tsx` lays its cards out in fixed JSX; it is not on the
  shared `LayoutSurface`, so its panels can't be moved, hidden, resized or reset. Biggest layout
  gap left.
- **Content (P2)**: project statuses (`features/director/ProjectsBoard.tsx` `STATUSES`,
  `manifest.ts` `PROJECT_STATUSES`), platforms, aspects, framings, transitions, caption styles,
  colour presets, quick starts and launcher presets (`features/director/manifest.ts`,
  `presets.ts`), brief fields (`BriefCard.tsx` `FIELDS`), ingest roles. These match the render
  pipeline, so editing them needs care; caption styles and colour presets are the safe first ones
  to open up.

## Comms

Already customizable: panels (`sections/comms/panels.tsx`), which Gmail inbox Tony reads
(`comms-settings.ts` `GMAIL_SCOPES`), phone notification categories on / off.

Still hard-coded:
- **Content (P3)**: the dial pad keys (`CommsSection.tsx` `KEYS`): fine as they are.
- **Behaviour (safety, keep)**: `features/comms/send-contract.ts` `UNTRUSTABLE_CHANNELS`
  (Instagram, Messenger, RCS never auto-send). Part of the send confirmation; stays locked.

## Brainstorm

Already customizable: listen profile, auto-organise cadence (`settings.brainstorm`).

Still hard-coded:
- **Layout (P1)**: `BrainstormSection.tsx` uses a fixed three-column grid, not `LayoutSurface`.
  Panels can't be moved, hidden or reset.
- **Content (P1)**: wrap-up kinds, destinations and memory categories are code on both sides
  (`features/brainstorm/destinations.ts` `DESTINATIONS`, `MEMORY_CATEGORIES`;
  `command_center_api.py` `WRAPUP_KINDS`, `WRAPUP_DESTINATIONS`, `WRAPUP_MEMORY_CATEGORIES`). The
  rule asks for templates, stages and wrap-up formats Nic can edit or swap; none exist yet.
- **Behaviour (P2)**: the spoken wrap-up and end-talk phrases (`features/brainstorm/talk-intent.ts`
  `WRAP_PHRASES`, `END_TALK_PHRASES`) are fixed lists.
- **Labels (P3)**: listen profile names (`LISTEN_PROFILE_OPTIONS`).

## Finance

Already customizable: panels (`sections/finance/panels.tsx`), business profiles (name, address,
HST number and rate, invoice style) in Settings → Business, a free-text "other" category on every
row (`SelectOther`).

Still hard-coded:
- **Content (P1)**: the expense category list (`features/finance/types.ts` `CATEGORIES`, 22
  entries) and payment methods (`PAY_METHODS`). "Other" works per row, but the list itself can't
  be edited, renamed or reordered.
- **Content (P2)**: the field sets of cheques, income, pending, commissions, mileage and receipts
  (`sections/finance/LedgerPanels.tsx`, `MoneyPanels.tsx`, `ReceiptsTable.tsx` `*_FIELDS`). No
  custom fields.
- **Look (P2)**: ledger chart colours are literal hex (`LedgerPanels.tsx` `COLORS`), and
  `FinanceSection.tsx` keeps one more; they don't follow the theme.
- **Content (P3)**: tax rate presets (`BusinessProfilesSettings.tsx` `RATE_PRESETS` 15 / 20 / 0).

## Operations

Already customizable: panels (`sections/operations/panels.tsx`), business registry.

Still hard-coded:
- **Labels (P2)**: tab help text (`OperationsSection.tsx` `TAB_HELP`) and review reason labels
  (`features/ops/logic.ts` `REASON_LABEL`).

## Trading

Already customizable: panels (`sections/trading/panels.tsx`), symbol, interval, range, overlays
and watchlist (`settings.trading`).

Still hard-coded:
- **Content (P2)**: chart interval and range choices (`TradingSection.tsx` `INTERVALS`, `RANGES`);
  a second copy of the default watchlist lives there (`DEFAULT_WATCHLIST`) beside the one in
  `stores/settings.ts`. They should share one default.
- **Look (P2)**: the companion chart's colours (`features/trading/CompanionChart.tsx` `COL`, 8
  hex). Status tones elsewhere use theme classes.
- **Behaviour (P3)**: engine auto-run intervals (`EnginesPanel.tsx` `AUTO` 0 / 5 / 15 / 30 / 60 min)
  and the health stage order.
- **Safety (keep)**: the kill switch stages (`kill-switch-core.ts` `KILL_STAGES`) and execution
  modes are safety controls and stay locked.

## Language Hub

Already customizable: panels (`sections/language/panels.tsx`), source / target language,
auto-save, auto-speak, curveballs, daily snooze (per-device prefs).

Still hard-coded:
- **Content (P2)**: the language list (`features/language/languages.ts` `LANGUAGES`), phrase
  categories, mastery and level names (`contract.ts`), lesson kinds (`prompts.ts`). A language
  can't be added without a code change.

## Vault

Already customizable: panels (`sections/vault/panels.tsx`), search filters per run.

Still hard-coded:
- **Labels (P2)**: the filter chips and their names (`VaultSection.tsx` `FILTERS`) and where each
  result opens (`OPEN`).
- **Content (P2)**: ID vault categories (`features/id-vault/api.ts` `ID_CATEGORIES`, 12 entries).
  The doc asks for custom categories; check that the entry form takes free text before opening
  this list up.

## Wallpapers

Already customizable: panels, wallpapers per page, rotation interval, shuffle, weather sync,
effects on / off and intensity.

Still hard-coded:
- **Content (P3)**: the atmosphere tags (`WallpapersSection.tsx` `ATMOS`) and manager tab names
  (`TABS`). They match the weather engine's states, so they are best left fixed.

## System Map

Already customizable: panels (`sections/memorymap/panels.tsx`), Streamlined vs X-Ray mode,
flowchart strip open / closed.

Still hard-coded:
- **Look (P2)**: the 3D and canvas views draw with literal colours (see Shared) and
  `MemoryMapSection.tsx` `CARBON` background. They don't follow an accent change.

## Settings

Already customizable: panels (`sections/settings/panels.tsx`); every setting has its own control.

Still hard-coded:
- **Labels (P3)**: tab names and order (`SettingsSection.tsx` `TABS`, `settings-tab-store.ts`
  `TAB_IDS`).
- **Content (P2)**: the Claude and Gemini model pick lists (`HubSettings.tsx` `CLAUDE_MODELS`,
  `GEMINI_MODELS`) need a code change for each new model; the model library's group order
  (`GROUP_ORDER`) and the "Rescan D:\" button label (the scan covers C:, D: and G:).
- **Content (P3)**: STT engine and language lists (`VoiceSettings.tsx` `STT_ENGINES`, `LANGS`).
- **Look (P3)**: the waveform colour presets are literal in `SettingsSection.tsx` (the reset
  button repeats `stores/settings.ts`'s default instead of reading it).

## Integrations (this pass)

Built in this pass, customizable from Settings: the Instagram reminder lead time
(`settings.integrations.instagramRemindDays`), the hidden Apps Script calendar card
(`settings.integrations.showAppsScriptCalendar`, Advanced), the Maps home and saved places
(`maps_places_set`, `data/command-center/maps-places.json`).

Still hard-coded:
- **Content (P2)**: the n8n Google webhook names (`IntegrationSettings.tsx` `GOOGLE_PRESETS`,
  `features/integrations/calendar-route.ts` `CALENDAR_HOOKS`); they match the n8n workflow names
  and Rust's allow-list, so renaming needs both sides.
- **Content (P3)**: saved-place kinds are suggestions only (`features/maps/home-places.ts`
  `PLACE_KINDS`); any text is accepted.

## Suggested order to fix

1. Brainstorm onto `LayoutSurface`, then editable wrap-up templates (both P1, and the rule names
   Brainstorm explicitly).
2. Director Suite onto `LayoutSurface` (P1 layout gap).
3. Finance expense categories and payment methods as an editable list with Reset (P1).
4. Chart and canvas colours read the theme tokens (Finance, Trading, System Map).
5. Section renaming in Navigation, and a shortcuts list in Settings.
6. The rest (P3) as each section is touched.
