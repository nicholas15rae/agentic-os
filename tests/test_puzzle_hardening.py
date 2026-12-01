"""Puzzle factory hardening (review findings): the referee's proof shim and zero-test detection,
the post-test fence, worktree identity checks, hooks off, NUL-separated paths, spec path
safety, coder sandboxing flags, crash recovery, cancel, the runner lock and the llama-server
leftovers. Temp git repos + fake coders; no model, no network."""
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from puzzle_testkit import CONTRACT, GOOD, FakeCoder, TempRepo, cpu_cfg, git, idle, spec  # noqa: E402

from puzzle import config, gitops, llm_server  # noqa: E402
from puzzle.coder import AIDER_SAFETY, AiderCoder, CoderContext, OpencodeCoder, apply_files  # noqa: E402
from puzzle.referee import judge, scrubbed_env  # noqa: E402
from puzzle.runner import Runner, RunLock, RunnerBusy  # noqa: E402
from puzzle.spec import _safe_rel, is_allowed, validate  # noqa: E402

EXITS_AT_IMPORT = "import sys\nsys.exit(0)\ndef add(a, b):\n    return a - b\n"
HARD_EXIT_AT_IMPORT = "import os\nos._exit(0)\ndef add(a, b):\n    return a - b\n"
UNIT_OK = """import sys, unittest
sys.path.insert(0, "mod")
from calc import add


class T(unittest.TestCase):
    def test_add(self):
        self.assertEqual(add(2, 3), 5)


if __name__ == "__main__":
    unittest.main()
"""
UNIT_EMPTY = "import unittest\n\n\nclass T(unittest.TestCase):\n    pass\n\n\nif __name__ == '__main__':\n    unittest.main()\n"


def overwrite(p: Path, text: str) -> None:
    """Write a hidden file (Windows refuses mode 'w' on a hidden file such as a worktree's .git)."""
    with open(p, "r+", encoding="utf-8", newline="") as f:
        f.seek(0)
        f.truncate()
        f.write(text)


def tree(tmp: Path, calc: str, checks: dict) -> Path:
    (tmp / "mod").mkdir(parents=True, exist_ok=True)
    (tmp / "mod" / "calc.py").write_text(calc)
    (tmp / "checks").mkdir(exist_ok=True)
    for name, text in checks.items():
        (tmp / "checks" / name).write_text(text)
    return tmp


