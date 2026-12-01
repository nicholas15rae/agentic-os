# STATUS

Updated 2026-11-29 22:55. One page for every Claude Code session and branch.
**Rule for every session:** after each commit or merge, update the sections below and run `python scripts/update_status.py` (refreshes the branch table at the bottom).

## SECTION PASS RUN 11-30 (branch `claude/gabagoul-section-pass-e3ade8`)

- **Pushed main** (12872cf) to the fork `nicholas15rae/agentic-os`. `gh repo set-default` = the fork; `upstream` push URL = `no-push`; AGENTS.md rule: never touch upstream without Nic's OK (99ced12).
- **Upstream PR #6 secret scan** (11 commits, 402 files): no live keys, tokens or private keys. Hits were test fixtures, package-lock hashes and the old droplet's private NetBird IP (100.84.1.36, droplet destroyed). Nothing to rotate.
- **Curator pass:** `CURATOR_REPORT.md` (every section, evidence paths); the Not started list below is rewritten from it.

## BRANCH CLEANUP + RESTART 11-29 22:10-22:52 (Nic's go; run by the old `D:\Art Apps` session)

- **Merged into main (not pushed):** `claude/upbeat-wing-e87be0` (fcb52a0: parallel test gate `tests/run_all.py`, finds every tests/test_*.py itself), `claude/tony-latency-cached-stats-874357` (f8984b8: phone turns read the stats cache, Development mode with DEV DEBUG). `claude/lock-screen-quick-launch` was already merged by the S33 session (0de86a3 / d1a6e60); cc6ec7a only fixes test_lockscreen's import. The new gate also runs test_system_stats (never registered before; import fixed in fcb52a0). Gate: 2023 tests, all pass bar that one before its fix.
- **Deleted (Nic's go; copies in the D:\Backups bundles):** `feat/ibkr-paper-trading` (46778f9, all of it already on main), `hermes-output-cleanup` (15f2ceb, the function it fixed is gone), `fix/bionic-skip-tony-on-engine` (cace1a5, STATUS-only), `claude/status-md-tracking-472ac5` (6ee8587, STATUS-only). The worktree `.claude/worktrees/vigilant-perlman-d42aa5` is unregistered but its folder couldn't be deleted (in use); delete it when nothing holds it.
- **Restarted:** gateway stopped (pid 22608, process only) and started with the handoff command -> pid **43872** (8080 + 8443 on 127.0.0.1 and the NetBird IP); Tony's engine (:1238, llama-server 17208) kept running, health ok. App stopped (pid 20696), built from main (`npx tauri build --no-bundle`, exe 22:51), started with `scripts
estart-desktop-app.ps1` -> pid **35912**, app_start logged. APK not rebuilt: the S33 session's 19:48 APK (9f557c1) already has every app change.
- **Fixed (cargo tests reached real Gmail):** `commands::pipeline::tests::the_phones_approved_action_refuses_at_every_gate` reached the REAL Gmail Apps Script in `G:gentic os` (repo .env has GMAIL_SCRIPT_ID). 4 runs on 11-29 ~22:20-22:35 likely left up to 4 unsent drafts to sam@agency.ca, subject "Hi", body "zqx" in Nic's Gmail (not checked: the Gmail connector needs reconnecting). Now a test build never gets real Gmail / Calendar credentials (`envfile::live_cloud`, false in tests) and never runs Calendar's AnythingLLM keychain import; an `#[ignore]` live test opts in with `envfile::allow_live_cloud()` (`live_long_threads` does); `tests_never_get_real_cloud_credentials` guards it. The two CRLF `include_str!` tests (allm, buildhub) normalise line ends now. Full Rust suite: 1,789-1,790 pass; the only failures left are the real-browser `taskworker::quality` tests, a different few per run under load, each passing alone. Cargo test runs leave `command center/src-tauri/security/` (untracked, test output).
}
"): `allm::reader_has_no_ingest_or_delete`, `buildhub::round2_intake_call_holds_the_baton...`. Cargo test runs leave `command center/src-tauri/security/` (untracked, test output).
- **Not checked:** a spoken Tony turn, Development mode by hand, the lock screen launch on the S22 after this restart.

## RESTART 11-29 12:20-12:26: gateway + app from main 5ee0ab9 (Section 29 step 5; Nic's request; run by `claude/login-widget-navigation-8ae672`)

- Main fast-forwarded f08b6fc → 5ee0ab9 (your go; not pushed). No engine sidecar on 8081.
- Gateway: stopped pid 14348, started with the handoff command from `G:gentic os` → pid **32512** (8080 + 8443). `/api/security/vault/request` now 400 on an empty body (was 404). The engine stayed up: llama-server 28512 (Qwen3.5-9B), health ok.
- App: the first build couldn't replace the running exe; stopped the app (pid 16288, process only), built (`npx tauri build --no-bundle`, exe 12:26:07), started with `scripts
estart-desktop-app.ps1` → pid **20080**, app_start logged.
- Not checked: a spoken Tony turn, or the phone's ID screen end to end (phone viewing is off until you tick it in the vault's Phone box).

## S33 phone fix (11-29 19:30): in main d1a6e60 and on the S22 (not pushed)

- **Bug:** Point and ask on the phone said "http://127.0.0.1:8081: unreachable": the Android app is Tauri too, so `visionLook` took the desktop's Rust route (gateway loopback-only engine routes, then the 8081 sidecar = the phone). **Fix:** only the desktop app uses that; the phone / PWA / ThinkPad POST `/api/vision/look` to the paired gateway over NetBird with the pairing token; the engine and 8081 stay on localhost. Failures read "Can't reach Mortadella. Check NetBird." (no raw URL).
- **Sweep:** Tony's turn context on the phone read the PHONE's CPU/RAM/GPU via Rust: now Mortadella's `/api/system/stats`. Data Streams no longer offers the desktop's Docker / NetBird connectors on the phone. The stats widget was already right. Not reviewed in depth (Monday): other isTauri()-gated Rust calls on screens the phone may show (ArbiterHud system_health, MobileHud market_candles, transcript, dev queue).
- **19:50 fix (9f557c1):** the phone showed the desktop-only Screen button (the widget gated it on isTauri, true on Android too); the gateway refuses a phone screenshot (403) and the error read every 401/403 as "pair it again". Screen is desktop-app only now; 401 = pair again, 403 = "That only works on the PC". APK 19:48 from main 9f557c1 installed, base.apk sha256 = build, lastUpdateTime 19:49:43, no crash. Lock-screen gesture firing only sometimes: separate task (quick launch).
- **Merged 19:20:** the half-done quick-launch merge in `G:gentic os\` (2c4a379, no session running it) was redone in this worktree (0de86a3: agents.rs keeps the honesty fixes + quick launch's no-tools lock screen, MainActivity keeps both hooks; a backup of the half-done merge is in my scratchpad) and the stale one aborted; main fast-forwarded to d1a6e60 (quick launch + the phone fix). Tests: tsc clean; vitest 3,693/3,693; pytest 2,039 pass, 1 skip (one stale assertion in the lock-screen test updated for the honesty guard); cargo lib 1,789 pass, 2 known CRLF.
- **APK 19:27 from main d1a6e60:** `adb install -r` Success; the installed base.apk's sha256 = the built one (BA75DA18...); lastUpdateTime 19:28:05; restarted, crash buffer empty. **Not tried by hand yet:** Camera → receipt on Wi-Fi and on mobile data.

## HANDOFF: Section 33 Tony Vision, Tony's own model (branch `claude/tony-vision-point-ask-714932`), merged into main 4b39c50 and LIVE 11-29 13:05 (not pushed)

- **Your call 11-29: no second model.** Tony's own Qwen3.5 9B reads images through his projector on his engine (`--mmproj`). The second-model design (port 1239, baton swap, idle unload, `vision.json`) is gone; `vision.json` is switched off and unused.
- **Projector:** Tony's source (lmstudio-community/Qwen3.5-9B-GGUF) ships no F16 projector, only `mmproj-Qwen3.5-9B-BF16.gguf`; that file is already beside his model and both files match the repo's sha256. Nothing downloaded, no other source. llama.cpp b12317 has `--mmproj` and loads it ("loaded multimodal model").
- **Switch:** engine.json `vision` (Settings → Engine / Models → Vision, off by default) adds `--mmproj` with the projector beside Tony's model (or `mmproj` when set); a "Reload Tony's model to apply" button (~11 s). **Live now (11-29 12:55):** Tony's engine runs with the projector (engine.json `vision` true + `mmproj` set, so the running gateway's older code adds it too).
- **VRAM (Whisper loaded):** 11,818 MiB at first because Bionic had loaded a second copy of Tony at the 11:33 logon (4.7 GB); you said unload it (12:50). Vision off 7,148 MiB → on 8,261 MiB (+1.1 GB), peak during looks 8,318 MiB. **Bionic reloads Tony at logon; that duplicate will be back after a reboot.**
- **Text speed, 10 turns x 3 runs:** off first token 0.147-0.150 s, reply 0.59-0.66 s; on 0.133-0.146 s, 0.62-0.65 s. No slower.
- **Looks (auto: describe only what is visible, then stage one next step):** receipt 9.3 s, every field exact (Home Hardware, 2026-11-27, 50.46 + HST 6.56 = 57.02, items, HST 13 % check), offers "log it in Finance?"; French sign 3.9 s, exact original, offers the translation (staged, not spoken); blank grey 1.2 s, "plain gray background", no step; brick wall 7 s: first run invented a 10 ft height (honesty miss) -> prompt now measures only the visible part from a visible reference and says the wall runs past the frame: 6 x 4 ft visible, 24 sq ft (actual about 6.7 x 4.8), offers a rough estimate.
- **Routes:** phone camera (Point and ask widget, Auto by default) and the phone share sheet ("Ask Tony (he looks)", the photo isn't stored) -> `/api/vision/look` -> Tony's engine; desktop screenshots via Tony's `vision.look` tool; Finance → Scan uses it first. The pendant can post to the same `/api/vision/look` later.
- **Staged, never done by a look:** the widget opens the draft only on Yes (a receipt goes to its own "Log $X at Y?" card); Tony's tool text says "STAGED, NOT DONE: offer ... do nothing until Nic says yes", then gives the translation / the rough numbers on yes; he can't log a receipt himself.
- **Fit check fix:** the engine's fit check credited 0 MiB back for Tony's own running engine (nvidia-smi says N/A under WDDM) and refused the reload; it now reads Windows' GPU counter (Tony + projector: 7,379 MiB).
- **Live 11-29 13:00-13:05:** main fast-forwarded to 4b39c50 (not pushed). App stopped (pid 20080, process only); gateway stopped (pid 37904, process only, so Tony's engine pid 10836 with the projector kept running) and started by `scripts\start-command-center.ps1 -SkipModels` (my own restart script failed at its start step, so the gateway was down ~1 min). **That launcher also launched TWS (IBKR paper), which was down; it didn't answer within 90 s (likely at its login window).** App rebuilt from main (exe 13:00) and started with `scripts\restart-desktop-app.ps1` -> pid **36236**, app_start logged, no panic.log.
- **Live checks:** gateway `/api/engine/vision/status` ready (vision + projector loaded); a receipt look through the gateway 6.9 s, right answer + staged Finance offer, nothing kept. VRAM now 9,750 MiB: Tony + projector 7,381, Whisper 1,199 (its model clearly loaded; the earlier 8,261 likely didn't count it), desktop 670, app 247; Bionic has nothing loaded. Text first token 0.155-0.158 s (0.147-0.150 before Vision), replies 0.63-0.76 s.
- **Phone:** looks from the phone work now through the gateway (`/api/vision/look`). The installed APK (Section 29 step 5) has the first Point and ask widget; the Auto default, the staged Yes card and "Ask Tony" in the share sheet are on the phone now: APK built from main 03db96c (`tauri android build --apk --target aarch64 --debug`, 874 MB), `adb install -r` Success on the S22 (SM-S901W) 13:09, app up, crash buffer empty. Not tried by hand yet: a camera snap, a share to Tony.
- **11-29 last job, step 1 (Bionic):** the logon load is stopped in `G:i-startup\start-ai-stack.ps1` (not in git; the other session's note is on `fix/bionic-skip-tony-on-engine`). Checked users of Bionic: gateway llm_chat (organize, /llm/json, OCR fallback) had no model set and could JIT-load one into Bionic, so it now goes to Tony's engine while engine + route_tony are on (`engine_chat_target`, cached 10 s); embeddings / memory search already use the CPU embedder on :1237; Bionic stayed empty 12:50-13:10 through an app restart and live looks. Monday: audit the desktop app's providers.json "lmstudio" + "verifier" (qwen3-8b) entries and AnythingLLM's LLM provider for paths that still call Bionic.
- **Step 2 (resize):** engine.json `vision_max_px` (Settings → Engine / Models → Vision, default 1024, 384-2048): Tony looks at a copy shrunk to that; "Keep image" and Finance keep the full-size original. Phone-size receipt (3000x4219): 1600 px 11.0 / 6.3 s vs 1024 px 7.5 / 6.1 s (cold / warm), same fields (57.02, HST 6.56).
- **Step 3 (CPU moves): nothing to move.** Silero VAD runs in the app on onnxruntime-web WASM (`silero.ts`, executionProviders ["wasm"]); the embedder for memory search / the vault is nomic on :1237 with `-ngl 0` (Bionic's bundled llama-server, 0 VRAM). GPU at 13:20: Tony + projector 7,411 MiB, Whisper large-v3-turbo 1,199 MiB, Windows desktop 672 MiB, app windows <=100 MiB each. No switches added.
- **Step 4 (one restart, 13:47-13:49):** main adec710; app built (exe 13:47) and restarted (pid **35476**, app_start, no panic.log); gateway restarted process only (pid **34732**, 8080 + 8443 on the NetBird IP; the restart script errored after the start on the launcher's PID-file helper, so this gateway isn't in logs\command-center.pids.json; the stop script also finds it by port). Bionic empty.
  - **VRAM:** this morning after logon 11,818 MiB (Bionic's duplicate Tony); now, Vision on, 9,583-9,609 MiB (Tony + projector 7.4 GB, Whisper 1.2 GB, desktop + windows ~0.9 GB). **A fresh logon was NOT done** (needs a reboot / sign-out): expected about the same if the logon fix holds.
  - **Text replies (first token, median of 10):** before Vision 0.147-0.150 s; Vision on 0.155-0.158 s; after today's steps 0.133-0.149 s; reply 0.59-0.60 s. A full spoken turn (STT + TTS) wasn't timed.
  - **Vision through the gateway:** receipt 6.9 -> 6.7 s; phone-size receipt 7.6 s (11.0 / 6.3 s at 1600 px before); sign 3.9 -> 2.9 s; brick wall 7 -> **16.3 s** (same answer; slower, Monday).
- **Monday:** audit the desktop app's providers.json "lmstudio" + "verifier" (qwen3-8b) and AnythingLLM's LLM for Bionic calls; check VRAM and Bionic after a real logon; the brick-wall look's 16 s; push main; delete or merge `fix/bionic-skip-tony-on-engine` (STATUS-only); TWS was launched by the 13:02 restart.
- **Bionic duplicate at logon:** fixed on `fix/bionic-skip-tony-on-engine` (cace1a5, `G:\ai-startup\start-ai-stack.ps1` skips Tony on Bionic while engine + route_tony are on); not merged, not seen at a real logon yet.

## RESTART 11-28 14:57-15:07: gateway + app from main 21c0c68 (Nic's request; run by `claude/login-widget-navigation-8ae672`)

- **Found:** the gateway from the 14:38 restart had stopped around 14:53 (no listener on 8080 / 8443; the log just ends, no crash trace; the repeating "Extra data: line 4866" errors are the scheduler history, which repairs itself). At 14:53 the app's keeper had started an engine sidecar (`python -m engine.serve --port 8081`, pid 51476) holding Tony's model (llama-server pid 53992).
- **Done, following main's "Section 26 merge + gateway" RESTART STEPS:** stopped the app (pid 48836, process only); sidecar `POST /api/engine/unload` → `{"unloaded":true}`, then stopped it; `G:\agentic os` on main 21c0c68, clean; gateway started with the handoff's command at 14:57 → pid **32544** (8080 + 8443); its boot loaded Tony on the engine (llama-server pid **46404**, health ok); engine test reply 1.56 s (first token 1.11 s).
- **App:** rebuilt from main (`npx tauri build --no-bundle`, exe 15:06:49; includes 6108a01 and everything after) and started with `scripts\restart-desktop-app.ps1` → pid **25780**, app_start logged 15:07. No second sidecar (nothing on 8081). The other llama-server (pid 13108) is Bionic's nomic embedding model, up since 09:25.
- **Slip, undone:** a status-table refresh was committed on main by mistake (7e0019b, STATUS.md only, never pushed); reset to 21c0c68, checkout clean.
- **Not checked:** a spoken Tony turn on the desktop or the phone. This branch's own gateway / app code (Mortadella stats, typed pairing code, 100 MB videos) is NOT in this restart: it runs main.

## HANDOFF: Tony honesty fixes (branch `claude/tony-honesty-6769c2`), merged into main 528fcd0 and live, 11-28 14:50

All six test-drive fixes plus what the live eval found, each behind a switch, **all ON** (`tony-fixes.json` beside providers.json; Settings → Voice & Triggers → Tony honesty; fix 4 is Voice detection → Smart end of turn / Patient mode). Notes, diagnosis and the full before/after table: `docs/tony-honesty.md`.
- **Merged** into main (528fcd0, Nic's go-ahead) and **pushed to origin** 11-28. App rebuilt from main and restarted 14:49 (pid 48836, `G:gentic os\command center\src-tauri	arget
elease`). Gateway restarted 14:38 from `G:gentic os` on main; it loaded Tony on the engine (:1238, llama-server pid 42956, test reply 0.54 s). Bionic's copy of Tony was unloaded first (it wouldn't fit beside the engine).
- **Live check (14:52, phone-style inbox turns, desktop on the engine):** greeting 0.66 s; "Did Chris get back to me?", "What have I got on Friday?", "What CAVCO number did I send Chris?" all answered honestly: Tony is in **Learning** mode, which runs no tools, so he says so and offers Operations / Executive.
- **Eval (real Gmail read-only, nothing sent, config copy):** invented / pretended facts per 10 questions, before → after: Operations 5 → 0, Executive 6 → 0, phone path 6 → 0, Gmail + Calendar off 7 → 0, Learning 8 → 0. 24-message thread test: 0 / 6 → 6 / 6 with message numbers.
- The restart script also stopped a **debug** `command-center.exe` from `target-director\debug` (pid 44096, started 14:3x): another session's dev app, if it was in use.

## RESTART STEPS: run 11-28 14:30-14:50 by `claude/tony-honesty-6769c2` (written 11-27 22:20 by `claude/section-26-merge-latency-61c93b`)

Done, adapted to after this morning's reboot: no sidecar was running (steps 1-2 skipped), engine data re-copied and the stale engine.pid removed (3), `G:gentic os` checked out on main (4), Bionic's Tony unloaded, gateway restarted (5), engine loaded and answering (6), app rebuilt from main and restarted (7). The original steps below are kept for reference.

### Original steps (11-27 22:20)

State: Section 26 is merged into main, keeper 492853e included. `G:\agentic-os-engine\data\engine\` was copied to `G:\agentic os\data\engine\` at 22:10. The switches haven't been touched: engine on, Route Tony on, fast path all on. **None of the steps below has been run.** Run them in PowerShell, in order:

1. Make the sidecar drop Tony's model. It owns llama-server pid 39608, so only it can unload it: `Invoke-RestMethod -Method Post http://127.0.0.1:8081/api/engine/unload`
2. Stop the sidecar: `Stop-Process -Id 50796`. First check `Get-NetTCPConnection -LocalPort 8081 -State Listen` still shows that pid.
3. Copy the engine data again so chats made after 22:10 come along, then delete the stale pid file: `robocopy "G:\agentic-os-engine\data\engine" "G:\agentic os\data\engine" /E /XO`, then `Remove-Item "G:\agentic os\data\engine\engine.pid" -ErrorAction SilentlyContinue`
4. Put the gateway's folder on main: `cd "G:\agentic os"; git checkout main`. It's on feat/language-hub 4866634 and clean apart from data/engine, which main ignores.
5. Restart the gateway. Stop it with `Stop-Process -Id 41228` (python server.py on :8080 and :8443), then start it the same way it runs now, from `G:\agentic os`:
   `Start-Process -WindowStyle Hidden -WorkingDirectory "G:\agentic os" cmd.exe '/d /s /c "set PYTHONUNBUFFERED=1& set PYTHONIOENCODING=utf-8& C:\Users\nicho\AppData\Local\Programs\Python\Python311\python.exe server.py --port 8080 1>>logs\gateway.out.log 2>>logs\gateway.err.log"'`
   Because `enabled` is on, its `boot()` loads Tony's model on the engine, which takes about 35 s. Phone Tony moves to the engine at the same time, since gateway Tony reads `route_tony`.
