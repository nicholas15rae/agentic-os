"""Paths and settings for the puzzle factory.

Two JSON files in the data folder (data/puzzle/, gitignored), each with a committed example next
to this module:

* coder.json   (puzzle/coder.example.json):   which coder, which model, which endpoint
* factory.json (puzzle/factory.example.json): worktree folder, keep-worktree, busy signal, locks

A missing file means "all defaults". Unknown keys are ignored; bad values raise ConfigError with
every problem listed, so a typo never silently runs the coder somewhere unexpected.
"""
from __future__ import annotations

import json
import os
import tempfile
from dataclasses import asdict, dataclass, field, fields
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
PKG = Path(__file__).resolve().parent

# Tony's engine (engine/llama_engine.py EngineSettings.port). The factory never talks to it and
# never starts anything on it.
TONY_PORT = 1238
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1", "[::1]"}
BACKENDS = ("builtin", "opencode", "aider")
DEVICES = ("cpu", "gpu")
# Files no puzzle job may ever change, whatever its spec says. `*` crosses folders.
ALWAYS_LOCKED = ["STATUS.md", "AGENTS.md", "CURATOR_REPORT.md", "CLAUDE.md", ".gitmodules",
                 ".gitignore", ".gitattributes", ".github/*", ".git", ".git/*", "*/.git", "*/.git/*",
                 "puzzle/*", "data/*", "*.env", ".env*"]


class ConfigError(ValueError):
    pass


def data_dir(override: Optional[str | Path] = None) -> Path:
    """`override`, else $PUZZLE_DATA_DIR, else <repo>/data/puzzle."""
    p = Path(override or os.environ.get("PUZZLE_DATA_DIR") or (ROOT / "data" / "puzzle"))
    return p


def _is_loopback(url: str) -> bool:
    try:
        host = (urlparse(url).hostname or "").lower()
    except ValueError:
        return False
    return host in LOOPBACK_HOSTS or host == "::1"


def url_port(url: str) -> Optional[int]:
    try:
        u = urlparse(url)
        return u.port or (443 if u.scheme == "https" else 80)
    except ValueError:
        return None


@dataclass
class CoderConfig:
    backend: str = "builtin"
    model: str = "qwen2.5-coder-1.5b-instruct"
    # OpenAI-compatible base URL (".../v1/chat/completions" is appended). Loopback only, never
    # Tony's port 1238. `python -m puzzle serve` starts a CPU-only llama-server here.
    endpoint: str = "http://127.0.0.1:1250"
    device: str = "cpu"                 # where the coder model runs: "cpu" (anytime, low priority) / "gpu"
    context: int = 8192                 # tokens; the builtin coder keeps its prompt inside ~3 chars/token
    temperature: float = 0.2
    max_tokens: int = 4096
    timeout_s: int = 900                # one coder turn
    # llm_server.py (local CPU model): blank exe = the engine's pinned llama.cpp build
    gguf: str = ""
    llama_server_exe: str = ""
    threads: int = 0
    # opencode backend: the provider id written into its private config
    opencode_provider: str = "puzzle"
    allow_remote: bool = False          # a non-loopback endpoint needs this explicitly

    def validate(self) -> list[str]:
        errs = []
        if self.backend not in BACKENDS:
            errs.append(f"backend must be one of {BACKENDS}, not {self.backend!r}")
        if self.device not in DEVICES:
            errs.append(f"device must be one of {DEVICES}, not {self.device!r}")
        if not str(self.model).strip():
            errs.append("model is empty")
        u = urlparse(self.endpoint or "")
        if u.scheme not in ("http", "https") or not u.hostname:
            errs.append(f"endpoint is not an http(s) URL: {self.endpoint!r}")
        else:
            if not self.allow_remote and not _is_loopback(self.endpoint):
                errs.append(f"endpoint {self.endpoint!r} is not loopback (set allow_remote to use it)")
            if _is_loopback(self.endpoint) and url_port(self.endpoint) == TONY_PORT:
                errs.append(f"endpoint uses port {TONY_PORT}, which is Tony's engine; pick another port")
        if not (512 <= int(self.context) <= 1_048_576):
            errs.append("context must be 512..1048576 tokens")
        if not (0.0 <= float(self.temperature) <= 2.0):
            errs.append("temperature must be 0..2")
        if not (10 <= int(self.timeout_s) <= 6 * 3600):
            errs.append("timeout_s must be 10..21600")
        if not (16 <= int(self.max_tokens) <= 262_144):
            errs.append("max_tokens must be 16..262144")
        return errs


