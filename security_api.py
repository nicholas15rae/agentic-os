"""Gateway side of the Command Center security layer: /api/security/* + the step-up middleware.

The desktop app's Rust core (`command center/src-tauri/src/security`) owns sessions, the PIN
(Argon2id) and elevation. This module is the network edge and mirrors its shared files in
`data/security/` (override: AGENTIC_OS_SECURITY_DIR):

  security.config.json   tunables + the protected HTTP routes per module (written by Rust)
  state.json             {epoch, hardLocked, ...}; unreadable = hard-locked (fail closed)
  elevation.key          HMAC key for elevation tokens (Rust mints, this verifies)
  remote_kill.key        remote failsafe secret (CC_REMOTE_KILL_SECRET overrides)
  security_audit.jsonl   append-only, hash-chained audit (prev = sha256 of the previous line)
  security.lock          cross-process mutex (create-new file) for state + audit writes

Enforcement:
  * StepUpMiddleware: a protected route (config `modules.*.gateway`) needs a valid
    `X-CC-Elevation` token for its module, else 423 {code: STEP_UP_REQUIRED, module}. Hard lock
    → 423 HARD_LOCKED for every protected route. The trading E-stop (/api/trading/kill-switch)
    is never gated. Loopback requests WITHOUT an Origin header (local scripts) are exempt from
    the step-up (not from the hard lock) while `gateway.exemptLoopbackAutomation` is on.
  * POST /api/security/emergency-kill: HMAC-SHA256 signed webhook (phone shortcut / n8n over
    NetBird): hard lock + revoke, trading desk lock, CRITICAL audit, SMS confirmation. Positions
    are NOT touched unless `remoteKill.flattenPositions` is on.
  * Companion mailbox: the desktop posts an approval request, the paired phone signs it; the
    desktop verifies the signature itself (this is only a mailbox).
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import smtplib
import ssl
import threading
import time
import urllib.parse
import urllib.request
import uuid
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

BASE_DIR = Path(__file__).resolve().parent
router = APIRouter(prefix="/api/security", tags=["security"])

# Never gated, whatever the config says (safety direction / this module's own routes).
ALWAYS_OPEN = ("/api/trading/kill-switch", "/api/security/")

DEFAULT_RULES: dict[str, list[dict[str, str]]] = {
    "trading": [
        {"method": "POST", "path": "/api/trading/intents*"},
        {"method": "POST", "path": "/api/trading/mode"},
        {"method": "POST", "path": "/api/trading/engines/*"},
        {"method": "POST", "path": "/api/trading/agent/run"},
        {"method": "POST", "path": "/api/trading/agent/enable"},
        {"method": "POST", "path": "/api/trading/kill-switch/reset"},
    ],
    # Keep in step with src-tauri/src/security/config.rs FINANCE_COLLECTIONS (Section 11 added the last four).
    "finance": [{"method": m, "path": f"/api/cc/c/{c}*"} for c in ("income", "goals", "invoices", "checks", "receipts", "commissions", "mileage", "pending", "statement_lines") for m in ("POST", "PATCH", "DELETE")]
    + [{"method": "POST", "path": "/api/cc/finance/statement-import"}],
    "settings": [{"method": "PUT", "path": "/api/cc/config"}, {"method": "PUT", "path": "/api/cc/business/profiles"}],
}


def sec_dir() -> Path:
    d = os.environ.get("AGENTIC_OS_SECURITY_DIR", "").strip()
    return Path(d) if d else BASE_DIR / "data" / "security"


def _now() -> float:
    return time.time()


# ── shared files ─────────────────────────────────────────────────────────────

class _FileLock:
    """Same protocol as Rust `shared::lock`: create-new `security.lock`, stale after 10 s."""

    def __init__(self, d: Path):
        self.p = d / "security.lock"

    def __enter__(self):
        self.p.parent.mkdir(parents=True, exist_ok=True)
        for _ in range(200):
            try:
                fd = os.open(self.p, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.close(fd)
                return self
            except FileExistsError:
                try:
                    if _now() - self.p.stat().st_mtime > 10:
                        self.p.unlink(missing_ok=True)
                        continue
                except OSError:
                    pass
                time.sleep(0.01)
        raise TimeoutError("security.lock is held")

    def __exit__(self, *exc):
        try:
            self.p.unlink(missing_ok=True)
        except OSError:
            pass


def load_config(d: Path | None = None) -> dict[str, Any]:
    p = (d or sec_dir()) / "security.config.json"
    try:
        cfg = json.loads(p.read_text(encoding="utf-8-sig"))
        return cfg if isinstance(cfg, dict) else {}
    except (OSError, ValueError):
        return {}


def read_state(d: Path | None = None) -> dict[str, Any]:
    p = (d or sec_dir()) / "state.json"
    if not p.exists():
        return {"epoch": 0, "hardLocked": False}
    try:
        s = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(s, dict):
            return s
    except (OSError, ValueError):
        pass
    return {"epoch": 0, "hardLocked": True, "hardLockReason": "unreadable state.json (fail closed)"}


def _write_atomic(p: Path, text: str) -> None:
    tmp = p.with_name(p.name + f".tmp-{uuid.uuid4().hex[:6]}")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(p)


def hard_lock(reason: str, source: str, d: Path | None = None) -> dict[str, Any]:
    d = d or sec_dir()
    with _FileLock(d):
        s = read_state(d)
        s["epoch"] = int(s.get("epoch") or 0) + 1
        if not s.get("hardLocked"):
            s.update(hardLocked=True, hardLockedAt=_now(), hardLockReason=reason[:200], hardLockSource=source[:80])
        s["updatedAt"] = _now()
        _write_atomic(d / "state.json", json.dumps(s, indent=2))
    return s


def _device_id(d: Path) -> str:
    p = d / "device.id"
    try:
        i = p.read_text(encoding="utf-8").strip()
    except OSError:
        i = ""
    if len(i) < 8:
        i = os.urandom(8).hex()
        try:
            p.write_text(i, encoding="utf-8")
        except OSError:
            pass
    host = os.environ.get("COMPUTERNAME") or os.environ.get("HOSTNAME") or "device"
    return f"{host}-{i}"


def audit(event: str, severity: str, outcome: str, module: str | None, source: str, detail: dict | None = None, d: Path | None = None) -> dict:
    """Append one hash-chained line (same format as Rust `audit::append_in`), then maybe alert."""
    d = d or sec_dir()
    d.mkdir(parents=True, exist_ok=True)
    path = d / "security_audit.jsonl"
    device = _device_id(d)
    with _FileLock(d):
        prev, seq = "genesis", 0
        try:
            with open(path, "rb") as f:
                f.seek(0, os.SEEK_END)
                f.seek(max(0, f.tell() - 65536))
                lines = [ln for ln in f.read().splitlines() if ln.strip()]
            if lines:
                last = lines[-1]
                prev = hashlib.sha256(last).hexdigest()
                try:
                    seq = int(json.loads(last).get("seq", 0)) + 1
                except ValueError:
                    seq = 0
        except FileNotFoundError:
            pass
        now = _now()
        entry = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now)) + f".{int((now % 1) * 1000):03d}Z",
            "unix": now, "seq": seq, "event": event, "severity": severity, "outcome": outcome,
            "module": module, "deviceId": device, "source": source, "detail": detail or {}, "prev": prev,
        }
        with open(path, "ab") as f:
            f.write(json.dumps(entry, separators=(",", ":")).encode("utf-8") + b"\n")
    maybe_alert(entry, d)
    return entry


def verify_chain(d: Path | None = None) -> tuple[bool, int]:
    p = (d or sec_dir()) / "security_audit.jsonl"
    prev = None
    n = 0
    try:
        raw = p.read_bytes()
    except FileNotFoundError:
        return True, 0
    for i, ln in enumerate((ln for ln in raw.splitlines() if ln.strip()), 1):
        want = hashlib.sha256(prev).hexdigest() if prev is not None else "genesis"
        if json.loads(ln).get("prev") != want:
            return False, i
        prev = ln
        n += 1
    return True, n


# ── tokens + signatures (mirror of Rust security::token) ─────────────────────

def _b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _key(d: Path) -> bytes | None:
    try:
        k = bytes.fromhex((d / "elevation.key").read_text(encoding="utf-8").strip())
        return k if len(k) >= 16 else None
    except (OSError, ValueError):
        return None


def verify_token(token: str, module: str, now: float | None = None, d: Path | None = None) -> str | None:
    """None when valid for `module`, else the reason."""
    d = d or sec_dir()
    key = _key(d)
    if not key:
        return "no elevation key"
    parts = token.strip().split(".")
    if len(parts) != 3 or parts[0] != "v1":
        return "malformed"
    try:
        tag = _b64d(parts[2])
        claims = json.loads(_b64d(parts[1]))
    except (ValueError, TypeError):
        return "malformed"
    if not hmac.compare_digest(hmac.new(key, f"v1.{parts[1]}".encode(), hashlib.sha256).digest(), tag):
        return "bad signature"
    if claims.get("m") != module:
        return "wrong module"
    if (now or _now()) >= float(claims.get("exp", 0)):
        return "expired"
    st = read_state(d)
    if st.get("hardLocked"):
        return "hard locked"
    if int(claims.get("ep", -1)) != int(st.get("epoch") or 0):
        return "revoked"
    return None


def remote_kill_secret(d: Path | None = None) -> str | None:
    v = _dotenv("CC_REMOTE_KILL_SECRET")
    if v:
        return v
    try:
        s = ((d or sec_dir()) / "remote_kill.key").read_text(encoding="utf-8").strip()
        return s if len(s) >= 32 else None
    except OSError:
        return None


def webhook_signature(secret: bytes, ts: str, body: bytes) -> str:
    return "sha256=" + hmac.new(secret, ts.encode() + b"." + body, hashlib.sha256).hexdigest()


def verify_webhook(secret: bytes, ts: str, body: bytes, sig: str, now: float, max_skew: float) -> str | None:
    try:
        t = float(ts)
    except (TypeError, ValueError):
        return "bad timestamp"
    if abs(now - t) > max_skew:
        return "stale timestamp"
    want = webhook_signature(secret, ts.strip(), body)
    got = sig.strip() if sig.strip().startswith("sha256=") else "sha256=" + sig.strip()
    return None if hmac.compare_digest(want.encode(), got.encode()) else "bad signature"


# ── alerts (mirror of Rust security::alerts; env → .env, no keychain in Python) ──

def _dotenv(key: str) -> str:
    if os.environ.get(key, "").strip():
        return os.environ[key].strip()
    try:
        text = (BASE_DIR / ".env").read_text(encoding="utf-8-sig")
    except OSError:
        return ""
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("export "):
            line = line[7:]
        k, sep, v = line.partition("=")
        if sep and k.strip() == key:
            return v.strip().strip('"').strip("'").strip()
    return ""


_LAST_ALERT: dict[str, float] = {}

_TITLES = {
    "remote_kill": "REMOTE EMERGENCY KILL executed", "remote_kill_rejected": "Rejected remote kill attempt",
    "hard_lock": "HARD LOCK engaged", "trading_kill_switch": "Trading kill switch tripped", "kill_switch": "Kill switch engaged",
    "unknown_device": "Unknown device tried to reach the gateway",
}


_DEFAULT_ALERT_EVENTS = ["remote_kill", "remote_kill_rejected", "hard_lock", "trading_kill_switch", "kill_switch", "unknown_device"]
# Mirrors config.rs `MIGRATE_UNKNOWN_DEVICE_ALERT`: until the desktop app has migrated the file
# (it writes the id into `migrations`), an explicit `alerts.events` list counts as also listing
# "unknown_device"; after it, the list is taken as saved (a deliberate removal sticks).
MIGRATE_UNKNOWN_DEVICE_ALERT = "alerts-unknown-device"


def alert_events(cfg: dict) -> list[str]:
    """The audit events that raise an alert for the whole parsed security.config.json `cfg` (pure).
    Same rule as Rust's loader (`config::migrate_value`), without writing the file (Rust owns it)."""
    alerts = cfg.get("alerts") if isinstance(cfg.get("alerts"), dict) else {}
    events = alerts.get("events")
    if not isinstance(events, list) or not events:
        return list(_DEFAULT_ALERT_EVENTS)
    events = [e for e in events if isinstance(e, str)]
    migrations = cfg.get("migrations") if isinstance(cfg.get("migrations"), list) else []
    if MIGRATE_UNKNOWN_DEVICE_ALERT not in migrations and "unknown_device" not in events:
        events.append("unknown_device")
    return events


