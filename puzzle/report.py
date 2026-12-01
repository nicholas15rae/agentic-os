"""Morning report: data/puzzle/reports/<date>.md, one section per job.

Each job: state, branch, attempts, time, what changed (diffstat + a diff excerpt from base to the
job branch), the last test results, the last error, and any split suggestion. Read-only on git
(`git diff base..branch` in the main repo); it never checks anything out.
"""
from __future__ import annotations

import time
from datetime import datetime
from pathlib import Path
from typing import Optional

from puzzle import gitops, joblog
from puzzle.jobqueue import Job, JobQueue

DIFF_EXCERPT_LINES = 120


def _day(ts: Optional[float]) -> str:
    return datetime.fromtimestamp(ts).strftime("%Y-%m-%d") if ts else ""


def _fence(text: str, lang: str = "") -> str:
    return f"```{lang}\n{text.rstrip()}\n```"


def job_section(job: Job, repo: Path, data_dir: Path) -> str:
    spec = job.spec
    log = joblog.read(data_dir, job.id)
    attempts = [r for r in log if r.get("event") == "attempt"]
    split = next((r.get("text") for r in reversed(log) if r.get("event") == "split_suggestion"), "")
    out = [f"## {job.id}: {spec.title}", "",
           f"- **State:** {job.state}",
           f"- **Branch:** `{job.branch}` (local only; review, then merge by hand)",
           f"- **Attempts:** {job.attempts}/{job.max_attempts}",
           f"- **Time:** {job.run_s:.0f}s working"
           + (f", finished {datetime.fromtimestamp(job.finished_at):%Y-%m-%d %H:%M}" if job.finished_at else ""),
           f"- **Base:** `{(job.base_sha or job.base_ref)[:12]}`"]
    if job.note:
        out.append(f"- **Note:** {job.note.splitlines()[0]}")
    base = job.base_sha or job.base_ref
    stat = diff = ""
    try:
        if gitops.branch_exists(repo, job.branch):
            stat = gitops.diffstat(repo, base, job.branch)
            diff = gitops.diff_text(repo, base, job.branch)
    except gitops.GitError as e:
        stat = f"(git: {e})"
    out += ["", "### What changed", "", _fence(stat or "(no committed changes)")]
    if diff:
        lines = diff.splitlines()
        cut = len(lines) > DIFF_EXCERPT_LINES
        out += ["", "Diff excerpt" + (f" (first {DIFF_EXCERPT_LINES} of {len(lines)} lines):" if cut else ":"),
                "", _fence("\n".join(lines[:DIFF_EXCERPT_LINES]), "diff")]
    out += ["", "### Attempts", ""]
    if not attempts:
        out.append("(none ran)")
    for a in attempts:
        verdict = "passed" if a.get("passed") else "failed"
        out.append(f"- #{a.get('attempt')}: {verdict} in {a.get('seconds', 0)}s, prompt {a.get('prompt_chars', 0)} "
                   f"chars, diff {a.get('diff_lines', 0)} lines"
                   + (f", fence refused {a['fence_violations']}" if a.get("fence_violations") else ""))
        for t in a.get("tests") or []:
            res = "timeout" if t.get("timed_out") else (t.get("error") or f"exit {t.get('code')}")
            out.append(f"  - `{t.get('cmd')}`: {res} ({t.get('s')}s)")
    if job.last_error and job.state != "passed":
        out += ["", "### Last error", "", _fence(job.last_error[-3000:])]
    if split:
        out += ["", "### Split suggestion", "", split]
    return "\n".join(out) + "\n"


def build(queue: JobQueue, repo: Path, data_dir: Path, day: Optional[str] = None, all_jobs: bool = False) -> str:
    day = day or time.strftime("%Y-%m-%d")
    jobs = [j for j in queue.list() if all_jobs or _day(j.finished_at) == day
            or (j.state not in ("passed", "flagged", "cancelled") and _day(j.updated_at) == day)]
    counts: dict[str, int] = {}
    for j in jobs:
        counts[j.state] = counts.get(j.state, 0) + 1
    head = [f"# Puzzle factory report, {day}", "",
            "Nothing here is merged. Each job left a local branch `puzzle/<job-id>`; approve and merge by hand.", "",
            "**Jobs:** " + (", ".join(f"{v} {k}" for k, v in sorted(counts.items())) if jobs else "none"), ""]
    return "\n".join(head) + "\n" + "\n".join(job_section(j, repo, data_dir) for j in jobs)


def write(queue: JobQueue, repo: Path, data_dir: Path, day: Optional[str] = None, all_jobs: bool = False) -> Path:
    day = day or time.strftime("%Y-%m-%d")
    p = data_dir / "reports" / f"{day}.md"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(build(queue, repo, data_dir, day, all_jobs), encoding="utf-8")
    return p
