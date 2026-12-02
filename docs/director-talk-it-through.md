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
| 5. Setting "Brief assistant: Gemini / Local" + key | Done | `src/sections/settings/DirectorSettings.tsx` (Settings → Integrations → AI & models → Director, `SettingsSection.tsx:217`), stored in `stores/settings.ts:197` (default Gemini). The key reuses the existing `gemini` keychain entry / `GEMINI_API_KEY` (desktop only; never in localStorage or logs). Local runs on a model on this PC only, with the same JSON schema (`src-tauri/src/commands/director_brief.rs:209` `local_turn` → `dispatch.rs:1221` `run_chat_pc_only`; see "Local = this PC only" below). |
| 6. Google notice, no media unless attached | Done | `TalkItThrough.tsx:126` (role=note), explicit attach button only for Gemini (`:165`, photo or PDF, 4 MB desktop / 150 KB phone), request carries `attachment: null` otherwise; Rust refuses other types and any file for Local (`director_brief.rs:76`). |
| 7. Offline / fails / no key → plain message + typed start | Done | `brief-assistant.ts:12` timeouts (Gemini 60 s, Local 200 s; Rust caps 30 s / 120 s), plain messages, "Use the typed start" opens the matching preset with the title filled (`EmptyState.tsx`). |
| Phone | Done (untested on device) | `director_brief_turn` on the phone allowlist in `os_api.py:1788`, `director_remote.rs:44` and `remote.ts`, kept in sync by `tests/test_os_director_inbox.py`; the key stays on the PC. |
| Key safety | Done | header only, scrubbed from errors (`director_brief.rs:149`), unit tests can't read real keys (`live_cloud()`, `:198`); mocked-Gemini Rust tests. |