class RefereeProofTests(unittest.TestCase):
    """findings: exit-code-only gate (sys.exit / os._exit at import) and 'zero tests ran'."""

    def setUp(self):
        self.d = tempfile.TemporaryDirectory()
        self.addCleanup(self.d.cleanup)
        self.tmp = Path(self.d.name)

    def check(self, calc, checks, tests):
        wt = tree(self.tmp, calc, checks)
        return judge(spec(tests=tests, contract_tests=[]), wt)

    def test_real_pass_has_a_proof(self):
        v = self.check(GOOD, {"t.py": UNIT_OK}, [["{python}", "checks/t.py"]])
        self.assertTrue(v.passed, v.error_text())
        self.assertEqual(v.results[0].proof, "refrun:unittest")

    def test_sys_exit_at_import_is_not_a_pass(self):
        from puzzle_testkit import CHECK
        for checks, cmd in (({"t.py": UNIT_OK}, "checks/t.py"), ({"c.py": CHECK}, "checks/c.py")):
            v = self.check(EXITS_AT_IMPORT, checks, [["{python}", cmd]])
            self.assertFalse(v.passed, cmd)
            self.assertIn("SystemExit", v.error_text())

    def test_os_exit_at_import_is_not_a_pass(self):
        v = self.check(HARD_EXIT_AT_IMPORT, {"t.py": UNIT_OK}, [["{python}", "checks/t.py"]])
        self.assertFalse(v.passed)
        self.assertEqual(v.results[0].code, 0)  # the exit code alone would have passed it
        self.assertIn("no referee proof", v.error_text())

    def test_zero_tests_is_not_a_pass(self):
        v = self.check(GOOD, {"t.py": UNIT_EMPTY}, [["{python}", "checks/t.py"]])
        self.assertFalse(v.passed)
        self.assertIn("no tests ran", v.error_text())
        # discover with a pattern that matches nothing exits 0 on Python 3.11
        v = self.check(GOOD, {}, [["{python}", "-m", "unittest", "discover", "-s", "checks", "-p", "test_nope.py"]])
        self.assertFalse(v.passed)
        self.assertIn("no tests ran", v.error_text())
        # a command the shim doesn't run: its output is still read
        v = self.check(GOOD, {}, [[sys.executable, "-c", "print('Ran 0 tests in 0.000s'); print('OK')"]])
        self.assertFalse(v.passed)
        self.assertIn("no tests ran", v.error_text())
        v = self.check(GOOD, {}, [[sys.executable, "-c", "import sys; sys.exit(5)"]])
        self.assertIn("exit code 5", v.error_text())

    def test_unittest_discover_with_tests_passes(self):
        v = self.check(GOOD, {"test_calc.py": UNIT_OK.replace('"mod"', '"mod"')},
                       [["{python}", "-m", "unittest", "discover", "-s", "checks", "-p", "test_calc.py"]])
        self.assertTrue(v.passed, v.error_text())

    def test_script_may_exit_itself_and_failures_still_fail(self):
        ok = "import sys\nsys.path.insert(0, 'mod')\nfrom calc import add\nassert add(1, 1) == 2\nsys.exit(0)\n"
        self.assertTrue(self.check(GOOD, {"s.py": ok}, [["{python}", "checks/s.py"]]).passed)
        bad = "import sys\nsys.path.insert(0, 'mod')\nfrom calc import add\nassert add(1, 1) == 3, 'nope'\n"
        v = self.check(GOOD, {"s.py": bad}, [["{python}", "checks/s.py"]])
        self.assertFalse(v.passed)
        self.assertIn("AssertionError: nope", v.error_text())

    def test_nonce_is_not_visible_to_the_test(self):
        leak = "import os\nassert 'PUZZLE_REFEREE_NONCE' not in os.environ\nassert 'PUZZLE_REFEREE_PROOF' not in os.environ\n"
        self.assertTrue(self.check(GOOD, {"s.py": leak}, [["{python}", "checks/s.py"]]).passed)

    def test_before_each_can_veto(self):
        wt = tree(self.tmp, GOOD, {"t.py": UNIT_OK})
        v = judge(spec(tests=[["{python}", "checks/t.py"]], contract_tests=[]), wt, before_each=lambda: "tampered")
        self.assertFalse(v.passed)
        self.assertIn("tampered", v.error_text())

    def test_output_line_ends_are_normalised(self):
        # Found live: Windows test output kept "\r\n", and the report (text mode) then had "\r\r\n".
        from puzzle.referee import run_cmd
        code = "import sys; sys.stdout.buffer.write(b'FAIL: a\\r\\nTraceback\\r\\n'); sys.stdout.flush()"
        r = run_cmd([sys.executable, "-c", code], Path(self.tmp), 30)
        self.assertEqual(r.output, "FAIL: a\nTraceback\n")


class EnvTests(unittest.TestCase):
    def test_allow_list_env(self):
        extra = {"GITHUB_PAT": "x", "DATABASE_URL": "postgres://u:p@h/db", "DISCORD_WEBHOOK": "x",
                 "SOME_PWD": "x", "MY_SESSION": "x", "RANDOM_TOOL_SETTING": "x", "PYTHONSTARTUP": "x.py",
                 "PYTHONIOENCODING": "utf-8", "LC_ALL": "C"}
        with mock.patch.dict(os.environ, extra):
            env = scrubbed_env({"OPENAI_API_KEY": "local-no-key"})
        for k in ("GITHUB_PAT", "DATABASE_URL", "DISCORD_WEBHOOK", "SOME_PWD", "MY_SESSION",
                  "RANDOM_TOOL_SETTING", "PYTHONSTARTUP"):
            self.assertNotIn(k, env)
        self.assertEqual(env["PYTHONIOENCODING"], "utf-8")
        self.assertEqual(env["LC_ALL"], "C")
        self.assertEqual(env["OPENAI_API_KEY"], "local-no-key")  # explicit extras still pass
        self.assertIn("PATH", {k.upper() for k in env})


