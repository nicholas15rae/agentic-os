"""Scheduler guard: checked before every attempt. Tony is foreground; the factory is background.

Read-only checks only. The factory never takes the GPU baton, never PUTs the gateway's GPU flag,
never stops or starts Tony's engine.

  1. Pause flag: <data>/PAUSE exists -> wait (`python -m puzzle pause` / `resume`).
  2. "Pause when Nic talks": GET busy_url (default the gateway's /api/os/gpu, which mirrors the
     desktop's GPU slot; Tony's turns hold it). `active: true` -> wait. There is no dedicated
     read-only "Tony is mid-turn" endpoint today; this flag is the closest signal.
  3. device "gpu": the coder's model shares the card, so it also needs
       * the GPU flag readable and free (unreachable gateway = can't confirm = wait), and
       * no engine baton note (data/engine/yielded.json: a borrower holds the card).
     device "cpu": runs anytime (children run at below-normal priority) except for 1 and 2.
"""
from __future__ import annotations

import json
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

from puzzle.config import CoderConfig, FactoryConfig


@dataclass
class GuardResult:
    ok: bool
    reason: str = ""


def _get_json(url: str, timeout: float = 2.0):
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def check(coder: CoderConfig, factory: FactoryConfig, data_dir: Path,
          get: Optional[Callable[[str], object]] = None) -> GuardResult:
    get = get or _get_json
    if (data_dir / "PAUSE").exists():
        return GuardResult(False, "paused (PAUSE flag in the data folder)")
    gpu = coder.device == "gpu"
    busy = None
    if factory.busy_url and (factory.pause_when_busy or gpu):
        try:
            d = get(factory.busy_url)
            busy = bool(isinstance(d, dict) and (d.get("active") or d.get("maintenance")))
            holder = str(d.get("holder") or "") if isinstance(d, dict) else ""
        except Exception as e:  # noqa: BLE001 - any failure = signal unknown
            if gpu:
                return GuardResult(False, f"can't confirm the GPU is free ({type(e).__name__}); waiting")
            busy, holder = None, ""
        if busy:
            return GuardResult(False, f"GPU / Tony busy ({holder or 'holder unknown'}); waiting")
    elif gpu:
        return GuardResult(False, "device is gpu but no busy_url is set: can't confirm the GPU is free")
    if gpu and factory.baton_note and Path(factory.baton_note).exists():
        return GuardResult(False, "the engine's GPU baton is lent out (yielded.json); waiting")
    return GuardResult(True, "cpu coder, low priority" if not gpu else "gpu free")
