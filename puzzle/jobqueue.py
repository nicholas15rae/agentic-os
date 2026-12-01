"""The job queue: one local SQLite file (data/puzzle/queue.db, gitignored).

States: queued -> running -> passed | failed_retry | flagged | cancelled
  * failed_retry: an attempt failed and attempts remain (picked up again by the next run)
  * flagged: max attempts used, the referee never passed it: a person reviews the branch
The spec is snapshotted into the row when the job is added, so editing the spec file later never
changes a job that is already queued.
"""
from __future__ import annotations

import json
import secrets
import sqlite3
import time
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from puzzle.spec import Spec, from_dict

STATES = ("queued", "running", "passed", "failed_retry", "flagged", "cancelled")
RUNNABLE = ("queued", "failed_retry")
FINAL = ("passed", "flagged", "cancelled")

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    spec_id TEXT NOT NULL,
    spec_json TEXT NOT NULL,
    spec_path TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL,
    last_error TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    base_ref TEXT NOT NULL,
    base_sha TEXT NOT NULL DEFAULT '',
    branch TEXT NOT NULL,
    worktree TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL,
    started_at REAL,
    finished_at REAL,
    updated_at REAL NOT NULL,
    run_s REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS jobs_state ON jobs(state, created_at);
"""


class QueueError(ValueError):
    pass


@dataclass
class Job:
    id: str
    spec_id: str
    spec_json: str
    spec_path: str
    state: str
    attempts: int
    max_attempts: int
    last_error: str
    note: str
    base_ref: str
    base_sha: str
    branch: str
    worktree: str
    created_at: float
    started_at: Optional[float]
    finished_at: Optional[float]
    updated_at: float
    run_s: float

    @property
    def spec(self) -> Spec:
        return from_dict(json.loads(self.spec_json))

    def to_dict(self) -> dict:
        d = dict(self.__dict__)
        d.pop("spec_json")
        return d


class JobQueue:
    def __init__(self, db_path: Path, clock=time.time):
        self.path = Path(db_path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.clock = clock
        with closing(self._conn()) as c, c:
            c.executescript(SCHEMA)

    def _conn(self) -> sqlite3.Connection:
        c = sqlite3.connect(str(self.path), timeout=10)
        c.row_factory = sqlite3.Row
        return c

    def add(self, spec: Spec, base_ref: str = "HEAD", base_sha: str = "", spec_path: str = "") -> Job:
        now = self.clock()
        jid = f"{spec.id}-{time.strftime('%Y%m%d', time.localtime(now))}-{secrets.token_hex(2)}"
        with closing(self._conn()) as c, c:
            c.execute("INSERT INTO jobs (id, spec_id, spec_json, spec_path, state, max_attempts, base_ref, "
                      "base_sha, branch, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                      (jid, spec.id, json.dumps(spec.to_dict()), spec_path, "queued", spec.max_attempts,
                       base_ref, base_sha, f"puzzle/{jid}", now, now))
        return self.get(jid)

    def get(self, jid: str) -> Job:
        with closing(self._conn()) as c:
            r = c.execute("SELECT * FROM jobs WHERE id = ?", (jid,)).fetchone()
        if not r:
            raise QueueError(f"no job {jid!r}")
        return Job(**dict(r))

    def list(self, state: Optional[str] = None) -> list[Job]:
        with closing(self._conn()) as c:
            if state:
                rows = c.execute("SELECT * FROM jobs WHERE state = ? ORDER BY created_at", (state,)).fetchall()
            else:
                rows = c.execute("SELECT * FROM jobs ORDER BY created_at").fetchall()
        return [Job(**dict(r)) for r in rows]

    def next_runnable(self) -> Optional[Job]:
        with closing(self._conn()) as c:
            r = c.execute("SELECT * FROM jobs WHERE state IN ('queued','failed_retry') "
                          "ORDER BY created_at LIMIT 1").fetchone()
        return Job(**dict(r)) if r else None

    def update(self, jid: str, **fields) -> Job:
        if "state" in fields and fields["state"] not in STATES:
            raise QueueError(f"unknown state {fields['state']!r}")
        allowed = {"state", "attempts", "last_error", "note", "base_sha", "worktree", "started_at",
                   "finished_at", "run_s"}
        bad = set(fields) - allowed
        if bad:
            raise QueueError(f"can't update {sorted(bad)}")
        fields["updated_at"] = self.clock()
        cols = ", ".join(f"{k} = ?" for k in fields)
        with closing(self._conn()) as c, c:
            c.execute(f"UPDATE jobs SET {cols} WHERE id = ?", (*fields.values(), jid))
        return self.get(jid)

    def cancel(self, jid: str) -> Job:
        j = self.get(jid)
        if j.state in FINAL:
            raise QueueError(f"job {jid} is already {j.state}")
        # A running job is stopped by the runner between attempts (it re-reads the state).
        return self.update(jid, state="cancelled", note="cancelled by request", finished_at=self.clock())

    def recover_stale_running(self) -> list[str]:
        """After a crash: a 'running' row with no live runner goes back to failed_retry / queued."""
        out = []
        for j in self.list("running"):
            self.update(j.id, state="failed_retry" if j.attempts else "queued",
                        note="runner stopped mid-attempt; will retry")
            out.append(j.id)
        return out
