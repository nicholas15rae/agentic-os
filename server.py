#!/usr/bin/env python3
"""
Agentic OS — FastAPI Backend
Multi-agent orchestration server for opencode, agy, claude, gemini and llm CLIs
"""
import argparse
import asyncio
import json
import os
import re
import shutil
import subprocess
import tarfile
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Query, UploadFile, File, Form, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

_scheduler_instance = None


def start_engine_boot(boot=None) -> threading.Thread:
    """Run engine.api.boot() on a background thread and return at once. The engine load waits for
    llama-server (~100 s for Tony's model); inside lifespan that kept the gateway silent long past
    the logon launcher's 60 s wait, so the desktop app started a second gateway on the same ports
    (startup-glitch report, cause 2). boot() is idempotent, a Tony turn meanwhile sees the engine
    as "loading" (engine.api.booting()), and boot() starts the watchdog only after the engine."""
    def run():
        try:
            if boot is None:
                import engine.api
                result = engine.api.boot()
            else:
                result = boot()
            print(f"Built-in engine: {result}", flush=True)
        except Exception as e:
            print(f"Built-in engine not available: {e}", flush=True)

    t = threading.Thread(target=run, daemon=True, name="engine-boot")
    t.start()
    print("Built-in engine: booting in the background", flush=True)
    return t


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _scheduler_instance
    try:
        from scheduler.scheduler import CronScheduler
        _scheduler_instance = CronScheduler()
        _scheduler_instance.start()
        print("Event-driven scheduler started")
    except Exception as e:
        print(f"Scheduler not available: {e}")
    if __name__ == "__main__":
        # Gateway Tony (gateway_tony.py) answers phone turns while no desktop app works the inbox.
        # Only the real gateway process (`python server.py`, as every launcher runs it) starts it:
        # an imported app (the test harness) never claims a phone turn.
        try:
            import gateway_tony
            gateway_tony.start()
            print("Gateway Tony started")
        except Exception as e:
            print(f"Gateway Tony not available: {e}")
        # Section 26 built-in engine: off by default (engine.json enabled=false), so this starts only
        # an idle watchdog; with the engine on it starts llama-server with Tony's model at boot.
        start_engine_boot()
        # Rolling system snapshots + what-happened reports (read-only; data/snapshots/).
        try:
            import system_snapshots
            system_snapshots.start()
            print("System snapshots started")
        except Exception as e:
            print(f"System snapshots not available: {e}")
        # Monthly dev drive cleanup report + reminder (read-only; never deletes anything).
        try:
            import dev_drive_api
            dev_drive_api.start()
        except Exception as e:
            print(f"Dev drive report not available: {e}")
        # Trading watch: polls the bridge read-only (GETs), and only does anything while switched on.
        try:
            import trading_watch
            trading_watch.start()
        except Exception as e:
            print(f"Trading watch not available: {e}")
        # Trading heartbeat: one read-only check every 5 min in market hours (GETs only); sleeps off hours.
        try:
            import trading_heartbeat
            trading_heartbeat.start()
        except Exception as e:
            print(f"Trading heartbeat not available: {e}")
        # Phone Director uploads: hourly sweep of abandoned or never-staged files.
        try:
            import director_upload_api
            director_upload_api.start()
        except Exception as e:
            print(f"Director upload sweep not available: {e}")
    yield
    if __name__ == "__main__":
        # A clean stop removes the run marker, so the next start isn't reported as a crash.
        try:
            import system_snapshots
            system_snapshots.stop()
        except Exception:
            pass
        try:
            import dev_drive_api
            dev_drive_api.stop()
        except Exception:
            pass
        try:
            import trading_watch
            trading_watch.stop()
        except Exception:
            pass
        try:
            import trading_heartbeat
            trading_heartbeat.stop()
        except Exception:
            pass
    if _scheduler_instance:
        try:
            _scheduler_instance.stop()
        except Exception:
            pass

app = FastAPI(title="Agentic OS", version="4.0", lifespan=lifespan)

# Command Center security layer: step-up (read-only by default) for trading / finance / settings
# writes, the remote failsafe webhook and the companion mailbox (security_api.py). Added BEFORE
# CORS so it sits inside it: a 423 still carries the CORS headers the webview needs to read it.
import security_api  # noqa: E402

app.add_middleware(security_api.StepUpMiddleware)
app.include_router(security_api.router)

# Command Center gateway: shared store (phone ↔ desktop sync), vault, OCR, backups.
import command_center_api  # noqa: E402

app.include_router(command_center_api.router)
app.include_router(command_center_api.os_router)
command_center_api.start()

# Phase 2: Play Place, Ideas pipeline, Comms hub, phone → desktop queue.
import os_api  # noqa: E402

os_api.init()
for _r in (os_api.play_router, os_api.pipeline_router, os_api.comms_router, os_api.inbox_router, os_api.tasks_router, os_api.models_router, os_api.spotify_router):
    app.include_router(_r)

# IBKR paper trading: proxies the separate trading/ibkr_bridge.py process (loopback only).
import trading_api  # noqa: E402

app.include_router(trading_api.router)

# Trading watch (fix pass 12-01): read-only fill / stop-out / day P&L lines for the phone; never trades.
import trading_watch  # noqa: E402

app.include_router(trading_watch.router)

# Trading heartbeat (12-01): GET /api/trading/heartbeat, the latest one-line check + last data time.
import trading_heartbeat  # noqa: E402

app.include_router(trading_heartbeat.router)

# Language Hub: the phone's path to the local phrase library + Whisper/Kokoro (self-contained store).
import language_hub_api  # noqa: E402

app.include_router(language_hub_api.router)

# Where Nic is logged in: per-device gateway tokens, listed and signed out from the desktop app.
import device_registry  # noqa: E402
import lockscreen  # noqa: E402

app.include_router(device_registry.router)

# Is the phone connected right now? Remote /api traffic keeps Tony's model loaded (remote_presence.py).
import remote_presence  # noqa: E402

app.include_router(remote_presence.router)

# NetBird path: is the phone's link direct (P2P) or relayed? Read-only `netbird status --json`.
import net_api  # noqa: E402

app.include_router(net_api.router)

# Rolling system snapshots + what-happened reports (system_snapshots.py): read-only, local files only.
import system_snapshots  # noqa: E402

app.include_router(system_snapshots.router)

# Dev drive cleanup report (dev_drive_api.py): GET /api/dev-drive/report, read-only.
import dev_drive_api  # noqa: E402

app.include_router(dev_drive_api.router)

# Maps: the PC's trips snapshot for the phone, refresh requests, "send to phone" hand-offs (own
# queue and WebSocket, never the comms outbox).
import maps_api  # noqa: E402

app.include_router(maps_api.router)

# Operations mirror: the desktop's businesses, review queue and audit state for the phone
# (PUT from the desktop publisher, loopback only; GET for the phone).
import ops_mirror_api  # noqa: E402

app.include_router(ops_mirror_api.router)

# Director Staging Bin from the phone: resumable media uploads the desktop then stages
# (Director command media_ingest_upload). Token-gated like every /api route.
import director_upload_api  # noqa: E402

app.include_router(director_upload_api.router)

# Section 26 built-in llama.cpp engine: /api/engine/* (desktop / loopback only). Optional: a
# missing or broken engine package never stops the gateway.
try:
    import engine.api  # noqa: E402

    app.include_router(engine.api.router)
except Exception as _e:  # pragma: no cover
    print(f"engine routes not mounted: {_e}")

# Section 33: Tony's vision for the phone (POST /api/vision/look; token-gated like every /api route).
try:
    import engine.vision_api  # noqa: E402

    app.include_router(engine.vision_api.router)
except Exception as _e:  # pragma: no cover
    print(f"vision routes not mounted: {_e}")

# No-cache for dashboard assets — SPA JS is loaded on demand and updated
# frequently during development (v4.0). Prevents stale-cached pages.
from starlette.middleware.base import BaseHTTPMiddleware

class NoCacheMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        response = await call_next(request)
        path = request.url.path
        if path.startswith("/dashboard") or path in ("/", "/index.html"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
        return response

app.add_middleware(NoCacheMiddleware)


def _in_mesh(host: str) -> bool:
    import ipaddress
    try:
        return ipaddress.ip_address(host) in ipaddress.ip_network("100.64.0.0/10")
    except ValueError:
        return host == "testclient"  # starlette TestClient


def mesh_ip() -> str | None:
    """This machine's NetBird (CGNAT 100.64.0.0/10) address, if the mesh is up."""
    import socket, ipaddress
    net = ipaddress.ip_network("100.64.0.0/10")
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ipaddress.ip_address(ip) in net:
                return ip
    except OSError:
        pass
    try:  # fall back to the NetBird CLI
        import subprocess
        out = subprocess.run(["netbird", "status"], capture_output=True, text=True, timeout=5,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
        for line in out.splitlines():
            if "NetBird IP" in line:
                ip = line.split(":", 1)[1].strip().split("/")[0]
                if ipaddress.ip_address(ip) in net:
                    return ip
    except Exception:
        pass
    return None


class ZeroTrustMiddleware(BaseHTTPMiddleware):
    """Network lock: the desktop (loopback) is trusted; anything else — the phone
    over NetBird — must send `Authorization: Bearer <token>` for /api routes.
    Active only while the desktop app's network lock has written the token file
    (data/command-center/gateway.token, gitignored)."""

    TOKEN_FILE = Path(__file__).parent / "data" / "command-center" / "gateway.token"

    async def dispatch(self, request, call_next):
        from starlette.responses import JSONResponse
        import hmac
        path = request.url.path
        host = (request.client.host if request.client else "") or ""
        loopback = host in ("127.0.0.1", "::1", "localhost") or host.startswith("127.")
        # Tunnels (ngrok etc.) connect from loopback but carry forwarding headers. Such traffic
        # is the public internet: confine it to the public webhook endpoints only.
        proxied = any(h in request.headers for h in ("x-forwarded-for", "x-forwarded-host", "forwarded", "x-real-ip"))
        if proxied:
            if path.startswith("/webhook/"):
                return await call_next(request)
            return JSONResponse({"detail": "Not found"}, status_code=404)
        # Defense in depth: besides loopback, only the NetBird mesh (100.64.0.0/10) may talk to the gateway.
        if not loopback and not _in_mesh(host):
            await run_in_threadpool(security_api.note_unknown_device, host, "outside the NetBird mesh", path)
            return JSONResponse({"detail": "Only localhost and the NetBird mesh may reach this gateway."}, status_code=403)
        # Stored files and Play Place previews are loaded by <img>/<iframe> (no headers possible);
        # their random ids act as capability URLs.
        capability = request.method == "GET" and (path.startswith("/api/cc/files/") or (path.startswith("/api/play-place/") and path.endswith("/preview")))
        # The remote failsafe authenticates with its own HMAC signature (security_api.py), so a
        # phone shortcut / n8n over NetBird needs only the remote-kill secret, not the gateway token.
        capability = capability or (request.method == "POST" and path == "/api/security/emergency-kill")
        ua = request.headers.get("user-agent", "")
        if loopback and path.startswith("/api"):
            device_registry.note_local(ua)
        # Network lock off: any mesh peer may call /api, and it counts as the phone being here.
        if not loopback and not capability and request.method != "OPTIONS" and path.startswith("/api") and not self.TOKEN_FILE.exists():
            remote_presence.note("mesh", "mesh")
        if loopback or capability or request.method == "OPTIONS" or not path.startswith("/api") or not self.TOKEN_FILE.exists():
            return await call_next(request)
        # Pairing never expires: the token file is re-read per request, and a read that fails (the
        # desktop rewriting it this instant) is retried, then answered 503, never a 401.
        token: str | None = None
        for attempt in range(3):
            try:
                token = self.TOKEN_FILE.read_text(encoding="utf-8").strip()
            except OSError:
                token = None
            if token or attempt == 2:
                break
            await asyncio.sleep(0.03)
        sent = request.headers.get("authorization", "")
        sent = sent[7:].strip() if sent.lower().startswith("bearer ") else request.headers.get("x-gateway-token", "")

        def _verdict(sent: str, token: str | None):
            # Off the event loop: noting a rotated shared token reads and writes devices.json.
            if token:
                device_registry.note_shared_token(token)
            return device_registry.authorize(sent, token)

        verdict, dev = await run_in_threadpool(_verdict, sent, token)
        if verdict == "shared":
            device_registry.note_shared(host, ua)
            remote_presence.note("shared", "shared")
            request.state.cc_device = {"id": "shared"}
            return await call_next(request)
        if verdict == "busy":
            return JSONResponse({"detail": "The gateway is busy for a moment; try again.", "code": "GATEWAY_BUSY"}, status_code=503, headers={"Retry-After": "2"})
        # Section pass: a per-device token (desktop Settings → Security → Where you're logged in).
        if dev is None:
            await run_in_threadpool(security_api.note_unknown_device, host, "on the mesh without a valid gateway token" if sent else "on the mesh with no gateway token", path)
            # Only TOKEN_REVOKED (signed out / rotated on the desktop) makes the phone ask to pair.
            code = {"missing": "TOKEN_MISSING", "revoked": "TOKEN_REVOKED"}.get(verdict, "TOKEN_UNKNOWN")
            return JSONResponse({"detail": "Gateway token required (network lock is on).", "code": code}, status_code=401)
        device_registry.seen(dev["id"], host, ua)
        remote_presence.note(dev["id"], dev.get("kind"))
        # Lock-screen quick launch: that token reaches a few routes only (lockscreen.py).
        if dev.get("scope") == lockscreen.SCOPE:
            if not lockscreen.allowed(request.method, path):
                return JSONResponse({"detail": {"code": "LOCKSCREEN", "message": "Unlock your phone for that."}}, status_code=403)
            request.state.lockscreen = True
        request.state.cc_device = dev
        return await call_next(request)


app.add_middleware(ZeroTrustMiddleware)

BASE_DIR = Path(__file__).parent.resolve()

# ─── Models ───────────────────────────────────────────────────────

class BrainUpdate(BaseModel):
    content: str

class SkillRunRequest(BaseModel):
    input: Optional[str] = ""
    agent: Optional[str] = "auto"

class ScheduleJobRequest(BaseModel):
    name: str
    skill: str
    cron: str
    enabled: bool = True

class SettingsUpdate(BaseModel):
    settings: dict

class BackupRestoreRequest(BaseModel):
    file: str

class ChatRequest(BaseModel):
    agent: str
    message: str

# ─── Helper Functions ─────────────────────────────────────────────

def read_file(path: Path):
    if not path.exists():
        return ""
    return path.read_text(encoding="utf-8")

def write_file(path: Path, content: str):
    path.write_text(content, encoding="utf-8")
    return True

def list_dir(path: Path):
    if not path.exists():
        return []
    return sorted([p.name for p in path.iterdir() if not p.name.startswith(".") and p.is_file()])

def get_timestamp():
    return datetime.now(timezone.utc).isoformat()

def append_audit(entry: dict):
    audit_file = BASE_DIR / "audit" / "audit.log"
    entry["timestamp"] = get_timestamp()
    entry["id"] = str(uuid.uuid4())[:8]
    with open(audit_file, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\n")

def safe_resolve(base: Path, user_path: str) -> Path:
    """Resolve a user-supplied path relative to base, preventing traversal."""
    resolved = (base / user_path).resolve()
    if not str(resolved).startswith(str(base.resolve())):
        raise HTTPException(400, "Invalid path")
    return resolved

def safe_extractall(tar: tarfile.TarFile, path: Path):
    """Extract tar archive with path traversal protection."""
    for member in tar.getmembers():
        member_path = (path / member.name).resolve()
        if not str(member_path).startswith(str(path.resolve())):
            raise HTTPException(400, f"Blocked path traversal: {member.name}")
    tar.extractall(path=path)

def validate_identifier(value: str, pattern: str, label: str = "name") -> str:
    """Reject path separators / traversal before using a value in a filesystem path."""
    if not value or not re.fullmatch(pattern, value):
        raise HTTPException(400, f"Invalid {label}")
    return value

# ─── Security Headers Middleware ─────────────────────────────────

class SecurityHeadersMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = message.get("headers", [])
                path = scope.get("path", "")
                # Play Place previews are meant to be framed (sandboxed) by the OS; their own CSP limits who.
                framable = path.startswith("/api/play-place/") and path.endswith("/preview")
                extra = [
                    (b"x-content-type-options", b"nosniff"),
                ] + ([] if framable else [(b"x-frame-options", b"DENY")]) + [
                    (b"x-xss-protection", b"1; mode=block"),
                    (b"strict-transport-security", b"max-age=31536000; includeSubDomains"),
                    (b"referrer-policy", b"strict-origin-when-cross-origin"),
                ]
                # Only add CSP for non-API routes (dashboard HTML)
                if path.startswith("/cc"):
                    # Command Center PWA: TradingView embed, Open-Meteo, live WebSocket, sandboxed previews.
                    extra.append((b"content-security-policy", (
                        b"default-src 'self'; "
                        b"script-src 'self' 'unsafe-inline' https://s3.tradingview.com; "
                        b"style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
                        b"font-src 'self' data: https://fonts.gstatic.com; "
                        b"img-src 'self' data: blob: https:; "
                        b"media-src 'self' blob: mediastream:; "
                        b"connect-src 'self' ws: wss: https://api.open-meteo.com https://geocoding-api.open-meteo.com; "
                        b"frame-src 'self' https://*.tradingview.com https://www.tradingview-widget.com; "
                        b"worker-src 'self'; frame-ancestors 'none'"
                    )))
                elif not path.startswith("/api/"):
                    csp = (
                        b"default-src 'self'; "
                        b"script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
                        b"style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; "
                        b"font-src 'self' https://fonts.gstatic.com; "
                        b"img-src 'self' data:; "
                        b"connect-src 'self' http://127.0.0.1:* http://localhost:*; "
                        b"frame-ancestors 'none'"
                    )
                    extra.append((b"content-security-policy", csp))
                message["headers"] = list(headers) + extra
            await send(message)

        await self.app(scope, receive, send_with_headers)

app.add_middleware(SecurityHeadersMiddleware)

# CORS, registered last so it is the OUTERMOST middleware (Starlette runs the last-added
# first): every response, including ZeroTrust's 401/403 and StepUp's 423, carries the CORS
# headers, so the webview / phone app can read the real status instead of a bare "CORS error".
DEV_ORIGIN_RE = r"^http://(localhost|127\.0\.0\.1):14[23][0-9]$"
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:8080", "http://localhost:8080",
        # Command Center ("command center/"): Vite dev, Tauri webview (Windows / macOS+Linux), PWA preview.
        # The phone loads the PWA from this server at /cc/ (same origin), so it needs no entry here.
        "http://localhost:1420", "http://tauri.localhost", "tauri://localhost", "http://localhost:4173",
    ],
    # Extra Vite dev ports on loopback (1420-1439): a second checkout or worktree runs its dev
    # server on 1422, 1430… and its window was silently cut off from every view while the Rust
    # heartbeat (no CORS) still said "Connected". Loopback only, this port band only.
    allow_origin_regex=DEV_ORIGIN_RE,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Agent Discovery (instant filesystem checks) ────────────────────

# CLI agents the gateway can run. claude / gemini / llm added in v5 (Phase 2 CLI hub).
# (A CLI that is not installed makes /api/chat return 503, never a fake 200 reply.)
AGENT_NAMES = ["opencode", "agy", "claude", "gemini", "llm"]


class AgentNotInstalled(Exception):
    """The requested agent's CLI isn't on this machine. Callers map this to HTTP 503 so
    clients (and the Command Center provider chain) treat it as a failure, never a reply."""

    def __init__(self, agent: str, reason: str | None = None):
        self.agent = agent
        self.reason = reason
        if reason:
            super().__init__(f"⚠ Agent '{agent}' CLI can't be started safely: {reason}")
        else:
            super().__init__(f"⚠ Agent '{agent}' CLI not installed. Install it and try again.")


def resolve_cli(name: str) -> str | None:
    """Full path to a CLI, including npm/uv shims (opencode.cmd, ~/.local/bin/llm.exe)."""
    found = shutil.which(name)
    if found:
        return found
    home = Path.home()
    for cand in (home / "AppData" / "Roaming" / "npm" / f"{name}.cmd", home / ".local" / "bin" / f"{name}.exe", home / ".local" / "bin" / name):
        if cand.exists():
            return str(cand)
    return None


def check_agent(name: str) -> dict:
    """Instant filesystem-based check. No subprocess needed. A CLI whose launcher safe_argv
    refuses (a batch file it can't unwrap) is offline with a `reason`, as /api/chat would 503."""
    try:
        path = resolve_cli(name) if name in AGENT_NAMES else None
        if not path:
            return {"name": name, "status": "offline"}
        safe_argv([path])
    except UnsafeLauncher as e:
        return {"name": name, "status": "offline", "reason": str(e)}
    except Exception:
        return {"name": name, "status": "offline"}
    return {"name": name, "status": "online"}

# ─── Routes: Status ───────────────────────────────────────────────

@app.get("/api/ping")
def ping():
    """Heartbeat for the Command Center's gateway-health indicator: no I/O, constant time."""
    return {"ok": True, "t": time.time()}


@app.get("/api/system/stats")
def get_system_stats():
    """Mortadella's CPU / RAM / GPU / VRAM / GPU temperature, for the phone's System widget."""
    import system_stats

    return system_stats.snapshot()


@app.get("/api/status")
def get_status():
    agents = [check_agent(a) for a in AGENT_NAMES]
    skills_dir = BASE_DIR / "skills"
    skills = [d.name for d in skills_dir.iterdir()
              if d.is_dir() and not d.name.startswith("_")] if skills_dir.exists() else []
    return {
        "status": "healthy",
        "agents": agents,
        "skills_count": len(skills),
        "uptime": time.time(),
        # True while the built-in engine's start-up load runs on its background thread. The gateway
        # answers within seconds now, so a launcher that should wait for Tony's model (before it
        # starts other GPU users) waits until this is false.
        "engine_booting": _engine_booting(),
    }


def _engine_booting() -> bool:
    try:
        import engine.api
        return engine.api.booting()
    except Exception:
        return False

# ─── Routes: Brain ────────────────────────────────────────────────

@app.get("/api/brain")
def list_brain():
    brain_dir = BASE_DIR / "brain"
    if not brain_dir.exists():
        return {}
    files = sorted([p.name for p in brain_dir.iterdir() if p.name.endswith(".md") and p.is_file()])
    brain_data = {}
    for f in files:
        path = brain_dir / f
        brain_data[f] = read_file(path)
    return brain_data

@app.get("/api/brain/{file_name}")
def get_brain_file(file_name: str):
    if ".." in file_name or "/" in file_name:
        raise HTTPException(400, "Invalid file name")
    path = BASE_DIR / "brain" / file_name
    if not path.exists() or path.is_dir():
        raise HTTPException(404, "File not found")
    return {"name": file_name, "content": read_file(path)}

@app.put("/api/brain/{file_name}")
def update_brain_file(file_name: str, data: BrainUpdate):
    if ".." in file_name or "/" in file_name:
        raise HTTPException(400, "Invalid file name")
    path = BASE_DIR / "brain" / file_name
    write_file(path, data.content)
    append_audit({"action": "brain_update", "file": file_name})
    return {"status": "ok", "file": file_name}

# ─── Routes: Skills ───────────────────────────────────────────────

@app.get("/api/skills")
def list_skills():
    skills = []
    for d in sorted((BASE_DIR / "skills").iterdir()):
        if d.is_dir() and not d.name.startswith("_"):
            skill_md = read_file(d / "SKILL.md")
            learnings = read_file(d / "learnings.md")
            eval_data = {}
            eval_path = d / "eval.json"
            if eval_path.exists():
                eval_data = json.loads(eval_path.read_text(encoding="utf-8"))
            score_history = []
            score_path = d / "score-history.json"
            if score_path.exists():
                score_history = json.loads(score_path.read_text(encoding="utf-8"))
            skills.append({
                "name": d.name,
                "description": skill_md[:200] if skill_md else "",
                "has_learnings": bool(learnings),
                "eval_criteria": eval_data.get("criteria", []),
                "scores": score_history,
            })
    return skills

@app.get("/api/skills/{name}")
def get_skill(name: str):
    validate_identifier(name, r"^[a-zA-Z0-9_-]+$", "skill name")
    path = BASE_DIR / "skills" / name
    if not path.exists():
        raise HTTPException(404, "Skill not found")
    return {
        "name": name,
        "skill": read_file(path / "SKILL.md"),
        "learnings": read_file(path / "learnings.md"),
        "eval": json.loads((path / "eval.json").read_text(encoding="utf-8")) if (path / "eval.json").exists() else {},
        "score_history": json.loads((path / "score-history.json").read_text(encoding="utf-8")) if (path / "score-history.json").exists() else [],
        "context": [f.name for f in (path / "context").iterdir()] if (path / "context").exists() else [],
    }

@app.post("/api/skills/{name}/run")
def run_skill(name: str, req: Optional[SkillRunRequest] = None):
    validate_identifier(name, r"^[a-zA-Z0-9_-]+$", "skill name")
    path = BASE_DIR / "skills" / name
    if not path.exists():
        raise HTTPException(404, "Skill not found")

    agent_choice = req.agent if req else "auto"
    skill_input = req.input if req else ""

    # Read skill files
    skill_md = read_file(path / "SKILL.md")
    learnings = read_file(path / "learnings.md")

    # Determine which agent based on skill type
    if agent_choice == "auto":
        devops_keywords = ["devops", "audit", "deploy", "k8s", "gcp", "infra", "terraform"]
        research_keywords = ["research", "synthesis", "analyze", "search", "compare"]
        if any(k in name for k in devops_keywords):
            agent_choice = "opencode"
        elif any(k in name for k in research_keywords):
            agent_choice = "agy"
        else:
            # Check SKILL.md for explicit agent assignment
            for line in skill_md.split('\n'):
                line = line.strip()
                if "Primary:" in line:
                    candidate = line.split(":")[-1].strip().lower()
                    if candidate in tuple(AGENT_NAMES):
                        agent_choice = candidate
                        break
            if agent_choice == "auto":
                agent_choice = "opencode"

    # Build prompt from skill instructions + learnings + user input
    prompt = f"Execute the '{name}' skill.\n\n"
    if skill_md:
        prompt += f"## Skill Instructions\n{skill_md}\n\n"
    if learnings and learnings.strip():
        prompt += f"## Past Learnings\n{learnings}\n\n"
    if skill_input:
        prompt += f"## User Input\n{skill_input}"

    run_id = str(uuid.uuid4())[:8]

    # Execute via agent
    try:
        response_text = execute_agent(agent_choice, prompt)
    except subprocess.TimeoutExpired:
        response_text = f"⏱ Skill '{name}' timed out on agent '{agent_choice}'."
    except AgentNotInstalled as e:
        # 503, and nothing is written to learnings.md: a missing CLI is not a skill run.
        raise HTTPException(503, str(e))
    except Exception as e:
        response_text = f"⚠ Error executing skill: {str(e)}"

    # Save output to learnings.md
    timestamp = get_timestamp()[:10]
    existing = read_file(path / "learnings.md")
    new_entry = (
        f"\n## {timestamp} (Run {run_id})\n"
        f"- Agent: {agent_choice}\n"
        f"- Input: {skill_input or '(none)'}\n"
        f"- Output: {response_text[:500]}\n"
    )
    write_file(path / "learnings.md", existing + new_entry)

    # Log execution
    append_audit({
        "action": "skill_run",
        "skill": name,
        "agent": agent_choice,
        "run_id": run_id,
        "output_preview": response_text[:100],
    })

    return {
        "status": "completed",
        "run_id": run_id,
        "skill": name,
        "agent": agent_choice,
        "output": response_text,
        "message": f"Skill '{name}' completed via {agent_choice}",
    }

@app.get("/api/skills/{name}/eval")
def get_skill_eval(name: str):
    validate_identifier(name, r"^[a-zA-Z0-9_-]+$", "skill name")
    path = BASE_DIR / "skills" / name / "score-history.json"
    if not path.exists():
        return {"scores": []}
    return {"scores": json.loads(path.read_text(encoding="utf-8"))}

# ─── Routes: Scheduler ────────────────────────────────────────────

@app.get("/api/scheduler/jobs")
def list_jobs():
    jobs_dir = BASE_DIR / "scheduler" / "jobs"
    jobs = []
    for f in sorted(jobs_dir.glob("*.json")):
        jobs.append(json.loads(f.read_text(encoding="utf-8")))
    return jobs

@app.post("/api/scheduler/jobs")
def create_job(job: ScheduleJobRequest):
    jobs_dir = BASE_DIR / "scheduler" / "jobs"
    jobs_dir.mkdir(parents=True, exist_ok=True)
    validate_identifier(job.name, r"^[a-zA-Z0-9 _-]+$", "job name")
    job_data = {
        "id": str(uuid.uuid4())[:8],
        "name": job.name,
        "skill": job.skill,
        "cron": job.cron,
        "enabled": job.enabled,
        "created": get_timestamp(),
        "last_run": None,
        "next_run": None,
    }
    (jobs_dir / f"{job.name.replace(' ', '_')}.json").write_text(
        json.dumps(job_data, indent=2), encoding="utf-8"
    )
    append_audit({"action": "job_created", "job": job.name})
    return job_data

@app.delete("/api/scheduler/jobs/{job_id}")
def delete_job(job_id: str):
    jobs_dir = BASE_DIR / "scheduler" / "jobs"
    for f in jobs_dir.glob("*.json"):
        data = json.loads(f.read_text(encoding="utf-8"))
        if data.get("id") == job_id:
            f.unlink()
            append_audit({"action": "job_deleted", "job_id": job_id})
            return {"status": "deleted"}
    raise HTTPException(404, "Job not found")

# ─── Routes: Audit ────────────────────────────────────────────────

@app.get("/api/audit")
def get_audit(limit: int = Query(100, le=500)):
    audit_file = BASE_DIR / "audit" / "audit.log"
    if not audit_file.exists():
        return {"entries": []}
    lines = audit_file.read_text(encoding="utf-8").strip().split("\n")
    entries = [json.loads(l) for l in lines if l.strip()]
    return {"entries": entries[-limit:]}

# ─── Routes: Cost Analytics ───────────────────────────────────────

@app.get("/api/cost")
def get_cost():
    cost_file = BASE_DIR / "data" / "cost-history.json"
    if not cost_file.exists():
        return {"entries": [], "daily_totals": {}, "monthly_projection": 0, "free_tier_alerts": []}
    return json.loads(cost_file.read_text(encoding="utf-8"))

@app.post("/api/cost/record")
def record_cost(data: dict):
    cost_file = BASE_DIR / "data" / "cost-history.json"
    cost_data = json.loads(cost_file.read_text(encoding="utf-8")) if cost_file.exists() else \
        {"entries": [], "daily_totals": {}, "monthly_projection": 0, "free_tier_alerts": []}
    cost_data["entries"].append({
        "timestamp": get_timestamp(),
        "agent": data.get("agent", "unknown"),
        "tokens": data.get("tokens", 0),
        "cost": data.get("cost", 0.0),
        "model": data.get("model", "unknown"),
    })
    cost_file.write_text(json.dumps(cost_data, indent=2), encoding="utf-8")
    return {"status": "recorded"}

# ─── Routes: Registry/Plugins ─────────────────────────────────────

@app.get("/api/plugins")
def list_plugins():
    reg_file = BASE_DIR / "registry" / "plugins.json"
    if not reg_file.exists():
        return {"plugins": []}
    return json.loads(reg_file.read_text(encoding="utf-8"))

@app.post("/api/plugins/install")
def install_plugin(data: dict):
    name = data.get("name", "").strip()
    if not name:
        raise HTTPException(400, "Plugin name required")
    reg_file = BASE_DIR / "registry" / "plugins.json"
    reg = json.loads(reg_file.read_text(encoding="utf-8")) if reg_file.exists() else {"plugins": []}
    if any(p["name"] == name for p in reg["plugins"]):
        return {"status": "already_installed"}
    reg["plugins"].append({
        "name": name,
        "installed": get_timestamp(),
        "version": "1.0",
    })
    reg_file.write_text(json.dumps(reg, indent=2), encoding="utf-8")
    append_audit({"action": "plugin_installed", "plugin": name})
    return {"status": "installed", "plugin": name}

# ─── Routes: Backup ───────────────────────────────────────────────

@app.get("/api/backups")
def list_backups():
    backup_dir = BASE_DIR / "backups"
    backups = []
    for f in sorted(backup_dir.glob("*.tar.gz"), reverse=True):
        backups.append({
            "name": f.name,
            "size": f.stat().st_size,
            "created": datetime.fromtimestamp(f.stat().st_mtime).isoformat(),
        })
    return backups

@app.post("/api/backup")
def create_backup():
    backup_dir = BASE_DIR / "backups"
    backup_dir.mkdir(exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_file = backup_dir / f"agentic-os-{ts}.tar.gz"
    with tarfile.open(backup_file, "w:gz") as tar:
        for dir_name in ["brain", "skills", "agents", "registry", "standards", "prompts"]:
            d = BASE_DIR / dir_name
            if d.exists():
                tar.add(d, arcname=dir_name)
    append_audit({"action": "backup_created", "file": backup_file.name})
    return {"status": "ok", "file": backup_file.name, "size": backup_file.stat().st_size}

@app.post("/api/backup/restore")
def restore_backup(data: BackupRestoreRequest):
    validate_identifier(data.file, r"^agentic-os-\d{8}_\d{6}\.tar\.gz$", "backup file")
    backup_file = BASE_DIR / "backups" / data.file
    if not backup_file.exists():
        raise HTTPException(404, "Backup file not found")
    with tarfile.open(backup_file, "r:gz") as tar:
        safe_extractall(tar, BASE_DIR)
    append_audit({"action": "backup_restored", "file": data.file})
    return {"status": "restored"}

# ─── Routes: Prompts ──────────────────────────────────────────────

@app.get("/api/prompts")
def list_prompts():
    prompts_dir = BASE_DIR / "prompts"
    prompts = {}
    for f in sorted(prompts_dir.glob("*.md")):
        prompts[f.stem] = read_file(f)
    return prompts

# ─── Routes: Settings ─────────────────────────────────────────────

@app.get("/api/settings")
def get_settings():
    sf = BASE_DIR / "data" / "settings.json"
    if not sf.exists():
        return {}
    data = json.loads(sf.read_text(encoding="utf-8"))
    # Mask sensitive values
    if "api_keys" in data:
        data["api_keys"] = {k: v[:4] + "****" if len(v) > 8 else "****" for k, v in data["api_keys"].items()}
    return data

@app.put("/api/settings")
def update_settings(data: SettingsUpdate):
    sf = BASE_DIR / "data" / "settings.json"
    # Merge with existing
    existing = json.loads(sf.read_text(encoding="utf-8")) if sf.exists() else {}
    existing.update(data.settings)
    sf.write_text(json.dumps(existing, indent=2), encoding="utf-8")
    append_audit({"action": "settings_updated"})
    return {"status": "ok"}

# ─── Routes: Webhooks & Scheduler Events (v3.0) ─────────────────

@app.post("/api/webhook")
def webhook_receiver(data: dict):
    """Generic webhook receiver — triggers skill execution by event type."""
    event_type = data.get("event", data.get("type", "unknown"))
    skill_name = data.get("skill", "")
    payload = data.get("payload", {})
    if skill_name:
        from scheduler.scheduler import run_skill
        result = run_skill(skill_name, trigger=f"webhook:{event_type}", input_text=json.dumps(payload))
        append_audit({"action": "webhook_received", "event": event_type, "skill": skill_name})
        return {"status": "processed", "event": event_type, "skill": skill_name, "result": result}
    append_audit({"action": "webhook_received", "event": event_type})
    return {"status": "received", "event": event_type}

# ─── Instagram Webhooks (Meta Graph API) ─────────────────────────
# Public via an ngrok tunnel; ZeroTrustMiddleware confines tunnelled traffic to /webhook/*.

def _dotenv_value(key: str) -> str:
    """Read a key from the environment, falling back to the project .env (read per call)."""
    if os.environ.get(key):
        return os.environ[key]
    env_file = BASE_DIR / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            k, sep, v = line.partition("=")
            if sep and k.strip() == key:
                return v.strip().strip('"').strip("'")
    return ""


@app.get("/webhook/instagram")
def instagram_webhook_verify(request: Request):
    """Meta verification handshake: echo hub.challenge when the verify token matches."""
    import hmac
    q = request.query_params
    expected = _dotenv_value("INSTAGRAM_VERIFY_TOKEN")
    sent = q.get("hub.verify_token", "")
    if q.get("hub.mode") == "subscribe" and expected and hmac.compare_digest(sent.encode(), expected.encode()):
        append_audit({"action": "instagram_webhook_verified"})
        return Response(content=q.get("hub.challenge", ""), media_type="text/plain", status_code=200)
    return Response(content="Forbidden", media_type="text/plain", status_code=403)


@app.post("/webhook/instagram")
async def instagram_webhook_event(request: Request):
    """Receive Instagram webhook events, log them, and ack with 200."""
    import hmac, hashlib
    body = await request.body()
    # If INSTAGRAM_APP_SECRET is set, require a valid X-Hub-Signature-256 from Meta.
    secret = _dotenv_value("INSTAGRAM_APP_SECRET")
    if secret:
        sig = request.headers.get("x-hub-signature-256", "")
        good = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig.encode(), good.encode()):
            return Response(content="Invalid signature", media_type="text/plain", status_code=403)
    try:
        payload = json.loads(body or b"{}")
    except ValueError:
        payload = {"raw": body.decode("utf-8", "replace")[:4000]}
    log_dir = BASE_DIR / "data" / "instagram"
    log_dir.mkdir(parents=True, exist_ok=True)
    with open(log_dir / "webhook-events.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps({"received_at": get_timestamp(), "payload": payload}) + "\n")
    print(f"[instagram webhook] {json.dumps(payload)[:500]}")
    append_audit({"action": "instagram_webhook_event", "object": payload.get("object") if isinstance(payload, dict) else None})
    return Response(content="EVENT_RECEIVED", media_type="text/plain", status_code=200)

@app.get("/api/scheduler/events")
def get_scheduler_events(limit: int = Query(50, le=200)):
    from scheduler.scheduler import get_history
    return {"events": get_history(limit=limit)}

@app.post("/api/scheduler/trigger/{job_id}")
def trigger_job(job_id: str):
    from scheduler.scheduler import get_job_by_id, run_skill
    job = get_job_by_id(job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    result = run_skill(job["skill"], trigger="manual")
    append_audit({"action": "job_triggered", "job_id": job_id, "skill": job["skill"]})
    return result

@app.post("/api/webhook/generic")
def generic_webhook(data: dict):
    """Catch-all webhook receiver for external tool integrations."""
    source = data.get("source", "unknown")
    event = data.get("event", data.get("action", "trigger"))
    skill = data.get("skill", "")
    if skill:
        from scheduler.scheduler import run_skill
        run_skill(skill, trigger=f"webhook:{source}:{event}")
        append_audit({"action": "generic_webhook", "source": source, "event": event, "skill": skill})
    return {"status": "ok", "source": source, "event": event}

# ─── Routes: Memory Search & Auto-Skill Generator (v3.0) ─────────

@app.get("/api/memory/search")
def memory_search(q: str = Query(""), limit: int = Query(20, le=100)):
    from brain.memory_search import search, extract_entities
    results = search(q, limit) if q else []
    entities = extract_entities(q) if q else []
    return {"results": results, "entities": entities, "query": q}

@app.post("/api/memory/reindex")
def memory_reindex():
    from brain.memory_search import reindex_all
    reindex_all()
    append_audit({"action": "memory_reindexed"})
    return {"status": "reindexed"}

@app.get("/api/memory/entities")
def list_entities(entity_type: str = "", limit: int = Query(50, le=200)):
    from brain.memory_search import get_entities
    return {"entities": get_entities(entity_type=entity_type, limit=limit)}

@app.get("/api/memory/graph")
def memory_graph():
    """Knowledge graph of memory files, skills, and extracted entities (v4.0)."""
    try:
        from brain.memory_search import build_graph
        graph = build_graph()
        append_audit({"action": "memory_graph_viewed", "nodes": graph["stats"]["nodes"]})
        return graph
    except Exception as e:
        return {"nodes": [], "edges": [], "stats": {"nodes": 0, "edges": 0}, "error": str(e)}

@app.post("/api/skills/generate")
def generate_skill(data: dict):
    """Auto-generate a SKILL.md from a natural language description."""
    name = data.get("name", "").strip().lower().replace(" ", "-")
    description = data.get("description", "").strip()
    if not name or not description:
        raise HTTPException(400, "Both 'name' and 'description' are required")
    if not re.match(r'^[a-z0-9-]+$', name):
        raise HTTPException(400, "Skill name must be alphanumeric with hyphens")
    skill_dir = BASE_DIR / "skills" / name
    if skill_dir.exists():
        raise HTTPException(409, "Skill already exists")
    skill_dir.mkdir(parents=True)
    (skill_dir / "context").mkdir(exist_ok=True)
    skill_md = f"""# {description}

{description}

## Usage
Generate this skill by running it with appropriate input.

## Input
- Natural language description of what to do

## Output
- Executed task result

## Primary: opencode
"""
    (skill_dir / "SKILL.md").write_text(skill_md, encoding="utf-8")
    (skill_dir / "learnings.md").write_text(f"# {name}\n\nAuto-generated skill.\n", encoding="utf-8")
    eval_data = {"criteria": ["completeness", "accuracy", "efficiency"], "weights": [0.4, 0.3, 0.3]}
    (skill_dir / "eval.json").write_text(json.dumps(eval_data, indent=2), encoding="utf-8")
    (skill_dir / "score-history.json").write_text("[]", encoding="utf-8")
    append_audit({"action": "skill_generated", "name": name, "description": description})
    return {"status": "created", "name": name, "skill": skill_md}

# ─── Routes: Error Tracking (v3.0) ───────────────────────────────

ERROR_LOG_FILE = BASE_DIR / "data" / "error-log.json"

def log_error(source: str, message: str, category: str = "general", details: dict = None):
    errors = []
    if ERROR_LOG_FILE.exists():
        errors = json.loads(ERROR_LOG_FILE.read_text(encoding="utf-8"))
    errors.append({
        "id": str(uuid.uuid4())[:8],
        "source": source,
        "message": message,
        "category": category,
        "details": details or {},
        "timestamp": get_timestamp(),
    })
    if len(errors) > 500:
        errors = errors[-500:]
    ERROR_LOG_FILE.write_text(json.dumps(errors, indent=2), encoding="utf-8")

@app.get("/api/errors")
def get_errors(limit: int = Query(50, le=200), category: str = ""):
    if not ERROR_LOG_FILE.exists():
        return {"errors": []}
    errors = json.loads(ERROR_LOG_FILE.read_text(encoding="utf-8"))
    if category:
        errors = [e for e in errors if e.get("category") == category]
    return {"errors": errors[-limit:]}

@app.delete("/api/errors")
def clear_errors():
    if ERROR_LOG_FILE.exists():
        ERROR_LOG_FILE.write_text("[]", encoding="utf-8")
    return {"status": "cleared"}

@app.post("/api/errors/report")
def report_error(data: dict):
    log_error(
        source=data.get("source", "unknown"),
        message=data.get("message", ""),
        category=data.get("category", "general"),
        details=data.get("details"),
    )
    return {"status": "reported"}

# ─── Circuit Breaker (v3.0) ──────────────────────────────────────

CIRCUIT_BREAKER_FILE = BASE_DIR / "data" / "circuit-breaker.json"

def _get_circuit_state() -> dict:
    if CIRCUIT_BREAKER_FILE.exists():
        return json.loads(CIRCUIT_BREAKER_FILE.read_text(encoding="utf-8"))
    return {"agents": {}, "threshold": 3, "recovery_timeout": 300}

def _save_circuit_state(state: dict):
    CIRCUIT_BREAKER_FILE.write_text(json.dumps(state, indent=2), encoding="utf-8")

@app.get("/api/circuit-breaker")
def get_circuit_breaker():
    state = _get_circuit_state()
    now = time.time()
    for agent, cb in state.get("agents", {}).items():
        if cb.get("state") == "open" and now - cb.get("opened_at", 0) > state.get("recovery_timeout", 300):
            cb["state"] = "half-open"
    return state

@app.post("/api/circuit-breaker/trip")
def trip_circuit_breaker(data: dict):
    agent = data.get("agent", "")
    if agent not in AGENT_NAMES:
        raise HTTPException(400, "Invalid agent")
    state = _get_circuit_state()
    if agent not in state["agents"]:
        state["agents"][agent] = {"state": "closed", "failures": 0, "opened_at": None}
    cb = state["agents"][agent]
    cb["failures"] = cb.get("failures", 0) + 1
    if cb["failures"] >= state["threshold"]:
        cb["state"] = "open"
        cb["opened_at"] = time.time()
    _save_circuit_state(state)
    append_audit({"action": "circuit_tripped", "agent": agent, "failures": cb["failures"]})
    return {"agent": agent, "state": cb["state"], "failures": cb["failures"]}

@app.post("/api/circuit-breaker/reset")
def reset_circuit_breaker(data: dict):
    agent = data.get("agent", "")
    if agent not in AGENT_NAMES:
        raise HTTPException(400, "Invalid agent")
    state = _get_circuit_state()
    state["agents"][agent] = {"state": "closed", "failures": 0, "opened_at": None}
    _save_circuit_state(state)
    return {"agent": agent, "state": "closed"}

# ─── Routes: Standards ────────────────────────────────────────────

@app.get("/api/standards")
def list_standards():
    std_dir = BASE_DIR / "standards"
    if not std_dir.exists():
        return {"standards": []}
    standards = []
    index_file = std_dir / "index.yml"
    index_content = read_file(index_file)
    for f in std_dir.glob("*.md"):
        standards.append({
            "name": f.stem,
            "content": read_file(f),
        })
    return {"standards": standards, "index": index_content}

@app.post("/api/standards/discover")
def discover_standards():
    # Stub: scans codebase for patterns
    append_audit({"action": "standards_discovery_run"})
    return {"status": "discovery_started", "message": "Scanning codebase for patterns..."}

# ─── Routes: Chat ─────────────────────────────────────────────────

CHAT_HISTORY_FILE = BASE_DIR / "data" / "chat-history.json"

def load_chat_history():
    if not CHAT_HISTORY_FILE.exists():
        return {"messages": []}
    try:
        data = json.loads(CHAT_HISTORY_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict) and "messages" in data:
            return data
    except (json.JSONDecodeError, TypeError):
        pass
    return {"messages": []}

def save_chat_message(msg: dict):
    history = load_chat_history()
    history.setdefault("messages", []).append(msg)
    if len(history["messages"]) > 200:
        history["messages"] = history["messages"][-200:]
    CHAT_HISTORY_FILE.write_text(json.dumps(history, indent=2), encoding="utf-8")

class UnsafeLauncher(FileNotFoundError):
    """The CLI exists, but only as a batch file safe_argv can't unwrap: running it would hand
    the arguments (prompt text) to cmd.exe. Callers report this reason, not "not installed"."""


def safe_argv(args: list) -> list:
    """Turn ["opencode", ...] into an argv that is safe to exec on this OS.

    On Windows, CreateProcess only finds `.exe` files, so npm-installed CLIs
    (`opencode.cmd` shims) would raise FileNotFoundError. Running the `.cmd`
    directly is not an option either: cmd.exe re-parses the arguments, so
    prompt text containing & | % or quotes could run commands. Instead, an
    npm cmd-shim is unwrapped to `node <script>` (or the native .exe it
    points to), which keeps arguments out of cmd.exe entirely.
    """
    if os.name != "nt":
        return args
    exe = shutil.which(args[0])
    if exe is None:
        raise FileNotFoundError(args[0])
    if not exe.lower().endswith((".cmd", ".bat")):
        return [exe] + args[1:]
    shim = Path(exe)
    m = re.search(r'"%dp0%\\([^"]+)"\s+%\*',
                  shim.read_text(encoding="utf-8", errors="replace"))
    if m:
        target = shim.parent / m.group(1)
        if target.exists():
            if target.suffix.lower() == ".exe":
                return [str(target)] + args[1:]
            # The npm shim's own order: a node.exe beside it first, then node on PATH.
            beside = shim.parent / "node.exe"
            node = str(beside) if beside.exists() else shutil.which("node")
            if node:
                return [node, str(target)] + args[1:]
            raise UnsafeLauncher(
                f"{exe} is an npm launcher but node.exe was not found (beside it or on PATH)"
            )
    raise UnsafeLauncher(
        f"{args[0]} resolves to a batch file ({exe}) that cannot be run safely; "
        "install a native .exe build of it instead"
    )

def run_cli(args: list, timeout: int = 30, stdin_text: str | None = None) -> tuple:
    # stdin=DEVNULL: CLIs that hit a first-run prompt must fail fast,
    # not hang or read EOF mid-prompt. UTF-8 with replace: Windows consoles
    # default to cp1252 and choke on box-drawing glyphs.
    # Windows: CreateProcess ignores PATHEXT, so "opencode" (really opencode.cmd) raised
    # FileNotFoundError → "CLI not installed". Resolve the real path first.
    # safe_argv: an npm .cmd shim runs as `node <script>`, never through cmd.exe (which would
    # re-parse prompt text with & | % in it); other batch files are refused.
    exe = resolve_cli(args[0]) or args[0]
    r = subprocess.run(safe_argv([exe, *args[1:]]), capture_output=True, text=True, timeout=timeout,
                       input=stdin_text, stdin=None if stdin_text is not None else subprocess.DEVNULL,
                       encoding="utf-8", errors="replace", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return r.returncode, r.stdout, r.stderr

def execute_agent(agent: str, message: str) -> str:
    """Run one CLI agent. Raises AgentNotInstalled when its CLI is missing (never returns
    that as text: a 200 "⚠ Agent … not installed" body used to be shown as a real reply)."""
    if agent in AGENT_NAMES and not resolve_cli(agent):
        raise AgentNotInstalled(agent)
    try:
        if agent == "opencode":
            try:
                code, out, err = run_cli(["opencode", "run", "--format", "json", message], timeout=180)
            except subprocess.TimeoutExpired:
                return f"⏱ Agent 'opencode' timed out.\n\nOpenCode's model is taking too long. Try running `opencode run \"{message[:60]}\"` directly in your terminal.\n\n**Message:** {message[:100]}"
            if code == 0:
                response_text = ""
                for line in (out or "").split('\n'):
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        event = json.loads(line)
                        if event.get("type") == "text":
                            text = event.get("part", {}).get("text", "")
                            if text:
                                response_text += text + "\n"
                    except (json.JSONDecodeError, KeyError):
                        continue
                if response_text:
                    return response_text.strip()
                return f"**opencode**\n\nProcessed your message.\n\n**Message:** {message[:100]}"
            err_msg = (err or "").strip()
            return err_msg or f"opencode returned exit code {code}"

        elif agent == "agy":
            try:
                code, out, err = run_cli(["agy", "--print", message], timeout=60)
            except subprocess.TimeoutExpired:
                return f"**agy timed out.**\n\nTry running `agy --print \"{message[:60]}\"` directly."
            combined = ((err or "") + " " + (out or "")).strip()
            if code == 0:
                return (out or "").strip() or f"**agy**\n\nProcessed your query."
            if "auth" in combined.lower() or "login" in combined.lower() or "api key" in combined.lower():
                return f"**agy needs auth**\n\nRun `agy login` to authenticate.\n\n**Details:** {combined[:200]}"
            return combined or f"agy returned exit code {code}"

        elif agent in ("claude", "gemini", "llm"):
            # Prompt goes on stdin (never the command line); plain-text output.
            cmd = {"claude": ["claude", "-p", "--output-format", "text"], "gemini": ["gemini"], "llm": ["llm", "prompt"]}[agent]
            code, out, err = run_cli(cmd, timeout=240, stdin_text=message)
            if code == 0 and (out or "").strip():
                return out.strip()
            detail = ((err or "") + " " + (out or "")).strip()
            hint = {"claude": "Run `claude` once to sign in.", "gemini": "Run `gemini` once to sign in.", "llm": "Set a key: `llm keys set anthropic` (or gemini), or pick a model with `llm models default`."}[agent]
            return f"**{agent} failed** (exit {code}). {hint} — {detail[:300]}"

        else:
            return f"Unknown agent: {agent}"
    except subprocess.TimeoutExpired:
        return f"⏱ Agent '{agent}' timed out.\n\nRun `{agent} --help` in your terminal for CLI usage.\n\n**Message:** {message[:100]}"
    except UnsafeLauncher as e:
        raise AgentNotInstalled(agent, str(e))
    except FileNotFoundError:
        raise AgentNotInstalled(agent)
    except Exception as e:
        return f"⚠ Error communicating with {agent}: {str(e)}"

@app.post("/api/chat")
def chat(req: ChatRequest):
    agent = req.agent.lower().strip()
    if agent not in AGENT_NAMES:
        raise HTTPException(400, f"Agent must be one of: {', '.join(AGENT_NAMES)}")
    message = (req.message or "").strip()
    if not message:
        raise HTTPException(400, "Message cannot be empty")
    if len(message) > 10000:
        raise HTTPException(400, "Message too long (max 10000 characters)")

    user_msg = {
        "id": str(uuid.uuid4())[:8],
        "role": "user",
        "agent": agent,
        "content": message,
        "timestamp": get_timestamp(),
    }
    try:
        response_text = execute_agent(agent, message)
    except AgentNotInstalled as e:
        # 503 (not 200): the Command Center chain must fall through, not speak this.
        raise HTTPException(503, str(e))
    save_chat_message(user_msg)

    agent_msg = {
        "id": str(uuid.uuid4())[:8],
        "role": "assistant",
        "agent": agent,
        "content": response_text,
        "timestamp": get_timestamp(),
    }
    save_chat_message(agent_msg)

    append_audit({"action": "chat_message", "agent": agent, "msg_preview": message[:50]})

    return {"status": "ok", "response": agent_msg}

@app.get("/api/chat/history")
def get_chat_history(q: str = Query(""), agent: str = Query(""), limit: int = Query(200, le=1000)):
    """Chat history with optional search/filter (v4.0)."""
    history = load_chat_history()
    messages = history.get("messages", [])
    if q:
        ql = q.lower()
        messages = [m for m in messages if ql in m.get("content", "").lower()]
    if agent:
        messages = [m for m in messages if m.get("agent") == agent]
    if limit:
        messages = messages[-limit:]
    return {"messages": messages, "total": len(messages), "query": q, "agent": agent}

# ─── Routes: Chat File Attachments (v4.0) ─────────────────────────

UPLOAD_DIR = BASE_DIR / "data" / "uploads"
UPLOAD_MAX_BYTES = 2 * 1024 * 1024  # 2 MB
UPLOAD_TTL_HOURS = 24
ALLOWED_UPLOAD_EXTENSIONS = {
    ".txt", ".md", ".log", ".json", ".yml", ".yaml", ".csv", ".py",
    ".js", ".ts", ".sh", ".toml", ".ini", ".env", ".cfg", ".xml",
    ".html", ".css", ".go", ".rs", ".sql", ".tsx", ".jsx",
}

def _cleanup_uploads(force: bool = False):
    """Delete upload files older than the TTL (24h)."""
    if not UPLOAD_DIR.exists():
        return
    now = time.time()
    for f in UPLOAD_DIR.glob("*"):
        try:
            if force or now - f.stat().st_mtime > UPLOAD_TTL_HOURS * 3600:
                f.unlink(missing_ok=True)
        except OSError:
            pass

@app.post("/api/chat/upload")
async def chat_upload(
    agent: str = Form(...),
    message: str = Form(""),
    file: UploadFile = File(...),
):
    """Chat with an optional file attachment (multipart/form-data, v4.0)."""
    agent = agent.lower().strip()
    if agent not in AGENT_NAMES:
        raise HTTPException(400, f"Agent must be one of: {', '.join(AGENT_NAMES)}")

    raw = await file.read(UPLOAD_MAX_BYTES + 1)
    if len(raw) > UPLOAD_MAX_BYTES:
        raise HTTPException(413, "File too large (max 2 MB)")
    filename = (file.filename or "attachment.txt").strip().replace("\\", "/").split("/")[-1]
    if not re.match(r"^[A-Za-z0-9._-]+$", filename):
        raise HTTPException(400, "Invalid file name")
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_UPLOAD_EXTENSIONS:
        raise HTTPException(400, f"File type .{ext} not allowed")

    # The agent CLI runs for up to ~180 s, and the upload/history/audit writes block too. :8080 and
    # :8443 share one event loop, so doing this inline stalled every gateway request: use a worker thread.
    return await run_in_threadpool(_chat_upload_run, agent, message, filename, raw)


def _chat_upload_run(agent: str, message: str, filename: str, raw: bytes) -> dict:
    """The blocking half of /api/chat/upload (validated input): store, ask the agent, log."""
    _cleanup_uploads()
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    safe_name = f"{uuid.uuid4().hex[:8]}_{filename}"
    upload_path = UPLOAD_DIR / safe_name
    upload_path.write_bytes(raw)
    append_audit({"action": "chat_upload", "file": filename, "size": len(raw)})

    # Prepend file content to the message so the agent can read it
    try:
        text = raw.decode("utf-8", errors="replace")[:50000]
    except Exception:
        text = "[binary file — content not readable as text]"
    attachment_block = f"--- File: {filename} ---\n{text}\n--- End {filename} ---"
    message = (message or "").strip()
    full_message = f"{attachment_block}\n\n{message}" if message else attachment_block

    # Reuse the standard chat flow
    user_msg = {
        "id": str(uuid.uuid4())[:8],
        "role": "user",
        "agent": agent,
        "content": full_message,
        "timestamp": get_timestamp(),
    }
    try:
        response_text = execute_agent(agent, full_message)
    except AgentNotInstalled as e:
        raise HTTPException(503, str(e))
    save_chat_message(user_msg)
    agent_msg = {
        "id": str(uuid.uuid4())[:8],
        "role": "assistant",
        "agent": agent,
        "content": response_text,
        "timestamp": get_timestamp(),
    }
    save_chat_message(agent_msg)
    append_audit({"action": "chat_message", "agent": agent, "msg_preview": (message or filename)[:50]})
    return {"status": "ok", "response": agent_msg, "file": filename, "saved_as": safe_name}

# ═══════════════════════════════════════════════════════════════════
# v2.0 — New Feature Endpoints
# ═══════════════════════════════════════════════════════════════════

# ─── Models ─────────────────────────────────────────────────────

class KanbanTaskCreate(BaseModel):
    title: str
    body: str = ""
    status: str = "triage"
    priority: str = "medium"
    assignee: str = ""

class KanbanTaskUpdate(BaseModel):
    title: Optional[str] = None
    body: Optional[str] = None
    status: Optional[str] = None
    priority: Optional[str] = None
    assignee: Optional[str] = None

class KanbanComplete(BaseModel):
    summary: str = ""

class KanbanBlock(BaseModel):
    reason: str = ""

class KanbanCommentCreate(BaseModel):
    message: str

class KanbanLinkCreate(BaseModel):
    parent_id: str
    child_id: str

class GoalCreate(BaseModel):
    title: str
    description: str = ""
    category: str = "general"
    target_date: str = ""

class GoalUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    category: Optional[str] = None
    target_date: Optional[str] = None
    progress: Optional[int] = None
    status: Optional[str] = None

class JournalSave(BaseModel):
    content: str

class RouterSuggest(BaseModel):
    task: str

class RouterRoute(BaseModel):
    task: str
    agent: str

# ─── Data Helpers ───────────────────────────────────────────────

KANBAN_DIR = BASE_DIR / "data" / "kanban"
GOALS_FILE = BASE_DIR / "data" / "goals.json"
JOURNAL_DIR = BASE_DIR / "brain" / "journal"

def ensure_dir(d: Path):
    d.mkdir(parents=True, exist_ok=True)

def load_kanban_tasks():
    ensure_dir(KANBAN_DIR)
    tasks = []
    for f in sorted(KANBAN_DIR.glob("*.json")):
        tasks.append(json.loads(f.read_text(encoding="utf-8")))
    return tasks

def save_kanban_task(task: dict):
    ensure_dir(KANBAN_DIR)
    validate_identifier(str(task["id"]), r"^[a-zA-Z0-9_-]+$", "task id")
    (KANBAN_DIR / f"{task['id']}.json").write_text(json.dumps(task, indent=2), encoding="utf-8")

def load_goals():
    if GOALS_FILE.exists():
        return json.loads(GOALS_FILE.read_text(encoding="utf-8"))
    return []

def save_goals(goals: list):
    GOALS_FILE.write_text(json.dumps(goals, indent=2), encoding="utf-8")

# ─── Routes: Kanban Board (13 endpoints) ────────────────────────

@app.get("/api/kanban/board")
def kanban_board(status: Optional[str] = None):
    try:
        tasks = load_kanban_tasks()
        if status:
            tasks = [t for t in tasks if t.get("status") == status]
        columns = {"triage": [], "todo": [], "ready": [], "in_progress": [], "blocked": [], "done": []}
        for t in tasks:
            s = t.get("status", "triage")
            if s in columns:
                columns[s].append(t)
        return {"columns": columns, "total": len(tasks)}
    except Exception as e:
        return {"error": str(e), "columns": {}, "total": 0}

@app.get("/api/kanban/tasks/{task_id}")
def kanban_get_task(task_id: str):
    validate_identifier(task_id, r"^[a-zA-Z0-9_-]+$", "task id")
    path = KANBAN_DIR / f"{task_id}.json"
    if not path.exists():
        raise HTTPException(404, "Task not found")
    return json.loads(path.read_text(encoding="utf-8"))

@app.post("/api/kanban/tasks")
def kanban_create_task(data: KanbanTaskCreate):
    try:
        task = {
            "id": str(uuid.uuid4())[:8],
            "title": data.title,
            "body": data.body,
            "status": data.status,
            "priority": data.priority,
            "assignee": data.assignee,
            "comments": [],
            "links": [],
            "created": get_timestamp(),
            "updated": get_timestamp(),
        }
        save_kanban_task(task)
        append_audit({"action": "kanban_task_created", "title": data.title})
        return task
    except Exception as e:
        raise HTTPException(500, str(e))

@app.patch("/api/kanban/tasks/{task_id}")
def kanban_update_task(task_id: str, data: KanbanTaskUpdate):
    validate_identifier(task_id, r"^[a-zA-Z0-9_-]+$", "task id")
    path = KANBAN_DIR / f"{task_id}.json"
    if not path.exists():
        raise HTTPException(404, "Task not found")
    task = json.loads(path.read_text(encoding="utf-8"))
    for field in ["title", "body", "status", "priority", "assignee"]:
        val = getattr(data, field, None)
        if val is not None:
            task[field] = val
    task["updated"] = get_timestamp()
    save_kanban_task(task)
    append_audit({"action": "kanban_task_updated", "task_id": task_id})
    return task

@app.post("/api/kanban/tasks/{task_id}/complete")
def kanban_complete_task(task_id: str, data: KanbanComplete):
    validate_identifier(task_id, r"^[a-zA-Z0-9_-]+$", "task id")
    path = KANBAN_DIR / f"{task_id}.json"
    if not path.exists():
        raise HTTPException(404, "Task not found")
    task = json.loads(path.read_text(encoding="utf-8"))
    task["status"] = "done"
    task["summary"] = data.summary
    task["completed_at"] = get_timestamp()
    task["updated"] = get_timestamp()
    save_kanban_task(task)
    append_audit({"action": "kanban_task_completed", "task_id": task_id})
    return task

@app.post("/api/kanban/tasks/{task_id}/block")
def kanban_block_task(task_id: str, data: KanbanBlock):
    validate_identifier(task_id, r"^[a-zA-Z0-9_-]+$", "task id")
    path = KANBAN_DIR / f"{task_id}.json"
    if not path.exists():
        raise HTTPException(404, "Task not found")
    task = json.loads(path.read_text(encoding="utf-8"))
    task["status"] = "blocked"
    task["block_reason"] = data.reason
    task["updated"] = get_timestamp()
    save_kanban_task(task)
    append_audit({"action": "kanban_task_blocked", "task_id": task_id})
    return task

@app.post("/api/kanban/tasks/{task_id}/unblock")
def kanban_unblock_task(task_id: str):
    validate_identifier(task_id, r"^[a-zA-Z0-9_-]+$", "task id")
    path = KANBAN_DIR / f"{task_id}.json"
    if not path.exists():
        raise HTTPException(404, "Task not found")
    task = json.loads(path.read_text(encoding="utf-8"))
    task["status"] = "ready"
    task["block_reason"] = ""
    task["updated"] = get_timestamp()
    save_kanban_task(task)
    append_audit({"action": "kanban_task_unblocked", "task_id": task_id})
    return task

@app.post("/api/kanban/tasks/{task_id}/comments")
def kanban_add_comment(task_id: str, data: KanbanCommentCreate):
    validate_identifier(task_id, r"^[a-zA-Z0-9_-]+$", "task id")
    path = KANBAN_DIR / f"{task_id}.json"
    if not path.exists():
        raise HTTPException(404, "Task not found")
    task = json.loads(path.read_text(encoding="utf-8"))
    comment = {
        "id": str(uuid.uuid4())[:8],
        "message": data.message,
        "timestamp": get_timestamp(),
    }
    task.setdefault("comments", []).append(comment)
    task["updated"] = get_timestamp()
    save_kanban_task(task)
    return task

@app.post("/api/kanban/links")
def kanban_add_link(data: KanbanLinkCreate):
    for tid in [data.parent_id, data.child_id]:
        validate_identifier(tid, r"^[a-zA-Z0-9_-]+$", "task id")
        path = KANBAN_DIR / f"{tid}.json"
        if not path.exists():
            raise HTTPException(404, f"Task {tid} not found")
        t = json.loads(path.read_text(encoding="utf-8"))
        t.setdefault("links", [])
        link = {"parent": data.parent_id, "child": data.child_id}
        if link not in t["links"]:
            t["links"].append(link)
        t["updated"] = get_timestamp()
        save_kanban_task(t)
    append_audit({"action": "kanban_link_added", "parent": data.parent_id, "child": data.child_id})
    return {"status": "linked"}

@app.delete("/api/kanban/links")
def kanban_remove_link(parent_id: str = Query(...), child_id: str = Query(...)):
    for tid in [parent_id, child_id]:
        validate_identifier(tid, r"^[a-zA-Z0-9_-]+$", "task id")
        path = KANBAN_DIR / f"{tid}.json"
        if path.exists():
            t = json.loads(path.read_text(encoding="utf-8"))
            t.setdefault("links", [])
            t["links"] = [l for l in t["links"] if not (l.get("parent") == parent_id and l.get("child") == child_id)]
            t["updated"] = get_timestamp()
            save_kanban_task(t)
    return {"status": "unlinked"}

@app.post("/api/kanban/dispatch")
def kanban_dispatch():
    append_audit({"action": "kanban_dispatch_triggered"})
    return {"status": "dispatch_triggered", "message": "Dispatcher notified"}

@app.post("/api/kanban/tasks/{task_id}/specify")
def kanban_specify_task(task_id: str):
    validate_identifier(task_id, r"^[a-zA-Z0-9_-]+$", "task id")
    path = KANBAN_DIR / f"{task_id}.json"
    if not path.exists():
        raise HTTPException(404, "Task not found")
    task = json.loads(path.read_text(encoding="utf-8"))
    if task.get("status") == "triage":
        task["status"] = "todo"
        task["updated"] = get_timestamp()
        save_kanban_task(task)
    return task

@app.post("/api/kanban/tasks/{task_id}/decompose")
def kanban_decompose_task(task_id: str):
    validate_identifier(task_id, r"^[a-zA-Z0-9_-]+$", "task id")
    path = KANBAN_DIR / f"{task_id}.json"
    if not path.exists():
        raise HTTPException(404, "Task not found")
    task = json.loads(path.read_text(encoding="utf-8"))
    children = []
    for i, subtask in enumerate(task.get("body", "").split("\n")):
        subtask = subtask.strip().lstrip("-* ")
        if subtask:
            child = {
                "id": str(uuid.uuid4())[:8],
                "title": subtask[:80],
                "body": subtask,
                "status": "todo",
                "priority": task.get("priority", "medium"),
                "assignee": "",
                "comments": [],
                "links": [{"parent": task_id, "child": ""}],
                "created": get_timestamp(),
                "updated": get_timestamp(),
            }
            child["links"][0]["child"] = child["id"]
            save_kanban_task(child)
            children.append(child)
    return {"parent": task_id, "children": children}

# ─── Routes: Goals (4 endpoints) ─────────────────────────────────

@app.get("/api/goals")
def list_goals():
    try:
        return {"goals": load_goals()}
    except Exception as e:
        return {"goals": [], "error": str(e)}

@app.post("/api/goals")
def create_goal(data: GoalCreate):
    try:
        goals = load_goals()
        goal = {
            "id": str(uuid.uuid4())[:8],
            "title": data.title,
            "description": data.description,
            "category": data.category,
            "target_date": data.target_date,
            "status": "active",
            "progress": 0,
            "created": get_timestamp(),
            "updated": get_timestamp(),
        }
        goals.append(goal)
        save_goals(goals)
        # Auto-sync to brain/active-projects.md
        active_path = BASE_DIR / "brain" / "active-projects.md"
        if active_path.exists():
            existing = active_path.read_text(encoding="utf-8")
            existing += f"\n- [{goal['title']}](goal:{goal['id']}) — {goal['description'][:80]}\n"
            active_path.write_text(existing, encoding="utf-8")
        append_audit({"action": "goal_created", "title": data.title})
        return goal
    except Exception as e:
        raise HTTPException(500, str(e))

@app.put("/api/goals/{goal_id}")
def update_goal(goal_id: str, data: GoalUpdate):
    try:
        goals = load_goals()
        for g in goals:
            if g["id"] == goal_id:
                for field in ["title", "description", "category", "target_date", "progress", "status"]:
                    val = getattr(data, field, None)
                    if val is not None:
                        g[field] = val
                g["updated"] = get_timestamp()
                save_goals(goals)
                return g
        raise HTTPException(404, "Goal not found")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(500, str(e))

@app.delete("/api/goals/{goal_id}")
def delete_goal(goal_id: str):
    try:
        goals = load_goals()
        goals = [g for g in goals if g["id"] != goal_id]
        save_goals(goals)
        append_audit({"action": "goal_deleted", "goal_id": goal_id})
        return {"status": "deleted"}
    except Exception as e:
        raise HTTPException(500, str(e))

# ─── Routes: Journal (4 endpoints) ───────────────────────────────

@app.get("/api/journal/entries")
def list_journal_entries():
    try:
        ensure_dir(JOURNAL_DIR)
        entries = []
        for f in sorted(JOURNAL_DIR.glob("*.md"), reverse=True):
            entries.append({
                "date": f.stem,
                "preview": f.read_text(encoding="utf-8")[:200],
                "modified": datetime.fromtimestamp(f.stat().st_mtime).isoformat(),
            })
        return {"entries": entries}
    except Exception as e:
        return {"entries": [], "error": str(e)}

@app.get("/api/journal/entries/{entry_date}")
def get_journal_entry(entry_date: str):
    validate_identifier(entry_date, r"^\d{4}-\d{2}-\d{2}$", "date")
    try:
        path = JOURNAL_DIR / f"{entry_date}.md"
        ensure_dir(JOURNAL_DIR)
        content = path.read_text(encoding="utf-8") if path.exists() else ""
        return {"date": entry_date, "content": content}
    except Exception as e:
        return {"date": entry_date, "content": "", "error": str(e)}

@app.put("/api/journal/entries/{entry_date}")
def save_journal_entry(entry_date: str, data: JournalSave):
    validate_identifier(entry_date, r"^\d{4}-\d{2}-\d{2}$", "date")
    try:
        ensure_dir(JOURNAL_DIR)
        path = JOURNAL_DIR / f"{entry_date}.md"
        path.write_text(data.content, encoding="utf-8")
        append_audit({"action": "journal_saved", "date": entry_date})
        return {"status": "saved", "date": entry_date}
    except Exception as e:
        raise HTTPException(500, str(e))

@app.get("/api/journal/search")
def search_journal(q: str = Query("")):
    try:
        ensure_dir(JOURNAL_DIR)
        if not q:
            return {"results": []}
        results = []
        for f in JOURNAL_DIR.glob("*.md"):
            content = f.read_text(encoding="utf-8")
            if q.lower() in content.lower():
                results.append({"date": f.stem, "preview": content[:200]})
        return {"results": results, "query": q}
    except Exception as e:
        return {"results": [], "error": str(e)}

# ─── Routes: Agent Health (3 endpoints) ──────────────────────────

@app.get("/api/agents/health")
def get_agent_health():
    try:
        agents = []
        for name in AGENT_NAMES:
            info = check_agent(name)
            info["uptime"] = 0
            info["success_rate"] = 100
            info["last_seen"] = get_timestamp()
            agents.append(info)
        return {"agents": agents, "updated": get_timestamp()}
    except Exception as e:
        return {"agents": [], "error": str(e), "updated": get_timestamp()}

@app.get("/api/agents/{name}/stats")
def get_agent_stats(name: str):
    try:
        if name not in AGENT_NAMES:
            raise HTTPException(400, "Invalid agent")
        info = check_agent(name)
        return {
            "name": name,
            "status": info["status"],
            "total_runs": 0,
            "successful_runs": 0,
            "failed_runs": 0,
            "avg_response_time": 0,
            "last_seen": get_timestamp(),
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(500, str(e))

@app.post("/api/agents/health/refresh")
def refresh_agent_health():
    try:
        agents = []
        for name in AGENT_NAMES:
            info = check_agent(name)
            agents.append(info)
        append_audit({"action": "agent_health_refreshed"})
        return {"agents": agents, "updated": get_timestamp()}
    except Exception as e:
        return {"agents": [], "error": str(e)}

# ─── Routes: Smart Router (2 endpoints) ─────────────────────────

ROUTER_RULES = {
    "opencode": ["code", "devops", "deploy", "git", "file", "terraform", "docker", "test", "build", "infra", "script"],
    "agy": ["research", "analyze", "search", "compare", "explain", "study", "learn", "document", "report", "review"],
}

@app.post("/api/router/suggest")
def router_suggest(data: RouterSuggest):
    try:
        task_lower = data.task.lower()
        scores = {}
        for agent, keywords in ROUTER_RULES.items():
            scores[agent] = sum(1 for k in keywords if k in task_lower)
        best = max(scores, key=scores.get)
        confidence = "high" if scores[best] >= 2 else "medium" if scores[best] == 1 else "low"
        return {
            "suggested_agent": best,
            "confidence": confidence,
            "scores": scores,
            "task": data.task,
        }
    except Exception as e:
        return {"suggested_agent": "opencode", "confidence": "low", "error": str(e)}

@app.post("/api/router/route")
def router_route(data: RouterRoute):
    try:
        agent = data.agent.lower()
        if agent not in AGENT_NAMES:
            return {"status": "error", "message": f"Invalid agent: {agent}"}
        append_audit({"action": "task_routed", "agent": agent, "task_preview": data.task[:50]})
        return {
            "status": "routed",
            "agent": agent,
            "task": data.task,
            "message": f"Task routed to {agent}",
        }
    except Exception as e:
        return {"status": "error", "message": str(e)}

# ─── Routes: Learning Analytics (2 endpoints) ───────────────────

@app.get("/api/analytics/skills")
def get_skill_analytics():
    try:
        skills_dir = BASE_DIR / "skills"
        analytics = []
        for d in sorted(skills_dir.iterdir()):
            if d.is_dir() and not d.name.startswith("_"):
                eval_path = d / "eval.json"
                score_path = d / "score-history.json"
                scores = json.loads(score_path.read_text(encoding="utf-8")) if score_path.exists() else []
                eval_data = json.loads(eval_path.read_text(encoding="utf-8")) if eval_path.exists() else {}
                avg_score = sum(s.get("score", 0) for s in scores) / len(scores) if scores else 0
                analytics.append({
                    "name": d.name,
                    "total_runs": len(scores),
                    "avg_score": round(avg_score, 1),
                    "last_score": scores[-1].get("score", 0) if scores else 0,
                    "trend": "up" if len(scores) >= 2 and scores[-1].get("score", 0) > scores[-2].get("score", 0) else "down" if len(scores) >= 2 else "stable",
                })
        return {"skills": sorted(analytics, key=lambda x: x["total_runs"], reverse=True)}
    except Exception as e:
        return {"skills": [], "error": str(e)}

@app.get("/api/analytics/trends")
def get_trend_analytics():
    try:
        skills_dir = BASE_DIR / "skills"
        trends = []
        for d in sorted(skills_dir.iterdir()):
            if d.is_dir() and not d.name.startswith("_"):
                score_path = d / "score-history.json"
                scores = json.loads(score_path.read_text(encoding="utf-8")) if score_path.exists() else []
                if scores:
                    trends.append({
                        "name": d.name,
                        "scores": [s.get("score", 0) for s in scores[-10:]],
                        "labels": [s.get("date", "") for s in scores[-10:]],
                    })
        return {"trends": trends}
    except Exception as e:
        return {"trends": [], "error": str(e)}

# ─── Routes: Session Replay (2 endpoints) ───────────────────────

@app.get("/api/sessions/list")
def list_sessions():
    try:
        sessions = []
        sessions_dir = Path.home() / ".local" / "share" / "opencode"
        log_dir = sessions_dir / "log"
        if log_dir.exists():
            for f in sorted(log_dir.glob("*.log"), reverse=True)[:20]:
                sessions.append({
                    "id": f.stem,
                    "name": f.stem,
                    "size": f.stat().st_size,
                    "modified": datetime.fromtimestamp(f.stat().st_mtime).isoformat(),
                    "source": "opencode",
                })
        return {"sessions": sessions}
    except Exception as e:
        return {"sessions": [], "error": str(e)}

MAX_SESSION_CONTENT = 2000

@app.get("/api/sessions/{session_id}/replay")
def get_session_replay(session_id: str):
    if ".." in session_id or "/" in session_id:
        raise HTTPException(400, "Invalid session ID")
    try:
        sessions_dir = Path.home() / ".local" / "share" / "opencode"
        log_file = sessions_dir / "log" / f"{session_id}.log"
        if log_file.exists():
            content = log_file.read_text(encoding="utf-8")
            lines = content.split("\n")
            messages = []
            for line in lines:
                if "user:" in line.lower() or "assistant:" in line.lower():
                    messages.append(line)
            return {
                "session_id": session_id,
                "lines": len(lines),
                "messages": messages[:50],
                "content": content[:MAX_SESSION_CONTENT],
            }
        return {"session_id": session_id, "messages": [], "content": "Session log not found"}
    except Exception as e:
        return {"session_id": session_id, "messages": [], "error": str(e)}

# ─── Routes: Code Diff Viewer (v4.0) ─────────────────────────────

DIFF_ALLOWED_PREFIXES = (
    "brain/", "skills/", "server.py", "scheduler/", "dashboard/",
    "prompts/", "standards/", "agents/", "data/", "registry/", "tests/",
)

@app.get("/api/diff")
def get_diff(file: str = Query(""), ref: str = Query("HEAD")):
    """Unified git diff for a file in the repo (v4.0)."""
    try:
        if not file:
            raise HTTPException(400, "Query parameter 'file' is required")
        # Prevent traversal — allow only repo-relative paths
        resolved = (BASE_DIR / file).resolve()
        if not str(resolved).startswith(str(BASE_DIR.resolve()) + os.sep) and resolved != BASE_DIR:
            raise HTTPException(400, "Invalid file path")
        if not resolved.exists():
            raise HTTPException(404, "File not found")
        rel = str(resolved.relative_to(BASE_DIR))
        code, out, err = run_cli(["git", "-C", str(BASE_DIR), "diff", ref, "--", rel], timeout=10)
        if code == 0 and not out.strip():
            # no diff against ref — try working tree vs index
            return {"file": rel, "diff": "", "changed": False, "ref": ref}
        return {"file": rel, "diff": out or err, "changed": bool(out.strip()), "ref": ref}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(500, str(e))

# ─── Routes: Dashboard Static Files ──────────────────────────────

dashboard_dir = BASE_DIR / "dashboard"
if dashboard_dir.exists():
    app.mount("/dashboard", StaticFiles(directory=str(dashboard_dir)), name="dashboard")

# Command Center PWA for phones: `npm run build` in "command center/", then open
# http://<desktop NetBird or LAN IP>:8080/cc/ and "Add to Home screen".
@app.get("/mobile-hud", include_in_schema=False)
def mobile_hud(request: Request):
    """Galaxy S22 Lockdown Command Center → the PWA's HUD view (keeps ?mode=lockdown etc.)."""
    from starlette.responses import RedirectResponse
    q = request.url.query
    return RedirectResponse(f"/cc/?view=hud{'&' + q if q else ''}", status_code=307)


# Phone HTTPS (mic/camera need a secure origin): the gateway also listens on HTTPS_PORT with
# data/certs/gateway.{crt,key} when those exist. The phone trusts the local CA once, fetched here.
CERT_DIR = BASE_DIR / "data" / "certs"
HTTPS_PORT = 8443


@app.get("/agentic-os-ca.crt", include_in_schema=False)
def local_ca_cert():
    """The local CA's PUBLIC certificate, so the phone can install it (Settings → Security →
    Install a certificate → CA certificate). Never the private key."""
    from starlette.responses import FileResponse, PlainTextResponse
    ca = CERT_DIR / "agentic-os-ca.crt"
    if not ca.is_file():
        return PlainTextResponse("No local CA yet.", status_code=404)
    return FileResponse(ca, media_type="application/x-x509-ca-cert", filename="agentic-os-ca.crt")


cc_dist = BASE_DIR / "command center" / "dist"
if cc_dist.exists():
    app.mount("/cc", StaticFiles(directory=str(cc_dist), html=True), name="command-center")

@app.get("/", response_class=HTMLResponse)
def index():
    html_file = BASE_DIR / "dashboard" / "index.html"
    if html_file.exists():
        content = html_file.read_text(encoding="utf-8")
        # Version-agnostic rewrite: handle any ?v= suffix (or none) so both
        # freshly-served and previously-cached index.html resolve correctly.
        content = re.sub(r'href="(styles\.css)(\?v=[0-9.]+)?"',
                         r'href="/dashboard/styles.css\2"', content)
        for name in ("utils.js", "api.js", "app.js"):
            content = re.sub(rf'src="{name}(?:\?v=[0-9.]+)?"',
                             rf'src="/dashboard/{name}"', content)
        content = content.replace('pages/', '/dashboard/pages/')
        return HTMLResponse(content=content)
    return HTMLResponse("<h1>Agentic OS</h1><p>Dashboard not built yet. Run <code>./install.sh</code> first.</p>")

# Root-level fallbacks so stale cached index.html (which references
# root-relative core assets) still resolves even when /dashboard rewrite
# hasn't been seen by the browser (v0.4.1).
for _asset in ("styles.css", "utils.js", "api.js", "app.js"):

    def _serve_asset(asset=_asset):
        f = BASE_DIR / "dashboard" / asset
        if not f.exists():
            raise HTTPException(404, "Not found")
        media = "text/css" if asset.endswith(".css") else "application/javascript"
        return Response(content=f.read_bytes(), media_type=media)

    app.add_api_route(f"/{_asset}", _serve_asset)

# ─── Favicon ──────────────────────────────────────────────────────

FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#6c5ce7"/><stop offset="100%" stop-color="#fd79a8"/></linearGradient></defs><rect width="32" height="32" rx="8" fill="url(#g)"/><polygon points="16,6 24,11 24,21 16,26 8,21 8,11" fill="none" stroke="white" stroke-width="2" stroke-linejoin="round"/><circle cx="16" cy="16" r="3" fill="white"/></svg>'

@app.get("/favicon.ico")
def favicon():
    return Response(content=FAVICON_SVG, media_type="image/svg+xml")

@app.get("/favicon.svg")
def favicon_svg():
    return Response(content=FAVICON_SVG, media_type="image/svg+xml")

# ─── PWA Support (v3.0) ──────────────────────────────────────────

MANIFEST_JSON = {
    "name": "Agentic OS",
    "short_name": "AgenticOS",
    "description": "Multi-agent orchestration platform",
    "start_url": "/",
    "display": "standalone",
    "background_color": "#0f0f23",
    "theme_color": "#6c5ce7",
    "icons": [
        {"src": "/favicon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any maskable"},
    ],
}

@app.get("/manifest.json")
def manifest():
    return JSONResponse(content=MANIFEST_JSON)

SERVICE_WORKER_JS = """
self.addEventListener('install', (e) => {
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(clients.claim());
});
self.addEventListener('fetch', (e) => {
  e.respondWith(fetch(e.request).catch(() => new Response('Offline', {status: 503})));
});
"""

@app.get("/sw.js")
def service_worker():
    return Response(content=SERVICE_WORKER_JS, media_type="application/javascript")

# ─── Main ─────────────────────────────────────────────────────────

# A clean stop waits this long for open requests, then cancels them. Without a cap uvicorn waits
# for every one, and the inbox long-polls hold requests open up to 25 s (os_api.WAIT_MAX_SECS).
# A long-poll cut here reads to its client like any gateway restart.
GRACEFUL_SHUTDOWN_SECS = 3


def bind_gateway_socket(host: str, port: int):
    """Bind one gateway listener. On Windows exclusively: two SO_REUSEADDR sockets can both bind
    and both listen on 127.0.0.1:8080, so a second `python server.py` (the logon launcher's next to
    the app's) ran next to the first with every scheduler and watchdog doubled. With
    SO_EXCLUSIVEADDRUSE the second one fails here, before lifespan starts anything. A fresh bind
    after a restart still works on Windows without SO_REUSEADDR (TIME_WAIT doesn't block it).
    POSIX keeps SO_REUSEADDR, which there only allows the TIME_WAIT rebind. OSError if taken."""
    import socket as _socket
    sk = _socket.socket(_socket.AF_INET, _socket.SOCK_STREAM)
    try:
        if os.name == "nt":
            sk.setsockopt(_socket.SOL_SOCKET, _socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            sk.setsockopt(_socket.SOL_SOCKET, _socket.SO_REUSEADDR, 1)
        sk.bind((host, port))
    except OSError:
        sk.close()
        raise
    return sk


if __name__ == "__main__":
    import uvicorn
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--host", type=str, default="127.0.0.1")
    # Phones only allow mic/camera on HTTPS: serve the /cc PWA with a cert
    # (e.g. mkcert for your NetBird IP) via --ssl-certfile/--ssl-keyfile.
    parser.add_argument("--ssl-certfile", type=str, default=None)
    parser.add_argument("--ssl-keyfile", type=str, default=None)
    parser.add_argument("--no-mesh", action="store_true", help="Don't also listen on the NetBird (100.64.x.x) address")
    parser.add_argument("--https-port", type=int, default=HTTPS_PORT, help="Also serve HTTPS here when data/certs/gateway.{crt,key} exist (0 = off)")
    args = parser.parse_args()
    # Strict binding: loopback + (if NetBird is up) the mesh address — never 0.0.0.0.
    hosts = [args.host]
    mip = None if args.no_mesh or args.host not in ("127.0.0.1", "localhost") else mesh_ip()
    if mip:
        hosts.append(mip)
    socks = []
    for h in hosts:
        try:
            socks.append(bind_gateway_socket(h, args.port))
        except OSError as _e:
            for sk in socks:
                sk.close()
            print(f"[gateway] {h}:{args.port} is already in use ({_e}); another gateway is running. Exiting.", flush=True)
            raise SystemExit(1)
    print(f"[gateway] listening on {', '.join(f'{h}:{args.port}' for h in hosts)}")
    # Second listener: HTTPS on the same hosts when the local cert exists (phone mic needs it).
    # Same app; lifespan off so the scheduler doesn't start twice. A failure here never
    # takes the plain-HTTP gateway down.
    tls_socks = []
    crt, key = CERT_DIR / "gateway.crt", CERT_DIR / "gateway.key"
    if not args.ssl_certfile and args.https_port and crt.is_file() and key.is_file():
        try:
            for h in hosts:
                tls_socks.append(bind_gateway_socket(h, args.https_port))
            print(f"[gateway] HTTPS on {', '.join(f'{h}:{args.https_port}' for h in hosts)}")
        except OSError as _e:
            for sk in tls_socks:
                sk.close()
            tls_socks = []
            print(f"[gateway] HTTPS listener skipped: {_e}")
    try:
        print(f"[gateway] {trading_api.autostart_bridge()}")
    except Exception as _e:  # never let the trading bridge block the gateway
        print(f"[gateway] trading bridge autostart failed: {_e}")
    config = uvicorn.Config(app, host=args.host, port=args.port, ssl_certfile=args.ssl_certfile, ssl_keyfile=args.ssl_keyfile, timeout_graceful_shutdown=GRACEFUL_SHUTDOWN_SECS)
    if not tls_socks:
        uvicorn.Server(config).run(sockets=socks)
    else:
        import asyncio
        tls = uvicorn.Config(app, host=args.host, port=args.https_port, ssl_certfile=str(crt), ssl_keyfile=str(key), lifespan="off", timeout_graceful_shutdown=GRACEFUL_SHUTDOWN_SECS)

        async def _serve_both():
            await asyncio.gather(uvicorn.Server(config).serve(sockets=socks), uvicorn.Server(tls).serve(sockets=tls_socks))

        asyncio.run(_serve_both())