def default_worktree_root() -> Path:
    """F:\\puzzle-worktrees when the F: scratch drive exists, else <system temp>/puzzle-worktrees."""
    if os.name == "nt" and Path("F:\\").exists():
        return Path("F:\\puzzle-worktrees")
    return Path(tempfile.gettempdir()) / "puzzle-worktrees"


@dataclass
class FactoryConfig:
    repo: str = ""                      # blank = this repo
    worktree_root: str = ""             # blank = default_worktree_root()
    keep_worktree: bool = False         # True: leave the worktree folder after passed / flagged
    # "Pause when Nic talks": a read-only GET between attempts. The gateway's cooperative GPU
    # flag (/api/os/gpu, mirrored from the desktop's GPU slot, which Tony's turns hold) is the
    # closest busy signal that exists; there is no separate read-only "Tony turn" endpoint yet.
    busy_url: str = "http://127.0.0.1:8080/api/os/gpu"
    pause_when_busy: bool = True
    # engine/baton.py writes this note while another borrower has the card (read-only check).
    baton_note: str = str(ROOT / "data" / "engine" / "yielded.json")
    poll_s: int = 30                    # `run --loop` wait between queue / guard checks
    locked_always: list[str] = field(default_factory=lambda: list(ALWAYS_LOCKED))
    error_feedback_chars: int = 6000    # how much of the last failure goes back to the coder
    split_diff_lines: int = 400         # a flagged job whose diff is bigger than this gets a split suggestion

    def validate(self) -> list[str]:
        errs = []
        if self.busy_url and not _is_loopback(self.busy_url):
            errs.append(f"busy_url must be loopback: {self.busy_url!r}")
        if not (1 <= int(self.poll_s) <= 3600):
            errs.append("poll_s must be 1..3600")
        if not isinstance(self.locked_always, list):
            errs.append("locked_always must be a list of patterns")
        return errs

    def repo_path(self) -> Path:
        return Path(self.repo) if self.repo else ROOT

    def worktree_path(self) -> Path:
        return Path(self.worktree_root) if self.worktree_root else default_worktree_root()


def _load(cls, path: Path):
    obj = cls()
    if path.exists():
        try:
            raw = json.loads(path.read_text(encoding="utf-8-sig"))  # Notepad / PowerShell 5 write a BOM
        except ValueError as e:
            raise ConfigError(f"{path}: not valid JSON ({e})") from e
        if not isinstance(raw, dict):
            raise ConfigError(f"{path}: expected a JSON object")
        names = {f.name for f in fields(cls)}
        for k, v in raw.items():
            if k in names:
                setattr(obj, k, v)
    errs = obj.validate()
    if errs:
        raise ConfigError(f"{path}: " + "; ".join(errs))
    return obj


def load_coder(ddir: Optional[Path] = None) -> CoderConfig:
    return _load(CoderConfig, data_dir(ddir) / "coder.json")


def load_factory(ddir: Optional[Path] = None) -> FactoryConfig:
    return _load(FactoryConfig, data_dir(ddir) / "factory.json")


def init_configs(ddir: Optional[Path] = None) -> list[Path]:
    """Copy the committed examples into the data folder (never overwrites)."""
    d = data_dir(ddir)
    d.mkdir(parents=True, exist_ok=True)
    made = []
    for name in ("coder", "factory"):
        dest = d / f"{name}.json"
        if not dest.exists():
            dest.write_text((PKG / f"{name}.example.json").read_text(encoding="utf-8"), encoding="utf-8")
            made.append(dest)
    return made


def as_dict(obj: Any) -> dict:
    return asdict(obj)
