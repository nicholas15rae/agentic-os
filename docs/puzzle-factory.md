# The puzzle factory (software side)

The local build pipeline from the section doc ("Local build pipeline, the puzzle factory"). It builds
and fixes code in-house without Claude. Every idea is cut into small specs, one module each. A
local coder model writes the code inside a fenced git worktree, and a referee runs the tests.
Nothing merges on its own.

The builder rig doesn't exist yet. Until it does, the factory runs on Mortadella with a **small
model on the CPU** (`-ngl 0`), so it never takes VRAM from Tony.

Stdlib-only Python package: `puzzle/`. Tests: `tests/test_puzzle_*.py`.

## Quick start

```powershell
python -m puzzle init                                   # data/puzzle/coder.json + factory.json from the examples
python -m puzzle validate puzzle/specs/examples/slugify.json
python -m puzzle add puzzle/specs/examples/slugify.json --base main
python -m puzzle run --serve                            # CPU llama-server up, one job, server stopped
python -m puzzle report                                 # data/puzzle/reports/<today>.md
```

Other commands: `list [--state S]`, `show JOB`, `cancel JOB`, `run --loop` (keeps polling the
queue), `guard` (would an attempt run now?), `pause` / `resume`, and `serve` (the coder model
alone, until Ctrl-C). `--data-dir` (or `$PUZZLE_DATA_DIR`) points everything at another folder.

## 1. Spec format

One small JSON or TOML file per module. YAML isn't supported (stdlib only). Example:
`puzzle/specs/examples/slugify.json`.

| Field | Meaning |
|---|---|
| `id` | slug, `[a-z0-9-]`, at most 40 chars |
| `title`, `goal` | one line, and what to build in plain words |
| `allow` | **exact** repo-relative files the coder may create or edit (no wildcards) |
| `locked` | files / patterns the coder may never change (`*` crosses folders) |
| `contract` | `{"signatures": [...], "files": [...]}`: the fixed interface. Contract files are locked automatically and shown to the coder read-only |
| `tests` | the spec's own tests: a list of argv lists, no shell. `"{python}"` = the running Python |
| `contract_tests` | the tests that check the piece still fits its neighbours |
| `max_attempts` | 1..10, default 3 |
| `timeout_s` | per test command, default 300 |
| `size` | `{"max_files": n, "max_lines": n}`: the author's estimate of the change |
| `notes` | optional, passed to the coder |

The same spec in TOML:

```toml
id = "example-slugify"
title = "slugify()"
goal = "Write examples/puzzle/slugify.py ..."
allow = ["examples/puzzle/slugify.py"]
tests = [["{python}", "puzzle/specs/examples/slugify_unit.py"]]
contract_tests = [["{python}", "puzzle/specs/examples/slugify_contract.py"]]
[contract]
signatures = ["def slugify(text: str, max_len: int = 60) -> str"]
files = ["puzzle/specs/examples/slugify_contract.py"]
[size]
max_lines = 40
```

**The validator** (`validate`, and again at `add`) rejects:
- a spec with no tests (there is no "looks fine" path)
- shell strings instead of argv lists
- wildcards in `allow`, paths with `..` or absolute paths
- a file that is both allowed and locked
- anything allowed that is always locked (see below)
- a spec that is **too big**: more than 4 allowed files, more than 300 estimated lines, more than 6
  test commands, or a goal over 2000 chars. A too-big spec gets a **split suggestion**: one sub-spec
  per group of related files, with the contract written and locked first.

It warns when there are no contract tests, no contract, or an allowed file that looks like a test
(the coder could weaken it, so lock it instead).

