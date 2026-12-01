"""Puzzle-piece specs: one small module per spec, with fixed files, a contract and its own tests.

A spec is a JSON or TOML file (no YAML: stdlib only). See docs/puzzle-factory.md and
puzzle/specs/examples/. Fields:

    id              slug, [a-z0-9][a-z0-9-]*, at most 40 chars
    title           one line
    goal            what to build, plain words
    allow           exact repo-relative paths the coder may create or edit (no wildcards)
    locked          paths / patterns the coder may never change (`*` crosses folders)
    contract        {"signatures": [...], "files": [...]}: the fixed interface; contract files
                    are locked automatically and shown to the coder read-only
    tests           [[argv...], ...]: the spec's own tests (no shell; "{python}" = this Python)
    contract_tests  [[argv...], ...]: the tests that check the piece still fits its neighbours
    max_attempts    1..10 (default 3)
    timeout_s       per test command (default 300)
    size            {"max_files": n, "max_lines": n}: the author's estimate of the change size

`validate()` rejects a spec that is too big for a small local coder and suggests a split.
"""
from __future__ import annotations

import fnmatch
import json
import re
import sys
import tomllib
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any

ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")


class SpecError(ValueError):
    pass


@dataclass
class Limits:
    max_files: int = 4          # allow-listed files per spec
    max_lines: int = 300        # estimated changed lines per spec
    max_goal_chars: int = 2000
    max_attempts: int = 10
    max_commands: int = 6       # tests + contract_tests


@dataclass
class Spec:
    id: str
    title: str
    goal: str
    allow: list[str]
    locked: list[str] = field(default_factory=list)
    contract: dict = field(default_factory=dict)
    tests: list[list[str]] = field(default_factory=list)
    contract_tests: list[list[str]] = field(default_factory=list)
    max_attempts: int = 3
    timeout_s: int = 300
    size: dict = field(default_factory=dict)
    notes: str = ""

    @property
    def contract_files(self) -> list[str]:
        return [norm(p) for p in (self.contract or {}).get("files", []) or []]

    @property
    def signatures(self) -> list[str]:
        return [str(s) for s in (self.contract or {}).get("signatures", []) or []]

    def locked_patterns(self, always: list[str] | None = None) -> list[str]:
        return [norm(p) for p in [*(always or []), *self.locked]] + self.contract_files

    def to_dict(self) -> dict:
        return {"id": self.id, "title": self.title, "goal": self.goal, "allow": self.allow,
                "locked": self.locked, "contract": self.contract, "tests": self.tests,
                "contract_tests": self.contract_tests, "max_attempts": self.max_attempts,
                "timeout_s": self.timeout_s, "size": self.size, "notes": self.notes}


def norm(p: str) -> str:
    s = str(p).replace("\\", "/")
    while s.startswith("./"):
        s = s[2:]
    return s


def matches(path: str, patterns: list[str]) -> bool:
    p = norm(path)
    return any(fnmatch.fnmatchcase(p, norm(pat)) or p == norm(pat) for pat in patterns)


def is_allowed(path: str, spec: Spec, always_locked: list[str]) -> bool:
    """Allow-listed and not locked (a lock always wins)."""
    p = norm(path)
    return p in {norm(a) for a in spec.allow} and not matches(p, spec.locked_patterns(always_locked))


def _safe_rel(p: str) -> bool:
    s = norm(p)
    if not s or s.startswith("/") or re.match(r"^[A-Za-z]:", s):
        return False
    return ".." not in PurePosixPath(s).parts


def from_dict(d: Any) -> Spec:
    if not isinstance(d, dict):
        raise SpecError("a spec is an object / table")
    missing = [k for k in ("id", "title", "goal", "allow") if k not in d]
    if missing:
        raise SpecError(f"missing field(s): {', '.join(missing)}")
    try:
        return Spec(
            id=str(d["id"]), title=str(d["title"]), goal=str(d["goal"]),
            allow=[norm(x) for x in d.get("allow") or []],
            locked=[norm(x) for x in d.get("locked") or []],
            contract=dict(d.get("contract") or {}),
            tests=[list(map(str, c)) if isinstance(c, list) else c for c in d.get("tests") or []],
            contract_tests=[list(map(str, c)) if isinstance(c, list) else c for c in d.get("contract_tests") or []],
            max_attempts=int(d.get("max_attempts", 3)), timeout_s=int(d.get("timeout_s", 300)),
            size=dict(d.get("size") or {}), notes=str(d.get("notes", "")))
    except (TypeError, ValueError) as e:
        raise SpecError(f"bad field type: {e}") from e


def load(path: str | Path) -> Spec:
    p = Path(path)
    try:
        if p.suffix.lower() == ".toml":
            d = tomllib.loads(p.read_text(encoding="utf-8"))
        elif p.suffix.lower() == ".json":
            d = json.loads(p.read_text(encoding="utf-8"))
        else:
            raise SpecError(f"{p.name}: a spec is .json or .toml")
    except (OSError, ValueError) as e:
        raise SpecError(f"{p}: {e}") from e
    return from_dict(d)


