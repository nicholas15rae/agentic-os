"""Rolling system snapshots + what-happened reports (section pass: Droplet control + system snapshot report).

Every `EVERY_S` seconds the gateway saves one small snapshot of Mortadella, the droplet and the phone
link: services up or down, loaded models, VRAM, CPU, temperatures, the network path, the last errors
and running jobs. Snapshots live in data/snapshots/ (gitignored), capped by count and bytes, oldest
dropped first.

What-happened reports:
  * at start: the gateway leaves a marker file while it runs and removes it on a clean shutdown. A
    marker left behind means the last run ended without one (crash, kill, power cut). The stop and
    restart scripts force-kill the gateway, so they remove the marker themselves (cc-common.ps1
    `Clear-CcGatewayMarker`). Windows' boot time tells a PC restart apart from a gateway-only stop,
    and event 1074 a planned restart from a power cut or crash. The first snapshot after start is
    compared with the last one before it: what came back, what newly needs Nic, what was down before.
  * while running: new desktop-app panic.log lines (`install_panic_log`) and engine watchdog
    restarts / give-ups since the last look; the droplet coming back after being down.
  * on reconnect: the app or the phone POSTs /api/snapshots/reconnect after it couldn't reach the
    gateway. That report lists every connector with its state. A dropped one gets one more
    read-only health check a few seconds later (the only "reconnect" done here): nothing is started,
    restarted or woken. Whatever is still down is listed as needing Nic.

Everything here only looks. No secret is ever stored: no URLs, keys, tokens or mesh IPs, only labels,
states and short, redacted reasons.
"""
from __future__ import annotations

import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Optional

from fastapi import APIRouter, Body, HTTPException, Query

ROOT = Path(__file__).parent.resolve()
DIR = ROOT / "data" / "snapshots"

EVERY_S = 300  # one snapshot every 5 minutes
FIRST_DELAY_S = 60  # the first one after start: give the startup task time to bring services up
MAX_SNAPSHOTS = 288  # a day at 5 minutes
MAX_SNAPSHOT_BYTES = 768 * 1024
MAX_REPORTS = 60
GAP_FACTOR = 3  # no snapshot for 3 intervals = the gateway (or the PC) was not running
RECONNECT_DEDUP_S = 60  # one reconnect report a minute at most (the app and the phone both ask)
RETRY_DELAY_S = 5.0
PROBE_TIMEOUT_S = 2.5
DROPLET_TIMEOUT_S = 3.0
COMFY_URL = "http://127.0.0.1:8188/system_stats"

CONNECTORS: list[tuple[str, str]] = [
    ("n8n", "n8n"),
    ("gmail", "Gmail"),
    ("instagram", "Instagram"),
    ("ibkr", "IBKR / TWS"),
    ("netbird", "NetBird"),
    ("engine", "LM Studio / engine"),
    ("comfyui", "ComfyUI"),
    ("elevenlabs", "ElevenLabs"),
    ("whisper", "Whisper"),
]
CONNECTOR_IDS = {c for c, _ in CONNECTORS}
# States: up, partial, down, off (switched off by Nic), unknown (can't be seen from here),
# configured (a cloud service with its key saved; not called), missing (not set up).
STATES = ("up", "partial", "down", "off", "unknown", "configured", "missing")

_lock = threading.RLock()
_reconnect_lock = threading.Lock()  # one reconnect sweep at a time (held through the sweep, not _lock)
_stop = threading.Event()
_thread: Optional[threading.Thread] = None


def configure(directory: Path) -> None:
    """Point the store somewhere else (tests)."""
    global DIR
    DIR = Path(directory)


def _p(name: str) -> Path:
    return DIR / name


# ── redaction (pure) ─────────────────────────────────────────────────────────

_SECRETISH = [
    (re.compile(r"(?i)\b(token|key|secret|password|passwd|pwd|bearer|authorization|api[_-]?key)\b\s*[=:]\s*\S+"), r"\1=•••"),
    (re.compile(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]{8,}"), "Bearer •••"),
    (re.compile(r"\b[A-Za-z0-9_\-]{32,}\b"), "•••"),  # long opaque strings (keys, tokens, hashes)
    (re.compile(r"https?://[^\s'\"<>]+"), "<url>"),
    (re.compile(r"\b100\.\d{1,3}\.\d{1,3}\.\d{1,3}\b"), "<mesh-ip>"),
]


def redact(text: Any, limit: int = 300) -> str:
    """A short, secret-free version of `text`: no URLs, mesh IPs, key=value secrets or long opaque strings."""
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    for rx, rep in _SECRETISH:
        s = rx.sub(rep, s)
    return s if len(s) <= limit else s[: limit - 1] + "…"


# ── file helpers ─────────────────────────────────────────────────────────────

def _atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".tmp-{os.getpid()}-{threading.get_ident()}")
    tmp.write_text(text, encoding="utf-8")
    for i in range(5):  # Windows: a reader may hold the file for a moment
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if i == 4:
                tmp.unlink(missing_ok=True)
                raise
            time.sleep(0.05)