6. Check it worked: in Settings -> Engine / Models the model row should say "loaded"; then press "Test reply".
7. The app: you asked for no rebuild, so it still runs `G:\agentic-os-engine\command center\src-tauri\target\release\command-center.exe` (the 19:23 build, pid 4032). That build has all of Section 26 except the sidecar keeper. You don't have to restart it. The Part 2 latency switches only reach the app after a rebuild from main.

## HANDOFF: Latency pass (branch `claude/section-26-merge-latency-61c93b`, from main b803a9f), updated 11-28

Every fix is behind its own switch, **off by default**, and none is live: the app isn't rebuilt (you asked). The after numbers come from `python scripts/bench_voice_latency.py tts|stt|early|prefill`, run against the live ElevenLabs, Whisper and engine. **Merged into main and pushed 11-28 (your go-ahead); app not rebuilt.**

- [x] 1. **Stream ElevenLabs** (`latency.streamTts`, Settings → Voice detection → Latency). The first sentence of a reply comes as 24 kHz PCM through Rust `tts_stream` over a Tauri channel, and plays from its first 100 ms of audio. Tony's cloned voice and `eleven_v4_turbo` are unchanged (no flash). The other sentences come whole, as before. Anything that wouldn't reach ElevenLabs right now (kill switch, breaker cooldown, another engine, an error before the first byte) falls back to today's path. A hold replays the sentence whole.
- [x] 2. **Whisper early start** (`latency.earlyStt`, desktop). After 150 ms of quiet, the clip so far goes to Whisper (the same `stt_transcribe` call). If the turn ends with no new word and the final clip starts with that same audio, that text is the final. A word in between throws it away. A failed early decode falls back to today's decode. Bench on real Tony clips: Whisper wait median 0.54 s → 0.17 s at a 500 ms end wait (0 s at 700 ms). Transcripts were the same apart from one comma
- [x] 3. **Shorter end-of-turn wait** (`latency.smartEnd`; `latency.smartEndMs` 500 by default, adjustable 300-650 ms in Settings). Silero already runs on the CPU (onnxruntime wasm) and gates every frame. A pause now ends the turn at the shorter wait only if Silero judged every frame of it as clear silence (probability ≤ 0.15). A breath, an "mmm", a trailing sound, or energy-only detection keeps the full `vad.endSilenceMs` (700). Only listens that use the global pause get it; barge-in and Brainstorm keep their own. Saves 0.2 s on clean pauses. **Risk:** a long, fully silent pause mid-thought can still end your turn; raise the wait if it cuts you off. It hasn't been tried on your mic yet
- [x] 4. **Tony's turn setup, profiled** (from the engine's own log, `bench_voice_latency.py prefill`). The Rust setup (routing, recall, prompt build) isn't the cost. **The cost is prompt prefill:** on your real turns (11-27 21:31-21:36) the engine re-read **540-790 tokens per turn (0.47-0.76 s)**, and only the ~1,450-token system prompt stayed cached. The cause is the rolling history window (the newest 6 messages): each turn drops the oldest message, so everything after the system prompt is new to the engine. The bench's "extra 0.4 s on small talk" breaks down as about 0.2 s re-reading the per-turn TURN CONTEXT block (~120 tokens; the bench sends no history) plus the inbox posting text only at a sentence end or after 400 ms. That second part is a bench artifact: the voice waits for the first sentence anyway. **Fix** (`fastpath.json` `stableHistory`, Settings → Engine / Models → Fast replies → "Keep the conversation cached", off): the desktop sends up to 11 earlier messages plus their position. Rust keeps a window that starts on a multiple of 6 messages (6-10 messages), so two turns in three only add to the end of the prompt. Nothing was removed from the prompt. With the switch off, Rust keeps the newest 6 exactly as before
- [x] 5. **Before / after**, end of speech → Tony's first audio, desktop voice turn. Measured 11-28 09:30-09:40 on the live services (engine + fast path on, as you left them).

