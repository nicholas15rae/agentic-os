# Mobile UI, interaction and sync pass (12-01)

Nic's spec for the Android app (S22, 360 px CSS width), plus the phone kill switch.
Decisions made by the orchestrating session are under **Decisions**; they win where the spec is open.

## Decisions

- **MIC pill (item 1).** Phase 1 made the top-left pill Tony's tap-to-talk / stop and long-press → voice settings.
  New behaviour: while the mic is **locked off**, a single tap unlocks it (through the existing mic-gate
  unlock path; if that path asks for a confirmation or step-up, keep it). A **double-tap** locks it again from
  any state. While Tony is busy (listening / thinking / speaking / confirming), a single tap is still the stop,
  at once, never delayed by double-tap detection. Long-press still opens Settings → Voice & Triggers.
  Clearing the "Mic is locked off" toast state comes with the unlock.
- **Closed orb (Nic's addition to item 1, 12-01).** If the floating Tony orb (bubble) has been closed, a tap
  on the MIC pill brings it back, snapped to the edge it was last on, and arms the mic. A double-tap mutes.
  Only a direct, trusted user tap on the pill can do this: never Tony (an intent or tool), a widget, a
  keyboard shortcut from another surface, or any programmatic call. Make the restore-and-arm function
  require the pill's own gesture (e.g. not exported for other callers, or taking a token only the pill holds),
  and pin that with a test.
- **Kill switch on the phone (extra item 0).** It must show on the phone at every width (today it is inside
  `hidden md:flex` in `shell/TopBar.tsx`), and it must never be hideable (layout lock). On the phone it acts on
  the **PC**: engaging (same 3-press ARM → CONFIRM → EXECUTE) goes through the gateway with the phone's token
  and engages the desktop's lockdown, audited like the desktop's own (`security_lockdown_engage`). The phone
  shows the PC's real state. Turning it **off** from the phone is refused with a clear "turn it off on the PC"
  message (the desktop needs the PIN). It must fail safe: if the PC can't be reached, say so; never show a
  phone-only "Lockdown".
- Nothing here changes Tony's stop, confirmation cards or the trading kill switch semantics.
- Mobile layouts stay separate from the desktop's (the "Keep this phone's layout" / "Follow the desktop" choice
  must keep working). Business data (item 4) is data, not layout: it syncs from the desktop.

## Spec (verbatim from Nic)

Execute a targeted UI, interaction, and data-sync polish pass on the mobile app. Maintain the existing dark glass aesthetic and car wallpaper visibility—use **Finance** and **Play Place** as the visual contrast benchmarks (cards should frame content cleanly while letting the wallpaper peek around them). Do not regress the **"Keep this phone's layout" / "Follow the desktop"** layout decoupling prompt.

### 1. Global Header: Interactive Top-Left `MIC` Toggle
* **Current bug:** Tapping the top-left `MIC` status pill does nothing; attempting to use voice on the Agents screen or Language Hub triggers repeated `"Mic is locked off — Unlock it with the Mic switch to talk to Tony"` toasts.
* **Fix:** Make the top-left `MIC` pill a live global toggle accessible from every view (even when drawers/panels are closed). Support direct tap or double-tap on the `MIC` pill to immediately unlock/arm or mute the mic globally and clear any locked-mic warning state.

### 2. Native OS-Style Drag-and-Drop & Long-Press Customization (Command Pages)
* **Current bugs:**
  1. Long-pressing a widget triggers native OS text selection and opens customization mode directly focused on the `GENERATE` (`Describe a widget`) input instead of letting the user manipulate widgets.
  2. Users cannot drag and drop widgets to reorder them or move them across pages (e.g., dragging the `Maps` widget from Page 2 onto Page 1).
* **Fix:**
  * **Long-press behavior:** Suppress native text selection (`user-select: none`, `-webkit-touch-callout: none`) on widget surfaces during touch-hold. Long-pressing any widget should immediately enter customization mode **without** auto-opening/scrolling to or focusing the `GENERATE` box.
  * **Drag-and-drop mechanics:** Implement smooth touch drag-and-drop modeled after native Android home-screen widget management:
    * Grabbing/long-pressing a widget lifts it with clear visual feedback and target drop slots for reordering on the current page.
    * Dragging a widget to the left or right viewport edge triggers edge-dwell page switching (e.g., moving `Maps` from Page 2 → Page 1) and persists the new page/order into the mobile-only layout store.
    * Keep mobile layouts strictly decoupled from desktop layouts.

### 3. Agents Page: Top Control Bar Contrast & Chat Box Clipping
* **Current bugs:**
  1. The top controls (`Auto-route`, `Tony`, `Frozen (8) >`, `Agent Chatter: Off`, `Agent Log: On`, `Something's off`, `Clear`) sit over the bright wallpaper with near-transparent styling and faint typography—nearly impossible to read.
  2. The top of the chat transcript card (e.g., top message bubble) is abruptly cut off right beneath those floating controls, looking broken/unfinished.
