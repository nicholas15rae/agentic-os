# Startup audit

Generated 2026-11-30 22:34 by `scripts/startup_audit.py`. **Read-only:** nothing was switched off, edited or removed. The marks below are a starting point; what to cut from startup is Nic's call.

Tony's model host: the built-in engine (engine.json `enabled` and `route_tony` on).

**16** needed by Tony, **6** Model Lab only, **37** unknown.

## Startup folders (2)

| Where | Name | Runs | On | Mark | Why |
|---|---|---|---|---|---|
| Startup folder (you) | AnythingLLM.lnk | `C:\Users\nicho\AppData\Local\Programs\AnythingLLM\AnythingLLM.exe` | on | unknown | AnythingLLM is being retired (Section 26 import done); uninstalling is Nic's call |
| Startup folder (all users) | Volt Driver Control Panel Autostart.lnk | `C:\Program Files\Universal Audio\Volt Driver\x64\UniversalAudioUsbAudioCpl.exe -hide` | on | unknown | not part of the AI stack as far as this script can tell |

## Registry Run keys (12)

| Where | Name | Runs | On | Mark | Why |
|---|---|---|---|---|---|
| HKCU Run | UA Connect | `"C:\Program Files\UA Connect\UA Connect.exe" --no-window` | off | unknown | not part of the AI stack as far as this script can tell |
| HKCU Run | Gemini | `"C:\Users\nicho\AppData\Local\Google\Gemini\GeminiAppLauncher.exe"` | off | unknown | not part of the AI stack as far as this script can tell |
| HKCU Run | Docker Desktop | `C:\Program Files\Docker\Docker\Docker Desktop.exe` | on | unknown | Docker hosts Kokoro (Tony's fallback voice) and n8n |
| HKCU Run | fm.cymatics.hub | `C:\Users\nicho\AppData\Local\Programs\cymatics-hub\CymaticsHub.exe --hidden` | on | unknown | not part of the AI stack as far as this script can tell |
| HKCU Run | GoogleUpdaterTaskUser159.0.8140.0 | `"C:\Users\nicho\AppData\Local\Google\GoogleUpdater\159.0.8140.0\updater.exe" --wake` | on | unknown | not part of the AI stack as far as this script can tell |
| HKCU Run | Discord | `"C:\Users\nicho\AppData\Local\Discord\Discord.exe" --processStart Discord.exe --process-start-args "--start-inactive"` | off | unknown | not part of the AI stack as far as this script can tell |
| HKCU Run | netbird | `"C:\Program Files\Netbird\netbird-ui.exe"` | on | needed by Tony | the phone reaches the gateway over NetBird |
| HKCU Run | Adobe Acrobat Synchronizer | `"C:\Program Files\Adobe\Acrobat DC\Acrobat\AdobeCollabSync.exe"` | on | unknown | not part of the AI stack as far as this script can tell |
| HKCU Run | MicrosoftEdgeAutoLaunch_9FF53213FFB58883EBDBAF809EF9CA5A | `"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --no-startup-window --win-session-start` | off | unknown | not part of the AI stack as far as this script can tell |
| HKLM Run | SecurityHealth | `%windir%\system32\SecurityHealthSystray.exe` | on | unknown | not part of the AI stack as far as this script can tell |
| HKLM Run | Reflect UI | `C:\Program Files\Macrium\Common\ReflectUI.exe` | on | unknown | not part of the AI stack as far as this script can tell |
| HKLM Run | MTPW | `"C:\Program Files\MiniTool Partition Wizard 13\updatechecker.exe"` | on | unknown | not part of the AI stack as far as this script can tell |

## Scheduled tasks (logon / boot, or from the stack) (9)

| Where | Name | Runs | On | Mark | Why |
|---|---|---|---|---|---|
| Scheduled task | \Adobe Acrobat Update Task | `C:\Program Files (x86)\Common Files\Adobe\ARM\1.0\AdobeARM.exe  (At logon time)` | on | unknown | not part of the AI stack as far as this script can tell |
| Scheduled task | \Agentic OS nightly backup | `powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File G:\agentic os\scripts\nightly-backup.ps1"" (Daily )` | on | unknown | backups: keep, but they don't need to run at logon |
| Scheduled task | \AI Stack Startup | `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command for ($i = 0; $i -lt 90 -and -not (Test-Path 'G:\ai-startup\start-ai-stack.ps1'); $i++) { Start-Sleep -Seconds 2 }; & 'G:\ai-startup\start-ai-` | on | needed by Tony | the logon script that brings up Tony's stack |
| Scheduled task | \MiniToolPartitionWizard | `C:\Program Files\MiniTool Partition Wizard 13\updatechecker.exe /fromtask (At logon time)` | on | unknown | not part of the AI stack as far as this script can tell |
| Scheduled task | \Opera scheduled assistant Autoupdate 1794504896 | `C:\Users\nicho\AppData\Local\Programs\Opera\autoupdate\opera_autoupdate.exe --scheduledtask --productiscomponent --installdir=C:\Users\nicho\AppData\Local\Programs\Opera\assistant" --producttype=assistant $(Arg0)" (At lo` | on | unknown | not part of the AI stack as far as this script can tell |
| Scheduled task | \Opera scheduled Autoupdate 1794504892 | `C:\Users\nicho\AppData\Local\Programs\Opera\autoupdate\opera_autoupdate.exe --scheduledtask $(Arg0) (At logon time)` | on | unknown | not part of the AI stack as far as this script can tell |
| Scheduled task | \Quantgress Daily Refresh | `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command for ($i = 0; $i -lt 90 -and -not (Test-Path 'G:\quantgress\run-daily.ps1'); $i++) { Start-Sleep -Seconds 2 }; & 'G:\quantgress\run-daily.ps1'` | on | unknown | Quantgress feeds trading_rag, not Tony's answers |
| Scheduled task | \GoogleUser\GoogleUpdater\GoogleUpdaterTaskUser159.0.8140.0{F76F3987-ED5C-4FCA-B96B-348C1EB460A2} | `C:\Users\nicho\AppData\Local\Google\GoogleUpdater\159.0.8140.0\updater.exe" --wake" (At logon time)` | on | unknown | not part of the AI stack as far as this script can tell |
| Scheduled task | \Lenovo\Power Manager\Background monitor | `C:\WINDOWS\SysWOW64\Lenovo\PowerMgr\PowerMgr.exe" " (At logon time)` | on | unknown | not part of the AI stack as far as this script can tell |

## Startup scripts (36)

| Where | Name | Runs | On | Mark | Why |
|---|---|---|---|---|---|
| ai-startup\*.ps1 | ai-stack.config.ps1 | `=============================================================================; AI STACK CONFIG  —  G:\ai-startup\ai-stack.config.ps1; Edit THIS file only. start-ai-stack.ps1 / health-check.ps1 / stop-ai-stack.ps1; all re` |  | needed by Tony | settings (paths, ports) that start-ai-stack.ps1 reads |
| ai-startup\*.ps1 | health-check.ps1 | `The vault embedder's row: UP only when /health says ok AND it serves $alias (the gateway's; llm.embeddingModel); the Detail names its llama.cpp build, so a GPU build (VRAM) shows up here.` |  | unknown | a health check helper, run by hand |
| ai-startup\*.ps1 | register-quantgress-refresh.ps1 |  |  | unknown | a one-time setup helper that registers a scheduled task; not run at logon |
| ai-startup\*.ps1 | register-startup-task.ps1 | `G: is a VHDX that Windows attaches during boot. Wait up to 3 minutes for it instead of failing,; and start in the profile folder: a missing start-in folder makes the task fail before it runs.` |  | unknown | a one-time setup helper that registers a scheduled task; not run at logon |
| ai-startup\*.ps1 | restart-ai-stack.ps1 |  |  | unknown | a stop / restart helper, not a logon step |
| start-ai-stack.ps1 step | 0a. TWS (IBKR paper, 7497) |  |  | unknown | trading (IBKR paper), separate from Tony |
| start-ai-stack.ps1 step | 0. Quantgress |  |  | unknown | Quantgress feeds trading_rag, not Tony's answers |
| start-ai-stack.ps1 step | 0. Docker launch |  |  | unknown | Docker hosts Kokoro (Tony's fallback voice) and n8n |
| start-ai-stack.ps1 step | 0b. STT :8177 (+ :8178) |  |  | needed by Tony | speech to text for Tony's voice |
| start-ai-stack.ps1 step | 1. Bionic / Qwen |  |  | Model Lab only | Tony answers on the built-in engine (engine.json route_tony on); Bionic / LM Studio only feeds Model Lab |
| start-ai-stack.ps1 step | 1a. Vault embedder (1237) |  |  | unknown | vault embeddings on the CPU; vault search falls back to plain text without it |
| start-ai-stack.ps1 step | 1b. Gateway (8080) |  |  | needed by Tony | the gateway: phone turns, Gateway Tony, the shared store |
| start-ai-stack.ps1 step | 2. Instance 2: Tony's model (1236) |  |  | Model Lab only | Tony is on the built-in engine, so this second llama-server copy of his model isn't his path |
| start-ai-stack.ps1 step | 3. Ollama (11434) |  |  | Model Lab only | Ollama: model experiments, not on Tony's path |
| start-ai-stack.ps1 step | 3b. Command Center app |  |  | needed by Tony | the Command Center app / launcher Tony runs in |
| start-ai-stack.ps1 step | 4. Docker containers: Kokoro + n8n |  |  | needed by Tony | Kokoro: Tony's fallback voice (ElevenLabs is primary) |
| ai-startup\*.ps1 | stop-ai-stack.ps1 | `Stop the vault embedder: only a llama-server listening on $port (CPU only, 0 VRAM). Anything else; holding the port is left alone. Returns what it did, for the log.` |  | unknown | a stop / restart helper, not a logon step |
| start-command-center.ps1 step | launch order | `start-command-center.ps1 (Quantgress :8000 -> Gateway server.py :8080 + HTTPS :8443 (phone, NetBird) -> trading bridge :8091 (the gateway spawns it) -> TWS paper API :7497 (opened by start-tws.ps1; you log in) -> Whisper` |  | needed by Tony | the Command Center app / launcher Tony runs in |
| start-command-center.ps1 step | service table | `start-command-center.ps1 (Quantgress: every data route needs an API key, so 401/403 means "up". Phone path: HTTPS on the NetBird address, cert must match the IP. /mobile-hud needs no token. TWS (IBKR paper): opened here,` |  | needed by Tony | the Command Center app / launcher Tony runs in |
| start-command-center.ps1 step | run | `start-command-center.ps1 (Quantgress first, so the trading bridge the gateway spawns finds it on its first poll. A dry run never reaches the launch blocks, so say "off" rather than "would be started". The phone and bridg` |  | needed by Tony | the Command Center app / launcher Tony runs in |
| start-command-center.ps1 step | summary | `start-command-center.ps1` |  | needed by Tony | the Command Center app / launcher Tony runs in |
| start-command-center.ps1 step | desktop app | `start-command-center.ps1` |  | needed by Tony | the Command Center app / launcher Tony runs in |
| start-command-center.ps1 service | Quantgress API | `127.0.0.1:$QUANTGRESS_PORT (quantgress)` |  | unknown | Quantgress feeds trading_rag, not Tony's answers |
| start-command-center.ps1 service | Gateway (server.py) | `127.0.0.1:$GATEWAY_PORT (gateway)` |  | needed by Tony | the gateway: phone turns, Gateway Tony, the shared store |
| start-command-center.ps1 service | Phone HTTPS (NetBird) | `https://${phoneHost}:$CC_HTTPS_PORT (phone)` |  | needed by Tony | the phone reaches the gateway over NetBird |
| start-command-center.ps1 service | Trading bridge | `127.0.0.1:$CC_BRIDGE_PORT (bridge)` |  | unknown | trading (IBKR paper), separate from Tony |
| start-command-center.ps1 service | TWS (IBKR paper API) | `127.0.0.1:$TWS_API_PORT (tws)` |  | unknown | trading (IBKR paper), separate from Tony |
| start-command-center.ps1 service | Whisper STT | `'127.0.0.1:8178' (whisper)` |  | needed by Tony | speech to text for Tony's voice |
| start-command-center.ps1 service | Kokoro TTS (Docker) | `'127.0.0.1:8880' (kokoro)` |  | needed by Tony | Kokoro: Tony's fallback voice (ElevenLabs is primary) |
| start-command-center.ps1 service | n8n (Docker) | `'127.0.0.1:5678' (n8n)` |  | unknown | n8n still carries the Gmail / Calendar mirror; whether the gateway agents replace it is unchecked |
| start-command-center.ps1 service | Bionic / LM Studio (+verifier) | `127.0.0.1:$BIONIC_PORT (bionic)` |  | Model Lab only | Tony answers on the built-in engine (engine.json route_tony on); Bionic / LM Studio only feeds Model Lab |
| start-command-center.ps1 service | AnythingLLM RAG | `127.0.0.1:$ANYTHINGLLM_PORT (anythingllm)` |  | unknown | AnythingLLM is being retired (Section 26 import done); uninstalling is Nic's call |
| start-command-center.ps1 service | Ollama | `127.0.0.1:$OLLAMA_PORT (ollama)` |  | Model Lab only | Ollama: model experiments, not on Tony's path |
| start-command-center.ps1 service | llama-server (Tony) | `127.0.0.1:$INSTANCE2_PORT (instance2)` |  | Model Lab only | Tony is on the built-in engine, so this second llama-server copy of his model isn't his path |
| start-command-center.ps1 service | WhatsApp bridge | `127.0.0.1:$WA_BRIDGE_PORT (whatsapp)` |  | unknown | WhatsApp bridge / ingester: off unless switched on |
| start-command-center.ps1 service | WhatsApp inbox ingester | `'messages.db (wa-ingest)` |  | unknown | WhatsApp bridge / ingester: off unless switched on |

Also 41 Windows (\Microsoft\) tasks start at logon or boot; they are not listed.

## Candidates to cut (Nic decides)

- 1. Bionic / Qwen (start-ai-stack.ps1 step): Tony answers on the built-in engine (engine.json route_tony on); Bionic / LM Studio only feeds Model Lab
- 2. Instance 2: Tony's model (1236) (start-ai-stack.ps1 step): Tony is on the built-in engine, so this second llama-server copy of his model isn't his path
- 3. Ollama (11434) (start-ai-stack.ps1 step): Ollama: model experiments, not on Tony's path
- Bionic / LM Studio (+verifier) (start-command-center.ps1 service): Tony answers on the built-in engine (engine.json route_tony on); Bionic / LM Studio only feeds Model Lab
- Ollama (start-command-center.ps1 service): Ollama: model experiments, not on Tony's path
- llama-server (Tony) (start-command-center.ps1 service): Tony is on the built-in engine, so this second llama-server copy of his model isn't his path
- Every "unknown" row needs a yes / no from Nic before anything changes.
