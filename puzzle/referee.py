"""The referee (test gate) and the shared process runner.

A job is done only when every spec test and then every contract test passes inside the job's
worktree, each within the spec's timeout. Anything else is a failure whose output goes back to
the coder. There is no "looks fine" path: no tests = invalid spec (spec.validate), a timeout or a
crash is a failure, and the coder's own claims are never read.

What "passes" means:
  * `{python} file.py ...`, `{python} -c ...` and `{python} -m unittest ...` run through
    puzzle/refrun.py, which writes a proof file (outside the worktree) carrying a fresh random
    nonce only after the result is final. Exit 0 without a matching, successful proof is a
    failure: that catches code under test calling sys.exit(0) / os._exit(0) at import time, and
    unittest runs where 0 tests ran.
  * any other command: exit 0, and its output must not say that no tests ran
    ("Ran 0 tests", "NO TESTS RAN", pytest's "no tests ran" / exit code 5).
  * `before_each` (from the runner) can veto a command, e.g. when a locked test file's hash
    changed while earlier tests ran.

Every child process here (coder CLIs and tests) gets:
  * a fixed argv (no shell)
  * an allow-listed environment (system paths, temp, locale, Python settings) with secret-looking
    names, credential-bearing URLs and GIT_DIR-style redirects dropped
  * below-normal priority on Windows (nice 10 elsewhere), so Tony and the desktop stay smooth
  * a timeout that kills the whole process tree
"""
from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

from puzzle.spec import Spec, expand

BELOW_NORMAL_PRIORITY_CLASS = 0x00004000
CREATE_NO_WINDOW = 0x08000000
OUTPUT_MAX = 20_000
REFRUN = Path(__file__).resolve().parent / "refrun.py"
SECRET_RE = re.compile(r"(KEY|TOKEN|SECRET|PASSW|PWD|PAT$|_PAT_|CREDENTIAL|COOKIE|AUTH|BEARER|PRIVATE|WEBHOOK|"
                       r"SESSION|_SID$|DSN|_URL$|_URI$)", re.I)
GIT_REDIRECTS = {"GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
                 "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_CEILING_DIRECTORIES"}
# Only these variables reach a child process (plus what each caller adds explicitly).
ENV_ALLOW = {"PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR",
             "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH", "USERNAME", "USER", "LOGNAME", "APPDATA",
             "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432",
             "COMMONPROGRAMFILES", "COMMONPROGRAMFILES(X86)", "COMMONPROGRAMW6432", "ALLUSERSPROFILE",
             "PUBLIC", "NUMBER_OF_PROCESSORS", "OS", "LANG", "LANGUAGE", "TZ", "TERM", "SHELL"}
ENV_ALLOW_PREFIX = ("PROCESSOR_", "LC_", "PYTHON")
ENV_DENY = {"PYTHONSTARTUP", "PYTHONINSPECT"}
NO_TESTS_RE = re.compile(r"(^Ran 0 tests?\b|NO TESTS RAN|\bno tests ran\b)", re.M | re.I)


def _env_ok(k: str, v: str) -> bool:
    ku = k.upper()
    if ku in ENV_DENY or ku in GIT_REDIRECTS or SECRET_RE.search(ku):
        return False
    if not (ku in ENV_ALLOW or ku.startswith(ENV_ALLOW_PREFIX)):
        return False
    return not ("://" in v and "@" in v)  # a URL with credentials in it


def scrubbed_env(extra: Optional[dict] = None) -> dict:
    env = {k: v for k, v in os.environ.items() if _env_ok(k, v)}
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
    error: str = ""            # could not start
    problem: str = ""          # ran, but the referee does not accept the result
    proof: str = ""            # how a pass was confirmed: "refrun:<kind>" / "exit code"

    @property
    def ok(self) -> bool:
        return self.code == 0 and not self.timed_out and not self.error and not self.problem

    def summary(self) -> str:
        what = " ".join(self.argv)
        if self.timed_out:
            return f"TIMEOUT after {self.seconds:.0f}s: {what}"
        if self.error:
            return f"COULD NOT RUN ({self.error}): {what}"
        if self.problem:
            return f"FAILED ({self.problem}), exit {self.code} in {self.seconds:.1f}s: {what}"
        return f"exit {self.code} in {self.seconds:.1f}s: {what}"


def _tail(text: str, limit: int = OUTPUT_MAX) -> str:
    return text if len(text) <= limit else "...(cut)...\n" + text[-limit:]


