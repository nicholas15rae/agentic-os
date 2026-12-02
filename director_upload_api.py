"""Phone -> PC media uploads for the Director's Staging Bin (resumable, chunked).

The phone's Director runs on the PC (features/director/remote.ts): its Rust side has no media
library, and a phone file (a content:// URI) can't be read by the PC. So "Add" on the phone sends
the file's bytes here, over the authenticated gateway (NetBird + token, like every phone call), in
8 MiB chunks, and then asks the desktop to stage it (Director command `media_ingest_upload`,
media.rs), which moves the finished file into the project's raw/ folder. This module never writes
into a project: the desktop owns project folders and media.db.

  POST   /api/director/uploads              {slug, name, size, mime, role, clientKey}
                                            -> {uploadId, received, total, chunkBytes, state}.
                                            The same clientKey (same slug, same device, same
                                            name and size) returns the upload already under way,
                                            so a re-picked file resumes where it stopped.
  PUT    /api/director/uploads/{id}?offset=N raw application/octet-stream, 1 byte .. 9 MiB.
                                            409 {received} when N isn't where the upload is
                                            (the phone seeks there); 400 past the declared size.
  GET    /api/director/uploads/{id}         {uploadId, received, total, state}: the resume probe.
  DELETE /api/director/uploads/{id}         cancel: both files go.
  POST   /api/director/uploads/{id}/finish  received == size, size on disk re-checked, the first
                                            bytes look like the file type -> state "complete".

Storage: <CC_DIR>/director-uploads/<id>.part + <id>.json (meta, written atomically). CC_DIR is
command_center_api's (read per call, so a test's redirected store is honoured), i.e.
<repo>/data/command-center: the desktop finds the same folder from gateway.workdir.

Guards: a lock-screen token never gets here (lockscreen.py) and is refused again here (403); the
remote failsafe's hard lock refuses everything (423); the disk keeps 10 GB free and held uploads
stay under 30 GB (507). Incomplete uploads idle for 48 h and finished ones not staged within 24 h
are swept (on every begin and hourly in the real gateway). begin / finish / cancel go to
audit/audit.log (never the token).
"""
from __future__ import annotations

import json
import os
import re
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

import command_center_api as cc
import security_api

router = APIRouter(prefix="/api/director/uploads", tags=["director-uploads"])

CHUNK_BYTES = 8 * 1024 * 1024
MAX_CHUNK_BYTES = 9 * 1024 * 1024
MAX_FILE_BYTES = 8 * 1024 * 1024 * 1024
MIN_FREE_BYTES = 10 * 1024 * 1024 * 1024
MAX_HELD_BYTES = 30 * 1024 * 1024 * 1024
IDLE_TTL_S = 48 * 3600
COMPLETE_TTL_S = 24 * 3600
SWEEP_EVERY_S = 3600

# Same lists as media.rs VIDEO_EXT / IMAGE_EXT / AUDIO_EXT and ROLES.
VIDEO_EXT = ("mp4", "mov", "m4v", "mkv", "webm", "avi", "mts")
IMAGE_EXT = ("jpg", "jpeg", "png", "webp", "bmp", "tif")
AUDIO_EXT = ("wav", "mp3", "m4a", "aac", "ogg", "opus", "flac", "webm", "wma")
ROLES = ("clip", "photo", "slate", "outro", "voiceover", "music", "sfx")

_ID = re.compile(r"[0-9a-f]{32}")
_CLIENT_KEY = re.compile(r"[A-Za-z0-9._:-]{1,200}")

AUDIT_FILE = Path(__file__).resolve().parent / "audit" / "audit.log"  # server.append_audit's file

# Plain sentences the phone shows as they are.
LOCKED_MESSAGE = "The PC is locked by the remote failsafe, so nothing was sent. Release it on the PC first."
LOCKSCREEN_MESSAGE = "Unlock your phone for that."
NO_ROOM_MESSAGE = "The PC is low on disk space, so it can't take this file right now."
TOO_MANY_MESSAGE = "The PC is already holding too many unfinished uploads. Finish or cancel some first."
GONE_MESSAGE = "That upload isn't on the PC any more. Add the file again."