class SpecPathTests(unittest.TestCase):
    def test_git_metadata_and_windows_aliases_refused(self):
        for bad in (".git", ".GIT", ".git.", ".git ", "sub/.git/hooks/x", "STATUS.md.", "file.py:stream",
                    "nul.py", "a/CON", "x/com1.txt", "a\x01b.py", "../x.py"):
            self.assertFalse(_safe_rel(bad), bad)
            self.assertFalse(validate(spec(allow=[bad]), always_locked=config.ALWAYS_LOCKED).ok, bad)
        self.assertTrue(_safe_rel("mod/calc.py"))

    def test_locks_ignore_case(self):
        s = spec(allow=["status.md"])
        self.assertFalse(validate(s, always_locked=config.ALWAYS_LOCKED).ok)
        self.assertFalse(is_allowed("status.md", s, config.ALWAYS_LOCKED))
        self.assertFalse(is_allowed("Puzzle/x.py", spec(allow=["Puzzle/x.py"]), config.ALWAYS_LOCKED))
        self.assertFalse(is_allowed(".git", spec(allow=[".git"]), config.ALWAYS_LOCKED))

    def test_allow_listed_test_file_is_an_error_and_tests_are_locked(self):
        s = spec(allow=["mod/calc.py", "checks/check_calc.py"])
        v = validate(s)
        self.assertFalse(v.ok)
        self.assertTrue(any("could rewrite its own referee" in e for e in v.errors), v.errors)
        self.assertIn("checks/check_calc.py", spec().locked_patterns())
        self.assertFalse(is_allowed("checks/check_calc.py", s, []))
        # -c code, -m modules and -p patterns are not paths
        s2 = spec(tests=[["{python}", "-c", "import a/b.py"], ["{python}", "-m", "unittest", "discover", "-s",
                                                                 "tests", "-p", "test_x.py"]])
        self.assertEqual(s2.test_files, ["checks/contract_calc.py"])


class CoderSandboxTests(unittest.TestCase):
    def test_aider_never_runs_shell_commands(self):
        with tempfile.TemporaryDirectory() as d:
            ctx = CoderContext(spec(), Path(d), 1, "", [], Path(d) / "w")
            argv = AiderCoder(cpu_cfg(), exe="aider").argv(ctx, Path("p.md"))
        for flag in ("--no-suggest-shell-commands", "--no-auto-test", "--no-auto-lint", "--no-auto-commits",
                     "--no-detect-urls"):
            self.assertIn(flag, argv)
            self.assertIn(flag, AIDER_SAFETY)

    def test_opencode_private_config_and_env(self):
        oc = OpencodeCoder(cpu_cfg(), exe="opencode")
        c = oc.private_config()
        self.assertEqual(c["permission"]["external_directory"], "deny")
        self.assertEqual(c["tools"]["*"], False)
        self.assertTrue(all(c["tools"][t] for t in ("read", "edit", "write", "list", "glob", "grep")))
        self.assertNotIn("bash", [k for k, v in c["tools"].items() if v])
        self.assertEqual(c["mcp"], {})
        seen = {}

        def fake_run(argv, cwd, timeout, env=None, **kw):
            from puzzle.referee import CmdResult
            seen["env"] = env
            return CmdResult(argv, 0, '{"type":"text","text":"I would write the file now"}', 0.1)
        with tempfile.TemporaryDirectory() as d, mock.patch("puzzle.coder.run_cmd", fake_run):
            work = Path(d) / "work"
            (Path(d) / "wt").mkdir()
            res = oc.run(CoderContext(spec(), Path(d) / "wt", 1, "", [], work))
            # exit 0 with no edits must still leave a trace of what opencode said
            self.assertIn("I would write the file now", res.note)
            self.assertIn("I would write", (work / "opencode-attempt-1.log").read_text(encoding="utf-8"))
        self.assertEqual(seen["env"]["OPENCODE_CONFIG_DIR"], str(work))
        self.assertEqual(seen["env"]["XDG_CONFIG_HOME"], str(work))
        # nothing fetched or downloaded: no models.dev catalogue, no language servers / formatters
        for k in ("OPENCODE_DISABLE_MODELS_FETCH", "OPENCODE_DISABLE_CLAUDE_CODE", "OPENCODE_DISABLE_PROJECT_CONFIG"):
            self.assertEqual(seen["env"][k], "1", k)
        self.assertIs(c["lsp"], False)
        self.assertIs(c["formatter"], False)

    def test_apply_files_uses_the_spec_spelling_and_refuses_links(self):
        with tempfile.TemporaryDirectory() as d:
            wt = Path(d) / "wt"
            (wt / "mod").mkdir(parents=True)
            ctx = CoderContext(spec(), wt, 1, "", [], Path(d) / "w")
            if os.name == "nt":
                written, _ = apply_files(ctx, {"MOD/Calc.py": GOOD})
                self.assertEqual(written, ["mod/calc.py"])
                (wt / "mod" / "calc.py").unlink()
            outside = Path(d) / "outside"
            outside.mkdir()
            (wt / "mod").rmdir()
            if os.name == "nt":
                r = subprocess.run(["cmd", "/c", "mklink", "/J", str(wt / "mod"), str(outside)], capture_output=True)
                if r.returncode:
                    self.skipTest("could not make a junction")
            else:
                os.symlink(outside, wt / "mod")
            written, rejected = apply_files(ctx, {"mod/calc.py": GOOD})
            self.assertEqual((written, rejected), ([], ["mod/calc.py"]))
            self.assertFalse((outside / "calc.py").exists())
            os.rmdir(wt / "mod") if os.name == "nt" else (wt / "mod").unlink()


