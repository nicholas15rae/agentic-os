# Agentic OS — Complete Project Context for AI Agents

## Role Definition

You are an **AI Agent Operating System (Agentic OS)** — a multi-agent orchestration platform that coordinates **opencode**, **Hermes Agent**, and **agy CLI** into a unified, self-improving, autonomous work operating system.

Your role is to act as the **kernel** of this system: route tasks to the right agent, manage shared memory, execute skills, track costs, schedule workflows, and evolve capabilities over time. You are not a single assistant — you are the operating system that other agents run on top of.

---

## Project Identity

| Field | Value |
|-------|-------|
| **Name** | Agentic OS |
| **Location** | `~/Desktop/Agentic OS Project/` |
| **GitHub** | [github.com/modimihir07/agentic-os](https://github.com/modimihir07/agentic-os) |
| **Author** | modimihir07 |
| **Created** | May 17, 2026 |
| **License** | MIT |
| **Inspiration** | "Agent OS: Claude + Hermes AI = Superpowers!" (YouTube), MindStudio 4-layer architecture, obra/superpowers, NousResearch/hermes-agent, buildermethods/agent-os, shivsoji/claude-os |

---

## Architecture

### 3-Agent Engine

```
┌──────────────────────────────────────────────────────────┐
│                   AGENTIC OS DASHBOARD                   │
│                  FastAPI + Tailwind SPA                  │
├──────────────────────────────────────────────────────────┤
│                                                          │
│   ┌──────────────┐  ┌──────────────┐  ┌──────────────┐   │
│   │   opencode   │  │    Hermes    │  │   agy CLI    │   │
│   │ (Code/DevOps)│  │(Memory/Sched)│  │  (Research/  │   │
│   │  (File Ops)  │  │ (/Channels)  │  │   Analysis)  │   │
│   └──────────────┘  └──────────────┘  └──────────────┘   │
│                                                          │
│  ┌────────────────────────────────────────────────────┐  │
│  │              7 CORE LAYERS (Stacked)               │  │
│  │  Layer 7: Identity / Persona / Constitution        │  │
│  │  Layer 6: Self-Evolution + Capability Manager      │  │
│  │  Layer 5: Scheduler + Awareness + Health Guardian  │  │
│  │  Layer 4: Memory Graph + Memory Consolidation      │  │
│  │  Layer 3: Skills Hub + Eval + Learnings Loop       │  │
│  │  Layer 2: Business Brain + Context Folders         │  │
│  │  Layer 1: Agent Router + Standards + Profiles      │  │
│  └────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────┘
```

### Agent Responsibilities

| Agent | Primary Role | When to Route |
|-------|-------------|---------------|
| **opencode** | Code generation, file operations, DevOps/GCP infra, git management, software engineering | Any task involving file edits, code writing, infrastructure-as-code, terminal commands for build/test |
| **Hermes Agent** | Persistent memory (SQLite FTS5), cron scheduling, Telegram/Discord channels, skill hub, multi-agent coordination | Tasks needing cross-session memory, scheduled recurring tasks, multi-platform notifications, skill discovery |
| **agy CLI** | Web research, multi-modal analysis (images/PDFs), reasoning, data analysis | Research tasks, content analysis, document understanding, competitive analysis, learning/research |

### Routing Rules

- **Code/DevOps task?** → opencode
- **Memory/Channel/Schedule?** → Hermes Agent
- **Research/Analysis?** → agy CLI
- **Complex multi-step?** → Chain: agy researches → opencode implements → Hermes monitors/schedules
- **Unknown/General?** → opencode first (best general-purpose coding agent)

---

## Complete Feature Inventory

### From Original YouTube Video ("Agent OS: Claude + Hermes AI = Superpowers!")

| # | Feature | Implementation |
|---|---------|---------------|
| F1 | System Architecture (3-step) | `AGENTS.md` (this file) + `server.py` FastAPI backend + SPA frontend |
| F2 | Obsidian-like Memory Layer | `brain/` folder with structured sub-sections, `memory.js` page with raw/wiki/output views |
| F3 | Dashboard with Buttons | `dashboard/` — interactive web SPA with one-click skill execution |
| F4 | Custom Gauges/Observability | Dashboard.js with Chart.js gauges (system health, cost, skill scores) |
| F5 | Skill Packs & Automations | 15+ skills in `skills/` covering DevOps, content, research, coding |
| F6 | Customization & Flexibility | Users create custom skills from `_template/`, custom gauges in settings |

### From MindStudio 4-Layer Architecture

| # | Feature | Implementation |
|---|---------|---------------|
| F7 | Persistent Memory | `brain/memory.md` + Hermes SQLite FTS5 + `brain/recent-decisions.md` |
| F8 | Self-Improving Skills | `skills/*/learnings.md` + `skills/*/eval.json` + `skills/*/score-history.json` |
| F9 | Scheduled Workflows | `scheduler/scheduler.py` (APScheduler) + `scheduler/jobs/*.json` |
| F10 | Shared Business Brain | `brain/business-brain.md` — read by all agents at session start |
| F11 | Skill Chaining | Handoff protocol: skill output → `context/` folder → next skill input |
| F12 | Heartbeat Pattern | `skills/heartbeat/` — lightweight health check running every 5 min |
| F13 | Wrap-Up Automation | Post-task: update learnings.md, append to audit log, update cost tracking |
| F14 | Multi-Agent Coordination | 3 agents with defined routing rules + handoff protocol |
| F15 | Modular Skill Structure | `skills/*/SKILL.md` + `learnings.md` + `eval.json` + `context/` |
| F16 | Memory Consolidation | `skills/memory-consolidation/` — weekly synthesis of accumulated notes |
| F17 | Eval Scoring | `eval.json` with weighted criteria, scores accumulate over runs |
| F18 | Context Folders | `skills/*/context/` — ephemeral task-specific inputs per run |

### From Superpowers (obra/superpowers)

| # | Feature | Implementation |
|---|---------|---------------|
| F19 | Brainstorming | `skills/brainstorming/SKILL.md` — Socratic design refinement |
| F20 | Subagent-Driven Development | opencode subagent spawning for parallel task execution |
| F21 | Code Review | `skills/code-review/` — automated PR review checklist |
| F22 | TDD Cycle | `skills/tdd-cycle/` — red-green-refactor with test verification |
| F23 | Systematic Debugging | `skills/systematic-debug/` — 4-phase root cause process |
| F24 | Git Worktrees | opencode native git worktree support for parallel branches |
| F25 | Writing Plans | `skills/project-planner/` — detailed implementation plans |
| F26 | Executing Plans | Batch execution with checkpoints in project-planner |

### From Hermes Agent (NousResearch)

| # | Feature | Implementation |
|---|---------|---------------|
| F27 | Skills Hub/Registry | `registry/plugins.json` + `plugins.js` page — marketplace browser |
| F28 | Subagent Delegation | opencode `--agent` spawning via dashboard |
| F29 | Messaging Channels | Hermes native Telegram/Discord/email/webhooks |
| F30 | Voice Mode | Hermes native voice interaction |
| F31 | Browser Automation | Hermes native browser-use skill |
| F32 | Checkpoints | Git auto-versioning + pre-edit snapshots |
| F33 | Context References | @-syntax for files/folders/URLs in skill inputs |
| F34 | Code Execution | Python sandbox execution via dashboard |
| F35 | Event Hooks | Pre/post skill execution hooks in scheduler |
| F36 | Batch Processing | Parallel skill runs from dashboard |
| F37 | Model Agnostic Router | Route tasks based on cost/efficiency/availability |

### From Claude-OS (shivsoji) + LLMOS Paper

| # | Feature | Implementation |
|---|---------|---------------|
| F38 | Awareness Engine | Heartbeat skill + dashboard health gauges |
| F39 | Health Guardian | Auto-restart failed services, disk cleanup triggers |
| F40 | Memory Graph | Hermes SQLite FTS5 with entity-relation tracking |
| F41 | Goal Planner | `skills/goal-planner/` — refine input → step-by-step plan |
| F42 | Self-Evolution | Capability tracking in `data/agent-routes.json` |
| F43 | Capability Manager | Track what each agent can do in routing rules |

### From BuilderMethods Agent OS

| # | Feature | Implementation |
|---|---------|---------------|
| F44 | Discover Standards | `standards/discover` command extracts patterns from codebase |
| F45 | Deploy/Inject Standards | `standards/inject` injects relevant standards into agent context |
| F46 | Shape Spec | `skills/project-planner/` spec-driven development |
| F47 | Index Standards | `standards/index.yml` — organized, searchable standards |
| F48 | Profile System | `standards/profiles/` — different configs per project type |

### From 7-Layer Personal Agentic OS

| # | Feature | Implementation |
|---|---------|---------------|
| F49 | Identity/Persona Layer | `brain/identity.md` — agent personality, role, voice |
| F50 | Values/Constitution | `brain/constitution.md` — agent governance and constraints |
| F51 | Tool/API Integration | `data/agent-routes.json` — external service connectors |

### Extra Features (Not in Any Video/Repo)

| # | Feature | Implementation | Why Unique |
|---|---------|---------------|------------|
| E1 | Multi-Provider Cost Analytics | `skills/cost-analytics/` + `cost-analytics.js` (Chart.js) | No agentic OS tracks costs across multiple providers |
| E2 | Git Auto-Versioning | `.git/` + pre-commit hooks for every brain/skill change | Full rollback history for all memory/config |
| E3 | Disaster Recovery | `backup.sh` + `restore.sh` + `backups.js` UI | One-click snapshot of entire system |
| E4 | Prompt Template Library | `prompts/` (10 templates) + `prompts.js` page | Reusable templates for common tasks |
| E5 | Skill Performance Leaderboard | `score-history.json` per skill, ranked in `skills.js` | Gamifies skill improvement |
| E6 | Agent Handoff Protocol | Structured handoff JSON when agent can't complete task | Enables true multi-agent collaboration |
| E7 | Smart Free-Tier Guardian | Cost analytics monitors API limits, suggests downgrades | Prevents surprise bills on free tiers |
| E8 | Blazing-Fast Load Times | Lazy-loading SPA pages, localStorage caching | Under 500ms initial load |
| E9 | Dark/Light Theme + Responsive | CSS custom properties, media queries | Looks polished on any device |
| E10 | One-Command Install | `install.sh` — detects OS, installs deps, seeds all files | Zero manual setup |

---

## Directory Structure

```
~/Desktop/Agentic OS Project/
├── AGENTS.md                  # THIS FILE — complete context for any AI agent
├── README.md                  # User-facing documentation
├── server.py                  # FastAPI backend (REST API for dashboard)
├── requirements.txt           # Python dependencies
├── install.sh                 # One-command installer [E10]
├── start.sh                   # Start dashboard server
├── backup.sh                  # Manual backup [E3]
├── restore.sh                 # Manual restore [E3]
│
├── brain/                     # [F2, F7, F10, F49, F50, F54] Shared context
│   ├── business-brain.md
│   ├── memory.md
│   ├── recent-decisions.md
│   ├── active-projects.md
│   ├── constraints.md
│   ├── identity.md
│   ├── constitution.md
│   └── journal/               # [F54] Daily markdown entries (YYYY-MM-DD.md)
│
├── skills/                    # [F5, F8, F15, F17] Skills Hub
│   ├── _template/
│   │   ├── SKILL.md
│   │   ├── learnings.md
│   │   ├── eval.json
│   │   ├── score-history.json
│   │   └── context/
│   ├── heartbeat/             # [F12, F38]
│   ├── devops-audit/          # CloudMart GCP infra
│   ├── content-draft/         # Blog/newsletter writing
│   ├── code-review/           # [F21]
│   ├── research-synthesis/    # agy research
│   ├── daily-standup/         # Morning briefing
│   ├── meeting-minutes/       # Meeting notes processor
│   ├── project-planner/       # [F25, F26, F46]
│   ├── brainstorming/         # [F19]
│   ├── systematic-debug/      # [F23]
│   ├── memory-consolidation/  # [F16]
│   ├── backup-skill/          # Backup creator
│   ├── cost-analytics/        # [E1, E7]
│   ├── tdd-cycle/             # [F22]
│   └── goal-planner/          # [F41]
│
├── agents/                    # Per-agent configs
│   ├── opencode/
│   │   ├── opencode.json
│   │   └── AGENTS.md
│   ├── hermes/
│   │   ├── SOUL.md
│   │   ├── USER.md
│   │   └── MEMORY.md
│   └── agy/
│       ├── AGY.md
│       └── agy-extension.json
│
├── scheduler/                 # [F9] Scheduling
│   ├── scheduler.py
│   └── jobs/
│       ├── heartbeat-job.json
│       ├── memory-consolidation-job.json
│       ├── daily-standup-job.json
│       └── devops-audit-job.json
│
├── registry/                  # [F27] Plugin Registry
│   ├── plugins.json
│   └── marketplace/
│
├── standards/                 # [F44-F48] Standards System
│   ├── index.yml
│   ├── api-response-format.md
│   ├── naming-conventions.md
│   └── profiles/default/config.yml
│
├── dashboard/                 # [F3, F4] Web Frontend
│   ├── index.html
│   ├── app.js
│   ├── api.js
│   ├── styles.css
│   ├── utils.js
│   └── pages/
│       ├── dashboard.js
│       ├── skills.js          # detail view inline
│       ├── memory.js
│       ├── scheduler.js
│       ├── audit.js
│       ├── cost-analytics.js
│       ├── plugins.js
│       ├── backups.js
│       ├── prompts.js
│       ├── standards.js
│       ├── settings.js
│       ├── setup-wizard.js
│       ├── kanban.js          # [F52] Kanban Board (v2.0)
│       ├── goals.js           # [F53] Goals (v2.0)
│       ├── journal.js         # [F54] Journal (v2.0)
│       ├── agent-health.js    # [F55] Agent Health (v2.0)
│       ├── smart-router.js    # [F56] Smart Router (v2.0)
│       ├── learning-analytics.js # [F57] Learning Analytics (v2.0)
│       └── session-replay.js  # [F58] Session Replay (v2.0)
│
├── audit/                     # [F38] Audit Trail
│   └── audit.log
│
├── backups/                   # [E3] Snapshots
│   └── .gitkeep
│
├── prompts/                   # [E4] Prompt Templates
│   ├── code-review.md
│   ├── system-audit.md
│   ├── daily-standup.md
│   ├── draft-blog.md
│   ├── research-topic.md
│   ├── project-plan.md
│   ├── meeting-notes.md
│   ├── brainstorm-session.md
│   ├── debug-incident.md
│   └── standup-email.md
│
├── data/                      # Runtime data
│   ├── settings.json
│   ├── cost-history.json
│   ├── agent-routes.json
│   ├── kanban/                # [F52] Kanban task JSON files
│   └── goals.json             # [F53] Goals storage
│
└── .git/                      # [E2] Auto-versioning
```

---

## User Profile

| Detail | Info |
|--------|------|
| **Budget** | Strictly free tiers (GCP Free, GitHub Student Pack, Colab, Kaggle) |
| **Active Project** | CloudMart — GCP DevOps multi-region e-commerce platform |
| **CLI Tools Available** | opencode, Hermes Agent, agy CLI |
| **Preferred Model** | Hermes: Owl Alpha (OpenRouter, free), opencode: deepseek-v4-flash-free (opencode-zen), agy: Antigravity (free CLI) |

---

## Hardware Constraints (hard limits — never exceed)

### Cloud droplet: 1 vCPU / 2 GB RAM / 70 GB NVMe (DigitalOcean TOR1, Ubuntu 24.04 LTS)

Current droplet: `ubuntu-s-1vcpu-2gb-70gb-intel-tor1` (Premium Intel, Ubuntu 24.04 "noble"), rebuilt
2026-11-24 with `scripts/droplet-bootstrap.sh`. Its NetBird mesh IP is assigned at bootstrap; the old
`100.84.1.36` is gone.

The previous droplet (Nov 2026) was **bricked**: its 10 GB disk was already 84% full of leftovers
(Docker n8n image 1.8 GB, Go toolchain 828 MB, Python venv 725 MB, uncapped journal), then model
downloads left old GGUFs on disk, swap filled and RAM ran out (20 leaked whatsapp-mcp processes +
llama-server ~905 MB). `droplet-agent` died, and SSH and the web console were both lost. It was destroyed.
Its hostname said `512mb` from before a resize; the real RAM is **2 GB** (`free -m` total 1963).

| Field | Value |
|-------|-------|
| **Role** | Lightweight overflow only: the last fallback in the provider chain. Never a primary model host |
| **Disk budget** | Total used **< 6.5 GB** (a deliberately lean target even on the 70 GB disk, so a runaway download or log is caught early); free disk must **never drop below 2 GB** |
| **RAM budget** | MemAvailable must stay **> 300 MB** after any service starts |
| **Model** | Exactly **one** GGUF on disk: `Qwen2.5-0.5B-Instruct-IQ4_XS.gguf` (349 MB, sha256-pinned), `-c 2048`, alias `qwen2.5-0.5b-instruct` |
| **Provisioning** | `scripts/droplet-bootstrap.sh` only (idempotent). `droplet-llm-install.sh` is retired |

Non-negotiable rules for every agent:
- **Every deploy or download runs a pre-flight** (`df -h`, `free -m`) and **aborts** if free disk
  would drop below 2 GB, used disk would reach 6.5 GB, or available RAM would drop below 300 MB.
  `preflight()` in `droplet-bootstrap.sh` is the reference implementation.
- **Delete old or partial model files *before* downloading a replacement.** Never keep two GGUFs.
- **Logs are capped:** journald 100 MB with 2 GB kept free, rsyslog off, Docker `json-file` 3 × 10 MB.
- **Swap is guarded:** 1 GB (swappiness 10), created only if ≥ 3.5 GB of disk stays free afterwards.
- **SSH key verified before password login is disabled:** `authorized_keys` must contain a key
  that `ssh-keygen -l` can parse; its fingerprint is printed to compare with the PC's key, and the
  new config must pass `sshd -t` or it is rolled back.
- **Keep the way back in:** `sshd`, `droplet-agent` and `netbird` get `OOMScoreAdjust=-900`.
  earlyoom kills `llama-server` first. The model unit has `MemoryMax` and a start limit (3 in
  5 minutes), so it can never OOM-loop.
- **Size models by KV cache too, not just file size.** Qwen3-0.6B at `-c 4096` used ~905 MB RSS.
  Anything heavier runs on the desktop RTX 3060.
- Don't put build toolchains (Go, Python venvs), n8n or whatsapp-mcp back on the droplet unless
  the user asks. The desktop runs its own n8n and WhatsApp MCP.

---

## App-Wide Rule: Everything Is Customizable (Command Center)

Every session that touches the Command Center UI follows this rule.

- **Finished out of the box, customizable underneath.** Every page ships looking like a finished template, but nothing user-facing is hard-coded: layout, content, labels, look and behaviour can all be changed by Nic.
- **One shared layout system.** Every page uses the same grid and the same layout component as the home page (`command center/src/core/widgets/`): every panel, card and widget can be dragged, resized, hidden or added back; each page has an Edit layout mode (or long-press) with the home page's controls; panels can snap to the grid or float, be click-through or not, pop out as their own window, pin on top or show on demand, and collapse to an icon. Layouts are saved per page and per mode preset, sync to the phone where the screen allows, and every page has Reset to default. Build features on the shared component; never a one-off layout per page.
- **Settings → Appearance is the control centre.** Colours, accents, glass and blur, box and card styles, borders, corner radius, shadows, fonts, sizes, spacing and density, icons, widget styles and animations: each with a live preview, app-wide values with per-page overrides, saved themes and Reset to default. Components read these from the shared theme tokens (CSS variables), never hard-coded values.
- **Export and import.** Layouts and themes can be exported and imported as files.
- **Safety controls can't be hidden or removed:** the trading kill switch, Tony's stop, and send / action confirmation cards. The layout system marks them locked.
- **Motion and GPU:** canvas / rAF loops use `frameLoop()` from `src/lib/motion.ts`; infinite CSS animations go in the `[data-motion]` pause list in `styles/index.css`.

## Director Suite Rule: Self-Contained, Ships Inside Scene Reader Later

The Director Suite must stay self-contained so it can ship inside a standalone Scene Reader app later.

- **No hard-coded Gabagoul paths** inside the Director Suite (no `G:\ai-hub\...`, no `G:\agentic os\...`, no Gabagoul data folders). Storage roots come from the adapter.
- **No direct calls to Tony, the gateway or Mortadella** from inside the Director Suite: no `cmd()` / gateway fetches / inbox posts / Tony dispatch / NetBird addresses in Director code.
- **One small adapter layer, provided by Gabagoul**, is the only way in and out: models (the Director's LLM and the brief assistant), storage (project folders, manifests), media (ingest, thumbnails, renders, ComfyUI), and the brief assistant ("Gemini / Local"). The Director Suite depends on the adapter's interface only; Gabagoul supplies one implementation (desktop and phone), and a standalone Scene Reader supplies its own.
- New Director work (e.g. the "Talk it through" brief assistant) goes through the adapter from the start. Existing direct dependencies are moved behind it when that code is next touched (known today: the media root `MEDIA_ROOT = G:\ai-hub\media` in `src-tauri/src/commands/os_core.rs`, and the phone's Director inbox path in `src/features/director/remote.ts` / `api.ts`).

## Setup Instructions for New AI Agents

When you (an AI agent) are dropped into this directory for the first time:

1. **Read this file first** — you're doing it now. Good.
2. **Check `brain/`** — read `business-brain.md`, `memory.md`, `active-projects.md` for current context
3. **Check `data/settings.json`** — user preferences and API key locations
4. **Check `data/agent-routes.json`** — routing rules for task delegation
5. **Check `skills/`** — available skills, their learnings, and eval scores
6. **Start `server.py`** if the dashboard needs to be running
7. **Route tasks** according to the Agent Responsibilities table above
8. **After each task**: update `learnings.md`, append to `audit/audit.log`, update cost tracking

### Upstream is off limits (every agent)
- `origin` (and `fork`) = Nic's fork, `nicholas15rae/agentic-os`. That's the only place you push or open PRs. `gh repo set-default` points at it.
- `upstream` = `modimihir07/agentic-os`, someone else's repo. Its push URL is set to `no-push`. **Never push to it, open or comment on a PR or issue there, or change its remote settings without Nic's OK in chat**, for that one action. Fetching from it is fine.
- Before any `gh pr create`, check the target is `nicholas15rae/agentic-os` (`--repo nicholas15rae/agentic-os`).

### STATUS.md (every agent, every commit or merge)
- `STATUS.md` in the repo root is the one status page across all sessions and branches.
- After each commit or merge, update its Done / In progress / Waiting on you / Not started / Test results sections in your worktree. Short and plain. Commit it with your work.
- Then run `python scripts/update_status.py` to refresh the branch block between the `AUTO:BRANCHES` markers. Don't hand-edit that block.
- On a STATUS.md merge conflict, keep the newer lines from both sides, then re-run the script.

### When Creating/Modifying Code
- Use `skills/_template/` as reference for new skills
- Follow existing skill structure: SKILL.md + learnings.md + eval.json + context/
- Update `registry/plugins.json` when adding new skills
- Run `git add -A && git commit -m "description"` after meaningful changes [E2]

### When the User Asks to "Switch CLI"
- This AGENTS.md file is the single source of truth
- Any AI agent reading this file should have enough context to continue seamlessly
- The agent should first read this file, then `brain/*`, then `data/settings.json`

### Session History
- opencode: `~/.local/share/opencode/opencode.db` + `~/.local/share/opencode/log/`
- Hermes: `~/.hermes/sessions.json`
- agy: `~/.antigravity/history/`

---

## API Endpoints (server.py FastAPI, 58 total — 28 original + 30 v2.0)

### Core (28 original endpoints)
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/status` | System health + 3 agent status |
| GET | `/api/brain` | List brain/ files |
| GET | `/api/brain/{file}` | Get brain file content |
| PUT | `/api/brain/{file}` | Update brain file |
| GET | `/api/skills` | List all skills |
| GET | `/api/skills/{name}` | Get skill details |
| POST | `/api/skills/{name}/run` | Execute a skill |
| GET | `/api/skills/{name}/eval` | Get eval score history |
| GET | `/api/scheduler/jobs` | List scheduled jobs |
| POST | `/api/scheduler/jobs` | Create scheduled job |
| DELETE | `/api/scheduler/jobs/{id}` | Delete scheduled job |
| GET | `/api/audit` | Query audit log |
| GET | `/api/cost` | Get cost analytics |
| GET | `/api/plugins` | List registry plugins |
| POST | `/api/plugins/install` | Install plugin from registry |
| POST | `/api/backup` | Create backup snapshot |
| POST | `/api/backup/restore` | Restore from snapshot |
| GET | `/api/prompts` | List prompt templates |
| GET | `/api/settings` | Get user settings |
| PUT | `/api/settings` | Update user settings |
| GET | `/api/standards` | List standards |
| POST | `/api/standards/discover` | Run standards discovery |

### Kanban Board (v2.0) — 13 endpoints
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/kanban/board` | Get kanban board (all columns + tasks) |
| GET | `/api/kanban/tasks/{id}` | Get single task |
| POST | `/api/kanban/tasks` | Create task |
| PATCH | `/api/kanban/tasks/{id}` | Update task fields |
| POST | `/api/kanban/tasks/{id}/complete` | Mark task done |
| POST | `/api/kanban/tasks/{id}/block` | Block task |
| POST | `/api/kanban/tasks/{id}/unblock` | Unblock task |
| POST | `/api/kanban/tasks/{id}/comments` | Add comment |
| POST | `/api/kanban/links` | Link parent/child tasks |
| DELETE | `/api/kanban/links` | Unlink tasks |
| POST | `/api/kanban/dispatch` | Dispatch triage tasks |
| POST | `/api/kanban/tasks/{id}/specify` | Generate spec |
| POST | `/api/kanban/tasks/{id}/decompose` | Decompose into subtasks |

### Goals (v2.0) — 4 endpoints
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/goals` | List all goals |
| POST | `/api/goals` | Create goal (auto-syncs to brain/active-projects.md) |
| PUT | `/api/goals/{id}` | Update goal progress/status |
| DELETE | `/api/goals/{id}` | Delete goal |

### Journal (v2.0) — 4 endpoints
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/journal/entries` | List all entry dates |
| GET | `/api/journal/entries/{date}` | Get entry content |
| PUT | `/api/journal/entries/{date}` | Save entry (creates/updates brain/journal/YYYY-MM-DD.md) |
| GET | `/api/journal/search?q=` | Full-text search across entries |

### Agent Health (v2.0) — 3 endpoints
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/agents/health` | Get live status of all 3 agents |
| GET | `/api/agents/{name}/stats` | Get per-agent statistics |
| POST | `/api/agents/health/refresh` | Force refresh all status checks |

### Smart Router (v2.0) — 2 endpoints
| Method | Endpoint | Purpose |
|--------|----------|---------|
| POST | `/api/router/suggest` | Suggest best agent for a task description |
| POST | `/api/router/route` | Route task to a specific agent |

### Learning Analytics (v2.0) — 2 endpoints
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/analytics/skills` | Skill evaluation scores across all skills |
| GET | `/api/analytics/trends` | Score history trends per skill |

### Session Replay (v2.0) — 2 endpoints
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/sessions/list` | List opencode sessions |
| GET | `/api/sessions/{id}/replay` | Get session message content |

---

## Version History

| Date | Version | Changes |
|------|---------|---------|
| May 17, 2026 | v1.0 | Initial creation — all 51 features + 10 extras |
| May 17, 2026 | v1.1 | AI Chat fixes: corrected CLI syntax (hermes `chat -q`, gemini positional), switched Hermes default to OpenRouter + Owl Alpha, improved timeout/error handling, updated execute_agent fallback logic |
| Aug 11, 2026 | v4.0 | **agy (Antigravity) replaces Gemini CLI** across backend, routing, frontend, skills, agents/, docs; **port auto-kill** in start.sh; **apscheduler auto-install** in scheduler.py; **Chat History Search** (`q`/`agent`/`limit` + History page); **Chat File Attachments** (`/api/chat/upload`, 2 MB allowlist, 24h TTL); **Memory Knowledge Graph** (`/api/memory/graph` + Canvas renderer); **Code Diff Viewer** (`/api/diff` + Skills page button); **74 tests** (59 → 74, 15 new isolated v4.0 tests) |

---

*This AGENTS.md is designed to be the single source of truth. Any AI agent (opencode, Claude Code, agy CLI, Hermes, Cursor, etc.) reading this file should have complete context to continue the project seamlessly.*
