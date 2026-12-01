"""Is Nic's phone (or another remote device) using the gateway right now? (Remote readiness, item 4.)

The gateway's network middleware calls `note()` for every remote /api request it lets through
(a per-device token, the shared token, or any NetBird mesh peer while the network lock is off),
and the WebSocket token checks do the same when a socket opens. Loopback (the desktop app on this
PC) never counts: it is the desktop, not the phone.

What it keeps: the last time a remote device was seen, in memory and, at most every
WRITE_EVERY_S, in data/command-center/remote-presence.json, so the desktop app (another process)
can read it without an HTTP call. The desktop's idle-time GPU borrowers (ComfyUI batches, which
unload Tony's model) read it: while the phone was seen inside their window they don't start, and
a phone request after a batch started preempts it so Tony is put back (comfy.rs `phone_guard`).

The file holds no token, no IP and nothing secret: a timestamp, the device id and its kind.
"""
from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Request

FILE = Path(__file__).parent / "data" / "command-center" / "remote-presence.json"
WRITE_EVERY_S = 15.0  # the file is rewritten at most this often (the desktop's window is minutes)
DEFAULT_WINDOW_S = 600.0  # "connected" = seen in the last 10 min (comfy.rs DEFAULT_PHONE_GUARD_MIN)

_lock = threading.Lock()
_state: dict[str, Any] = {"at": 0.0, "device": None, "kind": None, "written": 0.0}


def note(device: str, kind: Optional[str] = None, now: Optional[float] = None, path: Optional[Path] = None) -> None:
    """Record remote activity. Best effort and cheap: a failed write never fails the request."""
    path = FILE if path is None else path  # resolved per call, so tests can point FILE at a temp dir
    now = time.time() if now is None else now
    with _lock:
        _state.update(at=now, device=str(device or "remote")[:64], kind=(str(kind)[:16] if kind else None))
        if now - float(_state.get("written") or 0.0) < WRITE_EVERY_S:
            return
        _state["written"] = now
        body = {"lastSeen": now, "lastSeenMs": int(now * 1000), "device": _state["device"], "kind": _state["kind"]}
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(f".tmp-{os.getpid()}-{threading.get_ident()}")
        tmp.write_text(json.dumps(body), encoding="utf-8")
        try:
            os.replace(tmp, path)
        except PermissionError:  # Windows: a reader holds it for a moment; the next note retries
            tmp.unlink(missing_ok=True)
            with _lock:
                _state["written"] = 0.0
    except OSError:
        with _lock:
            _state["written"] = 0.0


def last_seen(path: Optional[Path] = None) -> Optional[float]:
    """Epoch seconds of the last remote request (memory first, then the file from an earlier run)."""
    path = FILE if path is None else path
    with _lock:
        at = float(_state.get("at") or 0.0)
    if at:
        return at
    try:
        v = json.loads(path.read_text(encoding="utf-8")).get("lastSeen")
        return float(v) if isinstance(v, (int, float)) and v > 0 else None
    except (OSError, ValueError, AttributeError):
        return None


def active(window_s: float = DEFAULT_WINDOW_S, now: Optional[float] = None, path: Optional[Path] = None) -> bool:
    at = last_seen(path)
    now = time.time() if now is None else now
    return at is not None and window_s > 0 and 0 <= now - at < window_s


def status(window_s: float = DEFAULT_WINDOW_S, now: Optional[float] = None, path: Optional[Path] = None) -> dict[str, Any]:
    now = time.time() if now is None else now
    at = last_seen(path)
    with _lock:
        dev, kind = _state.get("device"), _state.get("kind")
    return {
        "active": active(window_s, now, path),
        "lastSeen": at,
        "secondsAgo": None if at is None else max(0, int(now - at)),
        "windowSeconds": int(window_s),
        "device": dev,
        "kind": kind,
    }


def _reset_for_tests() -> None:
    with _lock:
        _state.update(at=0.0, device=None, kind=None, written=0.0)


router = APIRouter(prefix="/api/remote", tags=["remote"])


@router.get("/presence")
def presence(request: Request, window: float = DEFAULT_WINDOW_S):
    """Desktop only (loopback, not through a tunnel): is the phone connected?"""
    host = (request.client.host if request.client else "") or ""
    proxied = any(h in request.headers for h in ("x-forwarded-for", "x-forwarded-host", "forwarded", "x-real-ip"))
    if proxied or not (host in ("127.0.0.1", "::1", "localhost") or host.startswith("127.")):
        raise HTTPException(status_code=403, detail="Desktop only.")
    return status(max(0.0, min(float(window), 86400.0)))