def expand(cmd: list[str]) -> list[str]:
    return [sys.executable if a == "{python}" else a for a in cmd]


@dataclass
class Verdict:
    ok: bool
    errors: list[str]
    warnings: list[str]
    split: str = ""


def validate(spec: Spec, limits: Limits | None = None, always_locked: list[str] | None = None) -> Verdict:
    lim = limits or Limits()
    errs: list[str] = []
    warns: list[str] = []
    too_big = False
    if not ID_RE.match(spec.id):
        errs.append("id must be a slug: lowercase letters, digits and '-', at most 40 chars")
    if not spec.title.strip():
        errs.append("title is empty")
    if not spec.goal.strip():
        errs.append("goal is empty")
    if len(spec.goal) > lim.max_goal_chars:
        errs.append(f"goal is {len(spec.goal)} chars (limit {lim.max_goal_chars}): too much for one piece")
        too_big = True
    if not spec.allow:
        errs.append("allow is empty: the coder needs at least one file it may write")
    for a in spec.allow:
        if any(ch in a for ch in "*?["):
            errs.append(f"allow entries are exact paths, not patterns: {a!r}")
        elif not _safe_rel(a):
            errs.append(f"allow path must be repo-relative without '..': {a!r}")
    for p in [*spec.locked, *spec.contract_files]:
        if not _safe_rel(p):
            errs.append(f"locked / contract path must be repo-relative without '..': {p!r}")
    if len(set(spec.allow)) != len(spec.allow):
        errs.append("allow lists a file twice")
    locks = spec.locked_patterns(always_locked or [])
    for a in spec.allow:
        if matches(a, locks):
            errs.append(f"{a!r} is both allowed and locked (locks win; drop it from one list)")
    if len(spec.allow) > lim.max_files:
        errs.append(f"{len(spec.allow)} files allowed (limit {lim.max_files}): too big for one piece")
        too_big = True
    est = spec.size.get("max_lines") if isinstance(spec.size, dict) else None
    if est is not None:
        try:
            if int(est) > lim.max_lines:
                errs.append(f"size.max_lines {est} is over the {lim.max_lines}-line budget: too big for one piece")
                too_big = True
        except (TypeError, ValueError):
            errs.append("size.max_lines must be a number")
    else:
        warns.append("size.max_lines not given: the line budget can't be checked")
    if not spec.tests:
        errs.append("tests is empty: the referee needs at least one test command (no 'looks fine' path)")
    for c in [*spec.tests, *spec.contract_tests]:
        if not isinstance(c, list) or not c or not all(isinstance(a, str) and a for a in c):
            errs.append(f"a test command is a non-empty list of strings (no shell): {c!r}")
    if len(spec.tests) + len(spec.contract_tests) > lim.max_commands:
        errs.append(f"more than {lim.max_commands} test commands: split the piece")
        too_big = True
    if not spec.contract_tests:
        warns.append("no contract_tests: nothing checks this piece still fits its neighbours")
    if not spec.contract_files and not spec.signatures:
        warns.append("no contract (signatures or files): the interface isn't fixed")
    if not (1 <= spec.max_attempts <= lim.max_attempts):
        errs.append(f"max_attempts must be 1..{lim.max_attempts}")
    if not (5 <= spec.timeout_s <= 3600):
        errs.append("timeout_s must be 5..3600")
    for a in spec.allow:
        name = PurePosixPath(a).name
        if name.startswith("test_") or name.endswith("_test.py") or "/tests/" in f"/{a}":
            warns.append(f"{a!r} looks like a test the coder may edit; lock it or make it a contract file "
                         "so the coder can't weaken it")
    split = suggest_split(spec, lim) if too_big else ""
    return Verdict(ok=not errs, errors=errs, warnings=warns, split=split)


def suggest_split(spec: Spec, limits: Limits | None = None, reason: str = "") -> str:
    """A plain-words proposal: one sub-spec per group of related files, each with its own tests."""
    lim = limits or Limits()
    groups: dict[str, list[str]] = {}
    for a in spec.allow:
        p = PurePosixPath(a)
        stem = p.stem.removeprefix("test_").removesuffix("_test")
        groups.setdefault(f"{p.parent}/{stem}", []).append(a)
    per = max(1, min(lim.max_files, 2))
    chunks: list[list[str]] = []
    for files in groups.values():
        for i in range(0, len(files), per):
            chunks.append(files[i:i + per])
    if len(chunks) < 2 and len(spec.allow) >= 2:
        chunks = [[a] for a in spec.allow]
    lines = [f"Split suggestion for {spec.id}" + (f" ({reason})" if reason else "") + ":"]
    if len(chunks) < 2:
        lines.append("- One file is already the smallest piece: narrow the goal instead (one function or class "
                     "per spec, with the contract signatures fixed first).")
    for i, files in enumerate(chunks, 1):
        lines.append(f"- {spec.id}-{i}: {', '.join(files)}, with its own test command and the shared "
                     "contract file locked")
    lines.append("- Write the contract (signatures + a contract test) as its own first spec, then lock it.")
    return "\n".join(lines)
