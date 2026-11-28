# Lock-screen quick launch (S22)

Open Tony, Language Hub live translate or Tony Vision from the locked phone. The phone stays
locked. Anything private asks for your fingerprint first.

## What One UI allows over the lock screen

- **Side button, Double press → Open app** works while the phone is locked. If the app can't
  show over the lock screen, One UI asks you to unlock first. Ours can, so it opens straight over it.
- **Side button, Press and hold** opens Gemini by default. On One UI 7 and later the same page can
  also open an app instead. If your Side button page only offers Bixby / Gemini / Power off menu,
  use back-tap for the second gesture.
- **Back-tap** isn't built into One UI. It comes from Samsung's own **Good Lock → RegiStar**
  module (Galaxy Store, free): double tap and triple tap on the back, each set to "Open app".
  It only reacts while the screen is on. Test it with the lock screen showing.
- An app may draw over the lock screen only if it says so (Android's "show when locked"). Only the
  quick-launch screen does that here; the rest of the app never shows while the phone is locked.
- The fingerprint prompt is the phone's own unlock (Android's "dismiss keyguard"). Fingerprint
  first, with face or PIN as the phone allows. After it, the phone is unlocked normally.

## The two launcher entries

The APK adds two launcher entries, **Tony quick 1** (the single gesture) and **Tony quick 2**
(the double gesture). What each one opens is set in the app: **Settings → Appearance →
Lock-screen quick launch**. Each can be Tony voice, Tony Vision, live translate, the
three-option picker, or off. Defaults: quick 1 goes straight to Tony, quick 2 opens the picker.
The picker's options and their order are set on the same card.

## Setup on the S22

1. Install the new APK and open the app once **while unlocked**. That saves your gesture
   settings to the phone and gets the lock-screen token from the gateway. (Settings → Appearance →
   Lock-screen quick launch shows "Lock-screen token: set".)
2. **Single gesture:** Settings → Advanced features → Side button → Double press → turn it on →
   Open app → **Tony quick 1**.
3. **Double gesture**, pick one:
   - Side button → Press and hold → open an app → **Tony quick 2** (if your One UI version lists apps there), or
   - Galaxy Store → **Good Lock** → install **RegiStar** → Back-Tap action → on → Double tap →
     Open app → **Tony quick 2**. (Triple tap can hold the other one if you like.)
4. Optional: hide the two extra icons. Home screen → long-press → Settings → Hide apps on Home and
   Apps screens → Tony quick 1 / 2. Then check the side button still lists them. If they drop off
   that list, unhide them.
5. Test it: lock the phone, double-press the side key, and Tony should start listening over the
   lock screen. Ask "what's the weather". Then ask "read my messages": Tony says it's private and
   the fingerprint prompt comes up.

## What the locked phone can do

- Tony by voice, with no tools and no hand-offs to other agents. Only this conversation is shown.
- Live translate (reading only: saving to the phrase library needs the unlock).
- Tony Vision says "coming soon" until Section 33 (the vision model). The flow is ready in
  `features/quick/vision-flow.ts`: photo → Tony says what it is → offers the obvious next step
  (receipt or document to Finance, rough estimate, translate a sign) → shows it to you →
  saves nothing until you say yes.
- **Private (fingerprint first):** messages, email, calendar and bookings, money (Finance), the
  vault, trading and contacts.

## How it's held to that

1. **Gateway:** the lock screen uses its own token (scope `lockscreen`, `lockscreen.py`). It
   reaches Tony's turns, speech and the translator only; every other route answers 403. Every turn
   it posts is marked `lockscreen`. The desktop's "Where you're logged in" list shows it as
   "<phone> (lock screen)" and can sign it out. Signing the phone out signs that out too.
2. **Desktop Tony** (agents.rs): a lock-screen turn runs with no tools, no delegation and no message
   recall; a private ask gets the fingerprint line.
3. **Gateway Tony** (gateway_tony.py): the same private check.
4. **Phone:** over the lock screen only the quick screen renders, no app command runs (the IPC
   gate and the webview both refuse), and the full gateway token is never used.
5. Screen off ends quick mode, so waking the phone never lands on it again.
