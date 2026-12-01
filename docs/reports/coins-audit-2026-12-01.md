# Coins audit (fix pass 12-01, item 5 part 1)

Report only. Nothing was changed except this file and STATUS.md. Branch `fix/coins-audit` off `78e4ac9`.
Paths are relative to the repo root; `cc/` means `command center/`.

## Short answer

Section 28 is built as a **client-side reward loop driven by a regex on Nic's own chat lines**. There is
a ledger, earn rules, streaks, power-ups, a fund and mascot level-ups. There is **no** automatic payout
from real records, **no** Tony tool, **no** confirm card for awards, **no** gym hook and **no** nightly
wrap-up. Tony does not know coins exist: awards happen beside his turn, never through it.

Live check (read-only GET, 12-01 12:36): `GET /api/cc/kv/gabagool-coins` on the live gateway returns
`value: null`. No coin has ever been written to the shared store, so the live balance is 0 and the
coins are not yet "discovered" on any device that reached the gateway.

## 1. What exists today

### Ledger / store and where it persists
- Pure logic: `cc/src/features/coins/coins.ts` (`CoinsState`, `normalize`, `detectCompletion`,
  `award`, `fundBalance`, `unlocked`, `spend`).
- Runtime store: `cc/src/features/coins/coins-store.ts` (zustand `useCoins`).
  - Shared copy: the gateway key-value store, key `gabagool-coins`, via `cc.kvGet` / `cc.kvSet`
    (`cc/src/lib/cc-api.ts:70-71` → `GET/PUT /api/cc/kv/{key}`, `command_center_api.py` `get_kv` /
    `put_kv` ~line 1506, table `kv` in `data/command-center/cc.db`). Phone and desktop share it.
  - Local copy: `localStorage["cc.gabagool-coins"]` per device (offline read; `coins-visible.ts`
    reads only this to decide if the widget shows in the drawer).
  - Write model: `update()` re-reads the kv, applies the change, writes the whole object back.
    Last writer wins; no server-side validation of the coin object (any client can PUT any balance);
    no idempotency key per award.
- Log: `log[]` of `{at, kind, coins, label}`, capped at 100 entries (`LOG_MAX`). Old entries fall off,
  so it is not a full ledger/audit trail.
- Mascot levels (28.5): `cc/src/features/coins/levels.ts` (Fresh slice 0, Marbled 25, Seasoned 75,
  Cured 200, Il Capo 500 lifetime coins), drawn in `cc/src/features/characters/drawings.tsx`.
  (CURATOR_REPORT.md still says "no level-ups"; that line is out of date.)
- UI: `cc/src/widgets/gabagool-coins/CoinsWidget.tsx` (+ `index.ts`, hidden from the drawer until
  found), Finance teaser line `cc/src/sections/FinanceSection.tsx` `CoinsLine` (~line 141),
  Settings → Business → Coins `cc/src/sections/settings/CoinsSettings.tsx`.
- Tests: `cc/src/features/coins/coins.test.ts` (24), `levels.test.ts` (7): 31 pass on this branch.

### Earn rules (action → coins), all editable in Settings → Business → Coins (0-100 each)
| Kind | Label | Default |
|---|---|---|
| task | Finished a task | 1 |
| workout | Workout | 3 |
| audition | Audition / self-tape | 5 |
| job | Job or gig done | 5 |
| invoice | Invoice sent | 3 |
| lines | Lines learned | 3 |
| goodday | A good day | 2 |

Bonuses (fixed in code, `coins.ts`): daily power-ups at the 3rd / 5th / 10th thing of a day
(+2 / +3 / +5, `DAILY_POWERUPS`); streak bonus on the first award of a day when the streak is
3 / 7 / 14 / 30 days (+5 / +10 / +20 / +50, `STREAK_BONUS`). A missed day restarts the streak at 1,
nothing is taken away. Off or paused: nothing earns. There is no "estimate sent", "receipt logged"
or "gym visit" kind (gym falls under `workout`).