def _read_jsonl(path: Path) -> list[dict]:
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    out = []
    for line in lines:
        try:
            v = json.loads(line)
        except ValueError:
            continue  # a torn last line (power cut mid-write) is skipped, never fatal
        if isinstance(v, dict):
            out.append(v)
    return out


def trim(rows: list[dict], max_n: int, max_bytes: int) -> list[str]:
    """Pure: the newest rows (as JSON lines) that fit both caps, oldest dropped first."""
    lines = [json.dumps(r, separators=(",", ":")) for r in rows][-max_n:] if max_n > 0 else []
    total = sum(len(x) + 1 for x in lines)
    while lines and total > max_bytes:
        total -= len(lines.pop(0)) + 1
    return lines


def _append_capped(path: Path, row: dict, max_n: int, max_bytes: int) -> None:
    with _lock:
        rows = _read_jsonl(path)
        rows.append(row)
        lines = trim(rows, max_n, max_bytes)
        _atomic_write(path, "\n".join(lines) + ("\n" if lines else ""))


def read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


# ── snapshots ────────────────────────────────────────────────────────────────

def append_snapshot(snap: dict) -> None:
    _append_capped(_p("snapshots.jsonl"), snap, MAX_SNAPSHOTS, MAX_SNAPSHOT_BYTES)


def read_snapshots(limit: int = MAX_SNAPSHOTS) -> list[dict]:
    """Oldest first, at most `limit` (the newest)."""
    with _lock:
        rows = _read_jsonl(_p("snapshots.jsonl"))
    return rows[-max(1, limit):]


def last_snapshot() -> Optional[dict]:
    rows = read_snapshots(1)
    return rows[-1] if rows else None


# ── reports ──────────────────────────────────────────────────────────────────

def add_report(report: dict) -> dict:
    _append_capped(_p("reports.jsonl"), report, MAX_REPORTS, 2 * 1024 * 1024)
    return report


def list_reports(limit: int = MAX_REPORTS) -> list[dict]:
    """Newest first."""
    with _lock:
        rows = _read_jsonl(_p("reports.jsonl"))
    return list(reversed(rows))[: max(1, limit)]


def mark_seen(report_id: str) -> bool:
    with _lock:
        path = _p("reports.jsonl")
        rows = _read_jsonl(path)
        hit = False
        for r in rows:
            if r.get("id") == report_id and not r.get("seen"):
                r["seen"] = True
                hit = True
        if hit:
            _atomic_write(path, "\n".join(json.dumps(r, separators=(",", ":")) for r in rows) + "\n")
        return hit


# ── the run marker (unclean-exit detection) ─────────────────────────────────

def read_marker() -> Optional[dict]:
    m = read_json(_p("gateway.running"))
    return m if isinstance(m, dict) else None


def write_marker(now: Optional[float] = None) -> None:
    _atomic_write(_p("gateway.running"), json.dumps({"pid": os.getpid(), "startedAt": now or time.time()}))


def clear_marker() -> None:
    try:
        _p("gateway.running").unlink()
    except OSError:
        pass


def boot_time(now: Optional[float] = None) -> Optional[float]:
    """When Windows (or Linux) last booted, epoch seconds; None when unknown."""
    now = time.time() if now is None else now
    try:
        if sys.platform == "win32":
            import ctypes

            f = ctypes.windll.kernel32.GetTickCount64
            f.restype = ctypes.c_uint64
            return now - f() / 1000.0
        with open("/proc/uptime", encoding="ascii") as fh:
            return now - float(fh.read().split()[0])
    except Exception:
        return None


# ── outage detection (pure) ─────────────────────────────────────────────────

def detect_outage(last_at: Optional[float], marker: Optional[dict], now: float, booted_at: Optional[float], every_s: float = EVERY_S, planned_at: Optional[float] = None) -> Optional[dict]:
    """What the gateway's start says about the time before it, or None for a clean stop.

    A marker left behind = the last run never shut down cleanly (the stop / restart scripts remove
    it when they stop the gateway, see cc-common.ps1 `Clear-CcGatewayMarker`). The PC booting after
    the last sign of life = the whole PC went down; `planned_at` (Windows event 1074: a restart or
    shutdown someone or Windows Update asked for) between then and the boot makes it a planned
    restart, otherwise a power cut or crash. No boot = only the gateway stopped (killed or crashed)."""
    if not marker:
        return None
    # The last sign of life: the newer of the last snapshot and this run's start (a run that died
    # before its first snapshot must not be dated to the previous run's last snapshot).
    down_at = max((x for x in (last_at, marker.get("startedAt")) if isinstance(x, (int, float)) and x > 0), default=None)
    gap = (now - down_at) if down_at else None
    pc = bool(booted_at and down_at and booted_at > down_at)
    planned = bool(pc and planned_at and down_at - 60 <= planned_at <= booted_at)
    if planned:
        kind, what = "pc-restart", "Mortadella was restarted on purpose (Windows logged a planned restart or shutdown: a reboot, an update or a shutdown)"
    elif pc:
        kind, what = "pc-restart", "Mortadella restarted without a planned shutdown (a power cut, a crash or a forced restart)"
    else:
        kind, what = "gateway-stop", "The gateway stopped without a clean shutdown (it was killed or it crashed)"
    if gap is not None and gap > GAP_FACTOR * every_s:
        what += f"; nothing was recorded for {_dur(gap)}"
    return {"kind": kind, "what": what, "downAt": down_at, "upAt": now, "bootedAt": booted_at if pc else None, "planned": planned}