def maybe_alert(entry: dict, d: Path | None = None) -> threading.Thread | None:
    whole = load_config(d)
    cfg = whole.get("alerts") or {}
    if cfg.get("enabled") is False:
        return None
    events = alert_events(whole)
    if entry["event"] not in events:
        return None
    critical = entry["severity"] == "critical"
    gap = float(cfg.get("minIntervalSeconds", 30))
    if not critical and _now() - _LAST_ALERT.get(entry["event"], 0) < gap:
        return None
    _LAST_ALERT[entry["event"]] = _now()
    what = _TITLES.get(entry["event"], entry["event"].replace("_", " "))
    reason = (entry.get("detail") or {}).get("reason")
    body = (f"{what}{' [' + entry['module'] + ']' if entry.get('module') else ''}{' — ' + str(reason)[:80] if reason else ''}. "
            f"Device {entry['deviceId']}, source {entry['source']}, {time.strftime('%Y-%m-%d %H:%M:%S')}.")[:300]
    title = f"[Command Center {entry['severity'].upper()}] {what}"
    t = threading.Thread(target=deliver, args=(title, body, entry["event"], entry["severity"], cfg), daemon=True)
    t.start()
    return t


# ── unknown devices at the gateway door (server.ZeroTrustMiddleware) ────────────
UNKNOWN_DEVICE_EVERY_S = 600.0
_UNKNOWN_SEEN: dict[str, float] = {}
_UNKNOWN_LOCK = threading.Lock()


