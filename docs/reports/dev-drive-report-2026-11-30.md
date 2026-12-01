# Dev drive cleanup report

Generated 2026-11-30 22:35 by `scripts/dev_drive_report.py`. **Read-only:** nothing was deleted, pruned or moved. Every removal waits for Nic's OK and is done by hand.

**G:** 220.8 GB used of 299.9 GB (79.1 GB free).

## Safe to remove after Nic's OK (0, 0.0 GB)

Clean, already merged into main, no gitignored local files outside build folders (data/, .env, *.db would be deleted with the folder), and nothing in it changed in the last 3 days. Remove with `git worktree remove <path>` only after Nic says yes, and only once no Claude session or app is still working in it (locked worktrees are always kept).

_None._

## Keep (dirty / unmerged) (52)

| Worktree | Drive | Branch | Size | Merged into main | Uncommitted | Why |
|---|---|---|---|---|---|---|
| `G:/agentic os` | G: | `main` | 99.3 GB | yes | yes (1) | main checkout |
| `G:/agentic os/.claude/worktrees/tony-live-test-fixes-5d85d5` | G: | `claude/login-widget-navigation-8ae672` | 43.4 GB | yes | yes (2) | dirty (2 uncommitted changes) |
| `G:/agentic os/.claude/worktrees/tony-vision-point-ask-714932` | G: | `claude/tony-vision-point-ask-714932` | 21.4 GB | yes | no | ignored local files: audit/audit.log, backups/command-center/, data/command-center/, ... |
| `G:/agentic-os-engine` | G: | `section-26-engine` | 20.7 GB | yes | no | ignored local files: audit/audit.log, backups/command-center/, data/command-center/, ... |
| `G:/agentic os/.claude/worktrees/lock-screen-quick-launch-002884` | G: | `(detached 2c4a3791)` | 17.2 GB | yes | no | ignored local files: audit/audit.log, backups/command-center/, command center/src-tauri/gen/android/.tauri/, ... |
| `G:/agentic os/.claude/worktrees/gabagoul-functional-pass-06e82e` | G: | `claude/phone-apk-agentic-os-764f34` | 12.0 GB | yes | no | ignored local files: backups/command-center/, command center/src-tauri/gen/android/.tauri/, command center/src-tauri/gen/android/app/build/, ... |
| `G:/agentic os/.claude/worktrees/gabagoul-functional-pass-fa7d52` | G: | `claude/gabagoul-section-status-225cdd` | 11.9 GB | yes | no | ignored local files: audit/audit.log, backups/command-center/, data/command-center/, ... |
| `G:/agentic os/.claude/worktrees/per-agent-voices-comms-82ff52` | G: | `claude/phone-quick-access-tony-88ad6b` | 8.2 GB | yes | yes (1) | dirty (1 uncommitted change) |
| `G:/agentic os/.claude/worktrees/tony-latency-cached-stats-874357` | G: | `claude/gabagoul-section-pass-e3ade8` | 8.1 GB | no | yes (1) | dirty (1 uncommitted change) |
| `G:/agentic os/.claude/worktrees/merge-honesty` | G: | `merge/tony-honesty-into-main` | 7.6 GB | yes | no | ignored local files: audit/audit.log, backups/command-center/, data/command-center/, ... |
| `G:/agentic os/.claude/worktrees/director-media-mcp` | G: | `feat/director-media-mcp` | 1.1 GB | yes | no | used in the last 3 days |
| `F:/claude-scratch/merge-director` | F: | `merge/director-into-trading` | 0.6 GB | yes | no | used in the last 3 days |
| `G:/agentic os/.claude/worktrees/wf_6574a2e8-67b-2` | G: | `(detached 70673c18)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_6574a2e8-67b-8` | G: | `section-pass-agent-fence` | 0.0 GB | no | yes (1) | locked |
| `G:/agentic os/.claude/worktrees/wf_6574a2e8-67b-3` | G: | `(detached 565dd17d)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_6574a2e8-67b-4` | G: | `(detached 57a4a094)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_6574a2e8-67b-9` | G: | `section-pass-disk-startup-report` | 0.0 GB | no | yes (7) | locked |
| `G:/agentic os/.claude/worktrees/wf_6574a2e8-67b-10` | G: | `section-pass-just-listen` | 0.0 GB | no | yes (7) | locked |
| `G:/agentic os/.claude/worktrees/wf_6574a2e8-67b-1` | G: | `(detached e0eeb7a7)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_0110c3d3-1b2-4` | G: | `ui-p1/fix` | 0.0 GB | no | yes (15) | locked |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-25` | G: | `(detached e2d9cedd)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/ui-mobile-pass` | G: | `ui-mobile-pass` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_0110c3d3-1b2-1` | G: | `(detached a9e0c3b9)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-4` | G: | `(detached 650c012b)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-27` | G: | `(detached db8bdfbd)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-8` | G: | `(detached 6645dc9a)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_c5b5b222-b99-4` | G: | `(detached 73614548)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_c5b5b222-b99-2` | G: | `(detached 879503a2)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_c5b5b222-b99-3` | G: | `(detached b3bdfe15)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_c5b5b222-b99-1` | G: | `(detached e17ebcb4)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-6` | G: | `(detached 7985290f)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-19` | G: | `(detached 1903e555)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-21` | G: | `(detached a970e032)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-5` | G: | `(detached 94fc9f19)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-23` | G: | `(detached 3bb90c4f)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-15` | G: | `(detached e8cead09)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-7` | G: | `(detached 3cf1ee0e)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-2` | G: | `(detached 0ef9eed7)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-24` | G: | `(detached 7aef719d)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-3` | G: | `(detached df93c60b)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-14` | G: | `(detached 0c4d8a4b)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-1` | G: | `(detached 67bce1f2)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-11` | G: | `(detached 39aae804)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/wf_b897168d-a39-9` | G: | `(detached f2c29335)` | 0.0 GB | no | no | unmerged (HEAD not in main) |
| `G:/agentic os/.claude/worktrees/p0-leaks` | G: | `fix/isolation-p0-leaks` | 0.0 GB | yes | no | ignored local files: backups/command-center/, data/command-center/, data/memory.db |
| `G:/agentic os/.claude/worktrees/dev-server-guard` | G: | `fix/dev-server-guard` | 0.0 GB | yes | no | used in the last 3 days |
| `G:/agentic os/.claude/worktrees/wf_35974d1d-64d-323` | G: | `worktree-wf_35974d1d-64d-323` | 0.0 GB | yes | no | used in the last 3 days |
| `G:/agentic os/.claude/worktrees/wf_35974d1d-64d-318` | G: | `fix/thoughtform-pipeline-hardening` | 0.0 GB | yes | yes (11) | dirty (11 uncommitted changes) |
| `G:/agentic os/.claude/worktrees/live-225247b` | G: | `(detached 83c20156)` | 0.0 GB | yes | no | ignored local files: command center/src-tauri/gen/ |
| `G:/agentic os/.claude/worktrees/wf_35974d1d-64d-319` | G: | `worktree-wf_35974d1d-64d-319` | 0.0 GB | yes | yes (60) | dirty (60 uncommitted changes) |
| `C:/Users/nicho/AppData/Local/os.agentic.commandcenter/claude-worktrees/fix-5c2ed40c` | C: | `fix/5c2ed40c` | 0.0 GB | yes | yes (2) | dirty (2 uncommitted changes) |
| `C:/Users/nicho/AppData/Local/os.agentic.commandcenter/claude-worktrees/fix-286a7426` | C: | `fix/286a7426` | 0.0 GB | yes | yes (1) | dirty (1 uncommitted change) |

