"""Operations mirror (mobile pass 12-01, item 4): the desktop's businesses, review queue, audit
state and digest settings, read by the phone.

  PUT /api/ops/mirror   the desktop publisher's snapshot (ops_mirror.rs, every ~30 s when it
                        changed, else every 5 min). PC only: a direct loopback peer, the app's own
                        Origin (or none: native code), JSON, <= 512 KB. Kept on disk as
                        <CC_DIR>/ops-mirror.json (data/command-center/, git-ignored).
  GET  /api/ops/mirror  {snapshot, receivedAtMs, ageS} for the phone, or 404 {"detail": "no snapshot"}.

Why: the registry (businesses.json), the quarantine, the hash-chained audit db and the rules
integrity check all live in the desktop's Rust side. The phone's Rust side has its own (empty)
copies, so the phone showed "0 businesses" while the desktop had 3. The desktop owns this data: the
phone reads it here and never writes it (no route takes a phone write; the token does not make a
mesh device a writer).

Auth: the global ZeroTrustMiddleware (server.py) already asks anything that isn't loopback for the
gateway token. The write checks reuse the Maps snapshot's (maps_api._require_pc).
"""
from __future__ import annotations

import json
import math
import time
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Request
from starlette.concurrency import run_in_threadpool

import command_center_api as cc
import maps_api

router = APIRouter(prefix="/api/ops", tags=["operations"])

SNAPSHOT_FILE = "ops-mirror.json"
SNAPSHOT_MAX = 512 * 1024
MAX_BUSINESSES = 200
SECTIONS = ("review", "audit", "integrity", "settings")


def _now_ms() -> int:
    return int(time.time() * 1000)


def _snapshot_path() -> Path:
    return Path(cc.CC_DIR) / SNAPSHOT_FILE


def validate_snapshot(raw: bytes) -> dict:
    """The snapshot's shape (pure): an object with a list of business objects, each section an
    object or null, `errors` an object of strings and a positive `publishedAtMs`."""
    try:
        snap = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise HTTPException(400, "snapshot must be JSON")
    if not isinstance(snap, dict):
        raise HTTPException(400, "snapshot must be an object")
    bs = snap.get("businesses")
    if not isinstance(bs, list) or len(bs) > MAX_BUSINESSES or not all(isinstance(b, dict) and isinstance(b.get("businessId"), str) for b in bs):
        raise HTTPException(400, f"businesses must be a list of at most {MAX_BUSINESSES} business objects")
    for k in SECTIONS:
        if snap.get(k) is not None and not isinstance(snap[k], dict):
            raise HTTPException(400, f"{k} must be an object or null")
    errors = snap.get("errors", {})
    if not isinstance(errors, dict) or not all(isinstance(v, str) for v in errors.values()):
        raise HTTPException(400, "errors must be an object of strings")
    p = snap.get("publishedAtMs")
    if isinstance(p, bool) or not isinstance(p, (int, float)) or not math.isfinite(p) or p <= 0:
        raise HTTPException(400, "publishedAtMs must be a positive number")
    return snap


@router.put("/mirror")
async def mirror_put(request: Request):
    """The desktop publisher's snapshot. PC only, <= 512 KB."""
    maps_api._require_pc(request)
    raw = await maps_api._read_capped(request, SNAPSHOT_MAX)
    snap = validate_snapshot(raw)
    now = _now_ms()
    await run_in_threadpool(maps_api._write_atomic, _snapshot_path(), json.dumps({"receivedAtMs": now, "snapshot": snap}, ensure_ascii=False))
    return {"ok": True, "receivedAtMs": now}


def _load() -> Optional[dict]:
    try:
        rec = json.loads(_snapshot_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(rec, dict) or not isinstance(rec.get("snapshot"), dict):
        return None
    return rec


@router.get("/mirror")
def mirror_get():
    """The latest snapshot and its age (from when the PC built it; same clock as the gateway)."""
    rec = _load()
    if rec is None:
        raise HTTPException(404, "no snapshot")
    snap: dict[str, Any] = rec["snapshot"]
    now = _now_ms()
    base = snap.get("publishedAtMs") or rec.get("receivedAtMs") or now
    return {"snapshot": snap, "receivedAtMs": rec.get("receivedAtMs"), "ageS": max(0, int((now - base) // 1000))}