def note_unknown_device(host: str, reason: str, path: str = "", d: Path | None = None, now: float | None = None) -> dict | None:
    """Audit a request the gateway refused at the door (outside the NetBird mesh, or on the mesh
    without a valid gateway token while the network lock is on) as `unknown_device`; the audit
    raises the alert when `alerts.events` lists it (the default does). At most once per host per
    10 min, so a phone with a stale token or a LAN scanner can't flood the trail. Never raises."""
    now = _now() if now is None else now
    host = (host or "?").strip()[:64] or "?"
    with _UNKNOWN_LOCK:
        if now - _UNKNOWN_SEEN.get(host, 0.0) < UNKNOWN_DEVICE_EVERY_S:
            return None
        if len(_UNKNOWN_SEEN) > 256:
            for h, t in list(_UNKNOWN_SEEN.items()):
                if now - t >= UNKNOWN_DEVICE_EVERY_S:
                    del _UNKNOWN_SEEN[h]
        _UNKNOWN_SEEN[host] = now
    try:
        return audit("unknown_device", "warn", "failure", None, f"gateway:{host}", {"reason": reason[:120], "path": (path or "").split("?", 1)[0][:80]}, d)
    except Exception as e:  # alerting/auditing must never break the request path
        print(f"[security] unknown_device audit failed: {e}")
        return None


class _Skip(Exception):
    """A channel that isn't configured: skipped silently, not an error."""


def _send_companion(title: str, body: str, event: str, severity: str, d: Path | None = None) -> None:
    # The gateway can't read the desktop keychain, so its own alerts go out unsigned (the phone
    # shows them as "via gateway"); Rust-raised alerts arrive here already signed.
    if not _paired_hint(d):
        raise _Skip("no phone paired")
    inbox_put({"id": secrets.token_hex(12), "ts": int(_now()), "event": event, "severity": severity, "title": title, "body": body, "device": "gateway", "sig": ""})