def _text(raw: bytes) -> str:
    """Child output as text with "\\n" line ends. A Windows child writes "\\r\\n"; kept as is, the
    report (written in text mode) got "\\r\\r\\n", a blank line after every line of a failure."""
    return raw.decode("utf-8", "replace").replace("\r\n", "\n")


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
        return CmdResult(argv, proc.returncode, _tail(_text(out)), time.monotonic() - t0)
    except subprocess.TimeoutExpired:
        kill_tree(proc)
        try:
            out, _ = proc.communicate(timeout=10)
        except (subprocess.TimeoutExpired, ValueError):
            out = b""
        return CmdResult(argv, None, _tail(_text(out or b"")), time.monotonic() - t0,
                         timed_out=True)


@dataclass
class Verdict:
    passed: bool
    results: list[CmdResult] = field(default_factory=list)
    stage: str = ""            # "tests" / "contract" where it failed
    contract_ran: bool = False  # False on a pass = the spec has no contract tests ("contract: none")

    @property
    def timed_out(self) -> bool:
        return any(r.timed_out for r in self.results)

    def error_text(self, limit: int = 6000) -> str:
        bad = [r for r in self.results if not r.ok]
        if not bad:
            return ""
        r = bad[0]
        return _tail(f"[{self.stage}] {r.summary()}\n{r.output}", limit)


def shimmable(cmd: list[str]) -> bool:
    """`{python} file.py ...`, `{python} -c CODE ...` or `{python} -m unittest ...`."""
    if len(cmd) < 2 or cmd[0] != "{python}":
        return False
    a = cmd[1]
    if a == "-c":
        return len(cmd) >= 3
    if a == "-m":
        return len(cmd) >= 3 and cmd[2] == "unittest"
    return not a.startswith("-") and a.lower().endswith(".py")


def run_test(cmd: list[str], worktree: Path, timeout_s: float, env: Optional[dict] = None,
             proof_dir: Optional[Path] = None) -> CmdResult:
    """Run one test command and decide whether it really passed (see the module docstring)."""
    shown = expand(cmd)
    base_env = dict(env if env is not None else scrubbed_env())
    if not shimmable(cmd) or proof_dir is None:
        r = run_cmd(shown, worktree, timeout_s, env=base_env)
        if r.code == 5:
            r.problem = "no tests ran (exit code 5)"
        elif r.code == 0 and NO_TESTS_RE.search(r.output):
            r.problem = "no tests ran"
        r.proof = "exit code"
        return r
    nonce = secrets.token_hex(16)
    proof = proof_dir / f"proof-{secrets.token_hex(6)}.json"
    base_env.update(PUZZLE_REFEREE_NONCE=nonce, PUZZLE_REFEREE_PROOF=str(proof))
    r = run_cmd([sys.executable, str(REFRUN), *cmd[1:]], worktree, timeout_s, env=base_env)
    r.argv = shown
    if r.timed_out or r.error:
        return r
    try:
        p = json.loads(proof.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        p = None
    if not isinstance(p, dict) or p.get("nonce") != nonce:
        r.problem = ("no referee proof: the test process ended before its result was final "
                     "(did the code under test call os._exit / sys.exit?)")
    elif not p.get("ok"):
        r.problem = str(p.get("detail") or "the tests failed")
    elif p.get("kind") == "unittest" and int(p.get("testsRun") or 0) <= 0:
        r.problem = "no tests ran"
    elif r.code != 0:
        r.problem = f"the proof says passed but the process exited {r.code}"
    r.proof = f"refrun:{p.get('kind')}" if isinstance(p, dict) else ""
    return r


def judge(spec: Spec, worktree: Path, env: Optional[dict] = None,
          before_each: Optional[Callable[[], str]] = None) -> Verdict:
    """Spec tests first, then contract tests; stops at the first failure. `before_each` returns
    a non-empty reason to refuse to run the next command (e.g. a locked file changed)."""
    v = Verdict(passed=False)
    if not spec.tests:  # validate() already refuses this; never treat "no tests" as a pass
        v.stage = "tests"
        v.results.append(CmdResult([], None, "", 0.0, error="spec has no tests"))
        return v
    proof_dir = Path(tempfile.mkdtemp(prefix="puzzle-proof-"))
    try:
        for stage, cmds in (("tests", spec.tests), ("contract", spec.contract_tests)):
            for cmd in cmds:
                why = before_each() if before_each else ""
                if why:
                    v.results.append(CmdResult(expand(cmd), None, "", 0.0, problem=why))
                    v.stage = stage
                    return v
                r = run_test(cmd, worktree, spec.timeout_s, env=env, proof_dir=proof_dir)
                v.results.append(r)
                if not r.ok:
                    v.stage = stage
                    return v
    finally:
        shutil.rmtree(proof_dir, ignore_errors=True)
    v.passed = True
    v.contract_ran = bool(spec.contract_tests)
    return v
