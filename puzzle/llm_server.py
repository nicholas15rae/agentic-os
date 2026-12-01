"""A CPU-only llama-server for the coder, started and ALWAYS stopped by the factory.

    with LlamaServer(gguf, port=1250) as srv:      # -ngl 0, --device none, CUDA hidden
        ... srv.base_url ...                        # stopped on exit, on error, and at interpreter exit

* The binary is found the way the engine finds it: coder.json `llama_server_exe`, else the pinned
  build from engine/install_llama.py (D:\\llama.cpp\\<version>\\llama-server.exe), else PATH.
* Refuses: Tony's port 1238, a port already in use, a non-loopback host, a missing GGUF / exe, and
  any gpu_layers > 0 unless allow_gpu=True is passed explicitly. With 0 GPU layers it also passes
  `--device none` and hides CUDA (CUDA_VISIBLE_DEVICES=-1), so nothing lands on the card.
* Below-normal priority on Windows, its own log file, never a second copy of the model.
"""
from __future__ import annotations

import atexit
import json
import os
import shutil
import socket
import subprocess
import time
import urllib.request
from pathlib import Path
from typing import Callable, Optional

from puzzle.config import TONY_PORT
from puzzle.referee import _popen_kwargs, kill_tree, scrubbed_env

LOOPBACK = ("127.0.0.1", "localhost", "::1")
_LIVE: set["LlamaServer"] = set()


class ServerRefused(RuntimeError):
    pass


def find_exe(configured: str = "") -> Optional[str]:
    if configured:
        return configured
    try:
        from engine import install_llama  # stdlib-only module; reading a path starts nothing
        p = install_llama.server_exe()
        if Path(p).exists():
            return str(p)
    except Exception:  # noqa: BLE001 - engine package absent / moved
        pass
    return shutil.which("llama-server") or shutil.which("llama-server.exe")


def port_in_use(host: str, port: int) -> bool:
    """Something listens there (connect works) or the port can't be bound."""
    fam = socket.AF_INET6 if ":" in host else socket.AF_INET
    addr = "::1" if fam == socket.AF_INET6 else ("127.0.0.1" if host == "localhost" else host)
    with socket.socket(fam, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        if s.connect_ex((addr, port)) == 0:
            return True
    with socket.socket(fam, socket.SOCK_STREAM) as s:
        try:
            s.bind((addr, port))
        except OSError:
            return True
    return False


def free_port(host: str = "127.0.0.1") -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        return s.getsockname()[1]


def _health(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=2) as r:
            if r.status != 200:
                return False
            try:
                d = json.loads(r.read().decode("utf-8") or "{}")
            except ValueError:
                return True
            return d.get("status", "ok") == "ok"
    except Exception:  # noqa: BLE001 - not up yet
        return False


class LlamaServer:
    def __init__(self, gguf: str | Path, port: int, *, exe: Optional[str] = None, host: str = "127.0.0.1",
                 ctx: int = 8192, threads: int = 0, gpu_layers: int = 0, allow_gpu: bool = False,
                 alias: str = "", log_dir: Optional[Path] = None, wait_s: float = 180.0,
                 popen: Callable = subprocess.Popen, health: Callable[[str], bool] = _health,
                 in_use: Callable[[str, int], bool] = port_in_use):
        self.gguf, self.port, self.host = Path(gguf), int(port), host
        self.exe = exe if exe is not None else find_exe()
        self.ctx, self.threads, self.gpu_layers, self.allow_gpu = int(ctx), int(threads), int(gpu_layers), allow_gpu
        self.alias = alias or self.gguf.stem
        self.log_dir = log_dir
        self.wait_s = wait_s
        self._popen, self._health, self._in_use = popen, health, in_use
        self.proc: Optional[subprocess.Popen] = None
        self._log = None

    @property
    def base_url(self) -> str:
        h = f"[{self.host}]" if ":" in self.host else self.host
        return f"http://{h}:{self.port}"

    def args(self) -> list[str]:
        a = [str(self.exe), "-m", str(self.gguf), "--host", self.host, "--port", str(self.port),
             "-c", str(self.ctx), "-ngl", str(self.gpu_layers), "--alias", self.alias, "--parallel", "1"]
        if self.gpu_layers == 0:
            a += ["--device", "none"]
        if self.threads > 0:
            a += ["-t", str(self.threads)]
        return a

    def check(self) -> None:
        if self.host not in LOOPBACK:
            raise ServerRefused(f"host {self.host!r} is not loopback")
        if self.port == TONY_PORT:
            raise ServerRefused(f"port {TONY_PORT} is Tony's engine")
        if not (1024 <= self.port <= 65535):
            raise ServerRefused(f"port {self.port} is out of range")
        if self.gpu_layers < 0 or (self.gpu_layers > 0 and not self.allow_gpu):
            raise ServerRefused("gpu_layers > 0 needs allow_gpu=True (the factory is CPU-only by default)")
        if not self.exe or not Path(self.exe).exists():
            raise ServerRefused(f"llama-server not found ({self.exe or 'no path'})")
        if not self.gguf.is_file():
            raise ServerRefused(f"model file not found: {self.gguf}")
        if self._in_use(self.host, self.port):
            raise ServerRefused(f"port {self.port} is already in use; pick a free one")

    def start(self) -> "LlamaServer":
        if self.proc is not None:
            return self
        self.check()
        env = scrubbed_env()
        if self.gpu_layers == 0:
            env["CUDA_VISIBLE_DEVICES"] = "-1"
        out = subprocess.DEVNULL
        if self.log_dir:
            self.log_dir.mkdir(parents=True, exist_ok=True)
            self._log = open(self.log_dir / "llama-server.log", "ab")
            out = self._log
        self.proc = self._popen(self.args(), cwd=str(Path(self.exe).parent), env=env, stdin=subprocess.DEVNULL,
                                stdout=out, stderr=subprocess.STDOUT, **_popen_kwargs(True))
        _LIVE.add(self)
        deadline = time.monotonic() + self.wait_s
        while time.monotonic() < deadline:
            if self.proc.poll() is not None:
                code = self.proc.returncode
                self.stop()
                raise RuntimeError(f"llama-server exited with {code} before it was healthy")
            if self._health(self.base_url + "/health"):
                return self
            time.sleep(0.5)
        self.stop()
        raise TimeoutError(f"llama-server not healthy after {self.wait_s:.0f}s")

    def stop(self) -> None:
        p, self.proc = self.proc, None
        _LIVE.discard(self)
        if p is not None and p.poll() is None:
            try:
                p.terminate()
                p.wait(timeout=10)
            except Exception:  # noqa: BLE001 - fall through to the hard kill
                kill_tree(p)
                try:
                    p.wait(timeout=10)
                except Exception:  # noqa: BLE001
                    pass
        if self._log:
            self._log.close()
            self._log = None

    def __enter__(self) -> "LlamaServer":
        return self.start()

    def __exit__(self, *exc) -> None:
        self.stop()

    def __hash__(self) -> int:
        return id(self)


@atexit.register
def _stop_all() -> None:
    for s in list(_LIVE):
        s.stop()
