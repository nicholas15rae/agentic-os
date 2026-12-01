"""The runner: one job at a time, attempt by attempt, fenced and refereed.

For each attempt:
  guard (Tony idle / GPU free / not paused) -> coder turn in the job's worktree -> fence check
  (locked or non-allow-listed changes fail the attempt and are restored) -> referee (spec tests,
  then contract tests) -> passed, or failed_retry with the error fed back next time.
After max attempts without a pass: flagged for review, with a split suggestion when the diffs
were large or something timed out.

Passed and flagged jobs get their allow-listed changes committed on branch puzzle/<job-id> (a
local branch only: never pushed, never merged), then the worktree folder is removed unless
factory.keep_worktree is set. A cancelled job stops between attempts and keeps its worktree.
"""
from __future__ import annotations

import ctypes
import os
import time
from pathlib import Path
from typing import Callable, Optional

from puzzle import gitops, guard, joblog
from puzzle.coder import CoderContext, CoderResult, CoderUnavailable, make_coder
from puzzle.config import CoderConfig, FactoryConfig
from puzzle.jobqueue import Job, JobQueue
from puzzle.referee import judge, scrubbed_env
from puzzle.spec import suggest_split, validate


class RunnerBusy(RuntimeError):
    pass


def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        k32 = ctypes.windll.kernel32
        h = k32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        code = ctypes.c_ulong()
        try:
            return bool(k32.GetExitCodeProcess(h, ctypes.byref(code))) and code.value == 259
        finally:
            k32.CloseHandle(h)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


