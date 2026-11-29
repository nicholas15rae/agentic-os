"""HTTP routes for Tony's vision (Section 33). engine/vision.py has the rules.

Desktop (loopback only, under the engine router so the app's `engine_call` and the sidecar serve
them too):
  GET  /api/engine/vision/status       loaded / model / projector / idle timer / swap
  GET  /api/engine/vision/settings     vision.json (defaults filled in)
  PUT  /api/engine/vision/settings     validated; Nic's on/off switch
  GET  /api/engine/vision/models       VL models with their projector, best first
  POST /api/engine/vision/look         {image | fileId | source:"screen", purpose, question, lang, kind, save}
  POST /api/engine/vision/unload       unload now (and bring Tony back after a swap)

Phone (the gateway's token middleware guards every /api route on the mesh):
  GET  /api/vision/status              enabled + loaded only (no paths)
  POST /api/vision/look                the same look, except `source: "screen"` (desktop only)

An image is read into memory, looked at and dropped. It is written to disk only when the caller
asks to keep it (`save: true`), and then only into the app's own file store, as one of "images
already in the app". The vault is never read.
"""
from __future__ import annotations

import dataclasses
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from engine import vision as vz

desktop = APIRouter(prefix="/vision", tags=["vision"])
router = APIRouter(prefix="/api/vision", tags=["vision"])


def _cc():
    import command_center_api as cc
    return cc


def _guard(request: Request) -> None:
    _cc().require_loopback(request)


def _app_file(fid: str) -> tuple[bytes, str]:
    """An image already in the app (the gateway's file store), never one under a vault folder."""
    cc = _cc()
    r = cc._file_row(str(fid))
    if vz.vault_path(r["path"]):
        raise vz.VisionRefused("vision never opens the vault")
    if not str(r["mime"]).startswith("image/"):
        raise vz.VisionRefused("that file isn't an image")
    path = (cc.CC_DIR / r["path"]).resolve()
    if cc.CC_DIR.resolve() not in path.parents:
        raise vz.VisionRefused("bad file path")
    return path.read_bytes(), str(r["name"])


def image_from(body: dict, *, local: bool) -> tuple[bytes, str, bool]:
    """(bytes, source, already_in_app) from a look request."""
    source = str(body.get("source") or "").strip().lower()
    if body.get("fileId"):
        data, _ = _app_file(body["fileId"])
        return data, "file", True
    if source == "screen":
        if not local:
            raise HTTPException(403, "Screenshots are taken on the desktop only.")
        return vz.capture_screen(), "screen", False
    if body.get("image"):
        try:
            return vz.decode_image(str(body["image"])), source if source in ("camera", "upload") else "upload", False
        except ValueError as e:
            raise HTTPException(400, str(e))
    raise HTTPException(400, "send an image, a fileId, or source: \"screen\"")


def run_look(body: dict, *, local: bool) -> dict:
    if not isinstance(body, dict):
        raise HTTPException(400, "expected a JSON object")
    v = vz.shared()
    vz.start_sweeper()
    try:
        data, source, in_app = image_from(body, local=local)
        out = v.look(data, purpose=str(body.get("purpose") or "ask"), question=str(body.get("question") or ""),
                     lang=str(body.get("lang") or "English"), kind=str(body.get("kind") or "receipt"), source=source)
    except vz.VisionRefused as e:
        raise HTTPException(409, str(e))
    out["kept"] = None
    if body.get("save") and not in_app:
        try:
            prepared, mime = vz.prepare_image(data, v.s.max_image_mb)
            name = f"vision-{out['purpose']}-{datetime.now().strftime('%Y-%m-%d-%H%M%S')}.{mime.split('/')[1]}"
            out["kept"] = _cc()._store_upload(prepared, mime, name)
        except Exception as e:  # the answer stands; say why the copy wasn't kept
            out["keptError"] = str(e)[:200]
    return out


# ── desktop ─────────────────────────────────────────────────────────────────

@desktop.get("/status")
def status(request: Request):
    _guard(request)
    return vz.shared().status()


@desktop.get("/settings")
def get_settings(request: Request):
    _guard(request)
    return dataclasses.asdict(vz.load_settings())


@desktop.put("/settings")
def put_settings(request: Request, body: dict):
    _guard(request)
    known = {f.name for f in dataclasses.fields(vz.VisionSettings)}
    unknown = set(body) - known
    if unknown:
        raise HTTPException(400, f"unknown settings: {sorted(unknown)}")
    try:
        s = vz.VisionSettings(**{**dataclasses.asdict(vz.load_settings()), **body})
        vz.save_settings(s)
    except (TypeError, ValueError) as e:
        raise HTTPException(400, str(e))
    if not s.enabled:  # switched off: nothing stays loaded
        try:
            vz.shared().unload()
        except Exception:
            pass
    return dataclasses.asdict(s)


@desktop.get("/models")
def models(request: Request):
    _guard(request)
    return {"candidates": vz.candidates()}


@desktop.post("/look")
def look_desktop(request: Request, body: dict):
    _guard(request)
    return run_look(body, local=True)


@desktop.post("/unload")
def unload(request: Request):
    _guard(request)
    return {"unloaded": vz.shared().unload()}


# ── phone ───────────────────────────────────────────────────────────────────

@router.get("/status")
def phone_status(request: Request) -> dict[str, Any]:
    st = vz.shared().status()
    return {"enabled": st["enabled"], "loaded": st["loaded"], "problem": st["problem"],
            "desktop": _cc().is_loopback_request(request)}


@router.post("/look")
def look(request: Request, body: dict):
    return run_look(body, local=_cc().is_loopback_request(request))