def _paired_hint(d: Path | None) -> bool:
    # `gabagool-cli pair-companion` leaves a non-secret marker (the key itself is in the keychain).
    base = d or sec_dir()
    return (base / "companion.paired").exists() or (base / "companion.key").exists()


def _send_webhook(title: str, body: str, event: str, severity: str) -> None:
    url = _dotenv("CC_ALERT_WEBHOOK_URL")
    if not url:
        raise _Skip("CC_ALERT_WEBHOOK_URL is not set")
    if not url.startswith(("http://", "https://")):
        raise RuntimeError("CC_ALERT_WEBHOOK_URL is not an http(s) URL")
    payload = json.dumps({"event": event, "title": title, "body": body, "severity": severity, "ts": _now()}).encode()
    req = urllib.request.Request(url, data=payload, method="POST", headers={"Content-Type": "application/json"})
    secret = _dotenv("CC_ALERT_WEBHOOK_SECRET")
    if secret:
        ts = str(int(_now()))
        req.add_header("X-CC-Timestamp", ts)
        req.add_header("X-CC-Signature", webhook_signature(secret.encode(), ts, payload))
    urllib.request.urlopen(req, timeout=10).close()  # noqa: S310 — user-configured endpoint


def _send_twilio(title: str, body: str, event: str, severity: str) -> None:
    sid, tok, frm, to = (_dotenv(k) for k in ("CC_TWILIO_ACCOUNT_SID", "CC_TWILIO_AUTH_TOKEN", "CC_TWILIO_FROM", "CC_ALERT_SMS_TO"))
    if not (sid and tok and frm and to):
        raise _Skip("Twilio variables are not set")
    if not sid.isalnum():
        raise RuntimeError("CC_TWILIO_ACCOUNT_SID is not an account SID")
    data = urllib.parse.urlencode({"To": to, "From": frm, "Body": body}).encode()
    req = urllib.request.Request(f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json", data=data, method="POST")
    req.add_header("Authorization", "Basic " + base64.b64encode(f"{sid}:{tok}".encode()).decode())
    urllib.request.urlopen(req, timeout=10).close()  # noqa: S310 — fixed https host


def _send_email(title: str, body: str, event: str, severity: str) -> None:
    host, to = _dotenv("CC_SMTP_HOST"), _dotenv("CC_ALERT_EMAIL_TO")
    frm = _dotenv("CC_ALERT_EMAIL_FROM") or _dotenv("CC_SMTP_USER")
    if not (host and to and frm):
        raise _Skip("SMTP variables are not set")
    port = int(_dotenv("CC_SMTP_PORT") or 587)
    msg = EmailMessage()
    msg["Subject"], msg["From"], msg["To"] = title, frm, to
    msg.set_content(body)
    ctx = ssl.create_default_context()
    smtp = smtplib.SMTP_SSL(host, port, context=ctx, timeout=15) if port == 465 else smtplib.SMTP(host, port, timeout=15)
    with smtp:
        if port != 465:
            smtp.starttls(context=ctx)
        if _dotenv("CC_SMTP_USER") and _dotenv("CC_SMTP_PASS"):
            smtp.login(_dotenv("CC_SMTP_USER"), _dotenv("CC_SMTP_PASS"))
        smtp.send_message(msg)


_CHANNELS = {"companion": _send_companion, "webhook": _send_webhook, "twilio": _send_twilio, "email": _send_email}


def deliver(title: str, body: str, event: str, severity: str, cfg: dict) -> list[tuple[str, str]]:
    """Channels in `alerts.channels` order until one takes it (all with `fanOut`).
    Unconfigured channels are skipped quietly; alerting never raises into the caller."""
    out: list[tuple[str, str]] = []
    channels = [c for c in (cfg.get("channels") or ["companion", "webhook"]) if c in _CHANNELS]
    for ch in channels:
        try:
            _CHANNELS[ch](title, body, event, severity)
            out.append((ch, "sent"))
            if not cfg.get("fanOut"):
                break
        except _Skip as e:
            out.append((ch, f"skipped ({e})"))
        except Exception as e:  # noqa: BLE001
            out.append((ch, f"failed ({type(e).__name__})"))
    sent = [c for c, r in out if r == "sent"]
    failed = [f"{c}: {r}" for c, r in out if r.startswith("failed")]
    if sent:
        print(f"[security] alert '{event}' sent via {', '.join(sent)}")
    elif failed:
        print(f"[security] alert '{event}' not delivered ({'; '.join(failed)}); it is still in security_audit.jsonl")
    return out


# ── companion alert inbox (the paired phone polls it) ─────────────────────────

_INBOX_MAX = 200
_INBOX_TTL = 7 * 86400
_INBOX_LOCK = threading.Lock()


def _inbox_path(d: Path | None = None) -> Path:
    return (d or sec_dir()) / "companion_inbox.json"


def inbox_read(d: Path | None = None) -> list[dict]:
    try:
        items = json.loads(_inbox_path(d).read_text(encoding="utf-8"))
        return items if isinstance(items, list) else []
    except (OSError, ValueError):
        return []


def inbox_put(item: dict, d: Path | None = None) -> None:
    with _INBOX_LOCK:
        cutoff = _now() - _INBOX_TTL
        items = [i for i in inbox_read(d) if float(i.get("ts", 0)) >= cutoff][-(_INBOX_MAX - 1):]
        items.append(item)
        p = _inbox_path(d)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(items), encoding="utf-8")
        os.replace(tmp, p)


# ── step-up middleware ───────────────────────────────────────────────────────