class RunLock:
    """data/puzzle/runner.lock: one runner at a time (a stale lock from a dead pid is taken over)."""

    def __init__(self, data_dir: Path):
        self.path = data_dir / "runner.lock"
        self.stale = False

    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        for _ in range(2):
            try:
                fd = os.open(str(self.path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, str(os.getpid()).encode())
                os.close(fd)
                return self
            except FileExistsError:
                try:
                    pid = int(self.path.read_text().strip() or 0)
                except (OSError, ValueError):
                    pid = 0
                if pid != os.getpid() and _pid_alive(pid):
                    raise RunnerBusy(f"another puzzle runner is active (pid {pid})")
                self.stale = True
                self.path.unlink(missing_ok=True)
        raise RunnerBusy("could not take the runner lock")

    def __exit__(self, *exc):
        self.path.unlink(missing_ok=True)


class Runner:
    def __init__(self, data_dir: Path, coder_cfg: CoderConfig, factory: FactoryConfig, coder=None,
                 guard_get: Optional[Callable] = None, clock: Callable[[], float] = time.time):
        self.data = Path(data_dir)
        self.cfg, self.factory = coder_cfg, factory
        self.coder = coder or make_coder(coder_cfg, factory.error_feedback_chars)
        self.guard_get = guard_get
        self.clock = clock
        self.queue = JobQueue(self.data / "queue.db", clock=clock)

    @property
    def repo(self) -> Path:
        return self.factory.repo_path()

    @property
    def root(self) -> Path:
        return self.factory.worktree_path()

    def guard(self) -> guard.GuardResult:
        return guard.check(self.cfg, self.factory, self.data, get=self.guard_get)

    # -- one pass ----------------------------------------------------------------------------
    def run_next(self) -> dict:
        with RunLock(self.data) as lock:
            if lock.stale:
                self.queue.recover_stale_running()
            job = self.queue.next_runnable()
            if not job:
                return {"state": "idle", "reason": "queue empty"}
            return self.run_job(job)

    def run_job(self, job: Job) -> dict:
        spec = job.spec
        always = list(self.factory.locked_always)
        v = validate(spec, always_locked=always)
        if not v.ok:
            self.queue.update(job.id, state="flagged", last_error="invalid spec: " + "; ".join(v.errors),
                              finished_at=self.clock())
            joblog.append(self.data, job.id, "state", state="flagged", reason="invalid spec", errors=v.errors)
            return {"job": job.id, "state": "flagged", "reason": "invalid spec"}
        if job.started_at is None:
            job = self.queue.update(job.id, started_at=self.clock())
        wt: Optional[Path] = Path(job.worktree) if job.worktree else None
        while True:
            job = self.queue.get(job.id)
            if job.state == "cancelled":
                return {"job": job.id, "state": "cancelled"}
            if job.attempts >= job.max_attempts:
                return self._finish(job, "flagged", wt)
            g = self.guard()
            if not g.ok:
                self.queue.update(job.id, state="failed_retry" if job.attempts else "queued", note=g.reason)
                joblog.append(self.data, job.id, "guard_wait", reason=g.reason, attempts=job.attempts)
                return {"job": job.id, "state": "waiting", "reason": g.reason}
            n = job.attempts + 1
            job = self.queue.update(job.id, state="running", attempts=n, note=f"attempt {n}/{job.max_attempts}")
            t0 = time.monotonic()
            rec: dict = {"attempt": n, "coder": getattr(self.coder, "name", "custom")}
            try:
                wt = gitops.ensure_worktree(self.repo, self.root, job.id, job.branch, job.base_sha or job.base_ref)
                if str(wt) != job.worktree:
                    job = self.queue.update(job.id, worktree=str(wt))
            except gitops.GitError as e:
                out = self._fail_attempt(job, f"worktree: {e}", rec, t0)
                if out:
                    return out
                continue
            ignored = gitops.ignored_files(wt)
            ctx = CoderContext(spec=spec, worktree=wt, attempt=n, last_error=job.last_error,
                               always_locked=always, work_dir=self.data / "work" / job.id)
            try:
                cr: CoderResult = self.coder.run(ctx)
            except CoderUnavailable as e:  # retrying can't help: flag now
                rec.update(error=str(e))
                joblog.append(self.data, job.id, "attempt", **rec, seconds=round(time.monotonic() - t0, 2))
                self.queue.update(job.id, last_error=f"coder unavailable: {e}")
                return self._finish(self.queue.get(job.id), "flagged", wt)
            except Exception as e:  # noqa: BLE001 - a crashing coder is a failed attempt
                cr = CoderResult(False, f"coder crashed: {type(e).__name__}: {e}")
            rec.update(prompt_chars=cr.prompt_chars, coder_s=round(cr.seconds, 2), coder_note=cr.note[:500],
                       written=cr.written, refused=cr.rejected, coder_timed_out=cr.timed_out)
            fence = gitops.fence_check(wt, spec, always, ignored_before=ignored, restore=True)
            rec.update(changed=fence.changed, fence_violations=fence.violations, diff_lines=gitops.diff_lines(wt))
            if not fence.ok:
                err = ("fence: these files are locked or not allow-listed and were restored: "
                       + ", ".join(fence.violations) + f". Only edit: {', '.join(spec.allow)}")
                out = self._fail_attempt(job, err, rec, t0)
                if out:
                    return out
                continue
            if not cr.ok:
                out = self._fail_attempt(job, f"coder: {cr.note}", rec, t0)
                if out:
                    return out
                continue
            verdict = judge(spec, wt, env=scrubbed_env())
            rec.update(tests=[{"cmd": " ".join(r.argv), "code": r.code, "s": round(r.seconds, 2),
                               "timed_out": r.timed_out, "error": r.error} for r in verdict.results],
                       passed=verdict.passed, tests_timed_out=verdict.timed_out)
            if verdict.passed:
                self._log_attempt(job, rec, t0)
                return self._finish(self.queue.get(job.id), "passed", wt)
            err = verdict.error_text(self.factory.error_feedback_chars)
            rec["failure"] = err[-2000:]
            out = self._fail_attempt(job, err, rec, t0)
            if out:
                return out

    def _log_attempt(self, job: Job, rec: dict, t0: float) -> None:
        secs = time.monotonic() - t0
        rec["seconds"] = round(secs, 2)
        joblog.append(self.data, job.id, "attempt", **rec)
        j = self.queue.get(job.id)
        self.queue.update(job.id, run_s=(j.run_s or 0) + secs)

    def _fail_attempt(self, job: Job, err: str, rec: dict, t0: float) -> Optional[dict]:
        """Record a failed attempt. Returns a result dict when the run should stop here."""
        rec.setdefault("passed", False)
        rec["error"] = err[:2000]
        self._log_attempt(job, rec, t0)
        j = self.queue.get(job.id)
        if j.state == "cancelled":
            return {"job": j.id, "state": "cancelled"}
        self.queue.update(job.id, state="failed_retry", last_error=err)

        return None

    def _finish(self, job: Job, state: str, wt: Optional[Path]) -> dict:
        spec = job.spec
        always = list(self.factory.locked_always)
        note, sha = "", ""
        wt = wt or (Path(job.worktree) if job.worktree else None)
        split = ""
        if state == "flagged":
            attempts = [r for r in joblog.read(self.data, job.id) if r.get("event") == "attempt"]
            big = max([int(r.get("diff_lines") or 0) for r in attempts] or [0])
            timeouts = any(r.get("coder_timed_out") or r.get("tests_timed_out") for r in attempts)
            if timeouts or big > self.factory.split_diff_lines:
                why = "timeouts" if timeouts else f"diffs up to {big} lines"
                split = suggest_split(spec, reason=f"failed {job.attempts} attempts with {why}")
                joblog.append(self.data, job.id, "split_suggestion", text=split)
        removed = False
        if wt is not None and wt.exists():
            try:
                kind = "passed" if state == "passed" else "flagged for review"
                sha = gitops.commit_allowed(wt, spec, always,
                                            f"puzzle({job.id}): {spec.title} [{kind}]\n\n"
                                            f"attempts: {job.attempts}/{job.max_attempts}\nspec: {spec.id}\n")
                if not self.factory.keep_worktree:
                    removed = gitops.remove_worktree(self.repo, self.root, wt)
            except gitops.GitError as e:
                note = f"git: {e} (worktree kept)"
        note = note or (f"committed {sha[:10]} on {job.branch}" if sha else f"no allowed changes on {job.branch}")
        if split:
            note += "\n" + split
        self.queue.update(job.id, state=state, note=note, finished_at=self.clock(),
                          worktree="" if removed else (str(wt) if wt else ""))
        joblog.append(self.data, job.id, "state", state=state, commit=sha, branch=job.branch,
                      worktree_removed=removed)
        return {"job": job.id, "state": state, "commit": sha, "branch": job.branch}

    # -- loop --------------------------------------------------------------------------------
    def loop(self, max_passes: Optional[int] = None, sleep: Callable[[float], None] = time.sleep,
             on_result: Optional[Callable[[dict], None]] = None) -> None:
        passes = 0
        while max_passes is None or passes < max_passes:
            passes += 1
            res = self.run_next()
            if on_result:
                on_result(res)
            if res["state"] in ("idle", "waiting"):
                sleep(self.factory.poll_s)