_EVENT_TIME = re.compile(r"""SystemTime=['"](\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z?['"]""")


def parse_event_time(xml: str) -> Optional[float]:
    """Pure: the newest TimeCreated in `wevtutil qe ... /f:xml` output, epoch seconds (UTC)."""
    from datetime import datetime, timezone

    best = None
    for m in _EVENT_TIME.finditer(xml or ""):
        try:
            t = datetime.strptime(m.group(1), "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc).timestamp()
        except ValueError:
            continue
        t += float("0." + m.group(2)) if m.group(2) else 0.0
        best = t if best is None else max(best, t)
    return best


def last_planned_shutdown() -> Optional[float]:
    """When Windows last logged a planned restart / shutdown (System log, event 1074), or None.
    Read-only (`wevtutil qe`), Windows only, a few seconds at most, once per gateway start."""
    if sys.platform != "win32":
        return None
    try:
        import subprocess

        out = subprocess.run(
            ["wevtutil", "qe", "System", "/q:*[System[(EventID=1074)]]", "/c:1", "/rd:true", "/f:xml"],
            capture_output=True, text=True, timeout=8, creationflags=0x0800_0000,
        )
        return parse_event_time(out.stdout) if out.returncode == 0 else None
    except Exception:
        return None


def _dur(s: float) -> str:
    s = max(0, int(s))
    if s < 90:
        return f"{s} s"
    if s < 90 * 60:
        return f"{round(s / 60)} min"
    if s < 48 * 3600:
        return f"{s / 3600:.1f} h"
    return f"{s / 86400:.1f} days"


# ── crash logs (pure parsers + readers) ─────────────────────────────────────

_PANIC_LINE = re.compile(r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})(?:\.\d+)?\s+pid=(\d+)\s+thread=(\S+)\s+(.*)$")


def panic_entries(text: str, since: float) -> list[dict]:
    """panic.log lines (lib.rs `panic_log_line`: local time, pid, thread, message) after `since`."""
    out = []
    for line in (text or "").splitlines():
        m = _PANIC_LINE.match(line.strip())
        if not m:
            continue
        try:
            at = time.mktime(time.strptime(m.group(1), "%Y-%m-%d %H:%M:%S"))
        except ValueError:
            continue
        if at > since:
            out.append({"at": at, "source": "desktop app panic.log", "text": redact(f"thread {m.group(3)}: {m.group(4)}", 240)})
    return out[-5:]


_WD_EVENTS = ("crash", "unhealthy", "restarted", "restart-failed", "gave-up")


def _wd_time(v: Any) -> Optional[float]:
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return time.mktime(time.strptime(str(v), "%Y-%m-%d %H:%M:%S"))
    except ValueError:
        return None


def watchdog_entries(rows: list[dict], since: float) -> list[dict]:
    """Engine watchdog events (engine/watchdog.py `log`: local-time `at`, `event`) after `since`."""
    out = []
    for r in rows:
        ev = str(r.get("event") or "")
        at = _wd_time(r.get("at"))
        if ev not in _WD_EVENTS or at is None or at <= since:
            continue
        model = Path(str(r.get("model") or "")).name
        why = r.get("error") or (f"health {r['health']}" if r.get("health") else "") or (
            f"exit code {r['exitCode']}" if isinstance(r.get("exitCode"), int) else "")
        text = ", ".join(x for x in (f"engine {ev}", model, str(why)) if x)
        out.append({"at": at, "source": "engine watchdog", "text": redact(text, 200), "gaveUp": ev == "gave-up"})
    return out[-5:]


def panic_log_path() -> Optional[Path]:
    appdata = os.environ.get("APPDATA")
    return Path(appdata) / "os.agentic.commandcenter" / "logs" / "panic.log" if appdata else None


def _tail(path: Optional[Path], max_bytes: int = 32 * 1024) -> str:
    if not path:
        return ""
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            size = f.tell()
            f.seek(max(0, size - max_bytes))
            text = f.read().decode("utf-8", "replace")
    except OSError:
        return ""
    # Started mid-file: the first line is cut, drop it.
    return text.split("\n", 1)[1] if size > max_bytes and "\n" in text else text


def read_crash_log(since: float) -> list[dict]:
    rows: list[dict] = []
    try:
        from engine.llama_engine import Engine, load_settings

        wd = Engine(load_settings()).data / "logs" / "watchdog.jsonl"
        rows = [json.loads(x) for x in _tail(wd).splitlines() if x.strip().startswith("{")]
    except Exception:
        rows = []
    return sorted(panic_entries(_tail(panic_log_path()), since) + watchdog_entries(rows, since), key=lambda e: e["at"])


# ── the probes (each one read-only; every failure is a state, never an exception) ──

