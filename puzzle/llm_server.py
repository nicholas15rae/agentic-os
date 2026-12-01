"""A CPU-only llama-server for the coder, started and ALWAYS stopped by the factory.

    with LlamaServer(gguf, port=1250) as srv:      # -ngl 0, --device none, CUDA hidden
        ... srv.base_url ...                        # stopped on exit, on error, and at interpreter exit

* The binary is found the way the engine finds it: coder.json `llama_server_exe`, else the pinned
  build from engine/install_llama.py (D:\\llama.cpp\\<version>\\llama-server.exe), else PATH.
* Refuses: Tony's port 1238, a port already in use, a non-loopback host, a missing GGUF / exe, and
  any gpu_layers > 0 unless allow_gpu=True is passed explicitly. With 0 GPU layers it also passes
  `--device none` and hides CUDA (CUDA_VISIBLE_DEVICES=-1), so nothing lands on the card.
* Below-normal priority on Windows, its own log file, never a second copy of the model.
* It dies with the factory even when the factory is hard-killed (taskkill /F, a closed console,
  a native crash): on Windows the server is put in a Job Object with KILL_ON_JOB_CLOSE, so the
  OS kills it when the factory's handle closes; on Linux it gets PR_SET_PDEATHSIG. Its pid is
  also written to data/puzzle/llama-server.pid, and the next start kills a leftover from a
  previous crash (only if that pid's image is still llama-server).
"""
from __future__ import annotations

import atexit
import ctypes
import json
import os
import signal
import sys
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


def _job_kill_on_close(proc) -> Optional[int]:
    """Windows: put `proc` in a new Job Object that kills it when the last handle closes (that
    is, when this process exits for any reason). Returns the job handle, or None."""
    h_proc = getattr(proc, "_handle", None)
    if os.name != "nt" or h_proc is None:
        return None
    from ctypes import wintypes

    class BASIC(ctypes.Structure):
        _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                    ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                    ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                    ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                    ("SchedulingClass", wintypes.DWORD)]

    class IO(ctypes.Structure):
        _fields_ = [(n, ctypes.c_ulonglong) for n in ("ReadOps", "WriteOps", "OtherOps", "ReadBytes",
                                                       "WriteBytes", "OtherBytes")]

    class EXTENDED(ctypes.Structure):
        _fields_ = [("BasicLimitInformation", BASIC), ("IoInfo", IO), ("ProcessMemoryLimit", ctypes.c_size_t),
                    ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
                    ("PeakJobMemoryUsed", ctypes.c_size_t)]

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateJobObjectW.restype = wintypes.HANDLE
    k32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    k32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    job = k32.CreateJobObjectW(None, None)
    if not job:
        return None
    info = EXTENDED()
    info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    ok = k32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info))  # Extended limits
    if ok and k32.AssignProcessToJobObject(job, wintypes.HANDLE(int(h_proc))):
        return job
    k32.CloseHandle(job)
    return None


def _close_handle(h: Optional[int]) -> None:
    if h and os.name == "nt":
        ctypes.windll.kernel32.CloseHandle(ctypes.c_void_p(h))


def _die_with_parent() -> None:
    """preexec_fn (Linux): SIGKILL this child when the factory dies; also nice 10."""
    try:
        libc = ctypes.CDLL(None)
        libc.prctl(1, signal.SIGKILL)  # PR_SET_PDEATHSIG
    except Exception:  # noqa: BLE001 - best effort
        pass
    try:
        os.nice(10)
    except OSError:
        pass


def image_name(pid: int) -> str:
    """The executable's file name for `pid` ("" when unknown or gone)."""
    if pid <= 0:
        return ""
    if os.name == "nt":
        from ctypes import wintypes
        k32 = ctypes.windll.kernel32
        k32.OpenProcess.restype = ctypes.c_void_p
        h = k32.OpenProcess(0x1000, False, pid)
        if not h:
            return ""
        try:
            buf = ctypes.create_unicode_buffer(1024)
            n = wintypes.DWORD(len(buf))
            if k32.QueryFullProcessImageNameW(ctypes.c_void_p(h), 0, buf, ctypes.byref(n)):
                return Path(buf.value).name
            return ""
        finally:
            k32.CloseHandle(ctypes.c_void_p(h))
    try:
        return Path(os.readlink(f"/proc/{pid}/exe")).name
    except OSError:
        return ""


def kill_stale(pid_file: Path, kill: Optional[Callable[[int], None]] = None,
               name_of: Callable[[int], str] = image_name) -> bool:
    """Kill a llama-server left running by a crashed factory. Only a pid whose image is still
    llama-server is touched; the pid file is removed either way. Returns True if it killed one."""
    try:
        pid = int(pid_file.read_text().strip() or 0)
    except (OSError, ValueError):
        return False
    killed = False
    if pid > 0 and pid != os.getpid() and name_of(pid).lower().startswith("llama-server"):
        try:
            if kill:
                kill(pid)
            elif os.name == "nt":
                subprocess.run(["taskkill", "/T", "/F", "/PID", str(pid)], capture_output=True, timeout=20,
                               creationflags=0x08000000)
            else:
                os.kill(pid, signal.SIGKILL)
            killed = True
        except (OSError, subprocess.SubprocessError):
            pass
    pid_file.unlink(missing_ok=True)
    return killed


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
                 pid_file: Optional[Path] = None,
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
        self.pid_file = Path(pid_file) if pid_file else None
        self._job: Optional[int] = None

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
        if self.pid_file:
            kill_stale(self.pid_file)  # a leftover from a crashed run still holds the port / RAM
        self.check()
        env = scrubbed_env()
        if self.gpu_layers == 0:
            env["CUDA_VISIBLE_DEVICES"] = "-1"
        out = subprocess.DEVNULL
        if self.log_dir:
            self.log_dir.mkdir(parents=True, exist_ok=True)
            self._log = open(self.log_dir / "llama-server.log", "ab")
            out = self._log
        kw = _popen_kwargs(True)
        if sys.platform.startswith("linux"):
            kw["preexec_fn"] = _die_with_parent
        self.proc = self._popen(self.args(), cwd=str(Path(self.exe).parent), env=env, stdin=subprocess.DEVNULL,
                                stdout=out, stderr=subprocess.STDOUT, **kw)
        _LIVE.add(self)
        self._job = _job_kill_on_close(self.proc)
        if self.pid_file:
            try:
                self.pid_file.parent.mkdir(parents=True, exist_ok=True)
                self.pid_file.write_text(str(self.proc.pid))
            except OSError:
                pass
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
        job, self._job = self._job, None
        _close_handle(job)  # kill-on-close: anything still in the job dies here
        if self.pid_file and p is not None:
            try:
                if self.pid_file.read_text().strip() == str(p.pid):
                    self.pid_file.unlink(missing_ok=True)
            except OSError:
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
