"""The referee's proof shim: runs ONE test command in this process and writes a signed result.

    python <factory>/puzzle/refrun.py path/to/test.py [args...]
    python <factory>/puzzle/refrun.py -c "code" [args...]
    python <factory>/puzzle/refrun.py -m unittest [args...]

The referee (puzzle/referee.py) runs `{python} ...` test commands through this file instead of
running them directly, with PUZZLE_REFEREE_NONCE and PUZZLE_REFEREE_PROOF in the environment.
Both are removed from os.environ before any test code runs. Only after the test result is final
does this shim write {nonce, ok, testsRun, failures, errors, kind, detail} to the proof file
(a temp folder outside the worktree).

Why: an exit code alone can be faked by the code under test. A module that calls sys.exit(0) or
os._exit(0) at import time makes a plain `python test.py` exit 0 before any assertion runs. Here:
  * os._exit(...) anywhere -> no proof file -> the referee fails the command
  * SystemExit raised from anywhere but the test file itself -> failed
  * unittest: unittest.main() is caught (it never exits), and 0 tests run = failed
  * a plain script (no TestCase) passes only when it runs to the end without an exception

Standard library only. This file lives under puzzle/, which no job may edit, and the referee runs
the factory's own copy, not the one in the job's worktree.
"""
from __future__ import annotations

import builtins
import json
import os
import runpy
import sys
import traceback
import types
import unittest

_um = sys.modules["unittest.main"]  # the submodule (the package attribute `unittest.main` is the class)
_NONCE = os.environ.pop("PUZZLE_REFEREE_NONCE", "")
_PROOF = os.environ.pop("PUZZLE_REFEREE_PROOF", "")
_REAL_EXIT = os._exit
_HERE = os.path.dirname(os.path.abspath(__file__))
_RESULTS: list = []
_TestProgram = _um.TestProgram


class _NoExitProgram(_TestProgram):
    """unittest.main(...) that records its result instead of calling sys.exit."""

    def __init__(self, *a, **kw):
        kw["exit"] = False
        super().__init__(*a, **kw)
        _RESULTS.append(self.result)


def _origin(tb) -> str:
    """The file of the deepest frame in a traceback (where SystemExit was raised)."""
    last = None
    while tb is not None:
        last, tb = tb, tb.tb_next
    if last is None:
        return ""
    name = last.tb_frame.f_code.co_filename
    return name if name.startswith("<") else os.path.abspath(name)


def _run_module_tests(ns: dict) -> None:
    mod = types.ModuleType("__puzzle_test__")
    mod.__dict__.update(ns)
    suite = unittest.defaultTestLoader.loadTestsFromModule(mod)
    if suite.countTestCases():
        _RESULTS.append(unittest.TextTestRunner(stream=sys.stderr, verbosity=2).run(suite))


def _write(ok: bool, kind: str, detail: str = "") -> None:
    ran = sum(r.testsRun for r in _RESULTS)
    fails = sum(len(r.failures) + len(r.unexpectedSuccesses) for r in _RESULTS)
    errs = sum(len(r.errors) for r in _RESULTS)
    proof = {"nonce": _NONCE, "ok": bool(ok), "kind": kind, "testsRun": ran, "failures": fails,
             "errors": errs, "detail": detail[:2000]}
    if _PROOF:
        with open(_PROOF, "w", encoding="utf-8") as f:
            json.dump(proof, f)


def main(argv: list[str]) -> int:
    if sys.path and os.path.abspath(sys.path[0] or ".") == _HERE:
        sys.path.pop(0)  # never let the factory's own modules shadow the test's imports
    unittest.main = _NoExitProgram
    _um.main = _NoExitProgram
    _um.TestProgram = _NoExitProgram
    if not argv:
        _write(False, "usage", "no test command")
        return 2
    ns: dict = {}
    target = ""
    try:
        if argv[0] == "-c" and len(argv) >= 2:
            kind, target = "script", "<string>"
            sys.argv = ["-c", *argv[2:]]
            sys.path.insert(0, "")
            mod = types.ModuleType("__main__")
            mod.__dict__["__builtins__"] = builtins
            ns = mod.__dict__
            saved = sys.modules.get("__main__")
            sys.modules["__main__"] = mod  # so unittest.main() inside -c finds these tests
            try:
                exec(compile(argv[1], "<string>", "exec"), ns)  # noqa: S102 - the spec's own locked test code
            finally:
                sys.modules["__main__"] = saved
        elif argv[0] == "-m" and len(argv) >= 2 and argv[1] == "unittest":
            kind = "unittest"
            sys.argv = ["python -m unittest", *argv[2:]]
            sys.path.insert(0, os.getcwd())
            _NoExitProgram(module=None)
        elif not argv[0].startswith("-"):
            kind = "script"
            target = os.path.abspath(argv[0])
            sys.argv = [argv[0], *argv[1:]]
            sys.path.insert(0, os.path.dirname(target))
            ns = runpy.run_path(target, run_name="__main__")
        else:
            _write(False, "usage", f"unsupported test command: {argv[:2]}")
            return 2
    except SystemExit as e:
        where = _origin(e.__traceback__)
        code = e.code
        if target and where == target:  # the test file itself chose to exit
            if code not in (0, None):
                _finish_fail(f"the test exited with {code!r}")
                return code if isinstance(code, int) and 0 < code < 256 else 1
        else:
            _finish_fail(f"SystemExit({code!r}) raised from {where} before the test result was final "
                         "(the code under test must not exit the process)")
            return 1
    except BaseException:  # noqa: BLE001 - a failed plain-script assert or an import error
        traceback.print_exc()
        _finish_fail("the test raised an exception (see the output above)")
        return 1
    if not _RESULTS and ns:
        _run_module_tests(ns)
    if _RESULTS:
        ran = sum(r.testsRun for r in _RESULTS)
        good = all(r.wasSuccessful() for r in _RESULTS)
        if ran == 0:
            _write(False, "unittest", "no tests ran")
            print("referee: no tests ran", file=sys.stderr)
            return 1
        _write(good, "unittest", "" if good else "unittest reported failures / errors")
        return 0 if good else 1
    _write(True, "script", "ran to the end without an exception")
    return 0


def _finish_fail(detail: str) -> None:
    print(f"referee: {detail}", file=sys.stderr)
    _write(False, "failed", detail)


if __name__ == "__main__":
    try:
        rc = main(sys.argv[1:])
    except BaseException:  # noqa: BLE001
        traceback.print_exc()
        rc = 1
    for s in (sys.stdout, sys.stderr):
        try:
            s.flush()
        except (OSError, ValueError, AttributeError):
            pass
    _REAL_EXIT(rc)  # skip atexit hooks the code under test may have registered
