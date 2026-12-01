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
- paths Windows would read as something else: any `.git` part (also `.git.` / `.git `), a part
  ending in `.` or a space (`STATUS.md.` writes `STATUS.md`), a `:` (an NTFS alternate data
  stream), other characters Windows refuses, and device names (`nul.py`, `CON`, `COM1`…)
- a file that is both allowed and locked (locks are matched ignoring letter case, as NTFS does)
- anything allowed that is always locked (see below)
- an allowed file that a test or contract-test command runs (`test file ... is allow-listed`):
  the coder could rewrite its own referee. Files named in the test argv are locked automatically
- a spec that is **too big**: more than 4 allowed files, more than 300 estimated lines, more than 6
  test commands, or a goal over 2000 chars. A too-big spec gets a **split suggestion**: one sub-spec
  per group of related files, with the contract written and locked first.

It warns when there are no contract tests, no contract, or an allowed file that looks like a test
(the coder could weaken it, so lock it instead). A spec with no contract tests can still pass, but
the job note and report then say `contract: none`, so it is never shown as a full pass.

Before the first attempt the runner also checks that every test file the spec runs exists in the
job's base commit; a missing one (a typo, a file never committed) flags the job as an invalid spec.

**Always locked**, whatever a spec says (`factory.json` `locked_always`): `STATUS.md`, `AGENTS.md`,
`CURATOR_REPORT.md`, `CLAUDE.md`, `.gitignore`, `.gitattributes`, `.gitmodules`, `.github/*`, `.git`,
`.git/*`, `*/.git`, `*/.git/*`, `puzzle/*`
(the factory can't rewrite its own fence or tests), `data/*`, and env files.

## 2. Job queue

`data/puzzle/queue.db` (SQLite, gitignored). States:

`queued` → `running` → `passed` | `failed_retry` | `flagged` | `cancelled`

- `failed_retry`: an attempt failed and attempts remain. The next run picks it up again.
- `flagged`: max attempts used without a pass. A person reviews the branch.

The spec is snapshotted into the row and the base ref is resolved to a sha at `add`. Each row
keeps attempts, last error, note, worktree, and started / finished / working seconds. **One job at
a time:** `data/puzzle/runner.lock` holds the runner's pid and process start time. A lock left by a
dead process (or whose pid now belongs to another process) is taken over by renaming it aside,
which only one runner can do. Whoever holds the lock first puts any `running` row back to
`failed_retry`: with the only lock held, no `running` row can be live. If a run crashes softly
(a git error, Ctrl-C), the job is set to `failed_retry` with `runner error: ...` before the error
goes on, so it is retried rather than stuck.

A cancel is never overwritten: if an attempt that was already running passes after the cancel,
its work is committed on the branch for review, and the job stays `cancelled`.

## 3. The fence (worktree runner)

- Each job gets its own git worktree on branch `puzzle/<job-id>`, made from the job's base sha.
  The worktrees live **outside the repo**: `F:\puzzle-worktrees` when F: exists, otherwise
  `<temp>\puzzle-worktrees` (`factory.json` `worktree_root`). A root inside the repo is refused.
- After every coder turn, the fence lists every changed, deleted or new file: the tracked diff,
  untracked files, and ignored files created during the turn (NUL-separated git output, so any
  file name works). Anything locked or not on the allow-list fails the attempt and is restored or
  deleted; a restore that doesn't stick is an error, not a silent retry. The coder is told which
  files it touched.
- **The tests run the coder's code**, so the fence runs again after them. Before the tests, the
  runner hashes the allowed files, the test files and the contract files; before each test command
  and after the last one it checks the hashes. A file under test that changed, or any locked /
  non-allow-listed change, fails the attempt (and is restored).
- **Worktree identity**: after the coder, after the tests and before every commit the runner
  checks that the worktree's HEAD is still `refs/heads/puzzle/<job-id>`, that its gitdir is
  `<repo>/.git/worktrees/<name>` and points back at the folder, and that its `.git` gitlink file
  is unchanged. Code that rewrites the gitlink (git diff never lists it) or runs `git switch`
  gets the job flagged at once, with nothing committed and the worktree kept for review.
- When a job passes or is flagged, **only allow-listed files** are committed on `puzzle/<job-id>`
  (author `puzzle-factory`). After that, the worktree folder is removed unless `keep_worktree` is
  on; the branch stays. Cancelled jobs keep their worktree.
- Never pushes, never merges, never checks out or resets main. Every git call has a fixed argv,
  `core.hooksPath` set to the null device and `core.fsmonitor=false`, and commits use
  `--no-verify`, so a hook planted in the shared `.git/hooks` never runs.

## 4. Referee (test gate)

Inside the worktree, the referee runs the spec's `tests` first, then its `contract_tests`. Each
runs with the spec's timeout, and the whole process tree is killed on a timeout.

Exit 0 is not enough, because the code under test runs inside the test process: a module that
calls `sys.exit(0)` or `os._exit(0)` at import would end the test before any assertion.
`{python} file.py`, `{python} -c ...` and `{python} -m unittest ...` therefore run through
`puzzle/refrun.py` (the factory's own copy). It gets a fresh random nonce and a proof-file path
outside the worktree, removes both from the environment before any test code runs, and writes
the proof only once the result is final. A command passes only with exit 0 **and** a matching,
successful proof:
- a unittest run needs at least one test and no failures or errors (`unittest.main()` is caught,
  so it never exits early);
- a plain script needs to run to the end without an exception. It may call `sys.exit(0)` itself,
  but a `SystemExit` raised anywhere else fails it.
Any other command must exit 0, and its output must not say no tests ran (`Ran 0 tests`,
`NO TESTS RAN`, pytest's `no tests ran` or exit code 5). Prefer the `{python}` forms.
On a failure the output tail (`error_feedback_chars`, default 6000) goes back to the coder on the
next attempt. After `max_attempts` the job is `flagged`. The coder's own claims are never read.

Every child process (tests, git and coder CLIs) gets a fixed argv, an **allow-listed**
environment and below-normal priority on Windows. Only system paths, temp, user profile folders,
processor and locale settings and `PYTHON*` (not `PYTHONSTARTUP`) pass through, plus what each
caller adds. Secret-looking names (`*KEY*`, `*TOKEN*`, `*PAT`, `*PWD*`, `*WEBHOOK*`, `*SESSION*`,
`*DSN*`, `*_URL`…), values that are URLs with credentials, and `GIT_DIR`-style redirects are
dropped even when allowed.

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
  That config points at the local endpoint, turns on only the file tools (read, edit, write,
  list, glob, grep), **denies bash, web fetch and paths outside the worktree**
  (`external_directory`; `--auto` approves anything not explicitly denied) and has no MCP
  servers. `OPENCODE_CONFIG_DIR` and `XDG_CONFIG_HOME` point at the job's work folder, so the
  user's global opencode config, MCP servers and plugins are not merged in (checked with
  `opencode debug config --standalone`; without `--standalone` it answers from the shared
  background service and shows that service's config). Nothing is fetched or downloaded:
  `lsp` and `formatter` are off (opencode would otherwise download language servers) and
  `OPENCODE_DISABLE_MODELS_FETCH`, `_CLAUDE_CODE` and `_PROJECT_CONFIG` are set. What opencode
  printed is kept in `data/puzzle/work/<job>/opencode-attempt-<n>.log`. The fence still checks
  every change. Tried once live (see "Live runs" below): it exited 0 without editing anything.
- **aider:** a wrapper that runs only if `aider` is on PATH. It isn't installed, and the factory
  never installs anything. Without it, a job is flagged at once with "aider is not on PATH".
  `--yes-always` would also approve shell commands the model suggests, so the wrapper passes
  `--no-suggest-shell-commands --no-auto-test --no-auto-lint --no-auto-commits --no-detect-urls`.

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
interpreter exit by `atexit`). It also dies with the factory when the factory is hard-killed: on
Windows the server is put in a Job Object with kill-on-close, on Linux it gets a parent-death
signal. Its pid goes to `data/puzzle/llama-server.pid`; `serve` / `run --serve` kill a leftover
from a crashed run first, but only if that pid's program is still `llama-server`.

- It finds `llama-server` the way the engine does: the `llama_server_exe` setting, else
  `engine/install_llama.server_exe()` (`D:\llama.cpp\<pinned>\llama-server.exe`), else PATH.
- It starts with `-ngl 0 --device none`, `CUDA_VISIBLE_DEVICES=-1`, below-normal priority and
  `--parallel 1`, then waits for `/health`.
- It refuses to start for: port 1238, a port already in use, a non-loopback host, a missing GGUF
  or exe, or `gpu_layers > 0` without an explicit `allow_gpu=True`.
- `run --serve` starts it only when the queue has work and always stops it afterwards, so nothing
  stays loaded.

Coder GGUFs on disk (2026-11-30): `D:\LM Studio\lmstudio-community\` has Qwen2.5-Coder-7B-Instruct
Q4_K_M (4.5 GB), deepseek-coder-6.7B-kexer (a Kotlin tune) and Qwen2.5-Coder-14B. There is no coder
of 3B or less. The 7B on CPU (8 threads): about 28 s to load, about 50 tokens/s prompt, 5 tokens/s
output. A 1.5B/3B coder would be several times faster; the factory never downloads one itself.

## Live runs

**2026-11-30, Mortadella, CPU only** (`puzzle/specs/passes/human_bytes.json`, Qwen2.5-Coder-7B):
- builtin: 3 attempts of about 160 to 185 s each, all failed the same way (an off-by-one unit loop:
  `human_bytes(1024)` gave `1.0 MiB`). At temperature 0.2 the model repeated its answer despite the
  error feedback. Flagged; branch `puzzle/human-bytes-20261130-0de6`.
- opencode: one attempt, 286 s, exited 0 and edited nothing (the 7B's tool calls didn't land).
  Flagged with no commit.
- No GPU use: the server logged "no CUDA-capable device", no new compute app appeared, and the
  llama-server was gone afterwards. The run found and fixed: lock patterns refused by the
  validator, `\r\r\n` in reports, BOM'd specs refused, opencode network fetches.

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
- Picking between opencode and aider (opencode with a 7B on CPU didn't edit anything; aider isn't
  installed). A first real spec exists (`puzzle/specs/passes/human_bytes.json`) but hasn't passed yet.
- Raising the temperature on retries, so a small model doesn't repeat the same wrong answer.