def _get(url: str, timeout: float) -> tuple[bool, str, Optional[int]]:
    started = time.monotonic()
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "gabagoul-snapshot"}), timeout=timeout) as r:
            r.read(256)
            return True, f"HTTP {r.status}", int((time.monotonic() - started) * 1000)
    except urllib.error.HTTPError as e:
        return (e.code < 500 and e.code not in (401, 403)), f"HTTP {e.code}", int((time.monotonic() - started) * 1000)
    except Exception as e:  # noqa: BLE001
        return False, type(e).__name__, None


def _app_cfg(name: str) -> dict:
    appdata = os.environ.get("APPDATA")
    if not appdata:
        return {}
    v = read_json(Path(appdata) / "os.agentic.commandcenter" / name)
    return v if isinstance(v, dict) else {}


def _is_loopback(url: str) -> bool:
    from urllib.parse import urlsplit

    try:
        h = (urlsplit(url).hostname or "").lower()
    except ValueError:
        return False
    return h in ("localhost", "::1") or h.startswith("127.")


def _probe_url(p: dict) -> str:
    """Same health URLs as services.rs `probe_url`."""
    base = str(p.get("baseUrl") or "").rstrip("/")
    kind, engine = p.get("kind"), p.get("engine")
    origin = re.sub(r"^(https?://[^/]+).*$", r"\1", base)
    if kind == "n8n":
        return f"{base}/healthz"
    if kind == "tts":
        return f"{origin}/speakers_list" if engine == "xtts" else f"{base}/audio/voices"
    if kind == "stt" and engine == "whispercpp":
        return f"{origin}/"
    return f"{base}/models"


def probe_services(providers: dict, get: Callable = _get) -> list[dict]:
    """Every LOCAL provider in providers.json (the gateway answers for itself): id, label, kind, up, ms."""
    out, seen = [], set()
    for p in providers.get("providers") or []:
        if not isinstance(p, dict) or p.get("kind") in ("integration", "agentic-os") or not _is_loopback(str(p.get("baseUrl") or "")):
            continue
        url = _probe_url(p)
        if url in seen:
            continue
        seen.add(url)
        ok, detail, ms = get(url, PROBE_TIMEOUT_S)
        out.append({"id": str(p.get("id") or ""), "label": str(p.get("label") or p.get("id") or "?")[:60], "kind": str(p.get("kind") or ""), "up": ok, "ms": ms, "detail": detail})
    return out


def probe_droplet(os_cfg: dict, get: Callable = _get) -> dict:
    """The droplet's model endpoint, unless it is switched off or the kill switch is on (then never contacted)."""
    d = os_cfg.get("droplet") or {}
    if not d.get("enabled"):
        return {"state": "off", "detail": "switched off in Settings (not contacted)"}
    if (os_cfg.get("privacy") or {}).get("killSwitch"):
        return {"state": "off", "detail": "kill switch on (not contacted)"}
    url = str(d.get("modelUrl") or "").rstrip("/")
    if not url:
        return {"state": "unknown", "detail": "no model URL set"}
    ok, detail, ms = get(f"{url}/models", DROPLET_TIMEOUT_S)
    return {"state": "up" if ok else "down", "ms": ms, "detail": "model server answered" if ok else f"model server not answering ({detail})"}


def netbird_view() -> dict:
    try:
        import net_api

        data = net_api.status_snapshot()
    except Exception as e:  # noqa: BLE001
        return {"state": "down", "detail": redact(e, 120), "peers": []}
    mgmt = bool((data.get("management") or {}).get("connected"))
    signal = bool((data.get("signal") or {}).get("connected"))
    peers = []
    for p in (data.get("peers") or {}).get("details") or []:
        if isinstance(p, dict):
            peers.append({"name": (str(p.get("fqdn") or "").split(".", 1)[0] or "?")[:40], "ip": str(p.get("netbirdIp") or "").split("/")[0], "status": str(p.get("status") or "unknown").lower(), "path": p.get("connectionType") or None})
    state = "up" if mgmt and signal else "partial" if mgmt or signal else "down"
    return {"state": state, "detail": "management + signal connected" if state == "up" else "management/signal not fully connected", "peers": peers}


def phone_link(devices: list[dict], peers: list[dict], now: float) -> dict:
    """Pure: the phone(s) the gateway knows (device registry) with their NetBird path. Names only, no IPs."""
    out = []
    for d in devices:
        if d.get("kind") != "phone" or d.get("revokedAt") or d.get("scope") == "lockscreen":
            continue
        peer = next((p for p in peers if d.get("lastIp") and p.get("ip") == d.get("lastIp")), None)
        seen = d.get("lastSeen")
        out.append({"name": str(d.get("name") or "phone")[:40], "lastSeenAgoS": int(now - seen) if isinstance(seen, (int, float)) else None, "mesh": peer["status"] if peer else None, "path": peer["path"] if peer else None})
    if not out:
        return {"state": "unknown", "detail": "no phone registered", "phones": []}
    fresh = [x for x in out if x["lastSeenAgoS"] is not None and x["lastSeenAgoS"] < 15 * 60]
    linked = [x for x in out if x["mesh"] == "connected"]
    state = "up" if fresh or linked else "down"
    best = (fresh or linked or out)[0]
    ago = f"last seen {_dur(best['lastSeenAgoS'])} ago" if best["lastSeenAgoS"] is not None else "never seen"
    path = f", NetBird {best['path']}" if best.get("path") else ""
    return {"state": state, "detail": f"{best['name']}: {ago}{path}", "phones": out}


