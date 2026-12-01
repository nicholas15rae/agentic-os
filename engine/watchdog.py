"""Watchdog for the built-in engine (Section 26 item 11/12).

Every `interval` seconds:
  * engine off (engine.json enabled=false)  → does nothing, ever (it never starts the engine)
  * no pid file (never started, or stopped on purpose) → does nothing (a stop is respected)
  * GPU baton held (ComfyUI render, training, a model test) → waits; the borrower owns the card
  * healthy → nothing; 'loading' → wait
  * process gone or health down/error for `fails_needed` checks in a row → restart llama-server
    with the SAME model it had (Tony's by default), warm it up, log it
  * backoff: a restart that doesn't stick waits `backoff_s`, then 2x, 4x... (capped at `backoff_max_s`)
    before the next one; a healthy pass resets it
  * a start limit: at most `max_restarts` restarts per `window_s`; past it the watchdog gives up and
    logs "gave-up" (it can never crash-loop the GPU). After `cooloff_s` (30 min) it tries one more
    round, so a crash while Nic is out doesn't leave Tony down all day. An engine seen healthy again
    (a human started it) clears the give-up at once.

Logs: data/engine/logs/watchdog.jsonl (one JSON object per event, read by /api/engine/watchdog and
system_snapshots) and, for the events a human cares about, a plain line in logs/watchdog.log (the
same file the desktop app's gateway supervisor writes): time, what died, exit code when this
process started it, and the result.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.request
from collections import deque
from pathlib import Path
from typing import Callable, Optional

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from engine.llama_engine import Engine, load_settings  # noqa: E402

GATEWAY_GPU = "http://127.0.0.1:8080/api/os/gpu"
TEXT_LOG = ROOT / "logs" / "watchdog.log"
TEXT_LOG_MAX_BYTES = 1_000_000
# Events also written to the plain-text log (not "watching" or the per-pass states).
TEXT_EVENTS = {"crash", "unhealthy", "restarted", "restart-failed", "gave-up", "retry", "recovered", "error"}


def exit_code_text(code: Optional[int]) -> str:
    """'exit code 1', 'exit code 3221225477 (0xC0000005)' (a Windows NTSTATUS), or 'exit code unknown'."""
    if code is None:
        return "exit code unknown"
    if code < 0 or code > 0xFFFF:
        return f"exit code {code} (0x{code & 0xFFFFFFFF:08X})"
    return f"exit code {code}"


def backoff_for(consecutive: int, base_s: float, max_s: float) -> float:
    """Wait before restart number `consecutive + 1` in a row (pure): 0 for the first, then base,
    2x base, 4x base... capped at max_s."""
    if consecutive <= 0 or base_s <= 0:
        return 0.0
    return min(base_s * (2 ** (consecutive - 1)), max_s)


def baton_held(get: Callable = None) -> bool:
    try:
        if get:
            d = get(GATEWAY_GPU)
        else:
            with urllib.request.urlopen(GATEWAY_GPU, timeout=3) as r:
                d = json.loads(r.read().decode("utf-8"))
        return bool(isinstance(d, dict) and d.get("active"))
    except Exception:
        return False  # no gateway: nothing holds the baton through it


def _alive(pid: int) -> bool:
    import os
    import subprocess
    if not pid:
        return False
    if os.name == "nt":
        # CREATE_NO_WINDOW: a gateway with no console of its own (started DETACHED) made every
        # ~10 s tasklist open a new Windows Terminal window (startup-glitch report, cause 1).
        r = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True, timeout=10,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return str(pid) in r.stdout
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


class Watchdog:
    def __init__(self, engine: Optional[Engine] = None, *, max_restarts: int = 3, window_s: float = 300.0,
                 fails_needed: int = 2, backoff_s: float = 15.0, backoff_max_s: float = 300.0,
                 cooloff_s: float = 1800.0, clock: Callable[[], float] = time.time,
                 alive: Callable[[int], bool] = _alive, held: Callable[[], bool] = baton_held,
                 log_path: Optional[Path] = None, text_log_path: Optional[Path] = None,
                 reload_settings: bool = True):
        self.engine = engine or Engine()
        self.max_restarts, self.window_s, self.fails_needed = max_restarts, window_s, fails_needed
        self.backoff_s, self.backoff_max_s, self.cooloff_s = backoff_s, backoff_max_s, cooloff_s
        self.clock, self.alive, self.held = clock, alive, held
        self.log_path = log_path or (self.engine.data / "logs" / "watchdog.jsonl")
        # The shared plain log only for the real watchdog: a caller that passes log_path (tests) gets
        # none unless it passes text_log_path too.
        self.text_log_path = text_log_path if text_log_path is not None else (None if log_path else TEXT_LOG)
        self.reload_settings = reload_settings
        self.restarts: deque[float] = deque()
        self.fails = 0
        self.consecutive = 0  # restarts in a row with no healthy pass between them
        self.last_restart = 0.0
        self.gave_up = False
        self.gave_up_at = 0.0

    def log(self, event: str, **kw) -> None:
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        rec = {"at": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(self.clock())), "event": event, **kw}
        with self.log_path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec) + "\n")
        if self.text_log_path and event in TEXT_EVENTS:
            try:
                self._text(rec)
            except OSError:
                pass  # the JSONL above is the record of truth

    def _text(self, rec: dict) -> None:
        p = self.text_log_path
        p.parent.mkdir(parents=True, exist_ok=True)
        try:
            if p.stat().st_size > TEXT_LOG_MAX_BYTES:
                p.replace(p.with_suffix(".log.1"))
        except OSError:
            pass
        parts = []
        for k, v in rec.items():
            if k in ("at", "event"):
                continue
            if k == "exitCode":
                parts.append(exit_code_text(v))
            elif k == "model" and v:
                parts.append(f"model {Path(str(v)).name}")
            elif v not in (None, ""):
                parts.append(f"{k} {v}")
        rest = ", ".join(parts)
        with p.open("a", encoding="utf-8") as f:
            f.write(f"{rec['at']} [engine] {rec['event']}" + (f": {rest}" if rest else "") + "\n")

    def _exit_code(self, pid: int) -> Optional[int]:
        """The dead llama-server's exit code, when this process started it (Engine.start keeps its Popen)."""
        proc = getattr(self.engine, "proc", None)
        if proc is None or getattr(proc, "pid", None) != pid:
            return None
        try:
            return proc.poll()
        except Exception:
            return None

    def check(self) -> str:
        """One pass; returns what it did: off, stopped, gave-up, baton, ok, loading, suspect, backoff,
        restarted, restart-failed, limit."""
        if self.reload_settings:
            self.engine.s = load_settings()
        if not self.engine.s.enabled:
            return "off"
        info = self.engine._pid_info()
        if not info:
            return "stopped"
        if self.held():
            return "baton"
        pid = int(info.get("pid") or 0)
        alive = self.alive(pid)
        health = self.engine.health() if alive else "down"
        if health == "ok":
            if self.gave_up:  # a human (or the app) brought it back: watch it again from scratch
                self.log("recovered", pid=pid, model=info.get("model"))
                self.gave_up = False
                self.restarts.clear()
            self.fails = 0
            self.consecutive = 0
            return "ok"
        if health == "loading":
            return "loading"
        now = self.clock()
        if self.gave_up:
            if now - self.gave_up_at < self.cooloff_s:
                return "gave-up"
            # One more round after the cool-off (never a loop: the limit applies again).
            self.gave_up = False
            self.restarts.clear()
            self.consecutive = 0
            self.log("retry", afterS=round(self.cooloff_s), model=info.get("model"))
        self.fails += 1
        if alive and self.fails < self.fails_needed:
            return "suspect"
        if now - self.last_restart < backoff_for(self.consecutive, self.backoff_s, self.backoff_max_s):
            return "backoff"
        while self.restarts and now - self.restarts[0] > self.window_s:
            self.restarts.popleft()
        if len(self.restarts) >= self.max_restarts:
            self.gave_up = True
            self.gave_up_at = now
            self.log("gave-up", restarts=len(self.restarts), windowS=self.window_s, model=info.get("model"),
                     retryInS=round(self.cooloff_s))
            return "limit"
        self.restarts.append(now)
        self.last_restart = now
        self.consecutive += 1
        model, alias = info.get("model"), info.get("alias")
        if alive:
            self.log("unhealthy", pid=pid, health=health, model=model, attempt=self.consecutive)
        else:
            self.log("crash", pid=pid, exitCode=self._exit_code(pid), model=model, attempt=self.consecutive)
        try:
            if alive:
                self.engine.stop()
            else:
                try:
                    self.engine.pid_file.unlink()
                except OSError:
                    pass
            st = self.engine.start(model, alias=alias)
            self.fails = 0
            self.log("restarted", pid=st.get("pid"), model=model, health=st.get("health"))
            return "restarted"
        except Exception as e:
            # keep the pid file of what we tried, so the next pass sees it and counts it
            self.log("restart-failed", model=model, error=str(e)[:300])
            if not self.engine._pid_info():
                self.engine.pid_file.parent.mkdir(parents=True, exist_ok=True)
                self.engine.pid_file.write_text(json.dumps({**info, "pid": 0}), encoding="utf-8")
            return "restart-failed"

    def run(self, interval: float = 10.0, stop: Optional[Callable[[], bool]] = None) -> None:
        self.log("watching", interval=interval)
        while not (stop and stop()):
            try:
                self.check()
            except Exception as e:
                self.log("error", error=str(e)[:300])
            time.sleep(interval)


def main(argv=None) -> int:
    import argparse
    ap = argparse.ArgumentParser(description="the built-in engine's watchdog (does nothing while the engine is off)")
    ap.add_argument("--interval", type=float, default=10.0)
    ap.add_argument("--once", action="store_true")
    a = ap.parse_args(argv)
    w = Watchdog()
    if a.once:
        print(w.check())
    else:
        w.run(a.interval)
    return 0


if __name__ == "__main__":
    sys.exit(main())
