# Startup "popping up and glitching": verified causes (read-only check, 12-01 08:45–08:50)

Nothing was changed. I checked each claim against the live processes, netstat, the logs and the code.

## The startup chain as it actually runs (5 lines)
1. At logon the Run keys and Startup folder fire: Docker Desktop, MiniTool `MTPW` updater (plus its own logon task), NetBird, Discord, AnythingLLM.lnk and others. At 08:37:56 the task `AI Stack Startup` runs `powershell.exe -WindowStyle Hidden`. Nothing overrides the default terminal (`HKCU\Console\%%Startup` has no Delegation values), so that console is handed to Windows Terminal: WindowsTerminal 16132 and OpenConsole 21468 both start at 08:37:56. That is window #1, visible.
2. `start-ai-stack.ps1` then starts TWS, Quantgress, STT :8177 (one server: 24936 is the venv redirector, 25080 its real interpreter), whisper :8178 and Bionic (launched "Minimized", but it shows anyway). At 08:38:52 it starts gateway 25268. That gateway spawns the IBKR bridge DETACHED (window #2, OpenConsole 14616 at 08:38:54) and then blocks in lifespan while Tony's 9B engine loads from D:.
3. The script's 60 s wait gives up at 08:39:52 with "NOT ready" (the same on every logon since 11-29 14:34). Ollama is started `-NoNewWindow` on the task's console, so window #1 never closes. At 08:40:11 the Command Center app opens with a normal window.
4. About 4 s later the app's `gateway_ensure` probes once, gets no answer, and spawns a second gateway, 1424 (DETACHED, no console). Thanks to SO_REUSEADDR both gateways now LISTEN on 127.0.0.1 and 100.84.91.149, on both 8080 and 8443 (netstat, 08:49). Each runs its own scheduler, Gateway Tony and engine watchdog (watchdog.jsonl has `watching` at 08:40:18 and at 08:40:40).
5. From then on, every ~10 s gateway 1424's watchdog runs `tasklist`, and each run opens a new Windows Terminal console (flash). At 08:44:12 the missed 03:00 backup and 05:00 Quantgress tasks catch up and each opens a WT window until it finishes. Those two had already closed by 08:49. Windows #1 (visible) and #2 (minimized) are still open.

## Confirmed causes, ranked by how much they explain "keeps popping up and glitching"

### 1. A Windows Terminal console flashes every ~10 s, all session (CONFIRMED, repo/git)
- **Evidence:** I sampled for 22 s. At 08:49:48.22 `tasklist /FI "PID eq 28544"` started (parent 1424), then conhost 29048, then **OpenConsole.exe 13580 -Embedding at 08:49:48.24**, a new WT console. At 08:49:58.53 the next tasklist (parent 1424) got another conhost. Gateway 1424 was started with `CREATE_NO_WINDOW | DETACHED_PROCESS` (services.rs:306-308), so it has no console of its own to pass on. The logon gateway 25268 has a hidden conhost (25988), so its children do not flash.
- **Fix A**, `command center/src-tauri/src/commands/services.rs:308`:
  - before: `cmd.creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS);`
  - after: `cmd.creation_flags(CREATE_NO_WINDOW);` (then delete the unused `DETACHED_PROCESS` const at :307)
- **Fix B** (Python side, so this cannot come back from any parent):
  - `engine/watchdog.py:52`: add `creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)` to the `subprocess.run([...tasklist...], capture_output=True, text=True, timeout=10)` call.
  - `engine/models.py:92` (nvidia-smi) and `:148` (powershell Get-Counter): add the same kwarg.
- **Risk:** Low. Fix A needs an app rebuild. The test fakes passed as `run=` in models.py tests must accept the extra kwarg; check that they take `**kw`.

### 2. Two gateways serve the same ports, so requests, phone turns and schedulers are split between them (CONFIRMED, repo/git)
- **Evidence:**
  - netstat at 08:49 shows LISTENING for both 1424 and 25268 on `127.0.0.1:8080`, `127.0.0.1:8443`, `100.84.91.149:8080` and `100.84.91.149:8443`.
  - Root cause is server.py:52-54: `engine.api.boot()` runs inside lifespan, and `Engine.start()` waits synchronously for llama-server.
  - gateway.log for 25268 shows the order: scheduler and Gateway Tony start, a heartbeat cron fires at 08:40:01 while startup is still running, and only after that does `Built-in engine: {... 'health': 'ok', 'pid': 28544}` print. watchdog.jsonl `watching` at 08:40:40 means lifespan took 108 s.
  - The script waits only 60 s (start-ai-stack.ps1:420). startup.log: `NOT ready after 60s` on 11-29 14:35, 11-30 16:16, 11-30 16:47 and 12-01 08:39:52; on 11-29 11:34 it was ready after 50 s.
  - services.rs:280-310 probes once (3 s timeout) and then spawns, with no port or process check.
  - server.py:2172 and :2185 use `SO_REUSEADDR`, which on Windows lets the second gateway bind the same address and port.
  - The same double happened on 11-30 (`watching` at 16:16:32 and 16:16:36).
- **Fix A (main fix)**, `server.py:52-54`:
  - before:
    ```
    import engine.api
    print(f"Built-in engine: {engine.api.boot()}")
    ```
  - after:
    ```
    import engine.api, threading
    threading.Thread(target=lambda: print(f"Built-in engine: {engine.api.boot()}", flush=True), daemon=True, name="engine-boot").start()
    print("Built-in engine: booting in background")
    ```
- **Fix B (guard)**, `services.rs` `gateway_ensure`, just before `let mut cmd` at :301: if `std::net::TcpListener::bind(("127.0.0.1", port))` fails, do not spawn. Poll `gateway_up` every 2 s for up to ~180 s and return the detail "booting (port held)". Rust std does not set SO_REUSEADDR, so this bind fails while the other gateway holds the port, even during its "Bound only" lifespan window.
- **Fix C (optional, G:\ai-startup, outside git)**, `start-ai-stack.ps1:420`: change `60` to `180`. Optionally add `'-u'` before `'server.py'` at :418 so the logs are unbuffered.
- **Not recommended as-is:** the suggested `SO_EXCLUSIVEADDRUSE` at server.py:2172/2185. netstat shows dozens of `127.0.0.1:8080 TIME_WAIT` sockets, and an exclusive bind can fail with 10048 while those linger, so a quick restart could fail. Fixes A and B are enough.
- **Risk:** Low to medium. For the first ~100 s the gateway answers while the engine is still "loading", so Tony turns in that window get 503 or "loading". `boot()` is idempotent (`_booted`), and the watchdog still starts after `start()` returns.

### 3. The logon task's PowerShell opens as a visible WT window that never closes; closing it kills Ollama (CONFIRMED; G:\ai-startup, not in git)
- **Evidence:**
  - Task action: `powershell.exe ... -WindowStyle Hidden`, Interactive.
  - No console delegation override in HKCU.
  - WT 16132 and OpenConsole 21468 were created at 08:37:56, the task's LastRunTime.
  - A visible WT window titled `C:\WINDOWS\System32\WindowsPowerShell\v1.0\powershell.exe` (min=False) is still open at 08:49.
  - ollama.exe 21524 has parent 6864 (the task's PowerShell, now exited), and conhost 21352 is still alive.
  - start-ai-stack.ps1:467 and :446 use `-NoNewWindow`.
- **Fix A**, `start-ai-stack.ps1:467`:
  - before: `Start-Process -FilePath $OLLAMA_EXE -ArgumentList 'serve' -NoNewWindow `
  - after: `Start-Process -FilePath $OLLAMA_EXE -ArgumentList 'serve' -WindowStyle Hidden `
  - Same change at `:446` (instance 2).
- **Fix B**, `register-startup-task.ps1:17-18`: change `-Execute 'powershell.exe' -Argument "-NoProfile ..."` to `-Execute 'conhost.exe' -Argument "--headless powershell.exe -NoProfile ..."`, keeping the rest of the argument string. Then re-register the task. That re-registration is a scheduled-task change, so it is Nic's call.
- **Alternative to Fix B:** Settings > For developers > Terminal = Windows Console Host. This is machine-wide.
- **Risk:** Fix A is low. Fix B uses `conhost --headless`, which is undocumented but already in use on this PC (conhost 20948 `--headless --width 80`). If a Windows update breaks it, the stack does not start at logon.

### 4. Trading bridge window (minimized WT window "trading\.venv\Scripts\python.exe"); closing it kills :8091 (CONFIRMED, repo/git)
- **Evidence:**
  - trading_api.py:605: `flags = subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP`.
  - Process chain: 14908 (venv redirector, parent 25268), then 20552 (real Python311), then conhost 20676. OpenConsole 14616 was created in the same second, 08:38:54.
  - The WT window `G:\agentic os\trading\.venv\Scripts\python.exe` (min=True) is still open.
- **Fix**, `trading_api.py:605`:
  - before: `flags = subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP`
  - after: `flags = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP`
- **Same pattern elsewhere (confirmed present):** `trading/desk_cli.py:654` has the identical flags. `language_hub_api.py:598` uses `0x00000008 | 0x00000200`. If you change language_hub_api, update the test that asserts 0x8 (tests/test_language_hub.py ~:481, per the investigator; I did not re-read it).
- **Risk:** Low. Output already goes to bridge.log.

### 5. Two more WT windows about 7 min after logon (CONFIRMED, transient; scheduled tasks, Nic's call)
- **Evidence:** `Agentic OS nightly backup` and `Quantgress Daily Refresh` both have StartWhenAvailable=True. Both show LastRunTime 12/1 08:44:12, and both run `powershell.exe ... -WindowStyle Hidden`. Their windows were gone by 08:49 (each task finished; result 0x0).
- **Fix:** use the same `conhost.exe --headless powershell.exe ...` wrapper:
  - in `G:\ai-startup\register-quantgress-refresh.ps1`;
  - in whatever registered the backup task (its action is `-File "G:\agentic os\scripts\nightly-backup.ps1"`).
- **Optional:** add a catch-up delay.
- **Risk:** Same as #3 Fix B.

### 6. GUI windows that steal focus during logon (CONFIRMED in part)
- **Bionic:** start-ai-stack.ps1:302 uses `-WindowStyle Minimized`, which Electron ignores. Fix it with Bionic's own "start minimized / to tray" setting.
- **Command Center:** start-ai-stack.ps1:503 is a plain `Start-Process` (normal window). Yet lib.rs:456-458 says "The logon launcher starts this window hidden (SW_HIDE...)", so the comment and the script disagree.
  - before (:503): `Start-Process -FilePath $CC_APP_EXE -WorkingDirectory (Split-Path $CC_APP_EXE)`
  - after: ``[void](Start-Detached "`"$CC_APP_EXE`"" (Split-Path $CC_APP_EXE))`` (WMI ShowWindow=0, function at :194). This is G:\ai-startup. Whether the app should open hidden is Nic's call.
- **MiniTool:** HKLM Run `MTPW` plus the `MiniToolPartitionWizard` logon task, both confirmed. Disabling them is Nic's call; this is also the known :8080 squatter.
- **Docker:** HKCU Run `Docker Desktop` is confirmed. The Settings-window cause is UNVERIFIED: `%APPDATA%\Docker\settings-store.json` was not found, so check "Open Docker Dashboard at startup" in Docker's UI.
- **Startup folder:** AnythingLLM.lnk and Volt Driver Control Panel Autostart.lnk.

## Refuted or not shown
- **The two faster-whisper processes are not a duplicate.** 25080 is the child of 24936 (venv redirector to uv cpython 3.13). It is one server.
- **Second engine llama-server race:** did not happen. Only 28544 exists, and 1424 has no llama-server child. It is speculative and goes away with cause #2.
- **"Four WT windows":** true at 08:44–08:48. The two catch-up windows closed when their tasks finished; two remain now (#3 and #4).
- **Correction to "the 8080 server is stuck":** it is not hung. It is blocked in lifespan on the engine load, and that clears at 08:40:40.

## Where the fixes go
- **Repo (git):**
  - `command center/src-tauri/src/commands/services.rs:301-308`
  - `server.py:52-54`
  - `engine/watchdog.py:52`
  - `engine/models.py:92`, `:148`
  - `trading_api.py:605`
  - `trading/desk_cli.py:654`
  - `language_hub_api.py:598` (optional)
- **G:\ai-startup (not in git):**
  - `start-ai-stack.ps1:418`, `:420`, `:446`, `:467`, `:503`
  - `register-startup-task.ps1:17-18`
  - `register-quantgress-refresh.ps1`
- **Windows settings, Nic's call:** default terminal, Docker "open dashboard", Bionic start-minimized, MiniTool Run key and task, AnythingLLM in the Startup folder.