def _devices() -> list[dict]:
    try:
        import device_registry

        return list(device_registry._load().get("devices") or [])
    except Exception:
        return []


def _models_and_jobs() -> tuple[dict, list[dict]]:
    models: dict = {"loaded": [], "engine": None}
    jobs: list[dict] = []
    try:
        import command_center_api as cc

        models["loaded"] = [str(m.get("id"))[:80] for m in cc.llm_loaded_models()][:5]
        g = cc.gpu_state()
        if g.get("active"):
            jobs.append({"what": "GPU borrowed", "detail": redact(g.get("holder") or "?", 80)})
    except Exception:
        pass
    try:
        from engine.llama_engine import Engine, load_settings

        st = Engine(load_settings()).status()
        models["engine"] = {"enabled": bool(st.get("enabled")), "health": st.get("health"), "model": st.get("alias")}
    except Exception:
        pass
    return models, jobs


def _ibkr() -> dict:
    try:
        import trading_api

        s = trading_api.trading_status()
    except Exception as e:  # noqa: BLE001
        return {"state": "unknown", "detail": redact(e, 100)}
    st = str(s.get("state") or "")
    if st == "BRIDGE_OFFLINE":
        return {"state": "down", "detail": "trading bridge not running"}
    if st.upper() in ("CONNECTED", "READY", "OK", "LIVE"):
        return {"state": "up", "detail": f"bridge {st.lower()}"}
    return {"state": "partial", "detail": redact(f"bridge up, TWS {st.lower() or 'state unknown'}", 100)}


@dataclass
class Sources:
    """Where a snapshot's facts come from. Tests swap these for fakes; the defaults are the real reads."""
    stats: Callable[[], dict] = field(default=lambda: __import__("system_stats").snapshot())
    providers: Callable[[], dict] = field(default=lambda: _app_cfg("providers.json"))
    os_cfg: Callable[[], dict] = field(default=lambda: _app_cfg("os.json"))
    get: Callable = _get
    netbird: Callable[[], dict] = netbird_view
    devices: Callable[[], list] = _devices
    models_jobs: Callable[[], tuple] = _models_and_jobs
    ibkr: Callable[[], dict] = _ibkr
    crash_log: Callable[[float], list] = read_crash_log
    cred_names: Callable[[], set] = field(default=lambda: _cred_names())


def _cred_names() -> set:
    try:
        import command_center_api as cc

        return cc._cred_names()
    except Exception:
        return set()


def connector_states(services: list[dict], providers: dict, droplet: dict, netbird: dict, ibkr: dict, models: dict, comfy: tuple, creds: set, os_cfg: dict) -> list[dict]:
    """Pure: the nine connectors the reconnect report lists, from one snapshot's facts."""
    by_kind = lambda k: [s for s in services if s["kind"] == k]  # noqa: E731
    provs = [p for p in providers.get("providers") or [] if isinstance(p, dict)]

    def svc(rows: list[dict], none_state: str, none_detail: str) -> tuple[str, str]:
        if not rows:
            return none_state, none_detail
        up = [r for r in rows if r["up"]]
        if len(up) == len(rows):
            return "up", ", ".join(r["label"] for r in rows)[:120]
        if up:
            return "partial", f"down: {', '.join(r['label'] for r in rows if not r['up'])}"[:120]
        return "down", f"{rows[0]['label']} not answering ({rows[0]['detail']})"[:120]

    out: dict[str, tuple[str, str]] = {}
    n8n_rows = by_kind("n8n")
    if n8n_rows:
        out["n8n"] = svc(n8n_rows, "missing", "")
    elif any(p.get("kind") == "n8n" for p in provs):
        out["n8n"] = (droplet["state"] if droplet["state"] in ("off", "down") else "unknown", "on the droplet: " + droplet.get("detail", ""))
    else:
        out["n8n"] = ("missing", "no n8n in providers.json")
    out["gmail"] = ("unknown", "checked by the desktop app")
    out["instagram"] = ("unknown", "checked by the desktop app")
    out["ibkr"] = (ibkr.get("state", "unknown"), ibkr.get("detail", ""))
    out["netbird"] = (netbird.get("state", "unknown"), netbird.get("detail", ""))
    eng = models.get("engine") or {}
    # Tony's local model server: providers.json policy.primaryLocal (Rust `policy.primary_local`), else every local chat server.
    primary = str((providers.get("policy") or {}).get("primaryLocal") or "lmstudio")
    llm = [s for s in services if s["id"] == primary] or [s for s in services if s["kind"] == "local"]
    if eng.get("enabled"):
        h = eng.get("health")
        out["engine"] = ("up" if h == "ok" else "partial" if h == "loading" else "down", f"built-in engine {h or 'unknown'}" + (f", {eng['model']}" if eng.get("model") else ""))
    else:
        out["engine"] = svc(llm, "unknown", "no local model server in providers.json")
    ok, detail, _ = comfy
    out["comfyui"] = ("up", "answering") if ok else ("down", f"not running ({detail})")
    eleven = [p for p in provs if p.get("engine") == "elevenlabs"]
    if not eleven:
        out["elevenlabs"] = ("missing", "not set up")
    else:
        p = eleven[0]
        host = re.sub(r"^https?://([^/]+).*$", r"\1", str(p.get("baseUrl") or ""))
        has_key = any(n.startswith(f"{p.get('id')}@") or n == f"{p.get('id')}@{host}" for n in creds)
        killed = (os_cfg.get("privacy") or {}).get("killSwitch")
        out["elevenlabs"] = ("off", "kill switch on") if killed else ("configured", "key saved; cloud service, not called") if has_key else ("missing", "no key saved")
    out["whisper"] = svc(by_kind("stt"), "missing", "no local speech-to-text in providers.json")
    return [{"id": cid, "label": label, "state": out[cid][0], "detail": redact(out[cid][1], 140)} for cid, label in CONNECTORS]


