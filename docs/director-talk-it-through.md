# Director: "Talk it through" brief assistant (BUILT 12-02, branch `feat/director-talk-it-through`)

Status: **Done in the branch, Partial overall** (not merged, not live; no rebuild). Built and tested
against mocks only: nothing was sent to Google and no live model was called. Still to do on the real
app: one live Gemini turn with Nic's key, the local-model path on Bionic, and the phone APK.

## Build status (12-02, file evidence; paths under `command center/`)

| Spec point | Status | Where |
|---|---|---|
| Adapter (AGENTS.md rule) | Done | `src/features/director/adapter.ts:40` (interface: briefAssistant, model, storage, media), `adapter-gabagoul.ts` (Gabagoul's implementation: desktop native command, phone via the PC inbox, Whisper dictation), registered at `src/sections/DirectorSuiteSection.tsx:35`. Boundary test `adapter-boundary.test.ts` greps features/director: only `adapter-gabagoul.ts` and a frozen legacy list (older files, moved behind the adapter when next touched) may reach the host. |
| 1. Button, chat panel, mic + text box | Done | `EmptyState.tsx:169` (next to Presets), `TalkItThrough.tsx:40`; mic at `TalkItThrough.tsx:160` uses the app's tap-to-record + Whisper through the adapter (never Tony's turn path). Checked at 1440 and 360 px (`tests/ui/director-talk-it-through.spec.ts`). |
| 2. At most 2-3 questions, only if something important is missing | Done | `brief-contract.ts:21` (`MAX_QUESTIONS = 3` over the whole chat), prompt and cap in `briefRequest` (`:163`) and `parseBriefReply` (`:257`); questions past the cap fall back. |
| 3. One-screen editable brief, Send to Director | Done | `BriefEditor.tsx:36`: format + aspect, length, tone, shot rows (add, remove, move up/down), captions, music / style notes. |
| 4. Structured plan, shot list filled deterministically | Done | `brief-plan.ts:82` `briefToPlan` (typed `DirectorPlan`: preset, template, outputs, aspect, captions, CreativeBrief with Nic's own words as the idea, slots with phone tips from framing), `:131` `sendBriefToDirector` (create project, outputs, brief, then `fillShotList` = `applyDirectorActions` with a `populate_shot_list`, `adapter-gabagoul.ts:80`). No Director turn is sent, so the local model has nothing to guess. |
| 5. Setting "Brief assistant: Gemini / Local" + key | Done | `src/sections/settings/DirectorSettings.tsx` (Settings → Integrations → AI & models → Director, `SettingsSection.tsx:217`), stored in `stores/settings.ts:197` (default Gemini). The key reuses the existing `gemini` keychain entry / `GEMINI_API_KEY` (desktop only; never in localStorage or logs). Local uses the Director's local chat chain with the same JSON schema (`src-tauri/src/commands/director_brief.rs:193`). |
| 6. Google notice, no media unless attached | Done | `TalkItThrough.tsx:126` (role=note), explicit attach button only for Gemini (`:165`, photo or PDF, 4 MB desktop / 150 KB phone), request carries `attachment: null` otherwise; Rust refuses other types and any file for Local (`director_brief.rs:76`). |
| 7. Offline / fails / no key → plain message + typed start | Done | `brief-assistant.ts:12` timeouts (Gemini 60 s, Local 200 s; Rust caps 30 s / 120 s), plain messages, "Use the typed start" opens the matching preset with the title filled (`EmptyState.tsx`). |
| Phone | Done (untested on device) | `director_brief_turn` on the phone allowlist in `os_api.py:1788`, `director_remote.rs:44` and `remote.ts`, kept in sync by `tests/test_os_director_inbox.py`; the key stays on the PC. |
| Key safety | Done | header only, scrubbed from errors (`director_brief.rs:149`), unit tests can't read real keys (`live_cloud()`, `:198`); mocked-Gemini Rust tests. |

**Independent review 12-02 (branch `feat/director-talk-it-through-review`, commit `cde435d`):**
- Fixed: a recording ended by the mic's 90 s safety cap was dropped. It is now transcribed and sent (`adapter-gabagoul.ts` `useGabagoulDictation`, `TalkItThrough.tsx` `useDictation(onAutoStop)`).
- Fixed: Whisper had no timeout (endless mic spinner). It now stops after 45 s with a plain message (`TRANSCRIBE_TIMEOUT_MS`).
- Fixed: once the project opens it replaces the first screen and the panel unmounts, so a failure saving the outputs, brief or shot list after that was silent. The adapter now has `notify` (Gabagoul shows a toast), used by `afterSend` in `TalkItThrough.tsx`.
- Fixed: the Local notice and Settings hint said the chat "stays on your PC". Local uses the Director's model chain, which can fall back past the PC, so they now promise only "not Google".
- Checked and fine: no forbidden calls or Gabagoul paths in the new Director files (boundary test); only Nic's words, the assistant's questions and a file Nic attached on purpose go to Google; the key is sent only in a header, scrubbed from errors and never reaches the WebView or the phone; at most 3 questions; a typed plan fills the shot list through `populate_shot_list`; the phone path is allowlisted in all three places; no overflow at 360 px (Playwright).
- Open (not fixed, small): over 12 chat lines the oldest (Nic's first words) drop out of the model's view; the idea saved in the brief still keeps all of them.

**Rule (AGENTS.md "Director Suite Rule"):** the Director Suite stays self-contained so it can ship inside a
standalone Scene Reader later. The brief assistant (Gemini / Local), the Director's model, storage and media
are reached only through the small adapter layer Gabagoul provides; no hard-coded Gabagoul paths and no
direct calls to Tony, the gateway or Mortadella inside the Director code.

## Nic's spec (12-01)

1. Add a "Talk it through" button on the Director's first screen. It opens a chat panel with a mic and a text box.
2. Nic describes what he wants in plain speech ("a 30-second TikTok about my new pendant, moody, close-ups").
   Gemini (API key in Settings) asks at most 2–3 short questions if something important is missing:
   platform, length, tone, shots, captions.
3. When it's clear, it shows a one-screen brief: format and aspect ratio, length, tone, shot list,
   captions yes/no, music or style notes. Nic can edit it, then tap "Send to Director".
4. The Director gets that brief as a structured plan and fills the shot list from it. The local model only
   executes the plan; it doesn't have to guess what Nic meant.
5. Keep the brief model behind one setting ("Brief assistant: Gemini / Local") so it can switch to a local
   model later without changing the screen.
6. Show a clear notice that the chat goes to Google. Send only Nic's words and the brief, never media
   files, unless he attaches one on purpose.
7. If Gemini is offline or fails, fall back to the current typed flow with a plain message.

Test: talk through a self-tape audition and a TikTok, edit the brief, send it, and check the shot list
appears and Nic can carry on to recording. Commit, update STATUS.md and the plan doc. No rebuild until
the end of the queue.
