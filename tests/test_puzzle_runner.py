"""Puzzle factory runner: worktree fence, referee, retries, flagging, guard, cancel, report, logs.
Temp git repo + fake coder; no model, no network."""
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from puzzle_testkit import BAD, GOOD, FakeCoder, TempRepo, cpu_cfg, git, idle, spec  # noqa: E402

from puzzle import joblog, report  # noqa: E402
from puzzle.coder import CoderUnavailable  # noqa: E402
from puzzle.jobqueue import JobQueue  # noqa: E402
from puzzle.runner import Runner, RunLock, RunnerBusy  # noqa: E402


class RunnerTests(unittest.TestCase):
    def setUp(self):
        self.t = TempRepo()
        self.addCleanup(self.t.cleanup)

    def make(self, coder, s=None, guard_get=idle, cfg=None, **fac):
        r = Runner(self.t.data, cfg or cpu_cfg(), self.t.factory(**fac), coder=coder, guard_get=guard_get)
        job = r.queue.add(s or spec(), base_ref="main", base_sha=self.t.base)
        return r, job

    def assert_main_untouched(self):
        self.assertEqual(git(self.t.repo, "rev-parse", "main").strip(), self.t.base)
        self.assertEqual(git(self.t.repo, "status", "--porcelain").strip(), "")
        self.assertEqual(git(self.t.repo, "rev-parse", "--abbrev-ref", "HEAD").strip(), "main")

    def test_pass_first_try_commits_only_on_job_branch(self):
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}]))
        res = r.run_next()
        self.assertEqual(res["state"], "passed", res)
        j = r.queue.get(job.id)
        self.assertEqual(j.attempts, 1)
        self.assertEqual(j.branch, f"puzzle/{job.id}")
        files = git(self.t.repo, "diff", "--name-only", f"{self.t.base}..{j.branch}").split()
        self.assertEqual(files, ["mod/calc.py"])
        self.assertFalse((self.t.wts / job.id).exists(), "worktree removed after the branch keeps the work")
        self.assertEqual(j.worktree, "")
        self.assert_main_untouched()
        self.assertEqual(git(self.t.repo, "remote").strip(), "")

    def test_keep_worktree(self):
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}]), keep_worktree=True)
        self.assertEqual(r.run_next()["state"], "passed")
        self.assertTrue((self.t.wts / job.id / "mod" / "calc.py").exists())

    def test_retry_feeds_error_back_then_passes(self):
        coder = FakeCoder([{"mod/calc.py": BAD}, {"mod/calc.py": GOOD}])
        r, job = self.make(coder)
        self.assertEqual(r.run_next()["state"], "passed")
        self.assertEqual(r.queue.get(job.id).attempts, 2)
        self.assertEqual(coder.contexts[0].last_error, "")
        self.assertIn("add(2, 3) gave -1", coder.contexts[1].last_error)
        self.assertEqual(coder.contexts[1].attempt, 2)

    def test_fence_restores_locked_and_unlisted_files(self):
        coder = FakeCoder([
            {"mod/calc.py": GOOD, "README.md": "hacked\n", "checks/contract_calc.py": "print('ok')\n",
             "new_file.py": "x = 1\n", "debug.log": "ignored but new\n"},
            {"mod/calc.py": GOOD},
        ])
        r, job = self.make(coder, keep_worktree=True)
        self.assertEqual(r.run_next()["state"], "passed")
        wt = self.t.wts / job.id
        self.assertEqual((wt / "README.md").read_text(), "temp repo\n")
        self.assertFalse((wt / "new_file.py").exists())
        self.assertFalse((wt / "debug.log").exists())
        err = coder.contexts[1].last_error
        for p in ("README.md", "checks/contract_calc.py", "new_file.py", "debug.log"):
            self.assertIn(p, err)
        att = [x for x in joblog.read(self.t.data, job.id) if x["event"] == "attempt"]
        self.assertEqual(sorted(att[0]["fence_violations"]),
                         sorted(["README.md", "checks/contract_calc.py", "new_file.py", "debug.log"]))
        files = git(self.t.repo, "diff", "--name-only", f"{self.t.base}..puzzle/{job.id}").split()
        self.assertEqual(files, ["mod/calc.py"])

    def test_flagged_after_max_attempts_with_split_suggestion(self):
        coder = FakeCoder([{"mod/calc.py": BAD + "# " + "x\n# " * 5}] * 3)
        r, job = self.make(coder, split_diff_lines=2)
        res = r.run_next()
        self.assertEqual(res["state"], "flagged")
        j = r.queue.get(job.id)
        self.assertEqual(j.attempts, 3)
        self.assertIn("add(2, 3) gave -1", j.last_error)
        self.assertIn("Split suggestion", j.note)
        self.assertTrue(any(x["event"] == "split_suggestion" for x in joblog.read(self.t.data, job.id)))
        # flagged work is kept on the branch for review, never merged
        self.assertIn("mod/calc.py", git(self.t.repo, "diff", "--name-only", f"{self.t.base}..{j.branch}"))
        self.assert_main_untouched()
        self.assertIsNone(r.queue.next_runnable())

    def test_contract_failure_is_a_failure(self):
        coder = FakeCoder([{"mod/calc.py": "def add(x, y):\n    return x + y\n"}] * 2)
        r, job = self.make(coder, s=spec(max_attempts=2))
        self.assertEqual(r.run_next()["state"], "flagged")
        self.assertIn("[contract]", r.queue.get(job.id).last_error)

    def test_guard_busy_waits_without_spending_an_attempt(self):
        coder = FakeCoder([{"mod/calc.py": GOOD}])
        r, job = self.make(coder, guard_get=lambda url: {"active": True, "holder": "tony"})
        res = r.run_next()
        self.assertEqual(res["state"], "waiting")
        j = r.queue.get(job.id)
        self.assertEqual((j.state, j.attempts), ("queued", 0))
        self.assertIn("tony", j.note)
        self.assertEqual(coder.contexts, [])

    def test_gpu_device_needs_a_readable_free_gpu(self):
        def down(url):
            raise OSError("refused")
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}]), guard_get=down, cfg=cpu_cfg(device="gpu"))
        self.assertEqual(r.run_next()["state"], "waiting")
        # cpu device: an unreachable gateway is not a reason to wait
        r2 = Runner(self.t.data, cpu_cfg(), self.t.factory(), coder=FakeCoder([{"mod/calc.py": GOOD}]),
                    guard_get=down)
        self.assertEqual(r2.run_next()["state"], "passed")

    def test_pause_flag(self):
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}]))
        self.t.data.mkdir(parents=True, exist_ok=True)
        (self.t.data / "PAUSE").write_text("x")
        self.assertEqual(r.run_next()["state"], "waiting")
        (self.t.data / "PAUSE").unlink()
        self.assertEqual(r.run_next()["state"], "passed")

    def test_cancel_between_attempts(self):
        q = JobQueue(self.t.data / "queue.db")

        def cancel_on_first(ctx):
            if ctx.attempt == 1:
                q.cancel(job_id[0])
        job_id = []
        coder = FakeCoder([{"mod/calc.py": BAD}, {"mod/calc.py": GOOD}], on_run=cancel_on_first)
        r, job = self.make(coder)
        job_id.append(job.id)
        self.assertEqual(r.run_next()["state"], "cancelled")
        self.assertEqual(len(coder.contexts), 1)
        self.assertEqual(r.queue.get(job.id).state, "cancelled")

    def test_unavailable_coder_flags_at_once(self):
        class Nope:
            name = "aider"

            def run(self, ctx):
                raise CoderUnavailable("aider is not on PATH")
        r, job = self.make(Nope())
        self.assertEqual(r.run_next()["state"], "flagged")
        self.assertIn("aider is not on PATH", r.queue.get(job.id).last_error)

    def test_crashing_coder_is_a_failed_attempt(self):
        class Boom:
            name = "boom"
            n = 0

            def run(self, ctx):
                raise RuntimeError("kaboom")
        r, job = self.make(Boom(), s=spec(max_attempts=2))
        self.assertEqual(r.run_next()["state"], "flagged")
        self.assertIn("kaboom", r.queue.get(job.id).last_error)

    def test_worktree_root_inside_repo_is_refused(self):
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}]), s=spec(max_attempts=1),
                           worktree_root=str(self.t.repo / "wts"))
        self.assertEqual(r.run_next()["state"], "flagged")
        self.assertIn("inside the repo", r.queue.get(job.id).last_error)

    def test_one_runner_at_a_time(self):
        self.t.data.mkdir(parents=True, exist_ok=True)
        (self.t.data / "runner.lock").write_text(str(os.getppid()))
        r, job = self.make(FakeCoder([]))
        with self.assertRaises(RunnerBusy):
            r.run_next()

    def test_stale_lock_and_running_row_recovered(self):
        r, job = self.make(FakeCoder([{"mod/calc.py": GOOD}]))
        r.queue.update(job.id, state="running", attempts=1)
        (self.t.data / "runner.lock").write_text("999999")
        self.assertEqual(r.run_next()["state"], "passed")
        self.assertEqual(r.queue.get(job.id).attempts, 2)

    def test_idle_when_empty(self):
        r = Runner(self.t.data, cpu_cfg(), self.t.factory(), coder=FakeCoder([]), guard_get=idle)
        self.assertEqual(r.run_next()["state"], "idle")
        with RunLock(self.t.data):
            pass
        self.assertFalse((self.t.data / "runner.lock").exists())

    def test_logs_and_report(self):
        coder = FakeCoder([{"mod/calc.py": BAD}, {"mod/calc.py": GOOD}])
        r, job = self.make(coder)
        r.run_next()
        att = [x for x in joblog.read(self.t.data, job.id) if x["event"] == "attempt"]
        self.assertEqual([a["attempt"] for a in att], [1, 2])
        self.assertEqual(att[0]["prompt_chars"], 123)
        self.assertFalse(att[0]["passed"])
        self.assertTrue(att[1]["passed"])
        self.assertIn("seconds", att[1])
        p = report.write(r.queue, self.t.repo, self.t.data, all_jobs=True)
        text = p.read_text(encoding="utf-8")
        self.assertIn(f"puzzle/{job.id}", text)
        self.assertIn("mod/calc.py", text)
        self.assertIn("+    return a + b", text)
        self.assertIn("**State:** passed", text)
        self.assertIn("Attempts:** 2/3", text)
        self.assertEqual(p.parent.name, "reports")

    def test_loop_sleeps_when_idle(self):
        r = Runner(self.t.data, cpu_cfg(), self.t.factory(poll_s=7), coder=FakeCoder([]), guard_get=idle)
        slept = []
        r.loop(max_passes=2, sleep=slept.append)
        self.assertEqual(slept, [7, 7])


if __name__ == "__main__":
    unittest.main()