def collect(src: Optional[Sources] = None, now: Optional[float] = None) -> dict:
    """One snapshot (a few KB). Every part is best-effort: a failing read becomes a state."""
    src = src or Sources()
    now = time.time() if now is None else now

    def safe(fn: Callable, default: Any) -> Any:
        try:
            return fn()
        except Exception:
            return default

    stats = safe(src.stats, {}) or {}
    providers = safe(src.providers, {}) or {}
    os_cfg = safe(src.os_cfg, {}) or {}
    services = safe(lambda: probe_services(providers, src.get), [])
    droplet = safe(lambda: probe_droplet(os_cfg, src.get), {"state": "unknown", "detail": "check failed"})
    nb = safe(src.netbird, {"state": "unknown", "detail": "", "peers": []})
    phone = phone_link(safe(src.devices, []), nb.get("peers") or [], now)
    models, jobs = safe(src.models_jobs, ({"loaded": [], "engine": None}, []))
    ibkr = safe(src.ibkr, {"state": "unknown", "detail": ""})
    comfy = safe(lambda: src.get(COMFY_URL, PROBE_TIMEOUT_S), (False, "check failed", None))
    errors = safe(lambda: src.crash_log(now - EVERY_S), [])
    gpu = stats.get("gpu") or None
    return {
        "v": 1,
        "id": uuid.uuid4().hex[:12],
        "at": now,
        "mortadella": {
            "host": str(stats.get("hostname") or "")[:40],
            "cpuPct": stats.get("cpuPct"),
            "cpuTempC": stats.get("cpuTempC"),
            "memUsedMb": stats.get("memUsedMb"),
            "memTotalMb": stats.get("memTotalMb"),
            "gpu": {k: gpu.get(k) for k in ("name", "utilPct", "vramUsedMb", "vramTotalMb", "tempC")} if isinstance(gpu, dict) else None,
        },
        "services": services,
        "models": models,
        "droplet": droplet,
        "phone": phone,
        "netbird": {"state": nb.get("state"), "detail": nb.get("detail"), "peers": [{k: p.get(k) for k in ("name", "status", "path")} for p in nb.get("peers") or []][:8]},
        "jobs": jobs,
        "errors": errors,
        "connectors": connector_states(services, providers, droplet, nb, ibkr, models, comfy, safe(src.cred_names, set()), os_cfg),
    }


# ── reports (pure builders) ─────────────────────────────────────────────────

def snapshot_line(s: Optional[dict]) -> str:
    """One line for a snapshot: when, CPU / VRAM, and what was down."""
    if not s:
        return "no snapshot before it"
    m = s.get("mortadella") or {}
    parts = [time.strftime("%Y-%m-%d %H:%M", time.localtime(s.get("at") or 0))]
    if m.get("cpuPct") is not None:
        parts.append(f"CPU {round(m['cpuPct'])}%")
    g = m.get("gpu") or {}
    if g.get("vramUsedMb") is not None and g.get("vramTotalMb"):
        parts.append(f"VRAM {g['vramUsedMb'] / 1024:.1f}/{g['vramTotalMb'] / 1024:.0f} GB")
    if g.get("tempC") is not None:
        parts.append(f"GPU {round(g['tempC'])}°C")
    down = [x["label"] for x in s.get("services") or [] if not x.get("up")]
    down += [c["label"] for c in s.get("connectors") or [] if c.get("state") == "down" and c["label"] not in down]
    parts.append(f"down: {', '.join(down)}" if down else "everything checked was up")
    return " · ".join(parts)


def _up_names(s: Optional[dict]) -> dict[str, str]:
    """label → state for everything a snapshot checked (services + connectors + droplet + phone)."""
    if not s:
        return {}
    out = {x["label"]: ("up" if x.get("up") else "down") for x in s.get("services") or []}
    for c in s.get("connectors") or []:
        out.setdefault(c["label"], c.get("state", "unknown"))
    for key, label in (("droplet", "Droplet"), ("phone", "Phone link")):
        st = (s.get(key) or {}).get("state")
        if st:
            out[label] = st
    return out


_BAD = ("down", "partial")


