"""Coder backends. The coder only proposes changes; the fence and the referee decide.

* builtin  - a minimal coder in this file: sends the spec, the contract, the current contents of
             the allow-listed files and the last error to an OpenAI-compatible endpoint, and writes
             back whole files from the reply, only for allow-listed, unlocked paths.
* opencode - `opencode run` headless (checked: opencode v2.3 has `run` with --model, --format json,
             --file, --auto, --standalone). It gets a private config (outside the worktree) that
             points at the local endpoint, allows only file tools, denies bash, web and paths
             outside the worktree, and has no MCP servers; the user's global config isn't loaded.
             Edits are still fenced.
             Not yet verified end-to-end against a live local model.
* aider    - a wrapper used only when `aider` is on PATH (it is not installed; nothing installs it).

Tests inject their own coder object (anything with `run(ctx) -> CoderResult`).
"""
from __future__ import annotations

import json
import os
import re
import shutil
import stat
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional, Protocol

from puzzle.config import CoderConfig
from puzzle.referee import run_cmd, scrubbed_env
from puzzle.spec import Spec, allowed_entry, is_allowed, norm

FILE_RE = re.compile(r"^=== FILE: (?P<path>[^\n=]+?) ===[ \t]*\r?\n(?P<body>.*?)^=== END FILE ===[ \t]*$",
                     re.M | re.S)
FENCE_RE = re.compile(r"^```[\w+-]*\r?\n(?P<body>.*?)\r?\n```\s*$", re.S)
CHARS_PER_TOKEN = 3
OPENCODE_TOOLS = {"*": False, "read": True, "edit": True, "write": True, "list": True, "glob": True, "grep": True}
AIDER_SAFETY = ["--no-suggest-shell-commands", "--no-auto-test", "--no-auto-lint", "--no-auto-commits",
                "--no-dirty-commits", "--no-detect-urls"]


class CoderUnavailable(RuntimeError):
    pass


@dataclass
class CoderContext:
    spec: Spec
    worktree: Path
    attempt: int
    last_error: str
    always_locked: list[str]
    work_dir: Path                      # outside the worktree: prompt files, private configs


@dataclass
class CoderResult:
    ok: bool
    note: str = ""
    prompt_chars: int = 0
    seconds: float = 0.0
    written: list[str] = field(default_factory=list)
    rejected: list[str] = field(default_factory=list)
    timed_out: bool = False


class Coder(Protocol):
    name: str

    def run(self, ctx: CoderContext) -> CoderResult: ...


SYSTEM = (
    "You are a careful software engineer working on ONE small piece of a larger program. "
    "You may only write the files listed under ALLOWED FILES. Never change the contract. "
    "Make the tests pass. Reply with the COMPLETE new contents of every file you change, each in "
    "exactly this format and nothing else between the markers:\n"
    "=== FILE: path/relative/to/repo ===\n<entire file contents>\n=== END FILE ===\n"
    "Files you do not change: leave them out."
)


def _read(p: Path, limit: int) -> str:
    try:
        t = p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    return t if len(t) <= limit else t[:limit] + "\n...(cut)..."