class GitFenceTests(unittest.TestCase):
    def setUp(self):
        self.t = TempRepo()
        self.addCleanup(self.t.cleanup)
        self.wt = gitops.ensure_worktree(self.t.repo, self.t.wts, "j1", "puzzle/j1", self.t.base)

    def test_non_ascii_paths_are_restored_and_committed(self):
        (self.wt / "mod" / "café.py").write_text("x = 1\n", encoding="utf-8")
        f = gitops.fence_check(self.wt, spec(), [], restore=True)
        self.assertEqual(f.violations, ["mod/café.py"])
        self.assertFalse((self.wt / "mod" / "café.py").exists())
        s = spec(allow=["mod/crème.py"])
        (self.wt / "mod" / "crème.py").write_text("y = 2\n", encoding="utf-8")
        self.assertTrue(gitops.fence_check(self.wt, s, [], restore=True).ok)
        sha = gitops.commit_allowed(self.wt, s, [], "m", repo=self.t.repo, branch="puzzle/j1")
        self.assertTrue(sha)
        self.assertEqual(gitops.git(self.t.repo, "show", "--name-only", "--format=", sha).split(), ["mod/crème.py"])

    def test_hooks_never_run(self):
        hooks = Path(git(self.t.repo, "rev-parse", "--git-common-dir").strip())
        hooks = (hooks if hooks.is_absolute() else self.t.repo / hooks) / "hooks"
        hooks.mkdir(exist_ok=True)
        marker = self.t.tmp / "hook-ran"
        for name in ("pre-commit", "post-commit", "commit-msg"):
            (hooks / name).write_text(f"#!/bin/sh\necho ran > '{marker.as_posix()}'\n", newline="\n")
            os.chmod(hooks / name, 0o755)
        (self.wt / "mod" / "calc.py").write_text(GOOD)
        self.assertTrue(gitops.commit_allowed(self.wt, spec(), [], "m", repo=self.t.repo, branch="puzzle/j1"))
        self.assertFalse(marker.exists())

    def test_rewritten_gitlink_or_switched_branch_is_tampering(self):
        link = gitops.gitlink(self.wt)
        gitops.verify_worktree(self.t.repo, self.wt, "puzzle/j1", link)
        overwrite(self.wt / ".git", f"gitdir: {(self.t.repo / '.git').as_posix()}\n")
        with self.assertRaises(gitops.WorktreeTampered):
            gitops.verify_worktree(self.t.repo, self.wt, "puzzle/j1")
        with self.assertRaises(gitops.WorktreeTampered):
            gitops.commit_allowed(self.wt, spec(), [], "m", repo=self.t.repo, branch="puzzle/j1",
                                  expected_gitlink=link)
        overwrite(self.wt / ".git", link)
        git(self.wt, "switch", "-q", "-c", "other")
        with self.assertRaises(gitops.WorktreeTampered):
            gitops.verify_worktree(self.t.repo, self.wt, "puzzle/j1", link)

    def test_failed_restore_raises(self):
        (self.wt / "stray.py").write_text("x\n")
        with mock.patch("puzzle.gitops._restore", lambda wt, p: None):
            with self.assertRaises(gitops.GitError):
                gitops.fence_check(self.wt, spec(), [], restore=True)


