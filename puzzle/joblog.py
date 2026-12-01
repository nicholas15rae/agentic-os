"""Per-job JSONL log: data/puzzle/logs/<job-id>.jsonl, one object per event (append only).

Events: added, guard_wait, attempt (prompt size, coder note, fence result, test results,
timings, diff size), state, split_suggestion. Output excerpts are capped; no environment, no
secrets (children never see secret env vars in the first place).
"""
from __future__ import annotations

import json
import time
from pathlib import Path


def path(data_dir: Path, job_id: str) -> Path:
    return data_dir / "logs" / f"{job_id}.jsonl"


def append(data_dir: Path, job_id: str, event: str, **kw) -> dict:
    rec = {"at": time.strftime("%Y-%m-%d %H:%M:%S"), "ts": time.time(), "event": event, **kw}
    p = path(data_dir, job_id)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return rec


def read(data_dir: Path, job_id: str) -> list[dict]:
    p = path(data_dir, job_id)
    if not p.exists():
        return []
    out = []
    for line in p.read_text(encoding="utf-8").splitlines():
        try:
            out.append(json.loads(line))
        except ValueError:
            continue
    return out