def free_bytes(path: Path) -> int:
    """Free bytes on the drive holding `path` (tests replace this)."""
    return shutil.disk_usage(path).free


def upload_dir() -> Path:
    return Path(cc.CC_DIR) / "director-uploads"


# ── pure checks (ports of media.rs) ──────────────────────────────────────────


def valid_slug(slug: Any) -> bool:
    """media.rs valid_slug: [a-z0-9-]{1,48}, not starting with '-'."""
    return isinstance(slug, str) and 0 < len(slug) <= 48 and re.fullmatch(r"[a-z0-9-]+", slug) is not None and not slug.startswith("-")


def safe_file_name(name: str) -> str:
    """media.rs safe_file_name: the last path part, no reserved characters or leading dots."""
    base = re.split(r"[/\\]", name)[-1]
    s = "".join("_" if (ord(c) < 32 or ord(c) == 127 or c in '<>:"/\\|?*') else c for c in base)
    s = s.strip().lstrip(".")
    if not s:
        s = "media"
    if len(s) > 120:
        ext = ext_of(s)
        stem = s[:100]
        s = f"{stem}.{ext}" if ext else stem
    return s


def ext_of(name: str) -> str:
    stem, dot, ext = name.rpartition(".")
    return ext.lower() if dot and stem else ""


def kind_for_ext(ext: str) -> str | None:
    if ext in IMAGE_EXT:
        return "image"
    if ext in VIDEO_EXT:
        return "video"
    if ext in AUDIO_EXT:
        return "audio"
    return None