def build_prompt(ctx: CoderContext, budget_chars: int, error_chars: int = 6000) -> str:
    s = ctx.spec
    parts = [f"PIECE: {s.id} - {s.title}", f"GOAL:\n{s.goal}"]
    if s.signatures:
        parts.append("CONTRACT (fixed signatures, do not change):\n" + "\n".join(s.signatures))
    for cf in s.contract_files:
        parts.append(f"CONTRACT FILE {cf} (read-only):\n{_read(ctx.worktree / cf, budget_chars // 4)}")
    tests = [" ".join(c) for c in [*s.tests, *s.contract_tests]]
    parts.append("TESTS THAT MUST PASS:\n" + "\n".join(tests))
    if s.notes:
        parts.append(f"NOTES:\n{s.notes}")
    files = []
    for a in s.allow:
        p = ctx.worktree / a
        body = _read(p, budget_chars // max(2, len(s.allow) + 1)) if p.exists() else "(new file: create it)"
        files.append(f"--- {a} ---\n{body}")
    parts.append("ALLOWED FILES (current contents):\n" + "\n".join(files))
    if ctx.last_error:
        err = ctx.last_error[-error_chars:]
        parts.append(f"ATTEMPT {ctx.attempt}. THE LAST ATTEMPT FAILED WITH:\n{err}\nFix that.")
    prompt = "\n\n".join(parts)
    if len(prompt) > budget_chars:  # keep the head (goal, contract) and the tail (files, error)
        half = budget_chars // 2
        prompt = prompt[:half] + "\n...(cut to fit the context)...\n" + prompt[-half:]
    return prompt


def parse_files(reply: str) -> dict[str, str]:
    out = {}
    for m in FILE_RE.finditer(reply or ""):
        body = m.group("body")
        fm = FENCE_RE.match(body.strip("\n") + "\n")
        if fm:  # a model that wraps the file in ``` anyway
            body = fm.group("body") + "\n"
        out[norm(m.group("path").strip())] = body
    return out


def _is_link(p: Path) -> bool:
    """A symlink, or (Windows) any reparse point such as a junction."""
    try:
        st = os.lstat(p)
    except OSError:
        return False
    if stat.S_ISLNK(st.st_mode):
        return True
    return bool(getattr(st, "st_file_attributes", 0) & 0x400)  # FILE_ATTRIBUTE_REPARSE_POINT


def _link_on_the_way(root: Path, rel: str) -> bool:
    """Is the destination, or any folder between the worktree and it, a link / junction?"""
    p = root
    for part in Path(rel).parts:
        p = p / part
        if _is_link(p):
            return True
    return False


def apply_files(ctx: CoderContext, files: dict[str, str]) -> tuple[list[str], list[str]]:
    written, rejected = [], []
    root = ctx.worktree.resolve()
    for path, body in files.items():
        if not is_allowed(path, ctx.spec, ctx.always_locked):
            rejected.append(path)
            continue
        canon = allowed_entry(path, ctx.spec)  # write the spec's own spelling of the path
        if _link_on_the_way(ctx.worktree, canon):
            rejected.append(path)
            continue
        dest = (ctx.worktree / canon).resolve()
        try:
            dest.relative_to(root)
        except ValueError:
            rejected.append(path)
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(body, encoding="utf-8", newline="\n")
        written.append(canon)
    return written, rejected


class BuiltinCoder:
    name = "builtin"

    def __init__(self, cfg: CoderConfig, opener=urllib.request.urlopen, error_chars: int = 6000):
        self.cfg, self.opener, self.error_chars = cfg, opener, error_chars

    def run(self, ctx: CoderContext) -> CoderResult:
        budget = max(2000, (int(self.cfg.context) - int(self.cfg.max_tokens)) * CHARS_PER_TOKEN - len(SYSTEM))
        prompt = build_prompt(ctx, budget, self.error_chars)
        body = {"model": self.cfg.model, "temperature": float(self.cfg.temperature),
                "max_tokens": int(self.cfg.max_tokens), "stream": False,
                "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}]}
        url = self.cfg.endpoint.rstrip("/") + "/v1/chat/completions"
        req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"),
                                     headers={"Content-Type": "application/json"}, method="POST")
        t0 = time.monotonic()
        try:
            with self.opener(req, timeout=int(self.cfg.timeout_s)) as r:
                data = json.loads(r.read().decode("utf-8"))
            reply = data["choices"][0]["message"]["content"] or ""
        except TimeoutError:
            return CoderResult(False, "coder endpoint timed out", len(prompt), time.monotonic() - t0, timed_out=True)
        except (urllib.error.URLError, OSError, ValueError, KeyError, IndexError, TypeError) as e:
            return CoderResult(False, f"coder endpoint error: {e}", len(prompt), time.monotonic() - t0,
                               timed_out="timed out" in str(e))
        files = parse_files(reply)
        written, rejected = apply_files(ctx, files)
        note = f"wrote {len(written)} file(s)" + (f", refused {rejected}" if rejected else "")
        if not files:
            note = "reply had no === FILE === blocks"
        return CoderResult(bool(written), note, len(prompt), time.monotonic() - t0, written, rejected)


class OpencodeCoder:
    name = "opencode"

    def __init__(self, cfg: CoderConfig, exe: Optional[str] = None):
        self.cfg = cfg
        self.exe = exe or shutil.which("opencode")

    def private_config(self) -> dict:
        prov = self.cfg.opencode_provider
        return {
            "$schema": "https://opencode.ai/config.json",
            "provider": {prov: {"npm": "@ai-sdk/openai-compatible", "name": "puzzle factory (local)",
                                "options": {"baseURL": self.cfg.endpoint.rstrip("/") + "/v1"},
                                "models": {self.cfg.model: {"name": self.cfg.model}}}},
            "model": f"{prov}/{self.cfg.model}",
            # `run --auto` approves whatever is not explicitly denied, so deny everything it
            # could use to reach past the worktree: shell, web, and paths outside the project.
            "permission": {"edit": "allow", "bash": "deny", "webfetch": "deny", "external_directory": "deny"},
            # only file tools; no MCP servers, no plugins from the user's global config
            "tools": dict(OPENCODE_TOOLS),
            "mcp": {},
            "share": "disabled", "autoupdate": False,
            # no language servers or formatters: opencode would otherwise download them (pyright,
            # ruff...) the first time it edits a file, and the factory never downloads anything
            "lsp": False, "formatter": False,
        }

    def argv(self, prompt_file: Path) -> list[str]:
        return [self.exe or "opencode", "run", "--standalone", "--archived", "--auto", "--format", "json",
                "--model", f"{self.cfg.opencode_provider}/{self.cfg.model}", "--file", str(prompt_file),
                "Do the task in the attached file. Edit only the allowed files."]

    def run(self, ctx: CoderContext) -> CoderResult:
        if not self.exe:
            raise CoderUnavailable("opencode is not on PATH")
        ctx.work_dir.mkdir(parents=True, exist_ok=True)
        budget = max(2000, int(self.cfg.context) * CHARS_PER_TOKEN // 2)
        prompt = SYSTEM.split(" Reply with")[0] + "\n\n" + build_prompt(ctx, budget)
        pf = ctx.work_dir / "prompt.md"
        pf.write_text(prompt, encoding="utf-8")
        cf = ctx.work_dir / "opencode.json"
        cf.write_text(json.dumps(self.private_config(), indent=2), encoding="utf-8")
        # the private config only: the user's global opencode config, MCP servers and plugins
        # are not merged in (verified with `opencode debug config`, opencode v2.3)
        env = scrubbed_env({"OPENCODE_CONFIG": str(cf), "OPENCODE_CONFIG_DIR": str(ctx.work_dir),
                            "XDG_CONFIG_HOME": str(ctx.work_dir), "OPENCODE_DISABLE_AUTOUPDATE": "1",
                            # no models.dev catalogue fetch, no ~/.claude rules or skills, no
                            # opencode.json from the worktree (the coder could have written one)
                            "OPENCODE_DISABLE_MODELS_FETCH": "1", "OPENCODE_DISABLE_CLAUDE_CODE": "1",
                            "OPENCODE_DISABLE_PROJECT_CONFIG": "1"})
        r = run_cmd(self.argv(pf), ctx.worktree, int(self.cfg.timeout_s), env=env)
        # keep what opencode said: a run that exits 0 but edits nothing (a model whose tool calls
        # don't parse) otherwise leaves no trace of why
        out_file = ctx.work_dir / f"opencode-attempt-{ctx.attempt}.log"
        try:
            out_file.write_text(r.output, encoding="utf-8")
        except OSError:
            pass
        note = r.summary() if not r.ok else f"opencode finished (output: {out_file})\n{r.output[-300:]}"
        return CoderResult(r.ok, note + ("\n" + r.output[-2000:] if not r.ok else ""), len(prompt), r.seconds,
                           timed_out=r.timed_out)


class AiderCoder:
    name = "aider"

    def __init__(self, cfg: CoderConfig, exe: Optional[str] = None):
        self.cfg = cfg
        self.exe = exe or shutil.which("aider")

    def argv(self, ctx: CoderContext, prompt_file: Path) -> list[str]:
        files = [a for a in ctx.spec.allow if is_allowed(a, ctx.spec, ctx.always_locked)]
        # --yes-always would also approve any shell command the model proposes: switch those
        # (and auto test / lint runs, URL fetching) off so aider only edits the listed files.
        return [self.exe or "aider", "--yes-always", *AIDER_SAFETY,
                "--no-check-update", "--analytics-disable", "--no-show-model-warnings", "--no-gitignore",
                "--model", f"openai/{self.cfg.model}", "--openai-api-base", self.cfg.endpoint.rstrip("/") + "/v1",
                "--message-file", str(prompt_file), *files]

    def run(self, ctx: CoderContext) -> CoderResult:
        if not self.exe:
            raise CoderUnavailable("aider is not on PATH (not installed; the factory never installs it)")
        ctx.work_dir.mkdir(parents=True, exist_ok=True)
        prompt = build_prompt(ctx, max(2000, int(self.cfg.context) * CHARS_PER_TOKEN // 2))
        pf = ctx.work_dir / "prompt.md"
        pf.write_text(prompt, encoding="utf-8")
        # a local endpoint needs no key; aider's OpenAI client wants one set
        env = scrubbed_env({"OPENAI_API_KEY": "local-no-key"})
        r = run_cmd(self.argv(ctx, pf), ctx.worktree, int(self.cfg.timeout_s), env=env)
        return CoderResult(r.ok, r.summary(), len(prompt), r.seconds, timed_out=r.timed_out)


def make_coder(cfg: CoderConfig, error_chars: int = 6000):
    if cfg.backend == "builtin":
        return BuiltinCoder(cfg, error_chars=error_chars)
    if cfg.backend == "opencode":
        return OpencodeCoder(cfg)
    if cfg.backend == "aider":
        return AiderCoder(cfg)
    raise CoderUnavailable(f"unknown backend {cfg.backend!r}")