**Independent review 12-02 (branch `feat/director-talk-it-through-review`, commit `cde435d`):**
- Fixed: a recording ended by the mic's 90 s safety cap was dropped. It is now transcribed and sent (`adapter-gabagoul.ts` `useGabagoulDictation`, `TalkItThrough.tsx` `useDictation(onAutoStop)`).
- Fixed: Whisper had no timeout (endless mic spinner). It now stops after 45 s with a plain message (`TRANSCRIBE_TIMEOUT_MS`).
- Fixed: once the project opens it replaces the first screen and the panel unmounts, so a failure saving the outputs, brief or shot list after that was silent. The adapter now has `notify` (Gabagoul shows a toast), used by `afterSend` in `TalkItThrough.tsx`.
- Fixed: the Local notice and Settings hint said the chat "stays on your PC". Local used the Director's model chain, which can fall back past the PC, so they promised only "not Google". Superseded 12-02: Local now stays on the PC (below), and the notice says so again.
- Checked and fine: no forbidden calls or Gabagoul paths in the new Director files (boundary test); only Nic's words, the assistant's questions and a file Nic attached on purpose go to Google; the key is sent only in a header, scrubbed from errors and never reaches the WebView or the phone; at most 3 questions; a typed plan fills the shot list through `populate_shot_list`; the phone path is allowlisted in all three places; no overflow at 360 px (Playwright).
- Closed 12-02 (Nic: "keep Local on the PC only"): see "Local = this PC only" below.
- Open (not fixed, small): over 12 chat lines the oldest (Nic's first words) drop out of the model's view; the idea saved in the brief still keeps all of them.

**Local = this PC only (12-02, branch `fix/director-local-pc-only`):** Nic decided the brief assistant's
"Local" must never leave the PC. Paths under `command center/`.
- `src-tauri/src/commands/dispatch.rs:1199` `is_pc_model`: a `Local`-kind provider on loopback that is not the
  droplet (by id or the droplet host) and not the AnythingLLM shim. So LM Studio and Tony's built-in llama.cpp
  engine count; the droplet, hosted APIs, a box on the LAN or mesh, the Agentic OS gateway (its CLIs reach
  cloud models) and AnythingLLM (its workspace model can be anywhere) never do.
- `dispatch.rs:1205` `pc_only_plan`: the chain's PC models in order, then `primary_local` if it is one. Compute
  mode, cloud permission and the droplet switch can't add anything to it.
- `dispatch.rs:1221` `run_chat_pc_only`: tries only that plan (taking the GPU baton as a foreground turn). If no
  PC model answers it returns exactly "The PC's model isn't available right now." (`dispatch.rs:1193`).
- `director_brief.rs:209` `local_turn` uses it (was `run_chat`, the full chain). The page shows the sentence as is
  (`brief-assistant.ts:21` `PC_MODEL_MESSAGE`; a refused connection reads the same) with the typed start.
- Notice restored: `TalkItThrough.tsx:16` "Local is on: this chat stays on this PC. Only the PC's own model
  answers, never the droplet or a cloud model."; Settings hint `DirectorSettings.tsx:9` "Stays on this PC …".
- Evidence: Rust `director_brief.rs` tests `local_never_reaches_the_droplet_or_cloud_even_when_the_pcs_model_fails`
  (Cloud priority, cloud allowed, droplet on, a hosted provider first: the normal chain answers from the mock
  off-PC providers, Local makes no request to them and errors plainly), `local_with_the_pcs_model_off_says_so_plainly_and_tries_nothing_else`
  (PC model unreachable, and no PC model in the chain at all), `local_answers_from_the_pcs_model`,
  `only_local_providers_on_loopback_count_as_the_pc` (11/11 in the file). Vitest: `talk-it-through.test.ts`
  (notice, PC message), `sections/settings/director-settings.test.ts` (hint). Mocks only; not tried on the live
  app or the phone.
- Review 12-02 (`fix/director-local-pc-only-review`): `is_pc_model` now uses a strict `on_this_pc` check
  (`dispatch.rs`, a loopback IP or exactly `localhost`): the shared `is_loopback_host` also took host names
  like `127.example.com` or `x.localhost`, which DNS can point off the PC. And the phone's "Couldn't reach the
  PC. Check the connection…" is shown as is (`brief-assistant.ts`): its word "connection" had made Local say
  the PC's model was off. Checked and fine: no retry or fallback after the PC plan; the engine switch only
  rewrites to loopback (`engine_route.rs:71`); the phone runs the same `director_brief_turn`; Gemini's path is
  unchanged; no new host calls in `features/director`. Left as is: a Local provider that is itself a proxy to
  the cloud (e.g. an Ollama `-cloud` model or LiteLLM on loopback) can't be told apart from a real PC model;
  none is in today's chain.

**Live with Nic's Gemini key (12-02, branch `fix/director-gemini-model`):** the first real turn failed:
Google retired `gemini-2.5-flash` for new keys (404 "no longer available to new users") and answered 503 on
most Flash models. Fixed in `src-tauri/src/commands/director_brief.rs`: no model name is hard-coded any more;
`rank_brief_models` ranks the key's own model list (two newest stable Flash, the Flash alias, the newest
preview, the newest Flash-Lite, the Lite alias, one Lite preview; no TTS / image / live models),
`gemini_turn` tries them in order inside 50 s (15 s per model but the last), skips a 404 model for the run,
moves on after 408 / 429 / 5xx / timeouts / a dropped connection, stops at once on a key problem or any other
4xx (Google's own words), remembers the model that answered, and says "Gemini is busy right now. Try again in a
minute." (`BUSY_MESSAGE`) when every model was busy. Reviewed (branch commit `afc95dd`: busy vs permanent 4xx,
reset connections, one name per version, plain names only in the URL path, aliases when every listed model is
gone). Rust 15/15 in the file.
Live run (desktop app rebuilt 09:47, real page in Edge with every Director command sent through the PC inbox,
the phone's path: `command center/tests/live/talk-it-through-live.mjs`):
- TikTok ("a 30-second TikTok about my new pendant, moody, close-ups"): no question needed, brief "Pendant
  Reveal" TikTok 9:16, 3 close-up shots, captions on; Send to Director made project `zz-live-tiktok-pendant-reveal`
  on the PC with the 3 shots in its shot list. 33 s (busy models first; the 15 s cap came after).
- Self-tape (nurse, night shift, ~2 min): brief in 1.6 s, self_tape 16:9, Slate + Scene Take (medium), captions off.
- Vague ("I want to make a video about my pendant"): one question ("Which platform are you posting this on, and
  what is the tone?"), then the brief: TikTok 9:16, 20 s, 4 shots.
- Answered by `gemini-3.5-flash-lite` (the others were 503). Not tried: the mic and an attachment live, and
  the panel on the S22 itself (same inbox path, tested from the PC).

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