* **Fix:**
  * Place the top agent controls inside a cohesive dark frosted/semi-opaque container (or give every pill/toggle a dark shaded backing with high-contrast, bold typography and clean alignment).
  * Give the chat transcript container clean top framing, inner padding, and a proper scroll viewport/subtle top fade so messages never look harshly clipped against floating controls.

### 4. Operations Page: Wallpaper Contrast & Missing Desktop Business Sync
* **Visual bug:** Unboxed explanatory text and status rows (`Each business you run...`, `No businesses yet`, `Things waiting for your yes...`, `Loading the review queue...`, `Rules integrity: verified`, `Audit chain: intact`, `When you hear about the Review Queue...`) float directly over the bright sky/car background and are unreadable without scrolling/squinting.
  * **Fix:** Wrap all instructional text, summary stats, review queue status, and integrity/audit rows inside shaded dark semi-opaque cards with crisp, bold, legible typography (matching the card readability of Finance/Play Place).
* **Data sync bug (Layout vs. Data Separation):** Operations displays `0 Businesses` / `No businesses yet` even though **3 businesses already exist on the Mortadella desktop app**.
  * **Fix:** Audit the mobile-to-gateway sync pipeline for Operations. Keep **UI layout & theme** decoupled per device, but ensure **core operational data** (all existing businesses, workspaces, review queue items, and audit state) hydrates automatically from the desktop gateway and stays continuously synced to mobile.

### 5. Brainstorm Page: Un-squish Explanatory Copy
* **Current bug:** In the top Brainstorm card, the copy `"Think out loud. Nothing is sent as a command — it's just captured, then organized."` is crushed into a narrow vertical column between the mic orb and the `Wrap up` button.
* **Fix:** Reflow the card layout (e.g., place the explanatory copy full-width above or below the mic + `Wrap up` action row, or widen its grid/flex allocation with proper padding and line-height) so it reads cleanly without awkward 1–2 word line wraps.

### 6. Comms Page: Fix Truncated Bridge Instructions & Code Blocks
* **Current bug:** Inside the `GALAXY S22 → MORTADELLA BRIDGE` card, long NetBird URLs and JSON payloads are clipped off horizontally on mobile width.
* **Fix:** Enable proper wrapping for URLs (`overflow-wrap: anywhere` / `word-break: break-all`) and wrap JSON/header snippets in cleanly styled horizontally scrollable code blocks (with a compact copy button) so every endpoint and payload is 100% readable and usable on mobile.

### 7. Language Hub: Darker Backing for Speak & Listen Action Cards
* **Current bug:** The `Speak English → Arabic` (orange) and `Listen (Auto-Detect) → English` (teal) cards are too transparent over the busy car photo, making the labels and subtitles hard to read.
* **Fix:** Increase background opacity on both cards by layering a dark semi-opaque charcoal/black fill behind their orange and teal accent tints/borders so the text pops cleanly while keeping the distinct orange/teal color coding.

### 8. Settings Page: Horizontal Swipe Navigation Across Sub-Tabs
* **Current behavior:** Switching between Settings sub-pages (`Services`, `Engine / Models`, `Voice & Triggers`, `Modes & Switches`, etc.) requires individually tapping each top pill.
* **Fix:** Add horizontal swipe-left / swipe-right gesture support across the Settings tab content area to navigate seamlessly between adjacent sub-pages, automatically syncing and scrolling the active top tab pill into view. (Ensure horizontal swipes don't conflict with vertical scrolling or range sliders like Activation Threshold.)

### 9. System Map: Diagnostics Default-Closed & Working Pinch-to-Zoom
* **Current bugs:**
  1. Opening `System Map` (`1 Schematic Flowchart`) immediately pops open the `DIAGNOSTIC & LOAD` overlay panel, blocking the map until manually closed.
  2. Two-finger pinch-to-zoom gestures do not work on the Schematic Flowchart viewport.
* **Fix:**
  * Default the `Diagnostics` overlay panel to **closed** on initial mount; only open it when the user taps the `Diagnostics` button.
  * Implement true multi-touch pinch-to-zoom (centered on pinch midpoint) plus smooth single-finger pan on the Schematic Flowchart container (`touch-action: none` on the interactive canvas/SVG viewport), keeping the `+` / `-` / reset buttons synced with the zoom transform state.

### Verification checklist (S22 width)
1. Tapping/double-tapping top-left `MIC` unlocks/toggles mic from any tab.
2. Long-pressing a Command widget enters edit mode without focusing `GENERATE`, suppresses text selection, and allows native-feeling drag reorder + cross-page drag (Page 2 → Page 1).
3. Agents header controls, Operations cards, and Language Hub Speak/Listen cards are crisp and readable over bright wallpaper areas.
4. Operations immediately shows the 3 synced businesses from desktop without overriding mobile-only layout choices.
5. Brainstorm copy flows cleanly; Comms bridge URLs/JSON are never clipped.
6. Settings tabs support smooth horizontal swipe without breaking sliders.
7. System Map loads with Diagnostics closed and supports responsive two-finger pinch-to-zoom.