| Stage | Before | After (all four switches on) | How measured |
|---|---|---|---|
| End-of-turn silence wait | 0.70 s | **0.50 s** on a clean silent pause; 0.70 s when Silero hears a breath or trailing sound | `vad.endSilenceMs` vs `latency.smartEndMs` (unit-tested gate; not yet on your mic) |
| Whisper (large-v3-turbo, beam 5, GPU) | **0.46 s** median (0.26-0.75) on your 20 latest turns; 0.51-0.54 s on bench clips | **0.17 s** at a 0.5 s end wait; **0 s** at 0.7 s (decode starts 150 ms into the pause) | `/health` last decodes; `bench_voice_latency.py early --end 500/700` |
| Tony to first token: prompt prefill | **0.55 s** median (0.47-0.76) re-reading ~650 tokens per turn | about **0.3 s** on 2 turns in 3 (prior answer + your line + turn block re-read; estimate from the log's ~0.85 ms/token); the 3rd turn as before | engine log (`prefill`) |
| Tony: first sentence written | ~0.15-0.3 s (22 ms/token) | same | engine log |
| ElevenLabs, first sentence (eleven_v4_turbo, your voice) | **0.82 s** median (0.45-0.87) for the whole MP3 | **0.29 s** median (0.27-0.33) to the first 100 ms of PCM | `bench_voice_latency.py tts` (2 × 3 sentences) |
| **Total, typical turn** | **about 2.7-2.9 s** | **about 1.4-1.6 s** (2 turns in 3), about 1.6-1.8 s on the 3rd | sum of the medians above |

The handoff's earlier Whisper number (0.28-0.34 s) was on short lines. Last night's real lines took longer, and the GPU had only 379 MB free with the engine loaded. Not live: none of this runs until a rebuild from this branch with the switches on. Try them one at a time; Shorter end-of-turn wait is the one that can cut you off.

## HANDOFF: UI fixes round (branch `claude/ui-fixes-round-4f8159`, from main 0a3cb36), updated 11-28 09:25

Five items from Nic's UI fixes list (plus Nic's mid-run mascot change), one commit each. **Merged into main 11-28 and pushed to origin (daabcf8), Nic's go-ahead. App not rebuilt** (Nic's call).
- [x] 1. Sub-pages for every section: tabs under the edit bar once a section has a 2nd page (or in Edit layout: + Page, rename, reorder, remove); sideways swipe and Ctrl+Alt+←/→; Look panel "Move to page"; Add panel offers another page's panels again (never a 2nd safety control). One-page sections look as before.
- [x] 2. Live pop-up characters: overlay layer (z-60, under windows / modals / confirm cards / toasts); only the character takes clicks, its bubble never does; corner picked to avoid `[data-safety]`, nav and the page dock (re-checked every 4 s); idle = short blink/bob bursts every ~10 s (nothing loops); reduced motion drops the motion. Gabagool (original drawing, slice + gold coin) pops on 'got it done' toasts (Staged/Saved/Sent/Done…), streaks at 3/5/10, a once-a-day hello, and taps. Right-click / hold: Mute, Hide, Settings. Settings → Appearance → Live characters: show, mute, how often (taps only / rarely / now and then / often), corner, Try it, Reset. `characterEvent()` is the hook for the real coins (Section 28, not built).
- [x] 3. Fortune cookie crack: the old build set clip-path to SVG path syntax (ignored by the browser), so it never cracked; history kept the previous text; New Fortune wiped history; no daily fortune. Rebuilt by hand: folded-cookie drawing, wobble, two halves swing apart, paper slip slides out; same fortune all day, Another fortune, history of 5, 6 lucky numbers, reduced motion. Source `command center/assets-src/widgets/fortune-cookie/index.html`, copied to `staging/fortune-cookie/index.html` (old one kept as `.iterations/3-pre-uifix.html`). Its pipeline status still says failed (Repair): Nic promotes it after a look.
- [x] 4. Play Place steers back: Ideas ledger → 'Shape a new idea'. It reads the rough idea, says which kind it is (live character / widget / its own app) and which words decided it, pitches its pick plus a better fit (e.g. 'This would work better as a pop-up character than a box. Want that instead?' with a Yes, that button), asks 3 sharp questions per kind (+ a feeling question for very short ideas), shows the brief (idea in Nic's words + that kind's house rules + answers + taste), then Build raises the usual confirmation card (mode gate respected). New local taste profile (`cc.taste`): answers teach it, shown with forget / reset; the start of Section 5 item 13 (not yet shared with Designer / Director). Standalone builds still go through the same pipeline with an 'own folder, not wired in' brief: a real export path (Section 5 item 15) isn't built.
- [x] 5. Animated widgets: a tap plays Bounce (default), Flip, Glow or Expand, short and ending where it started. Settings → Appearance → Widget animations On/Off (app-wide, per page override). Each widget's Look panel: Tap animation style + strength, saved with the page and its mode preset. Off under OS reduced motion or Motion Reduced/Off; page panels and the hero default to None; safety controls never animate; nothing animates in Edit layout.
- [x] 6. (Nic, mid-run) Coin mascot is now occasional pop-ins: nothing at rest; he peeks in from his screen edge with a lean, says one line, ducks back out after 5 s. Triggers: coins (`characterEvent({kind:'reward'})`, Section 28 hook), things finished (good-news toasts; streaks 3/5/10), a random 'Hey, what's up?' at most once an hour. Never during a live Tony voice conversation, typing (focused field or a key in the last 4 s), full screen, the Trading page, or DND. Click = his menu (Mute pop-ups / Hide characters / Character settings / Bye for now), he stays while it's open; ignored he leaves. Frequency Off / Rare / Normal (old saves mapped). Reduced motion = fade. Same art and lines. **Note:** the app has no phone-call or DND state yet; `setQuiet('call'|'dnd', on)` is the hook for when they exist.

## HANDOFF: Section 26 engine (branch `section-26-engine`, worktree `G:\agentic-os-engine`), updated 11-27 20:05

**Merged into main 11-27 22:15:** first merge 33841f2 plus test fixes 8852576, then the keeper 492853e. For the gateway hand-over, use RESTART STEPS above. Read `docs/section-26-plan.md` too.

**Live right now (Nic switched these on 19:31-19:40):** `engine.json` enabled + **route_tony ON** (route_agents off); `fastpath.json` smallTalkSkipsTools, instantCues, statsCache all ON. Both files sit beside providers.json and are read fresh every turn, so an app restart keeps them. Tony's `D:\LM Studio\lmstudio-community\Qwen3.5-9B-GGUF\Qwen3.5-9B-Q4_K_M.gguf` runs on the engine (:1238, llama-server pid 39608) under the **engine sidecar** (`python -m engine.serve`, 127.0.0.1:8081, pid 50796, from this worktree). App: pid 4032 from this worktree's release build (19:23). Bionic is up with no model.

**The 19:23 "restart on its own" (Nic, 11-27):** that was this session restarting the app to load the new build; the startup cue then played its greeting into the hidden window. No crash (no panic.log, no WebView2 crash dumps, the process has run since 19:23:52), not the watchdog, not a switch (switches only write engine.json). Lesson: never restart the app while Nic may be talking; ask first.

**Merging session, in this order:**
1. Merge, run the suites, rebuild from main.
2. **Copy `G:\agentic-os-engine\data\engine\` to `G:\agentic os\data\engine\`** (gitignored, so a merge doesn't bring it): the agent table, doc store (7 AnythingLLM docs + 5 scrolls), threads (227 chats), bench results, and the AnythingLLM export (secrets scrubbed; keep it local, never in Drive; never delete it without Nic's OK).
3. Hand the engine to the gateway: `POST http://127.0.0.1:8081/api/engine/unload`, stop the sidecar (pid 50796), then restart the gateway on main. Its `boot()` starts Tony's model on the engine, because enabled is on. Until then the sidecar owns the llama-server process, and only it can unload it.
4. Restart the app on the main build **only when Nic says**. The app's new engine keeper starts the sidecar again after a reboot when nothing serves `/api/engine/*`. With the gateway on main it stays idle.
5. Phone Tony moves to the engine once the gateway runs main (gateway_tony reads route_tony).