def _match(rule: dict, method: str, path: str) -> bool:
    if str(rule.get("method", "")).upper() != method:
        return False
    p = str(rule.get("path", ""))
    return path.startswith(p[:-1]) if p.endswith("*") else path == p


def protected_module(method: str, path: str, cfg: dict) -> str | None:
    if path == ALWAYS_OPEN[0] or path.startswith(ALWAYS_OPEN[1]):
        return None
    mods = cfg.get("modules")
    rules = {m: (v or {}).get("gateway", []) for m, v in mods.items()} if isinstance(mods, dict) else DEFAULT_RULES
    for module, rs in rules.items():
        if any(_match(r, method, path) for r in rs or []):
            return module
    return None


def _loopback(host: str) -> bool:
    return host in ("127.0.0.1", "::1", "localhost") or host.startswith("127.")


class StepUpMiddleware(BaseHTTPMiddleware):
    """Added INSIDE the CORS middleware (server.py), so 423s still carry CORS headers."""

    async def dispatch(self, request, call_next):
        method = request.method.upper()
        if method in ("GET", "HEAD", "OPTIONS"):
            return await call_next(request)
        d = sec_dir()
        cfg = load_config(d)
        path = request.url.path
        module = protected_module(method, path, cfg)
        if not module:
            return await call_next(request)
        st = read_state(d)
        if st.get("hardLocked"):
            return JSONResponse({"detail": {"code": "HARD_LOCKED", "module": module, "message": "The remote failsafe locked the Command Center; release it with `gabagool-cli clear-lock`."}}, status_code=423)
        if cfg.get("enabled") is False or _key(d) is None:
            return await call_next(request)
        host = (request.client.host if request.client else "") or ""
        if (cfg.get("gateway") or {}).get("exemptLoopbackAutomation", True) and _loopback(host) and "origin" not in request.headers:
            return await call_next(request)
        tokens = [t.strip() for t in request.headers.get("x-cc-elevation", "").split(",") if t.strip()]
        if any(verify_token(t, module, d=d) is None for t in tokens):
            return await call_next(request)
        return JSONResponse({"detail": {"code": "STEP_UP_REQUIRED", "module": module, "message": f"{module} is read-only; confirm with your PIN in the desktop app."}}, status_code=423)


# ── routes ───────────────────────────────────────────────────────────────────

@router.get("/state")
def security_state():
    d = sec_dir()
    s = read_state(d)
    cfg = load_config(d)
    return {"enabled": cfg.get("enabled", True) and _key(d) is not None, "hardLocked": bool(s.get("hardLocked")), "epoch": int(s.get("epoch") or 0),
            # When the paired phone last checked the mailbox (0 = not since the gateway started).
            # The desktop counts the companion as a usable second factor only while this is fresh,
            # so a phone that can't reach the gateway doesn't block the PIN-only fallback.
            "companionSeenAt": _COMPANION_SEEN["at"]}


_SEEN_SIGS: dict[str, float] = {}
_BAD: dict[str, list[float]] = {}


def _trading_dir() -> Path:
    return Path(os.environ.get("TRADING_DATA_DIR") or BASE_DIR / "data" / "trading")


def write_trading_lock(reason: str, actor: str, incident: str) -> bool:
    """Same file + format as trading_api._write_lock_failsafe / Rust failsafe; never replaces a held lock."""
    d = _trading_dir()
    d.mkdir(parents=True, exist_ok=True)
    p = d / "TRADING_LOCKED.json"
    if p.exists():
        return False
    _write_atomic(p, json.dumps({"locked": True, "at": _now(), "reason": reason, "actor": actor, "incidentId": incident, "source": "security-failsafe"}, indent=2))
    return True