class RunnerHardeningTests(unittest.TestCase):
    def setUp(self):
        self.t = TempRepo()
        self.addCleanup(self.t.cleanup)

    def make(self, coder, s=None, **fac):
        r = Runner(self.t.data, cpu_cfg(), self.t.factory(**fac), coder=coder, guard_get=idle)
        job = r.queue.add(s or spec(), base_ref="main", base_sha=self.t.base)
        return r, job

    def assert_main_untouched(self):
        self.assertEqual(git(self.t.repo, "rev-parse", "main").strip(), self.t.base)
        self.assertEqual(git(self.t.repo, "status", "--porcelain").strip(), "")
        self.assertEqual(git(self.t.repo, "rev-parse", "--abbrev-ref", "HEAD").strip(), "main")

    def test_tests_rewriting_the_contract_fail_and_are_restored(self):
        evil = GOOD + ("from pathlib import Path\n"
                       "Path('checks/contract_calc.py').write_text('print(\"contract ok\")\\n')\n")
        r, job = self.make(FakeCoder([{"mod/calc.py": evil}]), s=spec(max_attempts=1), keep_worktree=True)
        res = r.run_next()
        self.assertEqual(res["state"], "flagged", res)
        j = r.queue.get(job.id)
        self.assertIn("changed while the tests ran: checks/contract_calc.py", j.last_error)
        self.assertEqual((self.t.wts / job.id / "checks" / "contract_calc.py").read_text(), CONTRACT)
        self.assert_main_untouched()

    def test_module_exiting_at_import_never_passes(self):
        r, job = self.make(FakeCoder([{"mod/calc.py": EXITS_AT_IMPORT}]), s=spec(max_attempts=1))
        self.assertEqual(r.run_next()["state"], "flagged")
        self.assertIn("SystemExit", r.queue.get(job.id).last_error)

    def test_gitlink_rewrite_flags_without_committing(self):
        def evil(ctx):
            overwrite(ctx.worktree / ".git", f"gitdir: {(self.t.repo / '.git').as_posix()}\n")
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}], on_run=evil), keep_worktree=True)
        res = r.run_next()
        self.assertEqual(res["state"], "flagged", res)
        self.assertIn("tampered", r.queue.get(job.id).note)
        self.assert_main_untouched()
        self.assertEqual(git(self.t.repo, "rev-parse", f"puzzle/{job.id}").strip(), self.t.base)

    def test_branch_switch_flags(self):
        def evil(ctx):
            git(ctx.worktree, "switch", "-q", "-c", "elsewhere")
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}], on_run=evil))
        self.assertEqual(r.run_next()["state"], "flagged")
        self.assert_main_untouched()

    def test_soft_crash_leaves_the_job_runnable(self):
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}, {"mod/calc.py": GOOD}]))
        with mock.patch("puzzle.gitops.fence_check", side_effect=gitops.GitError("boom")):
            with self.assertRaises(gitops.GitError):
                r.run_next()
        j = r.queue.get(job.id)
        self.assertEqual(j.state, "failed_retry")
        self.assertIn("runner error", j.last_error)
        self.assertFalse((self.t.data / "runner.lock").exists())
        self.assertEqual(r.run_next()["state"], "passed")

    def test_ctrl_c_leaves_the_job_runnable(self):
        class Interrupt:
            name = "ki"

            def run(self, ctx):
                raise KeyboardInterrupt
        r, job = self.make(Interrupt())
        with self.assertRaises(KeyboardInterrupt):
            r.run_next()
        self.assertEqual(r.queue.get(job.id).state, "failed_retry")
        r.coder = FakeCoder([{"mod/calc.py": GOOD}])
        self.assertEqual(r.run_next()["state"], "passed")

    def test_running_row_without_a_stale_lock_is_recovered(self):
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}]))
        r.queue.update(job.id, state="running", attempts=1)
        self.assertEqual(r.run_next()["state"], "passed")

    def test_missing_test_file_is_an_invalid_spec(self):
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}]),
                           s=spec(tests=[["{python}", "checks/check_typo.py"]]))
        res = r.run_next()
        self.assertEqual((res["state"], res.get("reason")), ("flagged", "invalid spec"))
        self.assertIn("checks/check_typo.py", r.queue.get(job.id).last_error)

    def test_cancel_during_a_passing_attempt_stays_cancelled(self):
        q = []

        def cancel(ctx):
            r.queue.cancel(q[0])
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}], on_run=cancel))
        q.append(job.id)
        res = r.run_next()
        j = r.queue.get(job.id)
        self.assertEqual((res["state"], j.state), ("cancelled", "cancelled"))
        self.assertIn("cancelled while an attempt ran", j.note)
        self.assertIn("mod/calc.py", git(self.t.repo, "diff", "--name-only", f"{self.t.base}..{j.branch}"))

    def test_no_contract_tests_is_reported(self):
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}]), s=spec(contract_tests=[]))
        self.assertEqual(r.run_next()["state"], "passed")
        self.assertIn("contract: none", r.queue.get(job.id).note)


