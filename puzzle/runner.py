"""The runner: one job at a time, attempt by attempt, fenced and refereed.

For each attempt:
  guard (Tony idle / GPU free / not paused) -> coder turn in the job's worktree -> worktree
  identity check -> fence check (locked or non-allow-listed changes fail the attempt and are
  restored) -> referee (spec tests, then contract tests; files under test are hashed and checked
  before each command) -> identity + fence again (the tests ran the coder's code) -> passed, or
  failed_retry with the error fed back next time.
A worktree that left its branch / gitdir is flagged at once with nothing committed. A soft crash
puts the job back to failed_retry; a cancel is never overwritten by a late pass.
After max attempts without a pass: flagged for review, with a split suggestion when the diffs
were large or something timed out.

Passed and flagged jobs get their allow-listed changes committed on branch puzzle/<job-id> (a
local branch only: never pushed, never merged), then the worktree folder is removed unless
factory.keep_worktree is set. A cancelled job stops between attempts and keeps its worktree.
"""
from __future__ import annotations

import ctypes
import hashlib
import os
import secrets
import time
from pathlib import Path
from typing import Callable, Optional

from puzzle import gitops, guard, joblog
from puzzle.coder import CoderContext, CoderResult, CoderUnavailable, make_coder
from puzzle.config import CoderConfig, FactoryConfig
from puzzle.jobqueue import Job, JobQueue
from puzzle.referee import judge, scrubbed_env
from puzzle.spec import allowed_entry, suggest_split, validate


class RunnerBusy(RuntimeError):
    pass


def _proc_start(pid: int) -> str:
    """The process creation time as an opaque string ("" when unknown), so a reused pid isn't
    mistaken for the runner that wrote the lock."""
    if pid <= 0:
        return ""
    if os.name == "nt":
        k32 = ctypes.windll.kernel32
        k32.OpenProcess.restype = ctypes.c_void_p
        h = k32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return ""
        try:
            t = [ctypes.c_ulonglong() for _ in range(4)]
            ok = k32.GetProcessTimes(ctypes.c_void_p(h), *[ctypes.byref(x) for x in t])
            return str(t[0].value) if ok else ""
        finally:
            k32.CloseHandle(ctypes.c_void_p(h))
    try:
        stat = Path(f"/proc/{pid}/stat").read_text()
        return stat.rsplit(")", 1)[1].split()[19]
    except (OSError, IndexError):
        return ""


def _pid_alive(pid: int, start: str = "") -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        k32 = ctypes.windll.kernel32
        k32.OpenProcess.restype = ctypes.c_void_p
        h = k32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        code = ctypes.c_ulong()
        try:
            alive = bool(k32.GetExitCodeProcess(ctypes.c_void_p(h), ctypes.byref(code))) and code.value == 259
        finally:
            k32.CloseHandle(ctypes.c_void_p(h))
    else:
        try:
            os.kill(pid, 0)
            alive = True
        except OSError:
            alive = False
    if alive and start:
        now = _proc_start(pid)
        return not now or now == start  # a different creation time = the pid was reused
    return alive