Fund: `fundPct` (default 10 %) of every `income` row, minus `spent`; each coin unlocks `perCoin`
dollars (default $1). "Treat yourself" in the widget asks to confirm, then `treatYourself()` writes a
`receipts` row (category "Just for me", area personal, `verified: true`) and spends the coins.

### How coins are earned today (the only path)
- `cc/src/features/voice/voice-controller.ts` ~line 937, inside `handleTurn`: every line Nic types
  or says to Tony calls `coins-store.noteLine(t)` on the side ("never changes what happens to the
  line").
- `noteLine` → `isSecretPhrase` (finds the Easter egg) or `detectCompletion(line)`: a regex that
  needs a "done" verb (finished, done, completed, wrapped, nailed, crushed, sent, booked, learned,
  memorised, did, got through, had...) and no question / negation / plan words, then picks a kind by
  keywords. Then `award()` and a toast + mascot pop-in (`characterEvent`).
- Gabagool mode also "discovers" the coins (`cc/src/features/os/os-intents.ts:145`), no award.
- Weak spots found while reading:
  - "I hit the gym", "I went to the gym", "worked out" earn **nothing** ("hit" / "went" / "worked"
    are not in the done-verb list). "I did my workout" / "just finished the gym" do.
  - "I sent the estimate" earns a generic `task` (1 coin), not an estimate award.
  - Loose matches pay: "I had my coffee" → `task`; any "the X" / "my X" after a done verb counts.
  - Repeats pay every time: saying "I finished the self-tape" twice pays twice. No per-day cap per
    kind, no dedupe.
  - Everything is self-reported text; nothing is checked against a record.

### Automatic payouts (tasks done, receipts logged, estimates sent, streaks)
**None wired.** The only importers of `coins-store` are voice-controller, os-intents, FinanceSection,
CoinsSettings, CoinsWidget and the character layer. Nothing in the gateway or Rust touches coins.
- Tasks done: to-dos live in the `ideas` collection (`tags: ["todo"]`, `tasks[].done`,
  `cc/src/features/reminders/intents.ts`, `todo.ts`); ticking one off pays nothing. (The old
  `/api/kanban/tasks/{id}/complete` in `server.py` pays nothing either.)
- Receipts logged: `receipts` rows are created by Point-and-Ask (`cc/src/widgets/point-and-ask/
  PointAndAsk.tsx:237`), the Finance UI, and the generic `POST /api/cc/c/receipts`
  (`command_center_api.py` `create_item` ~line 1355, step-up gated in `security_api.py:66`); none pay.
- Estimates sent: contracting `projects` rows move to `status: "bid-sent"`
  (`cc/src/widgets/contracting/Contracting.tsx`, the "advance status" button); pays nothing.
  Invoices (`invoices.status` draft → "sent", `sentAt`, `cc/src/features/finance/types.ts:37`) pay
  nothing either; the `invoice` kind only fires from chat text.
- Streaks: computed, but only inside `award()`, so a streak only moves on a chat-detected award.
  There is no daily roll-over job and no streak from real activity.

### Tony and coins
- **No coin tool.** Tony's tools are MCP/builtin tools listed in `cc/src-tauri/src/commands/mcp.rs`
  (`tool_set`, ~line 927; builtin `tony.set_mode` at ~line 1035 is the only "tony.*" tool).
  Nothing named coin / award exists in Rust or Python.
- Tony's system message, persona and TURN CONTEXT never mention coins (grep of `src-tauri/src` and
  `cc/src/features/voice/persona.ts`: no hits). He does not know the balance or that an award just
  happened.
- How Tony "awards" today: **he doesn't.** The client awards from Nic's own line, before and
  independent of Tony's reply. If Tony says "I'll give you some coins" it is plain text with
  nothing behind it.
- The honesty guard (`cc/src-tauri/src/commands/honesty.rs`, `claims()`, domains Mail / Calendar /
  Booking / Money / Contact) has **no coins domain**, so a reply claiming an award is not caught.