def looks_like(ext: str, head: bytes) -> bool:
    """A light check that the first bytes match the extension (not a full parse). Pure."""
    h = head
    riff = h[:4] == b"RIFF"
    if ext in ("mp4", "m4v", "m4a"):
        return h[4:8] == b"ftyp"
    if ext == "mov":
        return h[4:8] in (b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot")
    if ext in ("mkv", "webm"):
        return h[:4] == b"\x1a\x45\xdf\xa3"
    if ext == "avi":
        return riff and h[8:12] == b"AVI "
    if ext == "wav":
        return riff and h[8:12] == b"WAVE"
    if ext == "webp":
        return riff and h[8:12] == b"WEBP"
    if ext == "mts":
        return h[:1] == b"\x47" or h[4:5] == b"\x47"
    if ext in ("jpg", "jpeg"):
        return h[:3] == b"\xff\xd8\xff"
    if ext == "png":
        return h[:8] == b"\x89PNG\r\n\x1a\n"
    if ext == "bmp":
        return h[:2] == b"BM"
    if ext == "tif":
        return h[:4] in (b"II*\x00", b"MM\x00*")
    if ext == "mp3":
        return h[:3] == b"ID3" or (len(h) > 1 and h[0] == 0xFF and (h[1] & 0xE0) == 0xE0)
    if ext == "aac":
        return h[:3] == b"ID3" or h[:4] == b"ADIF" or h[4:8] == b"ftyp" or (len(h) > 1 and h[0] == 0xFF and (h[1] & 0xF0) == 0xF0)
    if ext in ("ogg", "opus"):
        return h[:4] == b"OggS"
    if ext == "flac":
        return h[:4] == b"fLaC"
    if ext == "wma":
        return h[:4] == b"\x30\x26\xb2\x75"
    return False


# ── storage ──────────────────────────────────────────────────────────────────

_locks_guard = threading.Lock()
_locks: dict[str, threading.Lock] = {}


def _lock(uid: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(uid, threading.Lock())


def _paths(uid: str) -> tuple[Path, Path]:
    d = upload_dir()
    return d / f"{uid}.part", d / f"{uid}.json"


def _write_meta(meta: dict) -> None:
    _, mp = _paths(meta["id"])
    mp.parent.mkdir(parents=True, exist_ok=True)
    tmp = mp.with_name(f".{mp.name}.{uuid.uuid4().hex[:8]}.tmp")
    tmp.write_text(json.dumps(meta), encoding="utf-8")
    os.replace(tmp, mp)


def _read_meta(uid: str) -> dict | None:
    _, mp = _paths(uid)
    try:
        m = json.loads(mp.read_text(encoding="utf-8"))
        return m if isinstance(m, dict) else None
    except (OSError, ValueError):
        return None


def _all_meta() -> list[dict]:
    d = upload_dir()
    out = []
    if not d.is_dir():
        return out
    for p in d.glob("*.json"):
        if _ID.fullmatch(p.stem):
            m = _read_meta(p.stem)
            if m is not None:
                out.append(m)
    return out


def _remove(uid: str) -> None:
    for p in _paths(uid):
        try:
            p.unlink()
        except FileNotFoundError:
            pass
        except OSError:
            pass


def _audit(entry: dict) -> None:
    """One JSON line in audit/audit.log (server.append_audit's format). Never the token."""
    row = {**entry, "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "id": uuid.uuid4().hex[:8]}
    try:
        AUDIT_FILE.parent.mkdir(parents=True, exist_ok=True)
        with open(AUDIT_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(row) + "\n")
    except OSError:
        pass


def sweep(now: float | None = None) -> list[str]:
    """Delete incomplete uploads idle > 48 h and finished ones not staged within 24 h, plus
    stray .part files with no meta. Returns the removed ids."""
    now = time.time() if now is None else now
    d = upload_dir()
    gone: list[str] = []
    if not d.is_dir():
        return gone
    def stale(m: dict) -> bool:
        if m.get("state") == "complete":
            return now - float(m.get("completedAt") or m.get("touched") or 0) > COMPLETE_TTL_S
        return now - float(m.get("touched") or 0) > IDLE_TTL_S

    for m in _all_meta():
        uid = str(m.get("id") or "")
        if not _ID.fullmatch(uid) or not stale(m):
            continue
        with _lock(uid):
            # Read again under the lock: a piece that just arrived (or a resume) keeps it.
            cur = _read_meta(uid)
            if cur is not None and not stale(cur):
                continue
            _remove(uid)
        gone.append(uid)
    for p in d.glob("*.part"):
        if _ID.fullmatch(p.stem) and not (d / f"{p.stem}.json").exists():
            try:
                if now - p.stat().st_mtime > IDLE_TTL_S:
                    p.unlink()
                    gone.append(p.stem)
            except OSError:
                pass
    return gone


_sweeper_started = False


def start() -> None:
    """Hourly sweep in the real gateway (server.py lifespan)."""
    global _sweeper_started
    if _sweeper_started:
        return
    _sweeper_started = True

    def run() -> None:
        while True:
            time.sleep(SWEEP_EVERY_S)
            try:
                sweep()
            except Exception:
                pass

    threading.Thread(target=run, name="director-upload-sweep", daemon=True).start()


# ── request guards ───────────────────────────────────────────────────────────


def _err(status: int, message: str, **extra: Any) -> HTTPException:
    return HTTPException(status, {"message": message, **extra})


def _guard(request: Request) -> None:
    if getattr(getattr(request, "state", None), "lockscreen", False):
        raise HTTPException(403, {"code": "LOCKSCREEN", "message": LOCKSCREEN_MESSAGE})
    if security_api.read_state().get("hardLocked"):
        raise HTTPException(423, {"code": "HARD_LOCKED", "message": LOCKED_MESSAGE})


def _device(request: Request) -> str:
    dev = getattr(getattr(request, "state", None), "cc_device", None)
    return str(dev.get("id")) if isinstance(dev, dict) and dev.get("id") else "local"


def _check_id(uid: str) -> None:
    if not _ID.fullmatch(uid or ""):
        raise _err(400, "That upload id isn't valid.")


def _view(m: dict) -> dict:
    return {"uploadId": m["id"], "received": int(m["received"]), "total": int(m["size"]), "state": m["state"], "chunkBytes": CHUNK_BYTES}


def _meta_or_404(uid: str) -> dict:
    m = _read_meta(uid)
    if m is None:
        raise _err(404, GONE_MESSAGE)
    return m


# ── routes ───────────────────────────────────────────────────────────────────


@router.post("")
def begin(request: Request, data: dict = Body(...)):
    _guard(request)
    slug, name, size = data.get("slug"), data.get("name"), data.get("size")
    role, mime, client_key = data.get("role") or "clip", data.get("mime") or "", data.get("clientKey")
    if not valid_slug(slug):
        raise _err(400, "That project name isn't valid.")
    if not isinstance(name, str) or not name.strip() or len(name) > 400:
        raise _err(400, "The file needs a name.")
    safe = safe_file_name(name)
    if kind_for_ext(ext_of(safe)) is None:
        raise _err(400, f"{safe} isn't a video, photo or audio file the Director can use.")
    if role not in ROLES:
        raise _err(400, "That role isn't one the Director knows.")
    if isinstance(size, bool) or not isinstance(size, int) or size <= 0:
        raise _err(400, "That file is empty.")
    if size > MAX_FILE_BYTES:
        raise _err(413, "That file is bigger than 8 GB. Copy it to the PC and add it there.")
    if not isinstance(mime, str) or len(mime) > 120:
        raise _err(400, "That file type isn't valid.")
    if client_key is not None and (not isinstance(client_key, str) or not _CLIENT_KEY.fullmatch(client_key)):
        raise _err(400, "That upload key isn't valid.")
    device = _device(request)
    d = upload_dir()
    d.mkdir(parents=True, exist_ok=True)
    sweep()
    metas = _all_meta()
    if client_key:
        for m in metas:
            if (m.get("clientKey"), m.get("slug"), m.get("device"), m.get("name"), m.get("size")) == (client_key, slug, device, safe, size):
                part, _ = _paths(m["id"])
                if m.get("state") != "complete" and not part.exists():
                    break  # its bytes are gone: start over below
                with _lock(m["id"]):
                    m = _read_meta(m["id"]) or m
                    if m.get("role") != role:
                        m["role"] = role
                    m["touched"] = time.time()
                    _write_meta(m)
                return _view(m)
    # Finished-but-not-yet-staged files sit on the same disk as unfinished ones: both count.
    held = sum(int(m.get("size") or 0) for m in metas)
    if held + size > MAX_HELD_BYTES:
        raise _err(507, TOO_MANY_MESSAGE)
    if free_bytes(d) - size < MIN_FREE_BYTES:
        raise _err(507, NO_ROOM_MESSAGE)
    uid = uuid.uuid4().hex
    now = time.time()
    meta = {
        "id": uid, "slug": slug, "name": safe, "mime": mime, "role": role, "size": size, "received": 0,
        "state": "open", "clientKey": client_key, "device": device, "created": now, "touched": now,
    }
    part, _ = _paths(uid)
    part.write_bytes(b"")
    _write_meta(meta)
    _audit({"action": "director_upload_begin", "uploadId": uid, "slug": slug, "name": safe, "size": size, "device": device})
    return _view(meta)


@router.get("/{uid}")
def status(uid: str, request: Request):
    _guard(request)
    _check_id(uid)
    return _view(_meta_or_404(uid))


async def _read_capped(request: Request, cap: int) -> bytes:
    cl = request.headers.get("content-length")
    if cl is not None:
        try:
            if int(cl) > cap:
                raise _err(413, "That piece is too big.")
        except ValueError:
            raise _err(400, "Bad Content-Length.")
    buf = bytearray()
    async for chunk in request.stream():
        buf += chunk
        if len(buf) > cap:
            raise _err(413, "That piece is too big.")
    return bytes(buf)


def _write_chunk(uid: str, offset: int, body: bytes) -> dict | JSONResponse:
    with _lock(uid):
        m = _read_meta(uid)
        if m is None:
            raise _err(404, GONE_MESSAGE)
        if m.get("state") == "complete":
            return JSONResponse({"detail": {"message": "That upload is already finished."}, "received": int(m["received"])}, status_code=409)
        received, size = int(m["received"]), int(m["size"])
        if offset != received:
            return JSONResponse({"detail": {"message": "The PC has a different amount of this file; carrying on from there."}, "received": received}, status_code=409)
        if offset + len(body) > size:
            raise _err(400, "More bytes than the file's size.")
        part, _ = _paths(uid)
        if not part.exists():
            _remove(uid)
            raise _err(404, GONE_MESSAGE)
        if free_bytes(part.parent) - len(body) < MIN_FREE_BYTES:
            raise _err(507, NO_ROOM_MESSAGE)
        with open(part, "r+b") as f:
            f.seek(offset)
            f.write(body)
            f.truncate(offset + len(body))
            f.flush()
            os.fsync(f.fileno())
        m["received"] = offset + len(body)
        m["touched"] = time.time()
        _write_meta(m)
        return {"received": m["received"], "total": size}


@router.put("/{uid}")
async def chunk(uid: str, request: Request, offset: int = -1):
    _guard(request)
    _check_id(uid)
    if offset < 0:
        raise _err(400, "The piece needs an offset.")
    m = _meta_or_404(uid)
    # Before reading the body: a phone that lost track learns where to carry on at once.
    if m.get("state") != "complete" and offset != int(m["received"]):
        return JSONResponse({"detail": {"message": "The PC has a different amount of this file; carrying on from there."}, "received": int(m["received"])}, status_code=409)
    body = await _read_capped(request, MAX_CHUNK_BYTES)
    if not body:
        raise _err(400, "That piece is empty.")
    return await run_in_threadpool(_write_chunk, uid, offset, body)


@router.delete("/{uid}")
def cancel(uid: str, request: Request):
    _guard(request)
    _check_id(uid)
    with _lock(uid):
        m = _read_meta(uid)
        existed = m is not None or _paths(uid)[0].exists()
        _remove(uid)
    if existed:
        _audit({"action": "director_upload_cancel", "uploadId": uid, "slug": (m or {}).get("slug"), "device": _device(request)})
    return {"ok": True, "removed": existed}


def _finish(uid: str, device: str) -> dict:
    with _lock(uid):
        m = _read_meta(uid)
        if m is None:
            raise _err(404, GONE_MESSAGE)
        if m.get("state") == "complete":
            return _view(m)
        size = int(m["size"])
        if int(m["received"]) != size:
            raise _err(409, "The PC doesn't have the whole file yet.", received=int(m["received"]))
        part, _ = _paths(uid)
        try:
            on_disk = part.stat().st_size
        except OSError:
            on_disk = -1
        if on_disk != size:
            _remove(uid)
            raise _err(400, "The file on the PC came out the wrong size. Add it again.")
        with open(part, "rb") as f:
            head = f.read(16)
        ext = ext_of(m["name"])
        if not looks_like(ext, head):
            _remove(uid)
            raise _err(400, f"{m['name']} doesn't look like a real {kind_for_ext(ext) or 'media'} file.")
        now = time.time()
        m.update(state="complete", completedAt=now, touched=now)
        _write_meta(m)
    _audit({"action": "director_upload_finish", "uploadId": uid, "slug": m["slug"], "name": m["name"], "size": size, "device": device})
    return _view(m)


@router.post("/{uid}/finish")
def finish(uid: str, request: Request):
    _guard(request)
    _check_id(uid)
    return _finish(uid, _device(request))