## Regenerable folders inside worktrees

Build output and caches that rebuild themselves. Clearing them also waits for Nic's OK; in a worktree marked Keep, clear only build output, never source.

| Category | Total |
|---|---|
| scratch / temp / test output | 0.0 GB |
| Tauri / cargo target | 207.1 GB |
| dist | 0.2 GB |
| node_modules | 3.8 GB |
| __pycache__ | 0.1 GB |

Largest (50 MB and up):

| Worktree | Folder | Category | Size | Worktree verdict |
|---|---|---|---|---|
| `G:/agentic os` | `command center/src-tauri/target` | Tauri / cargo target | 72.4 GB | keep |
| `G:/agentic os/.claude/worktrees/tony-live-test-fixes-5d85d5` | `command center/src-tauri/target` | Tauri / cargo target | 41.1 GB | keep |
| `G:/agentic os/.claude/worktrees/tony-vision-point-ask-714932` | `command center/src-tauri/target` | Tauri / cargo target | 21.4 GB | keep |
| `G:/agentic-os-engine` | `command center/src-tauri/target` | Tauri / cargo target | 20.1 GB | keep |
| `G:/agentic os/.claude/worktrees/lock-screen-quick-launch-002884` | `command center/src-tauri/target` | Tauri / cargo target | 15.4 GB | keep |
| `G:/agentic os/.claude/worktrees/gabagoul-functional-pass-fa7d52` | `command center/src-tauri/target` | Tauri / cargo target | 11.3 GB | keep |
| `G:/agentic os/.claude/worktrees/gabagoul-functional-pass-06e82e` | `command center/src-tauri/target` | Tauri / cargo target | 10.3 GB | keep |
| `G:/agentic os/.claude/worktrees/merge-honesty` | `command center/src-tauri/target` | Tauri / cargo target | 7.6 GB | keep |
| `G:/agentic os/.claude/worktrees/tony-latency-cached-stats-874357` | `command center/src-tauri/target` | Tauri / cargo target | 7.5 GB | keep |
| `G:/agentic os/.claude/worktrees/tony-latency-cached-stats-874357` | `command center/node_modules` | node_modules | 0.6 GB | keep |
| `G:/agentic os/.claude/worktrees/per-agent-voices-comms-82ff52` | `command center/node_modules` | node_modules | 0.6 GB | keep |
| `G:/agentic os` | `command center/node_modules` | node_modules | 0.5 GB | keep |
| `G:/agentic os/.claude/worktrees/director-media-mcp` | `command center/node_modules` | node_modules | 0.5 GB | keep |
| `G:/agentic os/.claude/worktrees/gabagoul-functional-pass-fa7d52` | `command center/node_modules` | node_modules | 0.5 GB | keep |
| `G:/agentic-os-engine` | `command center/node_modules` | node_modules | 0.5 GB | keep |
| `F:/claude-scratch/merge-director` | `command center/node_modules` | node_modules | 0.5 GB | keep |

Skipped 10 junction / symlink folder(s) (e.g. node_modules linked to the main tree): they hold no data of their own.

Models stay on D:. Nothing in this report touches them.