- Architectural constraint the builder must respect: tools that change state are never offered to
  Tony's LLM router (`mcp.rs` `is_mutating_tool` ~line 417, `offered_to_router` ~line 540). A name
  like `award_coins` would not match the verb list by itself (it starts with "award"), but the
  intent of that rule (writes go through a card) applies. `tony.set_mode` is the precedent for a
  builtin, local, allowlisted Tony tool (`offered_to_router` special-cases it; executed in
  `mcp.rs` ~line 1575 without an MCP card).

### Confirm cards
- Coins use a confirm only for **spending** ("Treat yourself" in `CoinsWidget.tsx`). Awards never
  ask. Nothing uses the voice confirmation card (`PendingConfirmation` in
  `cc/src/features/voice/voice-store.ts:111`, answered in voice-controller) for coins.

### Gym tracking
- **Nothing gym-specific exists.** No LA Fitness code anywhere.
- Building blocks from 27.5: `cc/src/features/maps/geofence.ts` (pure: `step`, `fencesFrom`,
  `ENTER_M` 150 m / `EXIT_M` 300 m hysteresis, `MAX_ACCURACY_M` 120, `MIN_VISIT_MS` 5 min, events
  `arrive` / `leave` with `stayedMs`), and `cc/src/features/maps/location-reminders.ts`
  (`useLocationReminders`, opt-in, off by default). Fences come **only** from calendar trips
  (`fencesFrom(trips)`), not from saved places. Saved places exist (`cc/src/features/maps/
  home-places.ts`, kinds job site / studio / venue / audition / other; no "gym"), but they are not
  turned into fences.
- Location is read with the webview's `navigator.geolocation.watchPosition`, so it only runs while
  the app is open; there is no background location. `AndroidManifest.xml` has only
  `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION`: no `ACCESS_BACKGROUND_LOCATION`, no
  `GeofencingClient`, no foreground service.
- Notification backup: no `NotificationListenerService` / `BIND_NOTIFICATION_LISTENER_SERVICE`
  in `cc/src-tauri/gen/android` or Rust.

### Nightly wrap-up
- **None.** No coins wrap-up job in the Rust scheduler, `scheduler/jobs/`, or the webview. The only
  "wrap-up" in the code is the Brainstorm wrap-up (`features/brainstorm/*`,
  `commands/brainstorm_memory.rs`), unrelated.

### Phone vs desktop
- Same TS code on both (the APK bundles the same webview). Awards fire on whichever device runs
  `handleTurn` for the line; the balance is shared through the gateway kv; each device also keeps
  its own localStorage copy. If the gateway is unreachable, an award lands only in that device's
  local copy and the next successful `update()` from the other device can overwrite it (last writer
  wins). Not verified: whether a phone line handed to the desktop Tony runs `noteLine` on both
  devices (possible double award).
- Gym / geofence / notification work is phone-only (APK).

## 2. Gaps vs Nic's list

### (a) Automatic payouts for tasks done, receipts logged, estimates sent, streaks
Missing entirely. Needed:
- New earn kinds: `receipt` (receipt logged), `estimate` (estimate / bid sent), `gym` (visit), and
  a real `task` source (to-do ticked done), with default amounts Nic approves.
