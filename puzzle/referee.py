"""The referee (test gate) and the shared process runner.

A job is done only when every spec test and then every contract test exits 0 inside the job's
worktree, each within the spec's timeout. Anything else is a failure whose output goes back to
the coder. There is no "looks fine" path: no tests = invalid spec (spec.validate), a timeout or a
crash is a failure, and the coder's own claims are never read.

Every child process here (coder CLIs and tests) gets:
  * a fixed argv (no shell)
  * a scrubbed environment: secret-looking variables and GIT_DIR-style redirects removed
  * below-normal priority on Windows (nice 10 elsewhere), so Tony and the desktop stay smooth
  * a timeout that kills the whole process tree
"""
from __future__ import annotations

import os
import re
import signal
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

from puzzle.spec import Spec, expand

BELOW_NORMAL_PRIORITY_CLASS = 0x00004000
CREATE_NO_WINDOW = 0x08000000
OUTPUT_MAX = 20_000
SECRET_RE = re.compile(r"(KEY|TOKEN|SECRET|PASSW|CREDENTIAL|COOKIE|AUTH|BEARER|PRIVATE)", re.I)
GIT_REDIRECTS = {"GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
                 "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_CEILING_DIRECTORIES"}


def scrubbed_env(extra: Optional[dict] = None) -> dict:
    env = {k: v for k, v in os.environ.items() if not SECRET_RE.search(k) and k.upper() not in GIT_REDIRECTS}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env.update(extra or {})
    return env


def _popen_kwargs(low_priority: bool) -> dict:
    if os.name == "nt":
        flags = CREATE_NO_WINDOW | (BELOW_NORMAL_PRIORITY_CLASS if low_priority else 0)
        return {"creationflags": flags}
    kw: dict = {"start_new_session": True}
    if low_priority:
        kw["preexec_fn"] = lambda: os.nice(10)
    return kw


def kill_tree(proc: subprocess.Popen) -> None:
    if proc.poll() is not None:
        return
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True, timeout=20,
                           creationflags=CREATE_NO_WINDOW)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except (OSError, subprocess.SubprocessError):
        pass
    try:
        proc.kill()
    except OSError:
        pass


@dataclass
class CmdResult:
    argv: list[str]
    code: Optional[int]
    output: str
    seconds: float
    timed_out: bool = False
    error: str = ""

    @property
    def ok(self) -> bool:
        return self.code == 0 and not self.timed_out and not self.error

    def summary(self) -> str:
        what = " ".join(self.argv)
        if self.timed_out:
            return f"TIMEOUT after {self.seconds:.0f}s: {what}"
        if self.error:
            return f"COULD NOT RUN ({self.error}): {what}"
        return f"exit {self.code} in {self.seconds:.1f}s: {what}"


def _tail(text: str, limit: int = OUTPUT_MAX) -> str:
    return text if len(text) <= limit else "...(cut)...\n" + text[-limit:]


def run_cmd(argv: list[str], cwd: Path, timeout_s: float, *, env: Optional[dict] = None,
            low_priority: bool = True, stdin_text: Optional[str] = None) -> CmdResult:
    t0 = time.monotonic()
    try:
        proc = subprocess.Popen(argv, cwd=str(cwd), env=env if env is not None else scrubbed_env(),
                                stdin=subprocess.PIPE if stdin_text is not None else subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                **_popen_kwargs(low_priority))
    except (OSError, ValueError) as e:
        return CmdResult(argv, None, "", time.monotonic() - t0, error=str(e))
    try:
        out, _ = proc.communicate(input=stdin_text.encode("utf-8") if stdin_text is not None else None,
                                  timeout=timeout_s)
        return CmdResult(argv, proc.returncode, _tail(out.decode("utf-8", "replace")), time.monotonic() - t0)
    except subprocess.TimeoutExpired:
        kill_tree(proc)
        try:
            out, _ = proc.communicate(timeout=10)
        except (subprocess.TimeoutExpired, ValueError):
            out = b""
        return CmdResult(argv, None, _tail((out or b"").decode("utf-8", "replace")), time.monotonic() - t0,
                         timed_out=True)


@dataclass
class Verdict:
    passed: bool
    results: list[CmdResult] = field(default_factory=list)
    stage: str = ""            # "tests" / "contract" where it failed

    @property
    def timed_out(self) -> bool:
        return any(r.timed_out for r in self.results)

    def error_text(self, limit: int = 6000) -> str:
        bad = [r for r in self.results if not r.ok]
        if not bad:
            return ""
        r = bad[0]
        return _tail(f"[{self.stage}] {r.summary()}\n{r.output}", limit)


def judge(spec: Spec, worktree: Path, env: Optional[dict] = None) -> Verdict:
    """Spec tests first, then contract tests; stops at the first failure."""
    v = Verdict(passed=False)
    if not spec.tests:  # validate() already refuses this; never treat "no tests" as a pass
        v.stage = "tests"
        v.results.append(CmdResult([], None, "", 0.0, error="spec has no tests"))
        return v
    for stage, cmds in (("tests", spec.tests), ("contract", spec.contract_tests)):
        for cmd in cmds:
            r = run_cmd(expand(cmd), worktree, spec.timeout_s, env=env)
            v.results.append(r)
            if not r.ok:
                v.stage = stage
                return v
    v.passed = True
    return v