def compare(before: Optional[dict], after: Optional[dict], all_went_down: bool = False) -> tuple[list[str], list[str], list[str]]:
    """Pure: (came back, needs Nic, still down as before).

    * came back: down / partly up before and up now. `all_went_down` (the whole PC
      restarted, so everything stopped with it): also everything that was up before and is up again.
    * needs Nic: up before and down / partly up now (or worse than before: partial -> down). With no
      snapshot before, everything down now (nothing to compare with).
    * still down: down / partly up in both snapshots (off by design or already broken: ComfyUI
      idle, TWS closed); listed apart, never as needing Nic. 'off' is Nic's own switch, never listed."""
    b, a = _up_names(before), _up_names(after)
    back, needs, still = [], [], []
    for k, v in a.items():
        was = b.get(k)
        if v == "up":
            if was in _BAD or (all_went_down and was == "up"):
                back.append(k)
        elif v in _BAD:
            if before is None or was not in _BAD or (was == "partial" and v == "down"):
                needs.append(k)
            else:
                still.append(k)
    return sorted(back), sorted(needs), sorted(still)


def build_report(kind: str, title: str, what: str, down_at: Optional[float], before: Optional[dict], after: Optional[dict], crash: list[dict], now: float, retried: Optional[list[str]] = None, source: str = "gateway") -> dict:
    back, needs, still = compare(before, after, all_went_down=kind == "pc-restart")
    gave_up = [e for e in crash if e.get("gaveUp")]
    if gave_up and "LM Studio / engine" not in needs:
        needs.append("LM Studio / engine (the watchdog gave up restarting it)")
    retried = retried or []
    connectors = (after or {}).get("connectors") or []
    one = f"{title}{' at ' + time.strftime('%H:%M', time.localtime(down_at)) if down_at else ''}. " + (
        f"Needs you: {', '.join(needs)}." if needs else "Nothing new is down." if still else "Everything checked is back up."
    )
    return {
        "id": uuid.uuid4().hex[:12],
        "at": now,
        "kind": kind,
        "source": source,
        "title": title,
        "oneLine": redact(one, 220),
        "what": redact(what, 300),
        "downAt": down_at,
        "lastSnapshot": snapshot_line(before),
        "lastSnapshotAt": (before or {}).get("at"),
        "crashLog": crash[-8:],
        "recovered": back,
        "reconnectedOnRetry": retried,
        "needsNic": needs,
        "stillDown": still,
        "connectors": connectors,
        "note": "Read-only: nothing was started, restarted or woken. A dropped connector only gets one more health check.",
        "seen": False,
    }


def tony_text(r: dict) -> str:
    """Tony's first message for a report: short and plain."""
    bits = [r.get("what") or r.get("title") or "Something went down."]
    if r.get("lastSnapshot"):
        bits.append(f"Last snapshot before it: {r['lastSnapshot']}.")
    if r.get("crashLog"):
        bits.append(f"Crash log: {r['crashLog'][-1]['text']}.")
    if r.get("recovered"):
        bits.append(f"Back on its own: {', '.join(r['recovered'][:8])}{'…' if len(r['recovered']) > 8 else ''}.")
    if r.get("reconnectedOnRetry"):
        bits.append(f"Came back on a second check: {', '.join(r['reconnectedOnRetry'])}.")
    bits.append(f"Needs you: {', '.join(r['needsNic'])}." if r.get("needsNic") else "Nothing needs you.")
    if r.get("stillDown"):
        bits.append(f"Still down, as before: {', '.join(r['stillDown'])}.")
    return " ".join(bits)


# ── the live paths ───────────────────────────────────────────────────────────

def reconnect_report(source: str, down_since: Optional[float], extra: list[dict], src: Optional[Sources] = None, now: Optional[float] = None, sleep: Callable[[float], None] = time.sleep) -> dict:
    """A reconnect sweep: every connector's state, one more read-only check for the dropped ones,
    and what still needs Nic. `extra`: states the desktop app knows itself (Gmail, Instagram).

    One sweep at a time: a second caller (the app and the phone both reconnecting) waits for the
    first and then gets its report back instead of filing another."""
    with _reconnect_lock:
        t = time.time() if now is None else now
        recent = next((r for r in list_reports(5) if r.get("kind") == "reconnect" and r.get("source") in ("app", "phone")), None)
        if recent and t - (recent.get("at") or 0) < RECONNECT_DEDUP_S:
            return recent
        return _reconnect_sweep(source, down_since, extra, src, t, sleep)


def _reconnect_sweep(source: str, down_since: Optional[float], extra: list[dict], src: Optional[Sources], t: float, sleep: Callable[[float], None]) -> dict:
    before = last_snapshot()
    first = collect(src, t)
    _merge_extra(first, extra)
    dropped = [c["id"] for c in first["connectors"] if c["state"] in ("down", "partial")]
    retried: list[str] = []
    after = first
    if dropped:
        sleep(RETRY_DELAY_S)
        after = collect(src, t + RETRY_DELAY_S)
        _merge_extra(after, extra)
        states = {c["id"]: c["state"] for c in after["connectors"]}
        retried = [c["label"] for c in first["connectors"] if c["id"] in dropped and states.get(c["id"]) == "up"]
    append_snapshot(after)
    who = {"phone": "the phone", "app": "the desktop app"}.get(source, "the app")
    gone = f" for {_dur(t - down_since)}" if down_since and t > down_since else ""
    title = f"Connection back ({who} couldn't reach the gateway{gone})"
    crash = read_or_empty(src, down_since or (t - EVERY_S))
    return add_report(build_report("reconnect", title, f"{who.capitalize()} lost the gateway{gone} and is back.", down_since, before, after, crash, t, retried, source))