@router.post("/emergency-kill")
async def emergency_kill(request: Request):
    """Remote failsafe. Auth = HMAC-SHA256 over `<ts>.<raw body>` with the remote-kill secret
    (X-CC-Timestamp + X-CC-Signature); no session or gateway token needed."""
    d = sec_dir()
    cfg = load_config(d)
    rk = cfg.get("remoteKill") or {}
    host = (request.client.host if request.client else "") or "?"
    src = f"webhook:{host}"
    if rk.get("enabled") is False:
        raise HTTPException(404, "remote kill is disabled")
    now = _now()
    window = [t for t in _BAD.get(host, []) if now - t < 60]
    if len(window) >= 5:
        raise HTTPException(429, "too many bad signatures; wait a minute")
    secret = remote_kill_secret(d)
    if not secret:
        raise HTTPException(503, "no remote-kill secret configured (run `gabagool-cli init`)")
    body = await request.body()
    ts = request.headers.get("x-cc-timestamp", "")
    sig = request.headers.get("x-cc-signature", "")
    why = verify_webhook(secret.encode(), ts, body, sig, now, float(rk.get("maxSkewSeconds", 120)))
    if why is None and sig in _SEEN_SIGS:
        why = "replayed signature"
    if why:
        _BAD[host] = window + [now]
        audit("remote_kill_rejected", "critical", "failure", None, src, {"reason": why}, d)
        raise HTTPException(401, f"rejected: {why}")
    for k, t in list(_SEEN_SIGS.items()):
        if now - t > 900:
            _SEEN_SIGS.pop(k, None)
    _SEEN_SIGS[sig] = now
    try:
        reason = str((json.loads(body or b"{}") or {}).get("reason") or "remote webhook")[:200]
    except (ValueError, AttributeError):
        reason = "remote webhook"
    incident = "sec-" + time.strftime("%Y%m%d-%H%M%S")
    steps = []
    try:
        s = hard_lock(reason, src, d)
        steps.append({"step": "revoke-sessions", "ok": True, "detail": f"hard lock on, epoch {s['epoch']}"})
    except Exception as e:  # noqa: BLE001
        steps.append({"step": "revoke-sessions", "ok": False, "detail": type(e).__name__})
    try:
        wrote = write_trading_lock(f"remote failsafe: {reason}", src, incident)
        steps.append({"step": "trading-lock", "ok": True, "detail": "desk lock written" if wrote else "desk lock already held"})
    except OSError as e:
        steps.append({"step": "trading-lock", "ok": False, "detail": type(e).__name__})
    if rk.get("flattenPositions"):
        try:
            import trading_api  # noqa: PLC0415 — only on the opt-in path
            trading_api._bridge_post("/kill-switch", {"reason": f"remote failsafe: {reason}", "dryRun": False}, src, timeout=45.0)
            steps.append({"step": "positions", "ok": True, "detail": "cancel + flatten started"})
        except Exception as e:  # noqa: BLE001
            steps.append({"step": "positions", "ok": False, "detail": f"E-stop unreachable ({type(e).__name__}); the desk lock still holds"})
    else:
        steps.append({"step": "positions", "ok": True, "detail": "left untouched (remoteKill.flattenPositions is off)"})
    ok = all(s["ok"] for s in steps if s["step"] != "positions")
    audit("remote_kill", "critical", "success" if ok else "failure", "trading", src, {"reason": reason, "incidentId": incident, "steps": steps}, d)
    return {"ok": ok, "incidentId": incident, "steps": steps}


# Companion mailbox: id → request (+ response). In memory: requests live ≤ 10 min.
_COMPANION: dict[str, dict[str, Any]] = {}
_COMPANION_LOCK = threading.Lock()
# Last time a non-loopback client (the phone) polled /companion/pending; reported by /state.
_COMPANION_SEEN: dict[str, float] = {"at": 0.0}


def _gc():
    now = _now()
    for k, v in list(_COMPANION.items()):
        if now > float(v.get("expiresAt", 0)) + 60:
            _COMPANION.pop(k, None)


def _require_loopback(request: Request):
    host = (request.client.host if request.client else "") or ""
    if not _loopback(host):
        raise HTTPException(403, "desktop (loopback) only")


# Typed pairing code, the fallback for the QR. The desktop parks its one-time pairing payload here
# under a short code; the phone types the code and takes the payload once. Memory only (never on
# disk), one offer at a time, gone after its 2-minute life or the first claim; 5 wrong codes in a
# row wipe the offer. The payload is the same one the QR carries, so the desktop still finishes the
# pairing only after the phone's first fingerprint approval.
PAIR_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O or 1/I
PAIR_CODE_LEN = 8
PAIR_MAX_FAILS = 5
_PAIR: dict[str, Any] = {"hash": None, "payload": None, "exp": 0.0, "fails": 0}
_PAIR_LOCK = threading.Lock()


def norm_pair_code(code: Any) -> str:
    """'abcd-2345 ' → 'ABCD2345' (pure)."""
    return "".join(ch for ch in str(code or "").upper() if ch not in " -")


def valid_pair_code(code: str) -> bool:
    return len(code) == PAIR_CODE_LEN and all(ch in PAIR_CODE_ALPHABET for ch in code)


def _pair_hash(code: str) -> str:
    return hashlib.sha256(("gbgpaircode|" + code).encode()).hexdigest()


@router.post("/companion/pair-offer")
async def companion_pair_offer(request: Request):
    """Desktop (loopback only): park the pairing payload under a short code."""
    _require_loopback(request)
    b = await request.json()
    code, payload = norm_pair_code(b.get("code")), str(b.get("payload", ""))
    exp = float(b.get("expiresAt") or 0)
    if not valid_pair_code(code):
        raise HTTPException(400, "bad pairing code")
    if not payload.startswith("gbgpair1|") or len(payload) > 2000:
        raise HTTPException(400, "bad pairing payload")
    exp = min(exp or _now() + 120, _now() + 180)
    with _PAIR_LOCK:
        _PAIR.update(hash=_pair_hash(code), payload=payload, exp=exp, fails=0)
    return {"ok": True, "expiresAt": exp}


@router.post("/companion/pair-cancel")
async def companion_pair_cancel(request: Request):
    _require_loopback(request)
    with _PAIR_LOCK:
        _PAIR.update(hash=None, payload=None, exp=0.0, fails=0)
    return {"ok": True}


@router.post("/companion/pair-claim")
async def companion_pair_claim(request: Request):
    """Phone: trade the typed code for the pairing payload, once."""
    b = await request.json()
    code = norm_pair_code(b.get("code"))
    with _PAIR_LOCK:
        live = _PAIR["hash"] is not None and _now() <= float(_PAIR["exp"])
        if not live:
            _PAIR.update(hash=None, payload=None, exp=0.0, fails=0)
            raise HTTPException(404, "No pairing code is waiting. Show one on the desktop (Settings → Security).")
        if not valid_pair_code(code) or not hmac.compare_digest(_pair_hash(code), str(_PAIR["hash"])):
            _PAIR["fails"] = int(_PAIR["fails"]) + 1
            if _PAIR["fails"] >= PAIR_MAX_FAILS:
                _PAIR.update(hash=None, payload=None, exp=0.0, fails=0)
                raise HTTPException(429, "Too many wrong codes: that pairing code is cancelled. Show a new one on the desktop.")
            raise HTTPException(404, "That code doesn't match. Check it on the desktop.")
        payload = _PAIR["payload"]
        _PAIR.update(hash=None, payload=None, exp=0.0, fails=0)
    return {"payload": payload}


