"""Shared helpers for tests/test_puzzle_*.py: a temp git repo, a fake coder, configs.
No model, no network, nothing outside the temp folder."""
from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from puzzle.coder import CoderResult  # noqa: E402
from puzzle.config import CoderConfig, FactoryConfig  # noqa: E402
from puzzle.spec import from_dict  # noqa: E402

GOOD = "def add(a, b):\n    return a + b\n"
BAD = "def add(a, b):\n    return a - b\n"
CHECK = """import sys
sys.path.insert(0, "mod")
from calc import add
assert add(2, 3) == 5, f"add(2, 3) gave {add(2, 3)}"
print("calc ok")
"""
CONTRACT = """import inspect, sys
sys.path.insert(0, "mod")
import calc
assert list(inspect.signature(calc.add).parameters) == ["a", "b"]
print("contract ok")
"""


def git(cwd, *args) -> str:
    r = subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f"git {args}: {r.stderr}")
    return r.stdout


class TempRepo:
    """tmp/repo (a git repo with one commit) + tmp/wts (the worktree root) + tmp/data."""

    def __init__(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="puzzle-test-"))
        self.repo = self.tmp / "repo"
        self.wts = self.tmp / "wts"
        self.data = self.tmp / "data"
        self.repo.mkdir()
        git(self.repo, "init", "-q", "-b", "main")
        git(self.repo, "config", "user.name", "t")
        git(self.repo, "config", "user.email", "t@localhost")
        git(self.repo, "config", "core.autocrlf", "false")
        (self.repo / "mod").mkdir()
        (self.repo / "mod" / "calc.py").write_text("def add(a, b):\n    raise NotImplementedError\n")
        (self.repo / "checks").mkdir()
        (self.repo / "checks" / "check_calc.py").write_text(CHECK)
        (self.repo / "checks" / "contract_calc.py").write_text(CONTRACT)
        (self.repo / "README.md").write_text("temp repo\n")
        (self.repo / ".gitignore").write_text("__pycache__/\n*.log\n")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", "init")
        self.base = git(self.repo, "rev-parse", "HEAD").strip()

    def cleanup(self):
        try:
            git(self.repo, "worktree", "prune")
        except RuntimeError:
            pass
        shutil.rmtree(self.tmp, ignore_errors=True)

    def factory(self, **kw) -> FactoryConfig:
        f = FactoryConfig(repo=str(self.repo), worktree_root=str(self.wts), busy_url="http://127.0.0.1:9/x",
                          baton_note=str(self.tmp / "no-baton.json"))
        for k, v in kw.items():
            setattr(f, k, v)
        return f


def spec(**over):
    d = {"id": "calc-add", "title": "add()", "goal": "make add work",
         "allow": ["mod/calc.py"], "locked": ["README.md"],
         "contract": {"signatures": ["def add(a, b)"], "files": ["checks/contract_calc.py"]},
         "tests": [["{python}", "checks/check_calc.py"]],
         "contract_tests": [["{python}", "checks/contract_calc.py"]],
         "max_attempts": 3, "timeout_s": 60, "size": {"max_files": 1, "max_lines": 10}}
    d.update(over)
    return from_dict(d)


class FakeCoder:
    """Each attempt writes the next dict of {path: text} (any path: the fence must catch it)."""
    name = "fake"

    def __init__(self, plans, on_run=None):
        self.plans = list(plans)
        self.contexts = []
        self.on_run = on_run

    def run(self, ctx):
        self.contexts.append(ctx)
        if self.on_run:
            self.on_run(ctx)
        plan = self.plans.pop(0) if self.plans else {}
        for p, text in plan.items():
            dest = ctx.worktree / p
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(text)
        return CoderResult(True, "fake wrote files", prompt_chars=123, seconds=0.01, written=list(plan))


def idle(url):
    return {"active": False, "busy": False}


def cpu_cfg(**kw) -> CoderConfig:
    c = CoderConfig()
    for k, v in kw.items():
        setattr(c, k, v)
    return c