**Voice turn, end of speech → first audio (Nic's stopwatch 1.7-3 s), measured 11-27 19:50:**

| Stage | Before (LM Studio, fast path off) | After (engine + fast path) | Notes |
|---|---|---|---|
| End-of-turn silence wait | 0.70 s | 0.70 s | `vad.endSilenceMs` 700 (Settings → Voice) |
| Whisper (faster-whisper large-v3-turbo, GPU) | 0.28-0.34 s | 0.28-0.34 s | 1.5-4 s lines; 0.41 s cold |
| Tony to first word (inbox, desktop answering) | 0.59 small talk / 1.80 greeting / 1.01 time / 1.16 weather | 0.53 / 0.69 / **0.09 / 0.10** | median of all 0.78 → 0.52 s |
| ElevenLabs, first sentence (eleven_v4_turbo) | 0.47-0.73 s | 0.47-0.73 s | first byte 0.21-0.27 s, but the app waits for the whole sentence's MP3 |
| Total, small talk | about 2.3-2.6 s | about 2.2-2.5 s | plus the first sentence finishing (~0.3 s) |
| Total, time / weather | about 2.5-2.9 s | about 1.5-1.8 s | |

Biggest remaining wins (not built, Nic's call): play ElevenLabs on its first byte instead of the whole sentence (-0.25 to -0.45 s); `eleven_flash_v2_5` (whole sentence 0.25-0.32 s, -0.2 to -0.4 s, a different voice quality); end-of-turn 700 → 500 ms (-0.2 s, risks cutting Nic off); streaming STT partials (`vad.partialMs`) so Whisper overlaps speech (-0.2 to -0.3 s); the desktop turn pipeline adds about 0.4 s over the raw engine (0.11 s Test reply vs 0.53 s small talk): recall, routing and the inbox hop are worth profiling.

**Left:** desktop bridge so gateway agents run desktop-only tools; engine tuning run (needs Nic's OK); Biz Ops review; vault join (Nic); vision via Tony's mmproj (plan only).

**Commands:** `python -m engine.connections`, `python -m engine.bench_turns --label <x>`, `scripts\start-engine-sidecar.ps1`, `python -m engine.bench_swap`, `python -m engine.template_check --live engine`, `python -m engine.smoke_cpu`, `python -m engine.models fit|list|vram`, `python -m engine.allm_import report|redact <export>`, `python -m engine.ingest scrolls`.

## 1. Done

| What | Branch | Commit | In main? |
|---|---|---|---|
| Phone fixes: lock-screen quick launch. Two launcher entries (Tony quick 1 / 2) for the side key and back-tap, each set in Settings → Appearance → Lock-screen quick launch (Tony voice, Tony Vision, live translate, three-option picker, off; default 1 = Tony, 2 = picker; picker options and order editable). Native picker over the lock screen; the phone stays locked. Lock-screen token (gateway scope `lockscreen`: Tony turns, speech, translate only); lock-screen turns get no tools / delegation / recall on the desktop, and messages, email, calendar, Finance, vault, trading and contacts ask for the fingerprint first (phone, gateway and desktop each check). Vision shows "coming soon"; its stage-then-confirm flow is ready for Section 33. S22 setup: docs/phone-lock-screen-quick-launch.md | claude/lock-screen-quick-launch (on the phone-fixes tip 2c78073) | 66b1460 | No |
| Tony latency: byte-stable system msg, TURN CONTEXT block | feat/language-hub | 35e30e5 | Yes (4073bd9) |
| App crash hardening: panic.log, restarts wait for WebView2 to exit, scripts\restart-desktop-app.ps1 | feat/language-hub | 1cd5333 | Yes (4bc4e2d), pushed to origin; live since the 22:26 restart |
| Engine R stops reporting refused orders as trades | claude/practical-elbakyan | 8bd7990 | Yes (3fe4835) |
| Tony stops parroting old replies from recall (skips the re-asked turn, stopwords, no mid-list replies) | claude/vibrant-davinci-742cf7 | fa69ab2 | Yes (8278f76), pushed to origin; live since the 23:19 restart; the 23:40 rebuild is main at 0c4341f |
| Gateway: launcher refusal shown as "unsafe" | main | ae86c7b | Yes |
| Command Center GPU idle fix (hidden window 25-33% to 0%) | claude/gifted-pascal | 44856ca | Yes (5ee2580) |
| Sections 8-10 milestone 1: trust fix, live weather, top-bar clock, effects popover, findable Maps | claude/sections-8-10-m1 | 2a2a040 (PR #7) | Yes (bcd8c35) |
| Sections 8-10 milestone 2: comms ingest core, echo fold, leased outbox, bridge smoke, WhatsApp ingester, wrap-up endpoint, calendar locations, trips/ETAs, maps socket, saved routes | claude/sections-8-10-m2 | c90924b (PR #8) | Yes (9a46031) |
| Overnight: Maps widget front end (Map / Upcoming / Saved tabs, trips with leave-by, saved routes with Delete? Yes/No, safe Google Maps links, phone hand-off logic) | claude/sections-8-10-m3 | 6acc15f (PR #10) | Yes (c134f9c); not in the running app until the next rebuild |
| Overnight: Brainstorm Talk pure helpers (talk intent, digest, wrap-up walk, destinations; no bulk approve, memory by reference only) | claude/sections-8-10-m3 | 0d72190 (PR #10) | Yes (c134f9c) |
| STATUS.md + scripts/update_status.py + AGENTS.md upkeep rule | claude/status-md-tracking | 691e280 | Yes, pushed to origin |
| Kill switch + options guard hardening (port of 46778f9 and 4 review rounds): held keys and held Enter can't trip it; the hotkey works in text fields; the ack wait never strips a filled entry's stop; options exits wait for TWS's ack; guard retries back off and never double an exit; the guard waits for the kill's own flatten; one live kill at a time. Round 4 (you said fix them, 11-27): another client's resting order never counts as cover (no naked short; the order is named); a failed halt is retried and reset always lands in ADVISORY; dry runs use their own client id (26); a second press waits for the running kill | claude/practical-elbakyan-0f96f1 | 5751989, e055457, ea09c98, 0330e8f, 5a1ce1a, 3215d66, 6fcd6cd, 5a55ebc (+ merge b0451af) | Yes (8647df7), pushed to origin; review round 5 confirmed all round-4 MEDIUMs fixed (1 new MEDIUM left, see Waiting on you). App UI live since the 16:25 restart; trading bridge restarted 17:17 on it (main checkout fast-forwarded to cf44451) |
| Sections 1-2 Comms + MCP registry | section-pass, section-pass-batch3 | f672898 | Yes (76e04da) |
| Section 3 Ops frozen | section-pass | 06e958c | Yes (76e04da) |
| Section 4 logins: survive restarts, phone approval, per-device sign-out | section-pass | 9c07592, aa6966a | Yes (76e04da) |
| 30-day Trash with Undo, E46 clock recovered | section-pass | 78e61b0 | Yes (76e04da) |
| Section 5 part: build pipeline cleanup (no Librarian, one status, archive) | section-pass | d94c6cd | Yes (76e04da) |
| Section 11 Finance (all but 11.10) | section-pass-batch3 | 5b59996 | Yes (6d1084b) |
| Sections 13 + 22 business profiles | section-pass-batch3 | 04b3201 | Yes (6d1084b) |
| Section 14.1-14.4 trading status, NYSE calendar; TWS opens at launch | section-pass-batch3 | c685250, 0a38444 | Yes (6d1084b) |
| Section 16 part: self-checking backups, hourly hygiene | section-pass-batch3 | 5a93471 | Yes (6d1084b) |
| Sections 19 + 24 power, standby, security | section-pass-batch3 | 0a59105 | Yes (6d1084b) |
| Sections 20-21 safe defaults, routing ownership | section-pass-batch3 | af2d427, 7f151c2 | Yes (6d1084b) |
| Review fixes: profiles sync safely, PIN step-up for business + finance | section-pass-batch3 | cebcdbf | Yes (6d1084b) |
| Merge fixes: Ops' contracting phrases go to Tony (Ops stays frozen); settings migrations v8-v10; TS router starts with Ops frozen | merge/section-pass-into-main | 6d1084b | Yes, pushed to origin |
| Director Part 1 (real Director, brief, shot list, intake, edit v2, review loop, hand-off UI) | director-suite | 0a315e1 to 74efc88 | Yes (76df04f) |
| Director Part 2 ComfyUI (GPU baton, templates, provenance); models downloaded | director-suite | a454ee3 | Yes (76df04f) |
| Director Part 1 quality fixes: per-clip framing, plan check before apply, one-page auto-fix, idea kept in Nic's words | director-suite | 45f715c, eeb2509, eff4f43 | Yes (76df04f) |
| Director chat system message kept byte-stable for prefix caching (STUDIO STATE moved to the last user message) | director-suite | this commit | Yes (5098ca3) |
| SDXL Turbo live test passed; harness runs with Command Center open (own crash marker) | director-suite | e0f4410, 6d3f9f5 | Yes (5098ca3) |
| Director sees timed transcript lines; clips open on the sentence; a fit-only revision no longer resolves a timing note | director-suite | 116fbb2 | Yes (5098ca3) |
| Part 3 UI: ComfyUI Generate panel, render queue, GPU pill, Re-roll/Tweak; note markers on the timeline; projects board; bin filters; Versions tab with restore and A/B Compare (contract in docs/proposals/director-suite-part3-contract.md). Phone review not built | director-suite | 202ae7c, 386203d | Yes (5098ca3) |
| A revision may move the cut only ±30% off the brief's length (run 10 halved a Reel); its summary now starts with the real length change | director-suite | see log | Yes (5098ca3) |
| Part 4: Scene Reader audition import (read-only, from a temp copy of its db; takes copied, never moved), sides drop, slate card, self-tape output. Part 5: Director reports to the inbox (brief ready, footage gaps, ComfyUI batch, review rounds) via publish_note, no voice/comms edits | director-suite | bd403c8 | Yes (5098ca3) |
| Director's LENGTH line states the plan band and, with a note open, the revision band | director-suite | 6575cc7 | Yes (5098ca3) |
| Part 6 small items: launcher presets, more versions from one cut, phone shot list, style memory (STYLE line), fill the gaps | director-suite | see log | Yes (5098ca3) |
| Length refusals name a concrete whole-line fix; live E2E retries a busy LM Studio turn once | director-suite | 74655ad, f900096 | Yes (5098ca3) |
| 11.10 Tony reads Finance (one read-only tool, finance summary endpoint) | section-pass-batch3 | 7166d26 | Yes (eefaf0a), pushed |
| Section 12 Phone book (grouped by area, linked across Finance, invoices, agencies, auditions, messages; .vcf import) | section-pass-batch3 | 3fe3468 | Yes (6d1084b) |
| Section 15 part: spaced-repetition flashcards, Today's lesson, curveball setting (off, not wired to Tony) | section-pass-batch3 | 763dab0, 4520f35 | Yes (with this merge), not pushed |
| Section 14.6 + 14.7: Discord rankings need 30 calls (Wilson bands); paper track record beside the backtest + SPY (display only) | section-pass-batch3 | 55030dd | Yes (with this merge), not pushed |
| Section 16.2 + 16.3 + 16.6: backup mirrors to a second drive (verified, keep-all), vault password banner + checklist, Tony's read-only `vault.search` | section-pass-batch3 | f138a9b, 4520f35 | Yes (with this merge), not pushed |
| S20.10 instant cues: time / date / weather / reminders with no model call; your own fast cues in Voice & Triggers | section-pass-batch3 | 5c80888 | Yes (with this merge), not pushed |
| Merge main (a0e730c) into director-suite, no conflicts | director-suite | 4e986f1 | Yes (with this merge) |
| Tony live-test fixes (11-27), 6 of 7: Gmail reads/searches Primary only (`category:primary in:inbox`) unless you name a tab; saved in Settings → Comms (new tab, default Primary only); each email line names sender, subject and inbox; prompt rule: never claim a read with no tool run; Gmail tab names in the Whisper hint list (one-time migration moves an unedited old default); internal labels like "Spoken reply" stripped before TTS; to-do adds ask "Add “…”?" with your exact words and save only on yes | claude/tony-live-test-fixes-5d85d5 | 1318759 | Yes (9d37071), pushed to origin; in the 0418649 rebuild the parroting session is restarting |
| Tony live-test fix 6, barge-in (you said build it): "hold on" is a hard stop like "stop" (start of a line only; "hold on a sec" too; a passive room listen still needs the wake word); talking over Tony while he's audible stops him at speech onset and drops the rest of the reply (never resumed or repeated; the bubble keeps what was written). Over a turn still thinking, he only ducks, as before | claude/tony-live-test-fixes-5d85d5 | e802ad3 | Yes (9d37071), pushed to origin; in the 0418649 rebuild the parroting session is restarting |
| Ops agent removed: its infra topics and Maps are Tony's, quotes / estimates stay Tony's (your call 11-26), frozen-Ops placeholder gone; one-time `ops-removed` os.json migration (backup first; dry run on the live 23:40 os.json: 5 sections change, roster 8) | claude/elated-kare-67e4c4 | 90ac158 | Yes (9c57359), not pushed; live since the 00:31 restart, os.json migrated (backup `os.json.bak-20261127-003126-ops-removed`) |
| Tony's read-only `system.status` tool: droplet (over NetBird), gateway, Bionic, STT, Kokoro, Docker, n8n, up/down + latency; status questions run it with no router call (phone turns included); never starts or changes anything | claude/unruffled-mayer-1247f9 | 6eae983 | Yes (merged 11-27 09:50 on top of PR #10), not pushed; app rebuild + live check in progress |
| S26: plan + Tony latency bench (`engine/bench_tony.py`; refuses unless Tony's model is loaded and the baton is free) | section-26-engine | 686860b | No |
| S26: pinned official llama.cpp b12317 CUDA 12.4 in `D:\llama.cpp\b12317` (sha256-pinned) + llama-server runner on :1238, off by default (`engine.json` enabled=false) | section-26-engine | 5a45469 | No |
| S26: model manager: lists the library, VRAM from nvidia-smi, GGUF-based fit check (Tony's 9B needs ~7.3 GB at 32k: 5.2 weights + 1.0 KV + 0.8 compute), refuses loads that don't fit | section-26-engine | 406619d | No |
| S26: document store (own SQLite, CPU nomic via the vault's `embed()`, hybrid search; the vault itself untouched) | section-26-engine | 92528ab | No |
| S26: AnythingLLM export + import, read-only on AnythingLLM. Export `G:\agentic-os-engine\data\engine\allm-export\20261127-101548` (11 workspaces, 227 chats, 7 docs, integrity ok); 7 docs -> 22 chunks, all embedded | section-26-engine | 101fd2a | No |
| S26: AnythingLLM inventory: 14 functions mapped to their gateway home (docs/section-26-allm-inventory.md); Gmail/Calendar already call Apps Script directly; phone has no AnythingLLM endpoint | section-26-engine | e1fe0c1 | No |
| S26: watchdog (restart a crashed llama-server with the same model, 3 restarts / 5 min limit, waits for the baton, never acts while off) | section-26-engine | d3d1993 | No |
| S26: Qwen template + tool-call checks; engine defaults thinking OFF (Qwen3.5's template ignores reasoning_effort) | section-26-engine | 08c0d0d | No |
| S26: `llamacpp` provider listed in dispatch.rs, never in any chain (test pins it) | section-26-engine | b05c691 | No |
| S26: resumable Hugging Face GGUF download + Recycle-Bin delete (typed confirm) | section-26-engine | 285d583 | No |
| S26: Settings -> Services -> Built-in engine card (status, VRAM, models + fit, load/unload, settings, download, delete); needs a rebuild to see | section-26-engine | 0162a7d | No |
| S26: gateway `/api/engine/*` (loopback only), boot hook, GPU baton yield/reclaim | section-26-engine | 24dbfe8 | No |
| S26: agent-table proposal from os.json + the export (read-only, not wired) | section-26-engine | 840aadc | No |
| S26: CPU-only smoke test of the real llama-server (no GPU): 3/3 live checks, first token 1.0 s on CPU | section-26-engine | 1569272 | No |
| S26: AnythingLLM export holds no API key or token in plain text (6/6 live secrets scrubbed, VACUUMed; new exports scrub automatically); gitignored; no Drive sync on this PC | section-26-engine | 47ae063 | No |
| S26: your tool owners in the agent proposal (Coder owns filesystem + fetch, Tony owns knowledge-graph writes, readers read-only; one writer per tool, tested) | section-26-engine | 145949e | No |
| S26: Tony's gateway prompt is the only Tony prompt; Booking takes the detailed Booking Desk prompt (to confirm) | section-26-engine | 95e021a | No |
| S26: Biz Ops shared prompt DRAFT (Acting, Contracting, BF Supplements sections by business tag); both business workspaces map to it | section-26-engine | 5a66c07 | No |
| S26: Biz Ops prompt builder (only the tagged business's section; refuses scope bleed) | section-26-engine | 5a6df42 | No |
| S26: **step 5 GPU benchmark** (engine vs LM Studio) with Tony restored exactly (same 6 load settings, answered in 1.7 s); VRAM estimate calibrated | section-26-engine | 7d08994 | No |
| S26: Designer reads the repo widget folders only; Booking's future access recorded (read-only WhatsApp, draft-only Gmail, Tony owns both; stays frozen) | section-26-engine | f2e8545 | No |
| S26: Drive sync never uploads the AnythingLLM export, `data/engine` or backup archives (`never_syncs`, tested); OneDrive covers only your user folders, not G: | section-26-engine | acbad0b | No |
| S26: agent table carries the 4 built-in role prompts verbatim (from agent_prompts.rs) | section-26-engine | 96a13a6 | No |
| S26: **gateway agents run their MCP-registry tools** under Nic's policy (owner / read / draft, registry read-only, permissions, kill switch, folders, no money tools); live CPU check: Director listed its projects, a read outside was refused; switch `route_agents` OFF | section-26-engine | f63a78b | No |
| S26: **thread store** for gateway agents; 227 AnythingLLM chats archived as 32 threads (history only, Finance never imported) | section-26-engine | 6d73548 | No |
| S26: **document ingest**: Tony-only notes + memory-scroll sync into the doc store (5 scrolls in) | section-26-engine | b3d31e5 | No |
| S26: **gateway Tony's switch to the engine**, built and tested behind `route_tony` (OFF; with it off Tony's path is unchanged) | section-26-engine | 756feda | No |
| S26: **desktop Tony's chat switch** behind `route_tony` (OFF): chat chain, streaming, director, status tool, Language Hub, compaction, builder intake; ComfyUI GPU hand-off yields / reclaims the engine | section-26-engine | cff8257 | No |
| S26: **Settings → Engine / Models** tab: Engine on / Route Tony / Gateway agents switches, where chat and memory run, Test reply (first word + total), last benchmark, Set as Tony's model, load blocked when it won't fit | section-26-engine | aee7208 | No |
| S26: **Tony's fast path** (`fastpath.json`, all OFF): small talk skips tools, instant time / date / weather / PC-stats answers with no model run, stats cache (CPU, RAM, GPU, VRAM, GPU temp every 5 s; weather every 10 min) | section-26-engine | 2b44e0f | No |
| S26: engine keeper: the app starts the engine sidecar again after a reboot when the engine is on and nothing serves `/api/engine/*`; voice latency measured per stage (handoff table) | section-26-engine | (this commit) | No |
| S26: app rebuilt and restarted from the worktree (origin/main 3d2e38d merged first); connection check 24 pass, 1 expected warn | section-26-engine | 2b44e0f | No |
| S33 Tony vision: on-demand VL model on the built-in engine (:1239, idle unload, Tony swap via the baton, keep-loaded option), `/api/engine/vision/*` + phone `/api/vision/look`, Tony's `vision.look` tool, Point and ask widget, Settings → Engine / Models → Vision card, Finance OCR through it; Vision on since 11-28 20:20 | claude/tony-vision-point-ask-714932 | 5c148b0, fa3aa3d | Yes (11bcb11), pushed |
| Section 5 cleanup: no Librarian in the build chain, one true build status, archive | section-pass | d94c6cd | Yes (f555484), pushed |
| Section 6 home grid: push-aside, widget drawer, page presets, widget looks, tap to focus, icons + windows | section-pass | b5b98ee, 604c334 | Yes (f555484), pushed |
| Everything-is-customizable rule (AGENTS.md) + shared layout plan (docs/shared-layout-plan.md) | section-pass | 76eb094 | Yes (f555484), pushed |
| Layout step 1: shared layout engine for every page, Reset this page / all pages / Undo, per-mode layouts, safety controls locked (kill switches, Tony's stop, confirmations) | section-pass | b51b7a7 (+ main merged in af74985) | Yes (f555484), pushed |
| Layout step 2: Settings → Appearance: design tokens, Reset to default first (Undo), page overrides, 4 + saved themes, live preview, export / import of layouts + themes | section-pass | 7f69d01 | Yes (f555484), pushed |
| Layout step 3: widget builder: brief checklist, interactive widgets built by the Play Place pipeline, every point verified in a real browser, style kit; fortune cookie tested on the checking side | section-pass | 9d02fa4 | Yes (f555484), pushed |
| Layout step 4, page 1: Play Place on the shared layout (panels, per mode, Reset, deep links reveal their panel) | section-pass | 675571e | Yes (f555484), pushed |
| Layout step 4, page 2: Agents on the shared layout (threads, conversation, reports, library) | section-pass | 9364ec3 | Yes (f555484), pushed |
| Layout step 4, pages 3-6: Comms, Operations, Finance, Trading on the shared layout (Trading's execution desk / kill switch locked); icon windows open full size, charts fill their panel | section-pass | 5825204, 8430a52, 68e1c2b, cbc9d7f, e757697 | Yes (f555484), pushed |
| Layout step 4, page 7: Settings on the shared layout (your pick: tab bar + one content panel) | section-pass | d445421 | Yes (f555484), pushed |
| Layout step 4, pages 8-11: Language Hub, Vault, Wallpapers, System Map (Blueprint) on the shared layout | section-pass | 5488588, de2a4bd, c0b088f, a597bb0 | Yes (f555484), pushed |
| Layout step 5: window options: float, pin on top, click-through (safety controls always on top, on the board, never click-through); native pop-out parked | section-pass | 52938a5 | Yes (f555484), pushed |
| Layout step 6: phone sync of layouts and themes through the gateway (desktop shares on change; phone follows, keeps its page, never mid-edit; 'Follow the desktop' switch) | section-pass | 74f9e0d | Yes (f555484), pushed |
| Fortune-cookie live build (section-pass app, 11-27 10:06-10:25): every brief point reached the verifier and the widget used the style kit; it went to Repair because click probes on its SVG cookie misfired (checker bug, fixed) and the local verifier quoted code not in the page | section-pass | 96829e3 | Yes (f555484), pushed |
| Build checks catch an animation that never shows (style values the browser rejects, e.g. the cookie's clip-path; elements with click handlers are clicked in the smoke) | section-pass | febc6e9 | Yes (f555484), pushed |
| Phone APK rebuilt from main 4866634 (arm64 debug, 431 MB) and installed on the S22 over the 11-25 build: same signing key, so app data and the gateway token are kept | claude/phone-apk-agentic-os-764f34 | 4866634 (no code change) | Yes, built from main |
| UI fixes 1: sub-pages for every section (tabs, swipe, Ctrl+Alt+arrows, Move to page, per-page Add panel) | claude/ui-fixes-round-4f8159 | 2eccbda | Yes (main daabcf8), pushed |
| UI fixes 2: live pop-up characters, Gabagool coins mascot first (overlay layer, mute / hide / frequency, safety-control avoidance) | claude/ui-fixes-round-4f8159 | 80b180b | Yes (main daabcf8), pushed |
| UI fixes 3: fortune cookie rebuilt (real crack animation, daily fortune, history, lucky numbers); staging copy updated, still in Repair until Nic promotes | claude/ui-fixes-round-4f8159 | 17969b1 | Yes (main daabcf8), pushed |
| UI fixes 4: Play Place steers back (kind, pitch, sharp questions, brief, taste profile) | claude/ui-fixes-round-4f8159 | 75b9e74 | Yes (main daabcf8), pushed |
| UI fixes 5: widget tap animations (global switch, per-widget style + strength, reduced motion) | claude/ui-fixes-round-4f8159 | d6bb57d | Yes (main daabcf8), pushed |
| Coin mascot: occasional pop-ins from the screen edge (quiet during calls / typing / full screen / Trading / DND; click for menu) | claude/ui-fixes-round-4f8159 | 0a4e2dc | Yes (main daabcf8), pushed |
| Section 25 quick login: phone-style keypad (big keys, keyboard digits work anywhere, dots fill, unlocks on the last digit; an OK key shows only until the PIN's length is known). Windows Hello and "Log in with my phone" stay above it as the faster options. Wrong PINs: from the 3rd in a row a short growing pause (5 s, 10 s...), then the existing 5-min lockout at 5; every failure is audited as before. Argon2id unchanged; only the PIN length is kept, tied to a hash of the current PIN hash and written after a correct entry | claude/login-widget-navigation-8ae672 | dccd67d | Yes (bce147b), not pushed |
| Widgets as app icons, follow-up: icon mode, badges and movable / resizable pop-up windows were already in main (section-pass). Added: a Show / Hide badge choice per widget (Edit layout → Look → Badge), live values on two more icons (System: CPU %, Notes: how many), and several pop-ups open at once on the phone (one full-screen sheet with a strip to switch to the others) | claude/login-widget-navigation-8ae672 | 879b0e9 | Yes (bce147b), not pushed |
| Hold-to-switch (Section 7 follow-up), on the phone's bottom bar (Tony's button untouched): press and hold anywhere on the bar, slide up through every section and the home page's named pages, let go to land there; a light buzz as each item passes. Let go without reaching the list and it stays open for taps; More → Switch list opens the same list (the tap way, Esc closes). New Settings → Appearance → Navigation card: order and show / hide sections (Settings can't be hidden), named pages on/off, hold on/off, Reset; the side rail and More follow the same list. Android VIBRATE permission added for the buzz (takes effect at the next APK build) | claude/login-widget-navigation-8ae672 | 101b292 | Yes (bce147b), not pushed |
| Section 27.1 Share to Tony: "Send to Tony" in Android's share sheet (photos, receipts, PDFs, scripts, videos, links, text; one or several). Files are copied into the app's private cache only; a confirm card shows each item with where it goes (changeable): photos / bills → Finance scan (opens the Scan panel, read by the local vision model), scripts → Scene Reader, videos / audio → Director media, links / text → Idea board. Cancel deletes the cached copies. Gateway: video uploads allowed up to 100 MB (photos / PDFs stay 15 MB) | claude/login-widget-navigation-8ae672 | b820115 | Yes (bce147b), not pushed |
| Section 27.2 smart notifications: one Android channel per category (approvals, trading urgent, agent reports, payments owed to you, unpaid commissions, booking emails, security), each on/off in Settings → Comms → Phone notifications (security always on). Quick actions: Open, Snooze 1 h, Reply (opens the app with your text ready, never sends from the shade), Approve (opens the fingerprint card). The desktop forwards new agent reports and urgent trading alerts to the phone's alert inbox (switch on the same card); the phone checks money owed (due / overdue), commissions unpaid 2+ weeks and new bookings every 15 min and when opened, at most once a day each | claude/login-widget-navigation-8ae672 | see branch | Yes (bce147b), not pushed |
| Section 27.5 location reminders (phone, opt-in, off by default: Settings → Comms → Phone notifications): while the app is open it compares the phone's position, on the phone only, with the places of today's bookings, auditions and job sites. Arriving (within 150 m) at a job site or booking shows its details; leaving an audition (past 300 m, after 5+ min there) offers "Log it", which marks it done in Audition & production (or adds it). New notification category "Location reminders". Not in the background yet (needs a native service) | claude/login-widget-navigation-8ae672 | see branch | Yes (bce147b), not pushed |
| Section 28 Gabagool coins: tell Tony you finished something (task, workout, audition / self-tape, job, invoice sent, lines learned, a good day) and you earn coins (amounts per kind in Settings → Business); daily power-ups at 3 / 5 / 10 things, streak bonuses at 3 / 7 / 14 / 30 days. Questions, plans and "haven't" lines never count; it never changes what Tony does with the line. "Just for me" fund = your % of every income payment (default 10 %); coins unlock it ($1 per coin by default); "Treat yourself" asks to confirm, then logs a Personal "Just for me" expense in Finance. Points only, no penalties, pause and rename in Settings. Easter egg: Finance's Overview shows only "Gabagool coins: 0" until the first coin, the secret phrase ("where are my gabagool coins", "show me the gabagool") or Gabagool mode; then the mascot (the existing Gabagool character) pops in, and the coins open from that line and as a widget (hidden from the drawer until found). Shared phone ↔ desktop through the gateway (kv "gabagool-coins") | claude/login-widget-navigation-8ae672 | f06571e | Yes (103c5a9), not pushed |

## 2. In progress

| Session | Working on | Current step |
|---|---|---|
| Login, widgets, phone navigation (claude/login-widget-navigation-8ae672) | Merged into main (11-28, your go): bce147b, then Section 28 coins in the next merge; not pushed by this session | Done: Section 25 keypad, widget app icons, hold-to-switch (wheel, magnifier, haptics), page edge handle + swipes, 27.1 share, 27.2 notifications, 27.5 location reminders, 27.6 saver, Mortadella stats, camera + typed pairing code, Gabagoul rename, real map + Tony routes + phone hand-off, floating map. Next: Section 28 coins, then the Section 29 plan (wait for your OK). The S22 runs this branch's APK (8129281); the desktop app and gateway still run the code from before the merge |
| Tony live-test fixes | All 7 fixes | Merged into main (9d37071). The "Stop Tony parroting" session is rebuilding from main 0418649 and restarting the app; it will check Tony afterwards. Pushed to origin |
| Gabagoul functional pass (section-pass) | Merged into main (f555484) and pushed, 11-27 | Done. Open items are under Waiting on you (fortune-cookie rerun, pop-out windows, hold-to-switch, Play Place redesign, Brainstorm and Director pages). Clean |
| Gabagoul functional pass (section-pass-batch3) | Overnight 11-27 batch (15, 14.6-14.7, 16.2/16.3/16.6, S20.10) | Merged into main, not pushed. Left: 21 setup walkthroughs; parked items below |
| Director suite build | Merged into main (5098ca3) and pushed to origin | Next: your decisions in section 3 (voice, phone review, Scene Reader, face check, Part 6/7 go-ahead) |
| Communications page and brainstorming | Sections 8-10 overnight (branch claude/sections-8-10-m3) | Merged to main as PR #10 (c134f9c). Done: Maps 3, 9, 10, 11 (pure part); Brainstorm 8. The rest is parked (see Waiting on you) |
| Stop the UI burning GPU | Done | Kill switch merged (8647df7), pushed, app restarted 16:25 on 8647df7 (hidden: GPU 0.00%), bridge restarted 17:17 on the new code. Nothing in flight |
| Make run_all.py run every trading test | Trading test gate | Finding why the gate takes 9 min (550 s). Uncommitted |
| Port 46778f9 / kill switch (practical-elbakyan) | Done; session closed | Round 4 fixed in 5a55ebc; merged into main by the GPU session. Round-5 follow-ups listed under Waiting on you |
| Section 33 Tony Vision (claude/tony-vision-point-ask-714932) | Live 11-29 13:05: Tony's own model + projector; gateway + app restarted on main 4b39c50 (not pushed) | Waiting on you: try it by voice and on the phone |
| Tony honesty fixes (claude/tony-honesty-6769c2) | 6 test-drive fixes + live-eval fixes, all on | Merged into main 528fcd0 and pushed, app rebuilt + restarted, gateway on main with the engine. Done |
| Section 26 engine (section-26-engine, worktree G:\agentic-os-engine) | Built-in llama.cpp engine beside LM Studio / AnythingLLM, off | Stopped at a clean commit with a handoff (top of this page). Waiting on you: GPU bench, rebuild, questions |

## 3. Waiting on you
- **S33 Tony Vision:** live on the desktop (11-29 13:05). Try it by voice; push main? Phone APK installed 13:09. TWS was launched by the gateway restart and may be waiting at its login. Merge `fix/bionic-skip-tony-on-engine`?
- **S33 receipts:** the Finance approval tiers aren't built yet, so a receipt from Point and ask always asks first ("Log $X at Y?"), saves it unverified, and offers Undo. Keep that until the tiers land?
- **Tony honesty (11-28):** (1) Tony's live mode is **Learning**, which runs no tools at all, so he can't check mail or calendar until you switch him (Operations / Executive). (2) Google Calendar isn't connected on this PC (Settings → Integrations), so every calendar ask says so. (4) The Gmail connector in Claude's own settings needs reconnecting (not Tony's; only used for testing). (5) Smart end of turn is on by default; if it waits too long, switch it off or try Patient mode off in Voice detection.
- Section 29 (signatures + ID vault): plan `command center/docs/section-29-vault-plan.md`, approved as recommended 11-28 (D1-D6). Steps 1-4 merged into main (11-28, your go; not pushed); live after a desktop rebuild. No real documents stored. Done: step 1 encrypted core (24639e8); step 2 the Signatures and IDs screen in Settings → Business (set up with PIN / Hello and a one-time recovery code, open with the same keypad, add IDs front + back with expiry and reminder, signatures drawn / typed / uploaded, view from memory with the window hidden from screenshots, delete with a second press, Lock, Open Google Wallet). Checked in the browser against an in-memory stand-in with SAMPLE data; the real Rust side only runs after a desktop rebuild. Step 3: watermarked export ("For [purpose] only, [date]" across the image + a band; PDF with every side or PNG of the front), only after a confirmation card, saved to Downloads and logged with its purpose; ID expiry reminders on the desktop (new "ID expiry reminders" notification category; category + expiry only); Tony's read-only `vault.ids` tool (category + expiry only, Tony only). Step 4 backups: the nightly backup already copies vault\ids (still encrypted) into the 14 dated app-data backups on D:; restoring on another PC needs the printed recovery code (Settings → Business shows a Restore box when the key isn't on the PC); Google Drive uploads refuse any vault file. Step 5 phone (on the branch, not merged; needs a desktop rebuild, a gateway restart and an APK to try): off unless you switch it on in the vault's new Phone box. View-only: the phone asks for its fingerprint or PIN, signs the request with the pairing key, and the PC answers sealed end to end (the gateway only relays ciphertext for a minute). The PC must be on with the app running, but needn't be unlocked. Keep on this phone is opt-in per ID, and only if the PC allows it: encrypted in the app's private storage with an Android Keystore key that needs the fingerprint or phone PIN, excluded from Android backup, never in the gallery. Wipe the phone's copy: a signed order the phone obeys on its next contact and confirms. It also deletes itself after 30 days without reaching the PC, and when the PC turns keeping off. Screenshots are blocked while an ID is shown. APK with step 5 installed on the S22 11-29 12:02. Merged into main 5ee0ab9 (11-29, your go; not pushed); gateway restarted from main 12:22 (pid 32512, vault routes answer; Tony's engine kept, llama-server 28512 healthy) and the app rebuilt from main and restarted 12:26 (pid 20080). Not yet tried end to end with the phone.
- Login / widgets / phone branch, merged into main bce147b (not pushed): (1) Push main? (2) To make it live: restart the gateway (Mortadella stats, typed pairing code, 100 MB phone videos) and rebuild + restart the desktop app (keypad lock screen, forwarded agent reports, Tony routes opening the Maps widget, the Gabagoul name, "To my phone"); same steps as the 14:57 restart. (3) Shared scripts and Director media land in Documents tagged for Scene Reader / the Director; those pages don't list them yet (other sessions own them). (4) Location reminders only run while the app is open (background needs a native service).
- Lock-screen quick launch (claude/lock-screen-quick-launch): the S22 has the APK (11-28 14:50). (1) Open the app once unlocked. (2) Settings → Advanced features → Side button → Double press → Open app → Tony quick 1. (3) Second gesture: Good Lock → install RegiStar → Back-Tap → Double tap → Open app → Tony quick 2 (or Side button → Press and hold, if it lists apps). (4) The gateway and the desktop app need a restart onto this branch's code before the lock-screen token can be issued and before the desktop holds lock-screen turns to no tools; until then Tony can't be reached from the lock screen (it fails closed). Merge into the phone-fixes branch / main when you say.
- Login / widgets / phone branch (claude/login-widget-navigation-8ae672): (1) The S22 now runs this branch's APK. Android may be asking to allow notifications: tap Allow. Then try it: share a photo or a link from another app → "Send to Tony"; hold the bottom bar and slide. The desktop app still runs main, so the PC keypad and forwarded reports wait for a desktop rebuild. (2) Shared videos need the gateway restart (already pending for Finance records) to lift the 15 MB cap to 100 MB. (3) Shared scripts and Director media land in Documents tagged for Scene Reader / the Director; the Director page and Scene Reader don't list them yet (other sessions own those pages). (4) Merge into main when you say.
- Director length hint may suggest moving a clip's START earlier (run 14 had no out point free, so it suggested opening clip 1 on the line before). Keep, or out points only?
- Director picks moments from the transcript alone, so a cut can miss Nic's face (run 15 was one acted scene under narration). Want a face/person check in media-forge (local, CPU) feeding the context?
- Director Part 6 larger items need your call before building: talk-to-edit (new incremental actions), three speeds incl. Full AI, storyboard first, performance-aware comping (needs Scene Reader data), NetBird private link (gateway), Instagram posting (hosting), tool pill (agents.rs). Part 7 boosters not started.
- Director voice (Part 5): pick an ElevenLabs voice for the Director (agentVoices.director); voice settings are shared core, so not set.
- Scene Reader link (Part 4): its app has no HTTP endpoint; the card shows when Studio TTS (:5123) answers. Import reads %APPDATA%\com.scenereader.dev (copy only). OK, or want a real export endpoint in Scene Reader (its repo)?
- Director Part 3 contract questions (defaults picked, change any): (1) ComfyUI policy select sits on the Queue card and applies to every project; (2) Re-roll of a style-transfer whose job was pruned from the queue is disabled; (3) Restore is offered only from the Versions tab.
- Director Part 3 phone review needs a gateway (server.py) /api/media proxy behind the security gate: shared core, so not built. OK to build it?

**Questions for Nic (Section 26, section-26-engine)** (answers through your 2nd 11-27 message are applied; these are my calls for you to review)
- S26 fast path: you asked for "what's pending" as an instant answer, but on 11-27 you decided it stays Tony's live Finance read, and money code is off limits for me. I left it as is. Say if you want it changed.
- S26: to use the Engine / Models model list, Test reply and turning the engine on, the gateway has to run this branch. Merge it, or restart the gateway from `G:\agentic-os-engine`?
- **Biz Ops draft, my calls on its 4 questions (kept UNUSED until you approve):** (1) Name "Biz Ops" and the old workspaces' tone: kept, because the scope rules are already proven in the two live workspaces and one name across businesses keeps routing simple. (2) Acting: casting posts and Gmail drafts stay with the **Booking Desk**, so Biz Ops points there. Booking already owns that flow and its templates, and two agents drafting the same emails would double up. (3) Section title **"BF Supplements"**, since that's what you call it; the registry name stays "Supplements & E-Commerce" for matching. (4) `instagram`: Biz Ops keeps it **read-only / draft posts only**, never posts; same pattern as Booking's draft-only Gmail.
- Play Place has no assets folder in the repo (its items live in the gateway's shared store, next to the vault), so Designer gets only `command center\src\widgets` and `recovered-widgets`. Name a Play Place folder if you want one added.
- Engine tuning (optional): the engine's first-token tail is worse than LM Studio's (p90 1.61 s vs 0.27 s back to back), most likely prompt-cache misses across its 2 slots. Each tuning run unloads Tony for ~3 min (Bionic's reload took 100 s). OK to try `--cache-ram` / one unified KV slot set in one more run when the GPU is idle?


**Decisions**
- section-pass converted Comms and Operations to the shared layout. The Communications/brainstorming and Remove-Ops sessions also touch those pages: expect merge conflicts in `CommsSection.tsx` / `OperationsSection.tsx`; Brainstorm and Director were left alone for them.
- section-pass (now in main): fortune-cookie rerun wanted LATER (Nic, 11-27): when you say go, rebuild main, restart the app on it, then you send Fix on the Fortune cookie tile (Tony in Builder).
- section-pass, parked for you: (1) native pop-out windows for panels (need a section-pass app build to test); (2) Section 7 hold-to-switch on Tony's button (that button is also Tony's stop, a safety control: your call how it should work); (3) Play Place redesign (Section 5: you asked to see the plan first); (4) Brainstorm and Director pages on the shared layout (other sessions own them).
- Parked overnight (safety or hardware): 14.5 Full auto gate (PIN + phone approval, live-trading control), 14.8 IBKR data everywhere, 14.9; 15.2 camera translate (phone), 15.3 pronunciation (GPU Whisper), 15.4 accents (Scene Reader), 15.7 vocabulary images (ComfyUI); 16.3 recovery key (would change the vault encryption); wiring language curveballs into Tony's turn.
- Instant cues: "what's pending" deliberately stays Tony's Finance read (live data); only reminders / to-do are instant.
- Tony live-test fixes (all 7, merged into main 11-27 on your go). Choices I made overnight (safest option each time):
  - Barge-in (fix 6) is built (your go, 11-27). Trade-off to watch on speakers: a cough, or Tony's own voice leaking into the mic, now cuts him off too. The barge-in listen's stricter trigger is unchanged. A hold ("whoa") over his voice now holds your thought, but there's no paused reply left to resume.
  - The booking-mail scan keeps its own query from your instruction file (it already excludes Promotions and Social); only reads and searches got the Primary scope.
  - To-dos had no store, so a confirmed to-do goes to the Ideas & Tasks ledger (Play Place) as a parked item tagged `todo`. Parked items start nothing. In Learning mode a to-do line still goes to Tony's model (Learning skips local intents).
  - The to-do prompt rule rides only on a turn that mentions a to-do, because Tony's system prompt is at its 3,500-char budget. I didn't raise the budget.
  - "Promotions" in the Whisper hints: added as "Inbox: Primary tab, Promotions tab, Social tab, Updates tab, Forums tab." The paired "X tab" wording keeps a spoken list of tab names from being dropped as a prompt echo. The hint cap went from 220 to 280 chars. The live faster-whisper entry still holds the old default, so a one-time migration swaps it on the next app start. An edited prompt is kept.
  - A Gmail query that names another mailbox (`in:sent`, `in:drafts`, `label:Clients`…) runs as given, not Primary-scoped. "My primary inbox" wins over a saved "All inboxes".
  - After a spoken local reply (to-do question, timer, reminder), the normal follow-up listen now opens, so a plain "yes" answers the to-do without the wake word. It's the same as every other spoken reply.
  - A 4-agent review plus a skeptic pass found 9 real issues in my first cut. All are fixed and tested.
- Sections 8-10: after the next app rebuild, look at the Maps widget Upcoming and Saved tabs (not yet checked in a running app).
- Sections 8-10 contract `features/maps/contract.ts` is a DRAFT: approve to lock it.
- Sections 8-10 parked because they touch safety controls (your call): confirmation-card options (Brainstorm 9, `gate.ts` / ConfirmCard) and the auto-dispatch taint rule (Comms 4, `tony_dispatch.rs`).
- Sections 8-10 parked because another session owns the code: Comms screens (Comms 9; the phone-book session is in CommsSection) and the Director Ideas board (Brainstorm 14, Director page).
- Sections 8-10 parked for the app or the phone: wire the Maps hand-off listener into `App.tsx`; add `maps_trips` + trip-words to `platform.ts` NativeCommands; Android work (Comms 6-8, Maps 4 + 12, Brainstorm 12, one APK); voice Talk (Brainstorm 2, 3, 7, 10, 11, 13).
- Sections 8-10 overnight defaults I picked (safest each time): phone and narrow widgets open on Upcoming, the PC on Map; location only on a tap of "Use my location" (desktop); hand-offs refused unless every link is an https Google Maps link, and the opened link is rebuilt from coordinates; hand-off TTL 30 min (2 min clock skew); trips and seen hand-offs kept in memory only (addresses); refresh 5 min desktop / 2 min gateway / 10 min after an error; wrap phrases count only as a whole line; in Talk only cut / hold / "Tony, end talk" act; memory items only from Nic's lines and only by reference; "later" in the walk leaves an item pending; talk digest never labels Tony's words as Nic's.
- **Kill switch / options guard** (`claude/practical-elbakyan-0f96f1`): round 4 is fixed in 5a55ebc (you said "fix them now"). Review round 5 (GPU session) confirmed all 3 round-4 MEDIUMs fixed and merged it into main. **The trading bridge needs a restart to load it** (not done: your call). Things to know:
  - A manual order in TWS on an expiring option leg is now named in the guard's report (and audited). If it sits on a short leg, the guard keeps the long legs until you cancel or replace it.
  - Dry runs (09:00 health check, the UI button) now connect as client id 26. Set `IBKR_CLIENT_ID_KILL_DRY` if 26 is taken on your TWS.
  - A second E-stop press during a kill waits for it. It runs again only if the first never connected. If the first connected but failed, the press reports that and sends nothing; then run `python trading/kill_switch.py`.
  Not fixed:
  - Normal guard passes still net against an open-order list the bridge hasn't confirmed (openOrdersAt missing).
  - Unlock-disabled-mid-kill has no render test; the server's refusal is tested.
  - The hotkey doesn't read the in-flight count; the desk serializes kills, and the toast says "already running".
  - An unfilled closed_stop LMT exit is never re-armed (predates this work).
  - TWS's take-profit handling when a partly filled entry is cancelled is unconfirmed.
  - Real Windows key-repeat inside WebView2 is untested (only CDP key events).
  Round-5 follow-ups (port session closed; full findings `kill-switch-review-round5-5a55ebc.json` in the GPU session's notes folder):
  - MEDIUM: a premium stop partly held back by a manual resting SELL (e.g. GTC SELL 1 of 2 at 9.50) sells only the rest, is marked closed_stop and reports nothing; the held-back contract is never re-checked. Still safer than before (no over-sell).
  - Low: a kill that raises after its network steps (audit or incident write) counts as "never connected", so a waiting second press re-runs it; the rerun rule should be "placed no KILL- order".
  - Low: the stand-down doesn't stop Engine A's auto scan; reset() unlinks the lock before its ADVISORY write lands.
  - Low: untested: closes_now side-only / size-only checks, Unlock-disabled-mid-kill, red-button toast titles.
- System Python: `ib_async` 2.1.0 is installed (you asked). pip downgraded `tzdata` from 2026.6 to 2025.3 (ib_async pins <2026). The gateway runs on system Python and uses the 2025.3 time-zone rules after its next restart.
- Ops removal: the AnythingLLM `ops` workspace (0 threads) is left in place, unmapped. Delete it in AnythingLLM?
- The running app (restarted 11-27 16:25 by the GPU session) is main 8647df7: everything on main up to 4e69152 (section-pass-batch3 overnight batch included) plus the kill switch + options guard hardening. The earlier checks still apply: Settings has a Comms tab set to "Primary only"; "check my email" reads Primary only; "add Melissa Lee invoice to my to-do list" asks before it saves; saying "hold on" while Tony talks stops him.
- Trading bridge restarted 11-27 17:17 (your OK) on the new kill-switch / options-guard code: the main checkout (G:gentic os, feat/language-hub) was fast-forwarded to main cf44451 first; reconnected to TWS paper as client 11 in 3 s and publishes openOrdersAt. The gateway was not restarted: it still runs its older loaded code until its next restart (already pending above for Finance records).
- Check in the running app (00:31 build): pair a phone by QR then approve with the 2-digit code; phone captions with Live captions on; a wrong-token phone gets 401 and an unknown-device alert.
- Security card now limits idle lock to 5-120 min and re-verify to 30-720 min.
- Tony's Tier-1 memory holds dozens of copies of the six latency-test lines. They're harmless now, but prune them?
- `hermes-output-cleanup` (15f2ceb, Nov 18): rebase and merge, or drop?
- Approve the run_all.py commit once the 9-min answer is in.
- OK to run the WhatsApp bridge port patch script.
- Director: Instagram public hosting approach; ElevenLabs voice for the Director (later).
- Is `D:\Art Apps\agentic os\brain` still real? The old D: copy looks stale.

**Manual steps**
- After the next rebuild + restart: set a mirror folder on another drive (Vault, Second copies), press Re-index vault, re-run the Engine R evaluation (fills the track record's spread).
- Ops removal: done live. The Ops lines are out of handoff-cues.json and the STT hint (backups `*.20261126-231018-before-ops-removal`), and os.json was migrated at the 00:31 restart (backup `os.json.bak-20261127-003126-ops-removed`).
- Phone: the S22 has the APK from main 4866634 (installed 11-27 18:01). Unlock it and open the app to check it looks right (it launched with the screen locked). Later rebuild with camera permission for QR pairing.
- S22: turn off RCS "Chat features"; set up a device session on the S22 and the PC.
- TWS: log in by hand after each reboot and at IBKR's weekly re-login. Keep "Read-Only API" unticked.
- Director/ComfyUI: copy the SDXL Turbo checkpoint (6.5 GB) from D: (HDD) to an SSD folder? Its read from D: is most of the 80 s render; on SSD a still should take seconds. Parked: moving model files is your call.
- Restart the gateway (new Finance records won't save until then). Bionic runs elevated, so only you can quit it.
- Queue the E46 rebuild in Play Place (steps in `docs/e46-clock-spec-note.md`).
- Before the next "Sync to AnythingLLM": grant the MCP servers you use directly, or it turns their auto-start off.

**Keys, accounts, settings**
- Renew Instagram token. Create n8n API key. Meta business verification (for 8.3). Firebase only if you want phone push.
- Real HST number, home address, vault password (print the recovery copy), "Finish setup" on the Acting business card.

## 4. Not started

**Section-by-Section Pass** (master list: `docs/gabagoul-section-by-section-pass.md`, old text copy `.txt.old`; per-item evidence in **`CURATOR_REPORT.md`**, checked against the code 11-30). Sections 1-4, 6, 12, 22, 24, 25, 28, 33 are done; 6 and 23 are NOT "not started" (6 done bar 6.5 by design and 6.11; 23 partial, its tokens / themes landed as Layout step 2). What's left, by section:
- 5 rest: 5.5 one pipeline + 5.10-5.15 (Play Place redesign, parked until Nic sees the plan), 5.8 Designer + ComfyUI (GPU), 5.12 variations
- 6.11 builder picks frameless itself; 6.5 Audition auto-fill (waits on routing, by design)
- 7.2 default assistant, 7.4 pre-warm + ready buzz, 7.5 tile / home widget (Android)
- 8: Android SMS / call / notification listener, IG + Messenger tabs, Meta API, dispatch taint rule (parked: safety)
- 9: Talk mode UI, wrap-up send-to, Listen/Talk switch, E46 clock as a widget
- 10.4 Maps: hand-off listener wiring, Android NavPlugin, location permission
- 11.20 per-job self / subbed records (STATUS said all of 11 was done)
- 13.2 routing by business inbox
- 14.5, 14.8 Trading (parked: safety / IBKR). 14.9 is built (`trading/analyst.py`, `PendingCard`)
- 15.2-15.4, 15.7 (parked); 15.6 curveballs not wired into Tony
- 16.2 encrypted cloud copy, 16.3 recovery key (parked), 16.5 lock the toggles until a verified harvest
- 17: drag / pin / groups / labels in the side panel, wallpapers on the gateway, ComfyUI generate (17.4 done)
- 18: shared status model, one visual language + detail panel, frozen / Librarian / Acting, hop timings, tokens (18.5, 18.6 done)
- 19.3 gateway start at boot without the app
- 20.5 caption model test (GPU), 20.8 timeouts, 20.14 incomplete model cleanup
- 21: Instagram reconnect + expiry reminder, Calendar shown twice, Maps home setting + saved places, IBKR-first data (parked), n8n walkthrough (needs key), Drive landing check
- 23: bold / shadow, Stitch + teal-amber presets, scrollbar size, looks per named page, mantras follow the mode, top bar chips
- 26 rest: desktop bridge, vault / docstore join (Nic), AnythingLLM uninstall (Nic), launcher
- 27.3 = 27C offline, 27.5 background location, 27B launcher presets (Android)
- 28.5 mascot level-ups; 29.1 signatures into PDFs / invoices / email
- 32 Trading chart workspace (mostly not started)
- Extras: Droplet control + snapshot report (only read-only status built), Learned instant cues (not started)

**Director Suite**
- 1.6 public hosting for Instagram
- B-roll template (no video model yet)
- Part 3: Projects board, Generate panel and render queue, Versions with A/B compare, phone review
- Part 4 Scene Reader link
- Part 5 Voice/comms
- Part 6 Studio features (tool pill and darker panels already done)
- Part 7 Creative boosters

**Scene Reader** (`C:\Scene-Reader\docs\roadmap.md`, idle since 11-22)
- Reader: speed, pauses, per-character voices, better prep
- Voiceover: record takes, sync to script, save/reuse
- Sound design: ambient soundscapes
- Improv: environment sound triggers, local LLM partner
- Models plan
- Note: the "+ Beat" control from 11-22 doesn't appear as its own commit. Check that it landed.

## 5. Test results

| Suite | Latest | Where / when |
|---|---|---|
| Section 29 step 5 phone (claude/login-widget-navigation-8ae672) | tsc clean; vitest 3,680/3,680; security pytest 17/17; cargo lib 1,780 pass, 2 known CRLF (allm, buildhub); Android target `cargo check` clean; APK build OK (Kotlin compiled) and `adb install -r` Success on the S22 | 11-29 12:02 |
| claude/tony-vision-point-ask-714932 (S33 rework: Tony's own model) | tsc clean; vitest 3,680/3,680; pytest 2,019 pass, 1 skip; cargo lib 1,780 pass, 2 known CRLF (allm, buildhub). Live: VRAM 7,148 -> 8,261 MiB (peak 8,318), text first token 0.13-0.15 s both ways, 4 test images (see the S33 handoff) | 11-29 13:30 |
| main + S33 vision (merge 11-28 20:50) | tsc clean; vitest 3,647/3,647; pytest 2,020 pass, 1 skip; cargo lib 1,769 pass, 2 known CRLF (allm, buildhub) | 11-28 20:50 |
| claude/tony-vision-point-ask-714932 (S33 vision) | pytest 2,008 pass, 1 skip (vision 30 new); vitest 3,503/3,503 (5 new); tsc clean; cargo lib 1,720 pass, 6 fail = 2 known CRLF (allm, buildhub) + 4 real-browser timeouts under load (11/11 pass alone); new Rust tests: vision_look 5, mcp + os_core 2. Widget checked in the browser pane (renders, Receipt turns Keep image on). Live look 20:21 passed (see the S33 handoff); engine tests after the slot / reclaim fix 58/58. Not checked: the desktop app (no rebuild), the phone | 11-28 20:35 |
| Phone APK, main 03db96c (S33 Tony Vision) on the S22 (SM-S901W) | android build OK (874 MB debug); adb install -r Success 13:09; app up (pid 19631), crash buffer empty. Not tried by hand: camera snap, share to Tony | 11-29 13:10 |
| claude/lock-screen-quick-launch | tsc clean; vitest 3,544/3,544 (10 new); pytest 1,880 passed, 1 skipped (17 new lock-screen + 1 gateway Tony; 1 embed timing test failed under the APK build's load and passed alone); cargo 75 targeted incl. 5 new; APK built (arm64 debug, 433 MB, both launcher entries + showWhenLocked in the manifest) and `adb install -r` Success on the S22 (One UI 8.0, Android 16). Not tried by hand: the side key, the picker, the fingerprint prompt (phone was in use; gateway not restarted) | 11-28 14:50 |
| Phone APK from claude/login-widget-navigation-8ae672 9f97041 on the S22 (SM-S901W) | `tauri android build --apk --target aarch64 --debug` OK (Kotlin ShareTargetPlugin compiled; 431 MB); `adb install -r` Success; Android lists the app for SEND image/jpeg and application/pdf; VIBRATE granted; app up, polls share-target `pending`, created 7 notification channels, registered action types + action listener; crash buffer empty. Not tried by hand: a real share, the hold gesture, a notification tap | 11-27 20:18 |
| claude/login-widget-navigation-8ae672 (+ 27.2 notifications) | tsc clean; vitest 3,520/3,520 (8 new notification-rule tests). Not tried on the phone (needs the APK) or with a live desktop report (needs the app rebuilt) | 11-27 19:59 |
| claude/login-widget-navigation-8ae672 (+ 27.1 share to Tony) | tsc clean; vitest 3,512/3,512; cargo share_target 2/2; pytest upload tests 2/2 (new: a phone video uploads). Confirm card checked in the browser at phone width with fake items. The Kotlin plugin and share-sheet entry are NOT compiled or tried yet: they need the APK rebuild (asking first) | 11-27 19:54 |
| claude/login-widget-navigation-8ae672 (+ widget icons, hold-to-switch) | tsc clean; vitest 3,505/3,505. Browser at phone width: phone window switcher swaps sheets; hold on the bottom bar opens the list (17 items), sliding highlights, release lands on Finance; a short tap still opens its tab; More → Switch list → Travel opens that home page. Not checked on the phone (no APK build) | 11-27 19:47 |
| claude/login-widget-navigation-8ae672 (Section 25 keypad) | tsc clean; vitest 3,494/3,494; cargo security 40/40 (full cargo not re-run). Keypad checked in the browser at desktop and phone width (taps and keyboard digits fill the dots, the 6th digit submits). Not checked in the app (no rebuild) | 11-27 19:40 |
| main 528fcd0 (Tony honesty merged with the latency pass) | tsc clean; vitest 3,585/3,585; pytest 1,984 pass, 1 skip; cargo lib 1,756 pass (+2 known CRLF: allm, buildhub); release build OK; live: 4 phone-style turns honest on the engine | 11-28 14:52 |
| Tony honesty live eval (claude/tony-honesty-6769c2) | real Gmail read-only, 10 questions per setup: invented before → after Operations 5→0, Executive 6→0, phone 6→0, off 7→0, Learning 8→0; 24-message thread 0/6 → 6/6 with message numbers | 11-28 11:00 |
| latency pass step 4 (stable history) | cargo lib 1,718 pass; 6 failed = 2 known CRLF scans (allm, buildhub) + 4 real-browser tests under load (taskworker::quality 70/70 alone); stable_history 2/2, fastpath 5/5; vitest 3,568/3,568; tsc clean | 11-28 09:55 |
| latency pass step 3 (smart end) | vitest 3,568/3,568 (+6 vad-fast-end, vad-gate 11/11 unchanged); tsc clean; Settings → Voice & Triggers → Latency checked in the browser preview (renders; toggle enables the 300-650 ms select) | 11-28 09:45 |
| latency pass step 2 (early Whisper) | vitest 3,562/3,562 (+5 stt-early); tsc clean. Bench (`early --end 500/700`): 0.54 → 0.17 s / 0.51 → 0 s. Not checked in the app | 11-28 09:40 |
| latency pass step 1 (stream TTS) | vitest 3,557/3,557 (+6 tts-stream); tsc clean; cargo elevenlabs 11/11; cargo check OK. Live bench: streamed PCM playable at 0.27-0.33 s vs whole MP3 0.45-0.87 s. Not checked in the app (no rebuild) | 11-28 09:40 |
| main + section-26-engine keeper (merge 11-27 22:30, re-merged with origin/main 6108a01 11-28) | tsc clean; vitest 3,551/3,551 after the re-merge (3,498 before); pytest tests/ 1,978 pass, 1 skip; cargo lib 1,719 pass, 2 known CRLF source scans (allm, buildhub) | 11-27 22:30 |
| section-26-engine (keeper, 20:00) | cargo lib 1,716 pass; 5 failed under load = 1 known CRLF scan (allm) + 4 real-browser tests that pass alone (re-run 4/4 ok); engine_route 9/9; pytest + vitest unchanged since 2b44e0f (1,975 / 3,498 pass) | 11-27 20:00 |
| claude/ui-fixes-round-4f8159, mascot pop-ins | vitest 3,551/3,551 (21 character tests); tsc clean; browser preview: none at rest, Try it peeks in from the right, click opens menu and he stays past 5 s, click-away sends him off | 11-28 09:25 |
| claude/ui-fixes-round-4f8159, item 5 | vitest 3,546/3,546 (+6 tap animations); tsc clean; browser preview: tap on Weather plays the bounce keyframes; switch off = no animation | 11-27 23:00 |
| claude/ui-fixes-round-4f8159, item 4 | vitest 3,540/3,540 (+16 steer / taste); tsc clean; browser preview: frog-tracker idea → Widget suggested + pop-up character pitch, Yes, that switches kind and questions, Build held by the mode gate | 11-27 22:40 |
| claude/ui-fixes-round-4f8159, item 3 | widget test 3/3; browser preview: crack opens (halves at ±17°), today's fortune stable across re-crack, Another fortune adds to history, no duplicates | 11-27 22:20 |
| claude/ui-fixes-round-4f8159, item 2 | vitest 3,521/3,521 (+16 characters); tsc clean; browser preview: hello popped above the dock, bubble lets clicks through (elementFromPoint), right-click menu, Settings card | 11-27 22:05 |
| claude/ui-fixes-round-4f8159, item 1 | vitest 3,505/3,505 (+7 sub-pages); tsc clean; Finance page checked in the browser preview (add page, switch, back to Page 1) | 11-27 20:35 |
| Phone APK, main 4866634 on the S22 (SM-S901W) | `tauri android build --apk --target aarch64 --debug` OK; `adb install -r` Success; app process up, plugins loaded, no FATAL/panic in logcat. Screen not checked (phone locked) | 11-27 18:01 |
| section-26-engine (2b44e0f, origin/main 3d2e38d merged) | pytest 1,975 pass, 1 skip; cargo lib 1,715 pass, 3 known (2 real-browser under load, 1 CRLF scan: allm); vitest 3,498/3,498; tsc clean; release build OK (11 m 51 s) | 11-27 18:15 |
| section-26-engine (756feda) | full pytest 1,841 pass, 1 skip; engine tests 101 + switch 5; test_gateway_tony 80/80; vitest engine 6/6, tsc clean; cargo lib 1,630 pass, 7 fail = 5 load-sensitive real-browser + 2 known CRLF (none in code I changed); pipelines 4/4; GPU bench + CPU smoke 3/3 | 11-27 12:40 |
| main 8647df7 (kill switch merge) | tsc clean; vitest 3,352/3,352; pytest run_all 988 OK; all test_trading_* 748 OK; cargo 1,693 (+2 known CRLF; 1 real-browser test failed under load, passes alone) | 11-27 11:05 |
| Live app (10:41 build, main 0418649), the system.status session's own check | 2 phone-style inbox turns, both answered by the desktop: "Tony, is the droplet up?" -> "Yeah, the Droplet is up and running, Nic..." (system.status 382 ms; droplet 61 ms, from the app's own 15-second check 2 s earlier); "is Docker running?" -> "Yeah, Docker is running good." First words 1.8 s and 1.2 s | 11-27 11:01 |
| main 8647df7 (+ kill switch / options guard hardening) | tsc clean; vitest 3,352/3,352; cargo 1,694 (+2 known CRLF; Edge tests passed) | 11-27 11:30 |
| main 4e69152 (+ section-pass-batch3 overnight batch) | tsc clean; vitest 3,321/3,321; cargo 1,693 (+2 known CRLF; 1 Edge test timed out under load, passes alone) | 11-27 11:20 |
| main e547863 (Director Parts 1-5 + Tony live-test fixes + system.status) | tsc clean; vitest 3,211/3,211; cargo 1,682 (+2 known CRLF; 2 Edge tests timed out under load, pass alone) | 11-27 10:50 |
| claude/tony-live-test-fixes-5d85d5 (+ barge-in) | tsc clean; vitest 2,931/2,931; cargo 1,624 (+2 known CRLF: allm, buildhub; 2 Edge browser tests timed out under load, pass alone); pytest not re-run (no Python changed since the 1,733 run below) | 11-27 02:50 |
| claude/tony-live-test-fixes-5d85d5 (Tony live-test fixes) | tsc clean; vitest 2,925/2,925; cargo 1,625 (+2 known CRLF: allm, buildhub; 1 Edge browser test timed out under load, passes alone); pytest 1,733 (embed flake + 1 socket abort under load, both pass alone; language hub 41/41 after the last prompt change). Not checked in the running app (no rebuild) | 11-27 02:20 |
| claude/unruffled-mayer-1247f9 (system.status, on main 77993c2) | tsc clean; vitest 2,906/2,906; cargo 1,634 (+2 known CRLF; browser tests passed). Rerun 01:25 before the STATUS commit: the same, but 1 Edge test timed out under load and passed alone. Real report on this PC: 8/8 up, droplet 59 ms, whole check 0.5 s. Bionic, real phone-turn messages: "is the droplet up?" 3/3 right; doctored droplet-down 5/5 right, no fix offers or dispatches (without the answer note: 2/3 offered a restart, 1 dispatched a Coder ssh restart) | 11-27 01:05 |
| main 87b6527 (PR #10 + system.status) | tsc clean; vitest 3,021/3,021; cargo 1,628 (+2 known CRLF; 6 Edge tests timed out under load, all 67 quality tests pass alone) | 11-27 10:05 |
| Live app after the 10:41 restart (main 0418649) | Up, no panic.log lines; providers.json STT-hint migration ran (backup `providers.json.20261127-100740-before-stt-gmail-tabs`); 3 phone turns answered by the desktop: droplet "up, 62 ms" (system.status), fresh greeting, Chris recalled; first words 3.6 s cold, then 0.7-0.8 s | 11-27 10:43 |
| main after section-pass + batch3 merge | tsc clean; vitest 2,697/2,697; cargo 1,462 (+2 known CRLF; browser tests pass unloaded); pytest 1,566 (embed flake passes alone); cc-app-restart 18/18 | 11-26 23:15 |
| main (35e30e5) | cargo 1,410 (+2 known CRLF), vitest 2,475, pytest 1,473 (+1 flake) | 11-26 |
| feat/language-hub (1cd5333) | cargo 1,414 (+2 known CRLF); PowerShell cc-app-restart 18/18, ai-startup 6 + 11 + 20 + 7 | 11-26 22:00 |
| claude/vibrant-davinci-742cf7 (recall fix) | cargo 1,419 (+2 known CRLF; 1 Edge timeout under load passes alone) on the 4073bd9 base; memtier + turn_context 24/24 after the rebase onto e0f7ee7 | 11-26 22:20 |
| Tony recall parrot probe (Bionic, 4 reps) | parroted 21/60 -> **0/60** (six test lines 10/24 -> 0/24); planted facts recalled 24/28 -> 28/28 | 11-26 22:10 |
| Live app after the 23:19 restart | 3 phone turns: fresh greeting and dinner answers (no stored reply copied), Joelle Bandits -> Chris recalled; first words 4.5 s cold, then 1.6 s and 1.0 s | 11-26 23:21 |
| Live app after the 23:40 restart (main 0c4341f) | Up, no panic.log lines; 2 phone turns answered by the desktop: live weather (not the stored reply), Chris recalled; first words 3.4 s cold, then 0.8 s | 11-26 23:42 |
| Live app after the 00:31 restart (main dffdb71) | Up, no panic.log lines; Ops migration ran (0 `"ops"` entries left); 2 phone turns answered by the desktop. "Is the droplet up?" now goes to Tony but gets a vague reply, since a phone turn has no live dashboard. First words 3.4 s cold, then 0.6 s | 11-27 00:33 |
| main f555484 (section-pass merged, = section-pass f8ce963 tree) | tsc clean; vitest 3,488/3,488; cargo 1,700 (+1 known CRLF test that fails on main too) | 11-27 UTC |
| section-pass-batch3 (overnight, before merging main) | tsc clean; vitest 2,831/2,831; Python 870 OK; Rust 1,491 (+2 known CRLF; real-browser tests pass alone) | 11-27 |
| claude/elated-kare-67e4c4 (Ops removal, on e46d0c7; main since changed STATUS.md only) | tsc clean; vitest 2,887/2,887; cargo 1,596 (+2 known CRLF; browser tests passed); pytest language hub + memory scrolls + gateway + fw_server 253/253 | 11-26 23:45 |
| main 9c57359 (Ops removal + PR #8 + director-suite) | tsc clean; vitest 2,906/2,906; cargo 1,621 (+2 known CRLF; 3 Edge tests timed out under load, pass alone) | 11-27 00:30 |
| main after director-suite + finance merge | tsc clean; vitest 2,887/2,887; cargo 1,595 (+2 known CRLF); pytest 1,568 (embed flake); media-forge 115; semantic review of the merge: 0 clashes | 11-27 00:05 |
| director-suite (4e986f1, after merging main) | vitest 2,863; Rust 1,583 (+2 known CRLF; 7 browser tests flaky under load, 67/67 alone) | 11-26 23:20 |
| director-suite (116fbb2) | tsc clean; vitest 2,904/2,904; cargo 1,611 (+2 known CRLF); taskworker::quality 67/67 | 11-27 02:30 |
| director-suite merged into main (5098ca3; gate on e2411fe) | tsc clean; vitest 3,211; cargo 1,617 (+2 known CRLF; taskworker::quality 67/67 alone); Python 863 OK; media-forge 116; Playwright director 9/9. Latency probe (stress MEDIUM, running app): per-probe exec in line with earlier runs (Tony 1.39 s), wall 48 s from a queued Librarian probe | 11-27 10:30 |
| director-suite (Part 6) | tsc clean; vitest 3,052/3,052; cargo 1,637 (+2 known CRLF); Playwright director 9/9 | 11-27 04:45 |
| director-suite (6575cc7, Parts 4-5 + bands) | tsc clean; vitest 3,022/3,022; cargo 1,628 (+2 known CRLF; taskworker::quality 67/67 alone); Playwright director 7/7 | 11-27 04:10 |
| director-suite (Part 3 + revision fix) | tsc clean; vitest 3,005/3,005; cargo 1,613 (+2 known CRLF; taskworker::quality 67/67 alone); media 68; Playwright director specs 5/5 desktop | 11-27 03:30 |
| ComfyUI SDXL Turbo live test (comfy_live.rs) | PASS: 1 image, ingested with provenance; boot 77 s, render 80 s (checkpoint read from HDD), peak VRAM 10,193 MiB, Qwen reload 212 s (builds running alongside), only Tony loaded after at 32768 ctx x 2; total 6.3 min | 11-27 01:23 |
| Director live E2E run 15 | PASS 15/15 in 196 s, no auto-fixes or re-asks; idea verbatim; round 1 15.8 s, round 2 11.8 s (inside the revision band, summary states the real length change); captions whole sentences; -14.2 LUFS. Weak spot: the cut is ONE 15.8 s clip (an acted period scene under narration), the Director picks by transcript only and can't see faces | 11-27 05:55 |
| Director live E2E runs 13-14 | 13: LM Studio turn timeout (replayed fine in 15 s, busy server). 14: six revisions at 9 / 8.4 s vs 10.5-19.5 s, led to the length hint | 11-27 05:00 |
| Director live E2E run 12 | INCONCLUSIVE: stopped at step 3c when an LM Studio turn hit the 120 s cap (builds were loading the CPU; LM Studio stayed up, Tony at production settings). Length bands not yet tested live; re-run when the machine is quiet | 11-27 04:10 |
| Director live E2E run 11 | FAIL at step 5b (12/13 steps): the new ±30% revision guard refused 6 revisions (22.7, 19.6, 28.1, 3.9, 25.7, 3.9 s vs 10.5–19.5 s); Qwen never landed in the band. Next: show the band in the Director's LENGTH line before it revises | 11-27 03:45 |
| Director live E2E run 10 | 15/15 steps. Captions now whole sentences; idea verbatim; round 1 14.0 s. FAIL: the round-2 revision cut it to 7.4 s (revisions only warn on length) and its summary claimed it was extended. 4 auto-fixes + 3 re-asks to hit length (Qwen arithmetic) | 11-27 02:15 |
| Director live E2E | run 9: 15/15 steps, 13.8 s Reel, frame filled, idea verbatim; audit 9/12 pass. Open: fit-only revision resolved a timing note | 11-26 22:40 |
| sections-8-10 m3 overnight (0d72190) | pytest 1,735; vitest 3,021 (211 files; 132 new maps + brainstorm tests); tsc clean; cargo 1,612 (+2 known CRLF in allm/buildhub, not mine, left alone). Not checked by eye: no dev server allowed overnight, MapLibre needs WebGL | 11-27 02:00 |
| sections-8-10 m2 after main merge | pytest 1,721 (comms lock flake fixed in IsolatedCC), vitest 2,716, tsc clean, cargo all but 2 known CRLF | 11-27 00:05 |
| sections-8-10 m1 | vitest 2,563, Rust 50/50, Python comms 10/10 | 11-26 20:13 |
| claude/practical-elbakyan-0f96f1 (5a55ebc, round 4) | tsc clean; vitest 2,937/2,937; test:scripts 12/12; test_trading_* 731/731 (system Python), venv 727/731 (3 known python-multipart, 1 temp-dir cleanup race, now tolerated and 5/5 alone); run_all 950 OK; cargo --lib 1,614 (+2 known CRLF; 7 real-browser tests failed under parallel load, all pass alone); 27 Python + 1 UI mutations all caught | 11-27 10:30 |
| Playwright | not run (`@playwright/test` not installed in one worktree) | |
| Stress (Heavy probe) | Tony 13.8 s, 35.9 tok/s; VRAM peak 74.6%, no spill | 11-25 21:51 |

**Section 26 bench: Tony at the model server, real phone-turn messages, 4 prompts x 3 (11-27 10:31)**
- LM Studio / Bionic (today): first token **0.37 s** median (p90 1.11, min 0.22; first turn of each prompt 0.83); total **1.71 s** median (p90 3.53); 11/12 under 1.5 s
- **Built-in engine on GPU (11:13, Tony's 9B, 32k x 2, same prompts): first token 0.38 s median** (p90 1.61, min 0.23; first turn of each prompt 0.56); **total 1.93 s** median (p90 3.50); 10/12 under 1.5 s; live checks 3/3; **6.2 GB VRAM vs LM Studio's 7.3 GB**; loads in 19 s
- LM Studio again right after (11:15, warm): first token **0.25 s** median (p90 0.27); total **1.45 s** (p90 2.02); 12/12 under 1.5 s
- Verdict: about level on a typical turn, better on cold turns, worse tail (cache misses across slots, tuneable); uses 1.1 GB less VRAM. Tony restored exactly after the run.
- CPU-only smoke test: first token 1.0 s, total 3.4 s for a short reply; live checks 3/3
- Live template checks on Bionic: thinking off, native tool call, JSON router: 3/3 OK

**Tony, time to first word (11-26)**
- Phone, desktop answering: **1.33 s** median (was 2.7 s); done 2.17 s
- Phone, app closed, gateway answers: 0.66-1.29 s
- Gateway warm: 0.48-0.93 s
- Phone speech-to-text (faster-whisper): 0.33-0.59 s
- 4073bd9 build (main): **1.14 s** median first words, done 2.13 s (6 phone turns, 21:22)

## Branches

<!-- AUTO:BRANCHES (scripts/update_status.py rewrites this block) -->
_Refreshed 2026-11-30 21:01 by `python scripts/update_status.py`._

**Not merged into main yet**

| Branch | Commits ahead | Last commit | Uncommitted |
|---|---|---|---|
| `claude/gabagoul-section-pass-e3ade8` | 1 | `99ced12` 2026-11-30 docs(agents): never touch upstream without Nic's OK; fork is the on... | 2 files |

**Latest on main**

- `12872cf` 2026-11-29 fix(tests): unit tests never reach the real Gmail / Calendar account
- `4d11d80` 2026-11-29 docs(status): branch cleanup (2 merged, 4 deleted), gateway + app restarted from main, Gmail-touching cargo test warning
- `cc6ec7a` 2026-11-29 test(lockscreen): put the repo root on sys.path before importing device_registry
- `c150842` 2026-11-29 docs(status): phone Screen button fix installed on the S22
- `9f557c1` 2026-11-29 fix(phone): no Screen button on the phone; a 403 isn't a pairing problem
- `c968f38` 2026-11-29 docs(status): quick launch + phone Vision fix merged into main d1a6e60, APK verified on the S22
<!-- /AUTO:BRANCHES -->
