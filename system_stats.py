"""Mortadella's own stats for the phone (GET /api/system/stats in server.py).

The phone app's System widget showed the phone itself; this reports the PC the gateway runs on:
CPU %, RAM, and the NVIDIA GPU's load, VRAM and temperature (nvidia-smi). No new dependency:
Windows memory and CPU times come from kernel32 through ctypes, Linux from /proc. CPU temperature
needs admin on Windows, so it's reported as None there.
"""
from __future__ import annotations

import ctypes
import os
import socket
import subprocess
import sys
import threading
import time
from typing import Any, Optional

_lock = threading.Lock()
_last_cpu: Optional[tuple[float, float]] = None  # (idle, total) from the previous call
_gpu_cache: tuple[float, Optional[dict]] = (0.0, None)
GPU_TTL_S = 5.0


def _cpu_times() -> Optional[tuple[float, float]]:
    """(idle, total) CPU time so far, or None when unknown."""
    if sys.platform == "win32":
        class FT(ctypes.Structure):
            _fields_ = [("lo", ctypes.c_uint32), ("hi", ctypes.c_uint32)]

        idle, kern, user = FT(), FT(), FT()
        if not ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kern), ctypes.byref(user)):
            return None
        v = lambda f: (f.hi << 32) | f.lo  # noqa: E731
        return float(v(idle)), float(v(kern) + v(user))  # kernel time includes idle
    try:
        with open("/proc/stat", encoding="ascii") as f:
            parts = [float(x) for x in f.readline().split()[1:]]
        return parts[3] + (parts[4] if len(parts) > 4 else 0.0), sum(parts)
    except OSError:
        return None


def cpu_pct_between(a: tuple[float, float], b: tuple[float, float]) -> float:
    """CPU load between two (idle, total) samples, 0-100 (pure)."""
    d_total = b[1] - a[1]
    if d_total <= 0:
        return 0.0
    return max(0.0, min(100.0, 100.0 * (1 - (b[0] - a[0]) / d_total)))


def _cpu_pct() -> Optional[float]:
    global _last_cpu
    now = _cpu_times()
    if now is None:
        return None
    with _lock:
        prev, _last_cpu = _last_cpu, now
    if prev is None:
        # First call: a short sample so the phone doesn't get a blank.
        time.sleep(0.2)
        nxt = _cpu_times()
        if nxt is None:
            return None
        with _lock:
            _last_cpu = nxt
        return cpu_pct_between(now, nxt)
    return cpu_pct_between(prev, now)


def _memory() -> Optional[tuple[float, float]]:
    """(used MB, total MB)."""
    if sys.platform == "win32":
        class MS(ctypes.Structure):
            _fields_ = [("dwLength", ctypes.c_uint32), ("dwMemoryLoad", ctypes.c_uint32), ("ullTotalPhys", ctypes.c_uint64),
                        ("ullAvailPhys", ctypes.c_uint64), ("ullTotalPageFile", ctypes.c_uint64), ("ullAvailPageFile", ctypes.c_uint64),
                        ("ullTotalVirtual", ctypes.c_uint64), ("ullAvailVirtual", ctypes.c_uint64), ("ullAvailExtendedVirtual", ctypes.c_uint64)]

        m = MS()
        m.dwLength = ctypes.sizeof(MS)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)):
            return None
        return (m.ullTotalPhys - m.ullAvailPhys) / 1048576, m.ullTotalPhys / 1048576
    try:
        info: dict[str, float] = {}
        with open("/proc/meminfo", encoding="ascii") as f:
            for line in f:
                k, v = line.split(":", 1)
                info[k] = float(v.split()[0]) / 1024
        return info["MemTotal"] - info.get("MemAvailable", 0.0), info["MemTotal"]
    except (OSError, KeyError, ValueError):
        return None


def parse_nvidia_smi(line: str) -> Optional[dict]:
    """One `name, util, mem.used, mem.total, temp` CSV line (nounits) → GPU dict (pure)."""
    parts = [p.strip() for p in line.split(",")]
    if len(parts) < 5:
        return None

    def num(s: str) -> Optional[float]:
        try:
            return float(s)
        except ValueError:
            return None

    util, used, total, temp = (num(p) for p in parts[1:5])
    if used is None or total is None:
        return None
    return {"name": parts[0], "utilPct": util or 0.0, "vramUsedMb": used, "vramTotalMb": total, "tempC": temp}


def _gpu() -> Optional[dict]:
    global _gpu_cache
    with _lock:
        at, cached = _gpu_cache
    if time.time() - at < GPU_TTL_S:
        return cached
    gpu = None
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=3, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if out.returncode == 0 and out.stdout.strip():
            gpu = parse_nvidia_smi(out.stdout.strip().splitlines()[0])
    except (OSError, subprocess.SubprocessError):
        gpu = None
    with _lock:
        _gpu_cache = (time.time(), gpu)
    return gpu


def snapshot() -> dict[str, Any]:
    mem = _memory()
    return {
        "hostname": socket.gethostname(),
        "cpuPct": _cpu_pct(),
        "cpuTempC": None,
        "memUsedMb": mem[0] if mem else None,
        "memTotalMb": mem[1] if mem else None,
        "gpu": _gpu(),
        "at": time.time(),
        "cores": os.cpu_count(),
    }