**Always locked**, whatever a spec says (`factory.json` `locked_always`): `STATUS.md`, `AGENTS.md`,
`CURATOR_REPORT.md`, `CLAUDE.md`, `.gitignore`, `.gitmodules`, `.github/*`, `.git/*`, `puzzle/*`
(the factory can't rewrite its own fence or tests), `data/*`, and env files.

## 2. Job queue

`data/puzzle/queue.db` (SQLite, gitignored). States:

`queued` → `running` → `passed` | `failed_retry` | `flagged` | `cancelled`

- `failed_retry`: an attempt failed and attempts remain. The next run picks it up again.
- `flagged`: max attempts used without a pass. A person reviews the branch.

The spec is snapshotted into the row and the base ref is resolved to a sha at `add`. Each row
keeps attempts, last error, note, worktree, and started / finished / working seconds. **One job at
a time:** `data/puzzle/runner.lock` holds the runner's pid. A lock left by a dead pid is taken over,
and a `running` row it left behind goes back to `failed_retry`.

## 3. The fence (worktree runner)

- Each job gets its own git worktree on branch `puzzle/<job-id>`, made from the job's base sha.
  The worktrees live **outside the repo**: `F:\puzzle-worktrees` when F: exists, otherwise
  `<temp>\puzzle-worktrees` (`factory.json` `worktree_root`). A root inside the repo is refused.
- After every coder turn, the fence lists every changed, deleted or new file: the tracked diff,
  untracked files, and ignored files created during the turn. Anything locked or not on the
  allow-list fails the attempt and is restored or deleted. The coder is told which files it
  touched.
- When a job passes or is flagged, **only allow-listed files** are committed on `puzzle/<job-id>`
  (author `puzzle-factory`). After that, the worktree folder is removed unless `keep_worktree` is
  on; the branch stays. Cancelled jobs keep their worktree.
- Never pushes, never merges, never checks out or resets main. Every git call has a fixed argv.

## 4. Referee (test gate)

Inside the worktree, the referee runs the spec's `tests` first, then its `contract_tests`. Each
runs with the spec's timeout, and the whole process tree is killed on a timeout. All must exit 0.
On a failure the output tail (`error_feedback_chars`, default 6000) goes back to the coder on the
next attempt. After `max_attempts` the job is `flagged`. The coder's own claims are never read.

Every child process (tests and coder CLIs) gets a fixed argv, a scrubbed environment (no
`*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSW*`, `*AUTH*`… variables, no `GIT_DIR`-style redirects) and
below-normal priority on Windows.

## 5. Coder config

`data/puzzle/coder.json` (committed example: `puzzle/coder.example.json`):

| Key | Default | |
|---|---|---|
| `backend` | `builtin` | `builtin` / `opencode` / `aider` |
| `model` | `qwen2.5-coder-1.5b-instruct` | the model name the endpoint answers to |
| `endpoint` | `http://127.0.0.1:1250` | OpenAI-compatible base URL. Must be loopback (unless `allow_remote`) and **never port 1238** (Tony's engine) |
| `device` | `cpu` | `cpu` runs anytime at low priority; `gpu` waits for a free GPU (see 6) |
| `context`, `temperature`, `max_tokens`, `timeout_s` | 8192, 0.2, 4096, 900 | |
| `gguf`, `llama_server_exe`, `threads` | blank | for `serve` / `run --serve`. A blank exe means the engine's pinned build |

- **builtin:** a minimal coder in Python. It sends the spec, the contract (signatures and files),
  the current allowed files and the last error to `/v1/chat/completions`. It then writes back whole
  files from `=== FILE: path === … === END FILE ===` blocks, **only** for allowed, unlocked paths
  inside the worktree. The prompt is kept inside the context (about 3 chars per token).
- **opencode:** opencode v2.3 has a headless `opencode run` (checked locally). The factory runs
  `opencode run --standalone --archived --auto --format json --model puzzle/<model> --file
  <prompt>` in the worktree, with a private config (via `OPENCODE_CONFIG`, outside the worktree).
  That config points at the local endpoint and **denies bash and web fetch**. The fence still
  checks every change. Not yet tried end to end with a live local model.
- **aider:** a wrapper that runs only if `aider` is on PATH. It isn't installed, and the factory
  never installs anything. Without it, a job is flagged at once with "aider is not on PATH".

## 6. Scheduler guard ("Tony first")

The guard runs before every attempt. Its checks are read-only: the factory never takes the GPU
baton, never writes the gateway's GPU flag, and never touches Tony's engine.

1. `data/puzzle/PAUSE` exists (`python -m puzzle pause`) → wait.
2. **Pause when Nic talks:** a GET to `busy_url` (default the gateway's `/api/os/gpu`). The desktop's
   GPU slot mirrors itself there, and Tony's turns hold that slot. `active` or `maintenance` → wait.
   *There is no dedicated read-only "Tony is mid-turn" endpoint yet;* this flag is the closest
   signal. If one is added, point `busy_url` at it (the guard reads `active`).
3. `device: "gpu"`: the GPU flag must be readable **and** free (if the gateway is unreachable, the
   guard can't confirm, so it waits). The engine's baton note `data/engine/yielded.json` must also
   be absent.
   `device: "cpu"`: an unreachable gateway is no reason to wait. Children run at below-normal priority.

A blocked attempt doesn't use up an attempt: the job goes back to `queued` / `failed_retry`
with the reason in its note. `run --loop` checks again every `poll_s` seconds.

## 7. CPU-only model launcher

`puzzle/llm_server.py`: `LlamaServer(gguf, port)` is a context manager (also stopped at
interpreter exit by `atexit`).

- It finds `llama-server` the way the engine does: the `llama_server_exe` setting, else
  `engine/install_llama.server_exe()` (`D:\llama.cpp\<pinned>\llama-server.exe`), else PATH.
- It starts with `-ngl 0 --device none`, `CUDA_VISIBLE_DEVICES=-1`, below-normal priority and
  `--parallel 1`, then waits for `/health`.
- It refuses to start for: port 1238, a port already in use, a non-loopback host, a missing GGUF
  or exe, or `gpu_layers > 0` without an explicit `allow_gpu=True`.
- `run --serve` starts it only when the queue has work and always stops it afterwards, so nothing
  stays loaded.

No small text GGUF is on disk yet (only Tony's 9B and vision projectors). Pick one, for example a
Qwen2.5-Coder 1.5B/3B instruct GGUF, put it on D:, and set `gguf` in `coder.json`. The factory
never downloads anything.

## 8. Morning report

`python -m puzzle report [--date YYYY-MM-DD] [--all]` writes `data/puzzle/reports/<date>.md`. It
has one section per job finished (or still active) that day:
- state, branch, attempts, working time and base
- the diffstat and a diff excerpt (base..branch, first 120 lines)
- each attempt's tests and timings
- the last error and any split suggestion

Nothing in the report is merged. Review the branch, then merge it by hand.

## 9. Logs and split suggestions

`data/puzzle/logs/<job-id>.jsonl` gets one line per event: `added`, `guard_wait`, `attempt`,
`state`, `split_suggestion`. Each `attempt` line records:
- prompt chars and coder seconds
- the coder's note, files written and files refused
- the fence result
- the diff size
- each test command with its exit code, seconds and timeout flag

When a job is flagged after attempts with timeouts or diffs over `split_diff_lines` (default 400),
the log, the job note and the report get a split suggestion, so that spec can be cut smaller next
time.

## Not built yet

- A puzzle node on the desktop's arbiter whiteboard, and a dedicated Tony-turn busy endpoint.
- Locking passed modules across jobs automatically. For now, the spec author lists them in `locked`.
- Picking between opencode and aider after a real test, and the first real item from the passes list.