- A single server-side choke point. Best fit: the gateway's generic writes in
  `command_center_api.py` (`create_item` / `update_item`): `receipts` create (skip
  `category == "Just for me"`, which is the coins' own spend), `projects` status → `bid-sent`,
  `invoices` status → `sent`, `ideas` task `done` false → true. Phone and desktop both go through it.
- Idempotency: one award per source record + action (e.g. key `receipt:<id>`), so edits, re-syncs
  and undo/redo never pay twice; un-ticking does not claw back (Section 28 rule: nothing takes coins
  away).
- Daily caps per kind (e.g. receipts) so bulk imports (statement CSV, a batch scan) don't flood.
- Streak roll-over should count any real award, not only chat ones.
- This implies moving `award()` (or a port of it) to the gateway and making the kv object
  server-owned (reject client PUTs that raise `balance` / `lifetime`), otherwise the race and the
  "any client can write any balance" issue stay.

### (b) A real `award_coins` tool, fixed actions and amounts; no claim without the call; confirm card for unverifiable claims
Missing entirely. Needed:
- A builtin tool, e.g. `tony.award_coins {action, note?}`, where `action` is from a FIXED list and
  the amount comes from the rules table, never from the model. Precedent: `tony.set_mode`
  (`mcp.rs` ~1035 listing, ~1575 execution, `offered_to_router` special case).
- Execution goes to the same server-side award path as (a), with a dedupe key per day + action.
- Verifiable actions (a receipt / estimate / task that exists in a collection) can pay directly
  after a record check; unverifiable ones ("I hit the gym", "good day", "learned my lines") raise a
  confirm card (the voice `PendingConfirmation` flow or the bridge card) and pay only on Nic's yes.
- A honesty-guard domain for coins in `honesty.rs` (`claims()`): a reply that says it awarded or
  added coins with no `award_coins` call this turn is blocked or rewritten.
- Decide what happens to the current regex path: either keep it as a suggestion that raises the
  same card, or remove it so the tool is the only way coins are earned. Keeping both double-pays.
- Tony needs the action list in his prompt. Tony's system message must stay byte-stable: the tool's
  fixed description goes in the TOOLS line (already per-turn) and any live balance / "awarded today"
  goes in the TURN CONTEXT block, never the system message.

### (c) Gym: geofence 20+ min once a day; backup from the LA Fitness check-in notification
Missing entirely. Needed:
- A "gym" place setting (one or more of Nic's LA Fitness locations; could reuse saved places with a
  new `gym` kind), turned into fences alongside the trip fences.
- A dwell rule: inside for >= N minutes (default 20, editable) → one `gym` award per local day,
  plus a log row of visit / start time / duration only (location stays on the phone).
- Real background geofencing on Android: `ACCESS_BACKGROUND_LOCATION`, the Play Services
  `GeofencingClient` (or a foreground service), and a Tauri plugin bridge. The current
  webview-only watch cannot do "20 minutes at the gym" with the app closed.
- Backup: an Android `NotificationListenerService` filtered to the LA Fitness app's package (exact
  package name to confirm on the S22), matching its check-in notification text, awarding the same
  once-a-day `gym` (dedupe with the geofence).
- All of this needs an APK build and on-phone testing.

### (d) Optional nightly wrap-up
Missing entirely. Needed:
- A setting (off by default; time, e.g. 21:30) and a scheduler entry that starts a short Tony
  check-in on the phone/desktop: list what was already paid today, ask what else Nic did.
- Each answer goes through `award_coins` (so the fixed list, dedupe and confirm card apply); things
  already paid today are skipped.
- Must respect DND / quiet times / calls (the character layer's `setQuiet` hooks exist but the app
  has no call/DND state yet).

## 3. What needs Nic
- Amounts for the new kinds (receipt, estimate, gym, task-from-list) and any daily caps.
- Whether the chat regex stays (as a card) or goes once the tool exists.
- Which claims count as "unverifiable" (always a card) vs verifiable (pay on record).
- His LA Fitness location(s), the minimum minutes (20 default), and consent to background location
  and notification access on the S22.
- Nightly wrap-up on/off and time.
- An APK build and phone test for (c); a desktop app rebuild and gateway restart for anything else
  (not done by this pass).

## 4. Not verified
- Live desktop / phone localStorage contents (only the gateway kv was read; it is empty).
- Whether the running desktop app and the S22 APK include Section 28 (STATUS says it was merged
  11-28 and Phase 1 is live, but nobody has earned a coin yet).
- Possible double award when a phone line is handed to the desktop Tony.