def read_or_empty(src: Optional[Sources], since: float) -> list[dict]:
    try:
        return (src or Sources()).crash_log(since)
    except Exception:
        return []


def _merge_extra(snap: dict, extra: list[dict]) -> None:
    """Fold the desktop's own connector states (Gmail, Instagram) into a snapshot; ids allowlisted."""
    for e in extra or []:
        if not isinstance(e, dict) or e.get("id") not in ("gmail", "instagram") or e.get("state") not in STATES:
            continue
        for c in snap["connectors"]:
            if c["id"] == e["id"]:
                c["state"] = e["state"]
                c["detail"] = redact(e.get("detail") or "", 140)


def start_report(outage: dict, before: Optional[dict], after: dict, now: float, crash: list[dict]) -> dict:
    if outage["kind"] == "pc-restart":
        title = "Mortadella was restarted" if outage.get("planned") else "Mortadella restarted unexpectedly"
    else:
        # A crash only when a crash log says so; otherwise it was stopped (killed) and came back.
        title = "The gateway restarted after a crash" if crash else "The gateway restarted without a clean shutdown"
    return build_report(outage["kind"], title, outage["what"], outage.get("downAt"), before, after, crash, now)


def tick(prev: Optional[dict], pending_outage: Optional[dict], before_outage: Optional[dict], src: Optional[Sources] = None, now: Optional[float] = None) -> tuple[dict, list[dict]]:
    """One loop step: collect + save a snapshot, then any report it calls for. Returns (snapshot, new reports)."""
    now = time.time() if now is None else now
    snap = collect(src, now)
    append_snapshot(snap)
    reports: list[dict] = []
    if pending_outage:
        crash = read_or_empty(src, (pending_outage.get("downAt") or now) - EVERY_S)
        reports.append(add_report(start_report(pending_outage, before_outage, snap, now, crash)))
    else:
        new_crash = [e for e in snap.get("errors") or [] if e.get("source") == "desktop app panic.log" and (not prev or e["at"] > (prev.get("at") or 0))]
        if new_crash:
            reports.append(add_report(build_report("app-crash", "The desktop app crashed", "The desktop app logged a panic (see the crash log).", new_crash[0]["at"], prev, snap, new_crash, now)))
        if prev and (prev.get("droplet") or {}).get("state") == "down" and (snap.get("droplet") or {}).get("state") == "up":
            reports.append(add_report(build_report("reconnect", "The droplet is reachable again", "The droplet's model server was not answering and is back.", prev.get("at"), prev, snap, [], now, source="droplet")))
    return snap, reports


def _loop() -> None:
    before = last_snapshot()
    marker = read_marker()
    outage = detect_outage((before or {}).get("at"), marker, time.time(), boot_time(), planned_at=last_planned_shutdown() if marker else None)
    write_marker()
    prev = before
    if _stop.wait(FIRST_DELAY_S):
        return
    while not _stop.is_set():
        try:
            prev, _ = tick(prev, outage, before)
            outage = None
        except Exception as e:  # noqa: BLE001
            print(f"[snapshots] tick failed: {redact(e, 160)}")
        if _stop.wait(EVERY_S):
            return


def start() -> bool:
    """Start the snapshot loop (the real gateway process only). Idempotent."""
    global _thread
    if _thread and _thread.is_alive():
        return False
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="system-snapshots", daemon=True)
    _thread.start()
    return True


def stop() -> None:
    """Clean shutdown: stop the loop and remove the run marker (so the next start isn't a 'crash')."""
    _stop.set()
    clear_marker()


# ── HTTP ─────────────────────────────────────────────────────────────────────

router = APIRouter(prefix="/api/snapshots", tags=["snapshots"])


@router.get("")
def http_snapshots(limit: int = Query(48, ge=1, le=MAX_SNAPSHOTS)):
    return {"every": EVERY_S, "snapshots": read_snapshots(limit)}


@router.get("/latest")
def http_latest():
    return last_snapshot() or {}


@router.get("/reports")
def http_reports(limit: int = Query(30, ge=1, le=MAX_REPORTS)):
    return {"reports": list_reports(limit)}


@router.post("/reports/{report_id}/seen")
def http_seen(report_id: str):
    if not re.fullmatch(r"[0-9a-f]{6,32}", report_id or ""):
        raise HTTPException(400, "bad report id")
    return {"ok": mark_seen(report_id)}


@router.post("/reconnect")
def http_reconnect(body: dict = Body(default={})):
    source = body.get("source") if body.get("source") in ("app", "phone") else "app"
    since = body.get("downSince")
    since = float(since) / (1000.0 if since and since > 1e12 else 1.0) if isinstance(since, (int, float)) and since > 0 else None
    extra = body.get("connectors") if isinstance(body.get("connectors"), list) else []
    return reconnect_report(source, since, extra[:10])