# Pairing never expires (urgent fix pass): the phone confirms a QR pairing by itself right after it
# stores the key (an HMAC over "pairconfirm|desktop|phone" with the new key, which unlocks nothing),
# instead of waiting for an approval request nobody sent within the QR's 2 minutes. The gateway is
# only the mailbox: one slot, memory only, taken once by the desktop (loopback), gone after 5 min.
PAIR_CONFIRM_TTL_S = 300.0
_PAIR_CONFIRM: dict[str, Any] = {}


def _hexish_sig(s: Any) -> bool:
    return isinstance(s, str) and 32 <= len(s) <= 128 and all(c in "0123456789abcdef" for c in s.lower())


@router.post("/companion/pair-confirm")
async def companion_pair_confirm_put(request: Request):
    """Phone: leave the pairing confirmation for the desktop."""
    b = await request.json()
    device, sig = str(b.get("device") or "")[:80], b.get("sig")
    if not device or not _hexish_sig(sig):
        raise HTTPException(400, "bad pairing confirmation")
    with _PAIR_LOCK:
        _PAIR_CONFIRM.clear()
        _PAIR_CONFIRM.update(device=device, sig=str(sig).lower(), at=_now())
    return {"ok": True}


@router.get("/companion/pair-confirm")
def companion_pair_confirm_take(request: Request):
    """Desktop (loopback only): take the confirmation, once."""
    _require_loopback(request)
    with _PAIR_LOCK:
        item = dict(_PAIR_CONFIRM)
        _PAIR_CONFIRM.clear()
    if not item or _now() - float(item.get("at", 0)) > PAIR_CONFIRM_TTL_S:
        return {"device": None, "sig": None}
    return {"device": item["device"], "sig": item["sig"]}


# ── Section 29: the ID vault's phone relay ───────────────────────────────────────
# The paired phone asks for its list or one image (signed with the pairing key after its own
# fingerprint check); the desktop answers, sealed end to end with a key derived from the pairing key,
# so this relay only ever holds ciphertext, in memory, for a minute. Wipe orders (signed by the
# desktop) are kept in a small file so a phone that's offline for days still gets them.
VAULT_TTL_S = 60.0
VAULT_MAX_REQ = 20
VAULT_RESP_MAX = 48 * 1024 * 1024
_VAULT_LOCK = threading.Lock()
_VAULT_REQ: list[dict] = []
_VAULT_RESP: dict[str, dict] = {}


def _vault_gc(now: float) -> None:
    _VAULT_REQ[:] = [r for r in _VAULT_REQ if now - float(r.get("at", 0)) <= VAULT_TTL_S][-VAULT_MAX_REQ:]
    for k in [k for k, v in _VAULT_RESP.items() if now - float(v.get("at", 0)) > VAULT_TTL_S]:
        _VAULT_RESP.pop(k, None)


def _hexish(s: Any, lo: int, hi: int) -> bool:
    return isinstance(s, str) and lo <= len(s) <= hi and all(c in "0123456789abcdefABCDEF" for c in s)


@router.post("/vault/request")
async def vault_request(request: Request):
    """Phone: a signed vault request (list / image / wipe check). The desktop verifies the signature."""
    b = await request.json()
    rid = b.get("id")
    if not _hexish(rid, 16, 64) or b.get("kind") not in ("list", "image"):
        raise HTTPException(400, "bad vault request")
    item = {"id": rid, "kind": b["kind"], "entry": str(b.get("entry", ""))[:40], "side": str(b.get("side", ""))[:10],
            "ts": float(b.get("ts") or 0), "device": str(b.get("device", ""))[:80], "sig": str(b.get("sig", ""))[:128], "at": _now()}
    with _VAULT_LOCK:
        _vault_gc(_now())
        _VAULT_REQ.append(item)
    return {"ok": True}


@router.get("/vault/requests")
def vault_requests(request: Request):
    """Desktop (loopback only): take the waiting phone requests."""
    _require_loopback(request)
    with _VAULT_LOCK:
        _vault_gc(_now())
        out = list(_VAULT_REQ)
        _VAULT_REQ.clear()
    return {"requests": out}


@router.post("/vault/response")
async def vault_response(request: Request):
    """Desktop (loopback only): the sealed answer to one request."""
    _require_loopback(request)
    b = await request.json()
    rid, blob = b.get("id"), b.get("blob")
    if not _hexish(rid, 16, 64) or not isinstance(blob, str) or len(blob) > VAULT_RESP_MAX:
        raise HTTPException(400, "bad vault response")
    with _VAULT_LOCK:
        _vault_gc(_now())
        _VAULT_RESP[rid] = {"blob": blob, "error": str(b.get("error", ""))[:200], "at": _now()}
    return {"ok": True}


@router.get("/vault/response/{rid}")
def vault_response_get(rid: str):
    """Phone: its sealed answer, once."""
    if not _hexish(rid, 16, 64):
        raise HTTPException(400, "bad id")
    with _VAULT_LOCK:
        _vault_gc(_now())
        r = _VAULT_RESP.pop(rid, None)
    return {"state": "pending"} if r is None else {"state": "done", "blob": r["blob"], "error": r["error"]}