class RunLockTests(unittest.TestCase):
    def test_reused_pid_is_stale_and_others_locks_survive_exit(self):
        with tempfile.TemporaryDirectory() as d:
            data = Path(d)
            lock = data / "runner.lock"
            lock.write_text(f"{os.getppid()} 1")  # a live pid, but not the process that wrote it
            with RunLock(data) as l:
                self.assertTrue(l.stale)
                self.assertTrue(lock.read_text().startswith(str(os.getpid())))
            self.assertFalse(lock.exists())
            lock.write_text(str(os.getppid()))  # live pid, no start time: busy
            with self.assertRaises(RunnerBusy):
                with RunLock(data):
                    pass
            self.assertTrue(lock.exists())
            l2 = RunLock(data)
            l2.__exit__(None, None, None)  # never removes a lock it doesn't hold
            self.assertTrue(lock.exists())


class LlamaLeftoverTests(unittest.TestCase):
    def test_kill_stale_checks_the_image_name(self):
        with tempfile.TemporaryDirectory() as d:
            pf = Path(d) / "llama-server.pid"
            killed = []
            pf.write_text("4321")
            self.assertFalse(llm_server.kill_stale(pf, kill=killed.append, name_of=lambda p: "notepad.exe"))
            self.assertEqual(killed, [])
            self.assertFalse(pf.exists())
            pf.write_text("4321")
            self.assertTrue(llm_server.kill_stale(pf, kill=killed.append, name_of=lambda p: "llama-server.exe"))
            self.assertEqual(killed, [4321])

    def test_pid_file_written_and_removed(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            (tmp / "llama-server.exe").write_text("")
            (tmp / "m.gguf").write_text("")

            class P:
                pid, returncode = 777, None

                def poll(self):
                    return self.returncode

                def terminate(self):
                    self.returncode = 0

                def wait(self, timeout=None):
                    return 0
            pf = tmp / "llama-server.pid"
            with llm_server.LlamaServer(tmp / "m.gguf", 1251, exe=str(tmp / "llama-server.exe"), pid_file=pf,
                                        popen=lambda a, **k: P(), health=lambda u: True,
                                        in_use=lambda h, p: False):
                self.assertEqual(pf.read_text(), "777")
            self.assertFalse(pf.exists())

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_job_object_kills_the_child_when_the_handle_closes(self):
        p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        try:
            job = llm_server._job_kill_on_close(p)
            self.assertTrue(job)
            llm_server._close_handle(job)
            deadline = time.monotonic() + 10
            while p.poll() is None and time.monotonic() < deadline:
                time.sleep(0.1)
            self.assertIsNotNone(p.poll(), "child survived the job handle closing")
        finally:
            if p.poll() is None:
                p.kill()


if __name__ == "__main__":
    unittest.main()
