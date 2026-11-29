"""HTTP routes for Tony Vision (Section 33). engine/vision.py has the rules.

Tony's own model reads the images (his engine with --mmproj, the Vision switch in Settings → Engine
/ Models, engine.json `vision`). There is no second model, so nothing here loads or unloads.

Desktop (loopback only, under the engine router so the app's `engine_call` and the sidecar serve
them too):
  GET  /api/engine/vision/status       Vision switch, projector, ready or why not
  POST /api/engine/vision/look         {image | fileId | source:"screen", purpose (auto), question, lang, kind, save}

Phone (the gateway's token middleware guards every /api route on the mesh):
  GET  /api/vision/status              ready + why not (no paths)
  POST /api/vision/look                the same look, except `source: "screen"` (desktop only)

An image is read into memory, looked at and dropped. It is written to disk only when the caller
asks to keep it (`save: true`), and then only into the app's own file store. The vault is never read.
The answer offers a next step (`next`, staged): nothing is logged, sent or saved by a look.
"""
from __future__ import annotations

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
    try:
        data, source, in_app = image_from(body, local=local)
        out = vz.shared().look(data, purpose=str(body.get("purpose") or "auto"), question=str(body.get("question") or ""),
                               lang=str(body.get("lang") or "English"), kind=str(body.get("kind") or "receipt"), source=source)
    except vz.VisionRefused as e:
        raise HTTPException(409, str(e))
    out["kept"] = None
    if body.get("save") and not in_app:
        try:
            # The ORIGINAL is kept (Finance needs the full-size receipt); only Tony's copy is shrunk.
            mime = vz.sniff_mime(data) or "image/jpeg"
            name = f"vision-{out['purpose']}-{datetime.now().strftime('%Y-%m-%d-%H%M%S')}.{mime.split('/')[1]}"
            out["kept"] = _cc()._store_upload(data, mime, name)
        except Exception as e:  # the answer stands; say why the copy wasn't kept
            out["keptError"] = str(e)[:200]
    return out


# ── desktop ─────────────────────────────────────────────────────────────────

@desktop.get("/status")
def status(request: Request):
    _guard(request)
    return vz.shared().status()


@desktop.post("/look")
def look_desktop(request: Request, body: dict):
    _guard(request)
    return run_look(body, local=True)


# ── phone ───────────────────────────────────────────────────────────────────

@router.get("/status")
def phone_status(request: Request) -> dict[str, Any]:
    st = vz.shared().status()
    return {"ready": st["ready"], "problem": st["problem"], "desktop": _cc().is_loopback_request(request)}


@router.post("/look")
def look(request: Request, body: dict):
    return run_look(body, local=_cc().is_loopback_request(request))