def _wipe_file() -> Path:
    return sec_dir() / "vault_phone_wipe.json"


@router.post("/vault/wipe")
async def vault_wipe_order(request: Request):
    """Desktop (loopback only): a signed order for the phone to delete its kept copy."""
    _require_loopback(request)
    b = await request.json()
    if not _hexish(b.get("wipeId"), 16, 64) or not _hexish(b.get("sig"), 64, 64):
        raise HTTPException(400, "bad wipe order")
    doc = {"wipeId": b["wipeId"], "ts": float(b.get("ts") or _now()), "sig": b["sig"], "ackedAt": None}
    _wipe_file().write_text(json.dumps(doc), encoding="utf-8")
    return {"ok": True}


@router.get("/vault/wipe")
def vault_wipe_get(request: Request):
    """Phone: the current wipe order (or null). Desktop: the same, with whether it was done."""
    try:
        return {"order": json.loads(_wipe_file().read_text(encoding="utf-8"))}
    except (OSError, ValueError):
        return {"order": None}


@router.post("/vault/wipe/ack")
async def vault_wipe_ack(request: Request):
    """Phone: it wiped its copy (signed; the desktop checks the signature when it reads the status)."""
    b = await request.json()
    try:
        doc = json.loads(_wipe_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise HTTPException(404, "no wipe order")
    if b.get("wipeId") != doc.get("wipeId") or not _hexish(b.get("sig"), 64, 64):
        raise HTTPException(400, "bad ack")
    doc["ackedAt"] = _now()
    doc["ackSig"] = b["sig"]
    _wipe_file().write_text(json.dumps(doc), encoding="utf-8")
    return {"ok": True}


@router.post("/companion/request")
async def companion_request(request: Request):
    _require_loopback(request)
    b = await request.json()
    rid, nonce = str(b.get("id", "")), str(b.get("nonce", ""))
    if not (8 <= len(rid) <= 64 and rid.isalnum() and 8 <= len(nonce) <= 64 and nonce.isalnum()):
        raise HTTPException(400, "bad request id / nonce")
    exp = min(float(b.get("expiresAt") or 0), _now() + 600)
    with _COMPANION_LOCK:
        _gc()
        _COMPANION[rid] = {"id": rid, "nonce": nonce, "device": str(b.get("device", ""))[:80], "purpose": str(b.get("purpose", ""))[:40], "expiresAt": exp, "createdAt": _now(), "state": "pending"}
    return {"ok": True}


@router.get("/companion/pending")
def companion_pending(request: Request):
    now = _now()
    if not _loopback((request.client.host if request.client else "") or ""):
        _COMPANION_SEEN["at"] = now
    with _COMPANION_LOCK:
        _gc()
        return {"requests": [{k: v[k] for k in ("id", "nonce", "device", "purpose", "expiresAt")} for v in _COMPANION.values() if v["state"] == "pending" and now <= v["expiresAt"]]}


@router.post("/companion/respond")
async def companion_respond(request: Request):
    b = await request.json()
    rid = str(b.get("id", ""))
    with _COMPANION_LOCK:
        r = _COMPANION.get(rid)
        if not r or r["state"] != "pending" or _now() > r["expiresAt"]:
            raise HTTPException(404, "no such pending request")
        if b.get("approve"):
            sig, dev = str(b.get("sig", ""))[:128], str(b.get("deviceId", ""))[:80]
            if not sig or not dev:
                raise HTTPException(400, "sig and deviceId required")
            r.update(state="approved", sig=sig, deviceId=dev)
        else:
            r.update(state="denied")
    return {"ok": True}


@router.get("/companion/result/{rid}")
def companion_result(rid: str, request: Request):
    _require_loopback(request)
    with _COMPANION_LOCK:
        r = _COMPANION.get(rid)
        if not r or (_now() > r["expiresAt"] and r["state"] == "pending"):
            return {"state": "expired"}
        out = {"state": r["state"]}
        if r["state"] == "approved":
            out.update(sig=r["sig"], deviceId=r["deviceId"])
        if r["state"] != "pending":
            _COMPANION.pop(rid, None)  # one-shot
        return out


@router.post("/companion/alert")
async def companion_alert(request: Request):
    """Desktop Rust queues a signed alert for the phone (loopback only)."""
    _require_loopback(request)
    b = await request.json()
    rid = str(b.get("id", ""))
    if not (8 <= len(rid) <= 64 and rid.isalnum()):
        raise HTTPException(400, "bad alert id")
    item = {"id": rid, "ts": int(b.get("ts") or _now()), "event": str(b.get("event", ""))[:60], "severity": str(b.get("severity", "info"))[:10],
            "title": str(b.get("title", ""))[:200], "body": str(b.get("body", ""))[:400], "device": str(b.get("device", ""))[:80], "sig": str(b.get("sig", ""))[:128]}
    inbox_put(item)
    return {"ok": True}


@router.get("/companion/alerts")
def companion_alerts(since: float = 0, limit: int = 50):
    """The phone polls this (NetBird + gateway token); newest last."""
    items = [i for i in inbox_read() if float(i.get("ts", 0)) > since]
    return {"alerts": items[-max(1, min(limit, _INBOX_MAX)):], "now": _now()}