class RunLock:
    """data/puzzle/runner.lock: one runner at a time. The lock holds "<pid> <creation time>"; a
    lock whose process is gone (or whose pid now belongs to another process) is stale and is
    taken over by renaming it aside atomically, so two runners can't both take it."""

    def __init__(self, data_dir: Path):
        self.path = data_dir / "runner.lock"
        self.stale = False
        self.mine = f"{os.getpid()} {_proc_start(os.getpid())}".strip()

    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        for _ in range(3):
            try:
                fd = os.open(str(self.path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, self.mine.encode())
                os.close(fd)
                return self
            except FileExistsError:
                pass
            try:
                content = self.path.read_text()
            except FileNotFoundError:
                continue
            except OSError:
                content = ""
            bits = content.split()
            try:
                pid = int(bits[0]) if bits else 0
            except ValueError:
                pid = 0
            start = bits[1] if len(bits) > 1 else ""
            if pid != os.getpid() and _pid_alive(pid, start):
                raise RunnerBusy(f"another puzzle runner is active (pid {pid})")
            aside = self.path.with_name(f"runner.lock.stale-{os.getpid()}-{secrets.token_hex(3)}")
            try:
                os.replace(self.path, aside)  # atomic: only one runner gets the stale file
            except FileNotFoundError:
                continue  # someone else took it over first
            try:
                taken = aside.read_text()
            except OSError:
                taken = ""
            if taken != content:  # a fresh lock appeared in between: put it back, it's live
                try:
                    fd = os.open(str(self.path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                    os.write(fd, taken.encode())
                    os.close(fd)
                except OSError:
                    pass
                aside.unlink(missing_ok=True)
                raise RunnerBusy("another puzzle runner took the lock")
            aside.unlink(missing_ok=True)
            self.stale = True
        raise RunnerBusy("could not take the runner lock")

    def __exit__(self, *exc):
        try:
            if self.path.read_text().strip() == self.mine:
                self.path.unlink(missing_ok=True)
        except OSError:
            pass


def _hash(p: Path) -> Optional[str]:
    try:
        return hashlib.sha256(p.read_bytes()).hexdigest()
    except OSError:
        return None


class Runner:
    def __init__(self, data_dir: Path, coder_cfg: CoderConfig, factory: FactoryConfig, coder=None,
                 guard_get: Optional[Callable] = None, clock: Callable[[], float] = time.time):
        self.data = Path(data_dir)
        self.cfg, self.factory = coder_cfg, factory
        self.coder = coder or make_coder(coder_cfg, factory.error_feedback_chars)
        self.guard_get = guard_get
        self.clock = clock
        self.queue = JobQueue(self.data / "queue.db", clock=clock)
        self._links: dict[str, str] = {}   # job id -> the worktree's .git gitlink text, as created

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
        with RunLock(self.data):
            # Holding the only runner lock means no 'running' row can be live: any is left over
            # from a crash (hard kill, or a soft one that already released the lock).
            self.queue.recover_stale_running()
            job = self.queue.next_runnable()
            if not job:
                return {"state": "idle", "reason": "queue empty"}
            try:
                return self.run_job(job)
            except BaseException as e:  # noqa: BLE001 - never strand the job in 'running'
                try:
                    j = self.queue.get(job.id)
                    if j.state == "running":
                        self.queue.update(job.id, state="failed_retry", last_error=f"runner error: {e!r}",
                                          note="runner error; will retry")
                    joblog.append(self.data, job.id, "runner_error", error=repr(e)[:2000])
                except Exception:  # noqa: BLE001 - the original error matters more
                    pass
                raise

    def _missing_tests(self, job: Job, spec) -> list[str]:
        """Test files the spec runs that don't exist at the job's base (an invalid spec)."""
        base = job.base_sha or gitops.resolve(self.repo, job.base_ref)
        return [p for p in spec.test_files
                if not allowed_entry(p, spec) and not gitops.exists_at(self.repo, base, p)]

    def _snapshot(self, wt: Path, spec) -> dict:
        paths = {*spec.allow, *spec.test_files, *spec.contract_files}
        return {p: _hash(wt / p) for p in sorted(paths)}

    def _changed_since(self, wt: Path, snap: dict) -> str:
        moved = [p for p, h in snap.items() if _hash(wt / p) != h]
        return ("files under test changed while the tests ran: " + ", ".join(moved)) if moved else ""

    def run_job(self, job: Job) -> dict:
        spec = job.spec
        always = list(self.factory.locked_always)
        v = validate(spec, always_locked=always)
        problems = v.errors if not v.ok else []
        if not problems:
            missing = self._missing_tests(job, spec)
            if missing:
                problems = [f"test file(s) not in the base commit: {', '.join(missing)}"]
        if problems:
            self.queue.update(job.id, state="flagged", last_error="invalid spec: " + "; ".join(problems),
                              finished_at=self.clock())
            joblog.append(self.data, job.id, "state", state="flagged", reason="invalid spec", errors=problems)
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
            except gitops.WorktreeTampered as e:
                return self._tampered(job, e, rec, t0, wt)
            except gitops.GitError as e:
                out = self._fail_attempt(job, f"worktree: {e}", rec, t0)
                if out:
                    return out
                continue
            self._links.setdefault(job.id, gitops.gitlink(wt))
            link = self._links[job.id]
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
            try:
                gitops.verify_worktree(self.repo, wt, job.branch, link)
            except gitops.WorktreeTampered as e:
                return self._tampered(job, e, rec, t0, wt)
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
            # The tests run the coder's code: snapshot what they may not change, check it before
            # every command and fence the worktree again afterwards.
            ignored_pre = gitops.ignored_files(wt)
            snap = self._snapshot(wt, spec)
            verdict = judge(spec, wt, env=scrubbed_env(), before_each=lambda: self._changed_since(wt, snap))
            rec.update(tests=[{"cmd": " ".join(r.argv), "code": r.code, "s": round(r.seconds, 2),
                               "timed_out": r.timed_out, "error": r.error or r.problem, "proof": r.proof}
                              for r in verdict.results],
                       passed=verdict.passed, tests_timed_out=verdict.timed_out)
            try:
                gitops.verify_worktree(self.repo, wt, job.branch, link)
            except gitops.WorktreeTampered as e:
                rec["passed"] = False
                return self._tampered(job, e, rec, t0, wt)
            moved = self._changed_since(wt, snap)
            after = gitops.fence_check(wt, spec, always, ignored_before=ignored_pre, restore=True)
            if moved or not after.ok:
                rec["passed"] = False
                err = moved or ("tests modified locked files (restored): " + ", ".join(after.violations))
                if moved and not after.ok:
                    err += "; tests modified locked files (restored): " + ", ".join(after.violations)
                rec["post_test_violations"] = after.violations
                out = self._fail_attempt(job, err, rec, t0)
                if out:
                    return out
                continue
            if verdict.passed:
                self._log_attempt(job, rec, t0)
                return self._finish(self.queue.get(job.id), "passed", wt, contract_none=not verdict.contract_ran)
            err = verdict.error_text(self.factory.error_feedback_chars)
            rec["failure"] = err[-2000:]
            out = self._fail_attempt(job, err, rec, t0)
            if out:
                return out

    def _tampered(self, job: Job, e: Exception, rec: dict, t0: float, wt: Optional[Path]) -> dict:
        """The worktree left its branch / gitdir: flag at once, commit nothing, keep the folder."""
        rec.setdefault("passed", False)
        rec["error"] = f"worktree tampered: {e}"[:2000]
        self._log_attempt(job, rec, t0)
        note = f"worktree tampered: {e} (nothing committed, worktree kept for review)"
        self.queue.update(job.id, state="flagged", last_error=str(e), note=note, finished_at=self.clock(),
                          worktree=str(wt) if wt else "")
        joblog.append(self.data, job.id, "state", state="flagged", reason="worktree tampered", error=str(e))
        return {"job": job.id, "state": "flagged", "reason": "worktree tampered", "commit": "",
                "branch": job.branch}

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

    def _finish(self, job: Job, state: str, wt: Optional[Path], contract_none: bool = False) -> dict:
        spec = job.spec
        always = list(self.factory.locked_always)
        note, sha = "", ""
        wt = wt or (Path(job.worktree) if job.worktree else None)
        split = ""
        cancelled = self.queue.get(job.id).state == "cancelled"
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
                if cancelled:
                    kind += ", cancelled"
                sha = gitops.commit_allowed(wt, spec, always,
                                            f"puzzle({job.id}): {spec.title} [{kind}]\n\n"
                                            f"attempts: {job.attempts}/{job.max_attempts}\nspec: {spec.id}\n",
                                            repo=self.repo, branch=job.branch,
                                            expected_gitlink=self._links.get(job.id))
                if not self.factory.keep_worktree and not cancelled:
                    removed = gitops.remove_worktree(self.repo, self.root, wt)
            except gitops.WorktreeTampered as e:
                state, sha = "flagged", ""
                note = f"worktree tampered: {e} (nothing committed, worktree kept for review)"
            except gitops.GitError as e:
                note = f"git: {e} (worktree kept)"
        note = note or (f"committed {sha[:10]} on {job.branch}" if sha else f"no allowed changes on {job.branch}")
        if state == "passed" and contract_none:
            note += "; contract: none (the spec has no contract tests)"
        if cancelled:
            # a cancel is never overwritten: the attempt that was in flight is kept for review only
            note += f"; cancelled while an attempt ran (that attempt {state})"
            state = "cancelled"
        if split:
            note += "\n" + split
        self.queue.update(job.id, state=state, note=note, finished_at=self.clock(),
                          worktree="" if removed else (str(wt) if wt else ""))
        joblog.append(self.data, job.id, "state", state=state, commit=sha, branch=job.branch,
                      worktree_removed=removed, contract="none" if contract_none else "ran")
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
