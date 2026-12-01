"""Dev drive cleanup report (READ-ONLY): what is using G: and what could go after Nic's OK.

Section pass "Dev drive cleanup audit" (docs/gabagoul-section-by-section-pass.md). This script only
looks. It never deletes, moves, prunes or rewrites anything: no `git worktree remove`, no
`git worktree prune`, no `rm`. Removing anything waits for Nic's OK and is done by hand.

What it lists:
  * drive usage (shutil.disk_usage) of the drive the repo is on (G: on Mortadella);
  * every git worktree (`git worktree list --porcelain`) with its size, branch, whether its HEAD is
    already in main, and whether it has uncommitted changes (tracked or untracked);
  * inside each worktree, the regenerable folders: scratch / temp / test output, Tauri target dirs,
    dist, node_modules and __pycache__.

Each worktree lands in one of two lists:
  * "Safe to remove after Nic's OK": clean, merged into main, not the main checkout, not locked;
  * "Keep": the main checkout, dirty, unmerged, locked, or its status couldn't be read.

Sizes never follow junctions or symlinks (worktrees junction node_modules to the main tree), so
nothing is counted twice.

Usage:
  python scripts/dev_drive_report.py                    # markdown to stdout
  python scripts/dev_drive_report.py --out report.md --json report.json
Standard library only.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Callable, Optional

ROOT = Path(__file__).resolve().parent.parent
MAIN_BRANCH = "main"
GIT_TIMEOUT_S = 60

# Folder name (lower case) -> category. A folder matching one is sized whole and not descended into.
JUNK_NAMES: dict[str, str] = {
    "scratch": "scratch / temp / test output",
    "tmp": "scratch / temp / test output",
    "temp": "scratch / temp / test output",
    ".tmp": "scratch / temp / test output",
    "test-output": "scratch / temp / test output",
    "test-outputs": "scratch / temp / test output",
    "test-results": "scratch / temp / test output",
    "playwright-report": "scratch / temp / test output",
    ".pytest_cache": "scratch / temp / test output",
    "coverage": "scratch / temp / test output",
    "target": "Tauri / cargo target",
    "dist": "dist",
    "node_modules": "node_modules",
    "__pycache__": "__pycache__",
}
CATEGORIES = ["scratch / temp / test output", "Tauri / cargo target", "dist", "node_modules", "__pycache__"]
# Never descend into these (git's own data is sized as part of the total but holds no junk folders).
NO_DESCEND = {".git"}

REPARSE = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)

_SECRETISH = re.compile(
    r"(?i)(bearer\s+)[A-Za-z0-9._~+/=-]{12,}|"
    r"((?:token|secret|password|passwd|api[_-]?key|key)\s*[=:]\s*)['\"]?[^\s'\";]{6,}|"
    r"\b(sk-[A-Za-z0-9_-]{12,}|sk_live_[A-Za-z0-9]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abp]-[A-Za-z0-9-]{10,})|"
    # long hex, or a long letters+digits run with no slash (so file paths are left alone)
    r"\b([A-Fa-f0-9]{40,}|(?=[A-Za-z0-9+_-]*\d)(?=[A-Za-z0-9+_-]*[A-Za-z])[A-Za-z0-9+_-]{40,}={0,2})(?![A-Za-z0-9+_/-])"
)


def redact(text: str) -> str:
    """Mask anything token-looking (bearer values, key=..., long hex / base64 runs)."""

    def sub(m: re.Match) -> str:
        if m.group(1):
            return m.group(1) + "[REDACTED]"
        if m.group(2):
            return m.group(2) + "[REDACTED]"
        return "[REDACTED]"

    return _SECRETISH.sub(sub, text or "")


def redact_obj(o, key: str = ""):
    """`redact` every string in a JSON-able value except commit ids (`head`, a 40-hex SHA)."""
    if isinstance(o, dict):
        return {k: redact_obj(v, k) for k, v in o.items()}
    if isinstance(o, list):
        return [redact_obj(v, key) for v in o]
    if isinstance(o, str) and key != "head":
        return redact(o)
    return o


# ── sizes ────────────────────────────────────────────────────────────────────


def _is_link(entry: os.DirEntry) -> bool:
    try:
        if entry.is_symlink():
            return True
        st = entry.stat(follow_symlinks=False)
        return bool(getattr(st, "st_file_attributes", 0) & REPARSE)
    except OSError:
        return True


def dir_size(path: Path) -> int:
    """Bytes under `path`, never following links / junctions. Unreadable entries count as 0."""
    total = 0
    stack = [str(path)]
    while stack:
        cur = stack.pop()
        try:
            with os.scandir(cur) as it:
                for e in it:
                    if _is_link(e):
                        continue
                    try:
                        if e.is_dir(follow_symlinks=False):
                            stack.append(e.path)
                        else:
                            total += e.stat(follow_symlinks=False).st_size
                    except OSError:
                        pass
        except OSError:
            pass
    return total


@dataclass
class JunkDir:
    category: str
    path: str
    bytes: int


@dataclass
class TreeScan:
    total: int = 0
    junk: list[JunkDir] = field(default_factory=list)
    linked: list[str] = field(default_factory=list)  # junctions / symlinks skipped (e.g. node_modules)

    def by_category(self) -> dict[str, int]:
        out = {c: 0 for c in CATEGORIES}
        for j in self.junk:
            out[j.category] = out.get(j.category, 0) + j.bytes
        return out


def scan_tree(root: Path, nested_worktrees: frozenset[str] = frozenset()) -> TreeScan:
    """Total size of a worktree plus its regenerable folders. Nested worktrees (other worktrees
    living under this one's folder, e.g. .claude/worktrees/*) are skipped: they're listed on their own."""
    scan = TreeScan()
    stack: list[tuple[str, tuple[str, ...]]] = [(str(root), ())]
    while stack:
        cur, rel = stack.pop()
        try:
            with os.scandir(cur) as it:
                entries = list(it)
        except OSError:
            continue
        names = {e.name for e in entries}
        for e in entries:
            parts = rel + (e.name,)
            if _is_link(e):
                if e.name.lower() in JUNK_NAMES:
                    scan.linked.append("/".join(parts))
                continue
            try:
                is_dir = e.is_dir(follow_symlinks=False)
            except OSError:
                continue
            if not is_dir:
                try:
                    scan.total += e.stat(follow_symlinks=False).st_size
                except OSError:
                    pass
                continue
            if os.path.normcase(os.path.abspath(e.path)) in nested_worktrees:
                continue
            if e.name in NO_DESCEND:
                scan.total += dir_size(Path(e.path))
                continue
            cat = JUNK_NAMES.get(e.name.lower())
            if cat == "Tauri / cargo target" and "Cargo.toml" not in names:
                cat = None  # a folder called target that isn't a cargo build dir
            if cat:
                size = dir_size(Path(e.path))
                scan.total += size
                scan.junk.append(JunkDir(cat, "/".join(parts), size))
                continue
            stack.append((e.path, parts))
    return scan


# ── git ──────────────────────────────────────────────────────────────────────

Runner = Callable[[list[str], Path], tuple[int, str]]


def run_git(args: list[str], cwd: Path) -> tuple[int, str]:
    """Read-only git calls only (worktree list, status, merge-base, rev-parse)."""
    try:
        p = subprocess.run(
            ["git", *args], cwd=str(cwd), capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=GIT_TIMEOUT_S, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return p.returncode, (p.stdout or "") + ("" if p.returncode == 0 else (p.stderr or ""))
    except (OSError, subprocess.SubprocessError) as e:
        return 1, str(e)


@dataclass
class Worktree:
    path: str
    head: str = ""
    branch: str = ""  # short name, "" when detached
    detached: bool = False
    bare: bool = False
    locked: bool = False
    prunable: bool = False
    main_checkout: bool = False
    exists: bool = True
    drive: str = ""
    merged: Optional[bool] = None  # HEAD is an ancestor of main
    dirty: Optional[bool] = None
    dirty_count: int = 0
    bytes: int = 0
    junk: list[JunkDir] = field(default_factory=list)
    linked: list[str] = field(default_factory=list)
    verdict: str = ""  # "safe" or "keep"
    reason: str = ""


def parse_worktrees(porcelain: str) -> list[Worktree]:
    out: list[Worktree] = []
    cur: Optional[Worktree] = None
    for line in porcelain.splitlines():
        if line.startswith("worktree "):
            cur = Worktree(path=line[len("worktree "):].strip())
            out.append(cur)
        elif cur is None:
            continue
        elif line.startswith("HEAD "):
            cur.head = line[5:].strip()
        elif line.startswith("branch "):
            ref = line[7:].strip()
            cur.branch = ref[len("refs/heads/"):] if ref.startswith("refs/heads/") else ref
        elif line == "detached":
            cur.detached = True
        elif line == "bare":
            cur.bare = True
        elif line.startswith("locked"):
            cur.locked = True
        elif line.startswith("prunable"):
            cur.prunable = True
    if out:
        out[0].main_checkout = True  # git always lists the main working tree first
    return out


def classify(w: Worktree) -> None:
    if w.main_checkout:
        w.verdict, w.reason = "keep", "main checkout"
    elif not w.exists or w.prunable:
        w.verdict, w.reason = "keep", "folder missing (git lists it as prunable; nothing to free here)"
    elif w.locked:
        w.verdict, w.reason = "keep", "locked"
    elif w.dirty is None or w.merged is None:
        w.verdict, w.reason = "keep", "status could not be read"
    elif w.dirty:
        w.verdict, w.reason = "keep", f"dirty ({w.dirty_count} uncommitted change{'s' if w.dirty_count != 1 else ''})"
    elif not w.merged:
        w.verdict, w.reason = "keep", "unmerged (HEAD not in main)"
    else:
        w.verdict, w.reason = "safe", "clean and merged into main"


def inspect(repo: Path, git: Runner = run_git, sizes: bool = True, main_branch: str = MAIN_BRANCH) -> list[Worktree]:
    code, out = git(["worktree", "list", "--porcelain"], repo)
    if code != 0:
        raise RuntimeError(f"git worktree list failed: {redact(out.strip())[:200]}")
    trees = parse_worktrees(out)
    norm = {os.path.normcase(os.path.abspath(t.path)) for t in trees}
    for w in trees:
        p = Path(w.path)
        w.exists = p.is_dir()
        w.drive = (p.drive or "").upper()
        if w.exists and not w.bare:
            code, out = git(["status", "--porcelain", "--untracked-files=normal"], p)
            if code == 0:
                lines = [ln for ln in out.splitlines() if ln.strip()]
                w.dirty, w.dirty_count = bool(lines), len(lines)
            if w.head:
                code, _ = git(["merge-base", "--is-ancestor", w.head, main_branch], repo)
                w.merged = True if code == 0 else False if code == 1 else None
        if w.exists and sizes:
            here = os.path.normcase(os.path.abspath(w.path))
            nested = frozenset(n for n in norm if n != here and n.startswith(here + os.sep))
            s = scan_tree(p, nested)
            w.bytes, w.junk, w.linked = s.total, s.junk, s.linked
        classify(w)
    return trees


# ── report ───────────────────────────────────────────────────────────────────


def gb(n: int | float) -> str:
    return f"{n / 1024 ** 3:.1f} GB"


def drive_usage(path: Path) -> Optional[dict]:
    try:
        u = shutil.disk_usage(str(Path(path).anchor or path))
        return {"drive": (Path(path).drive or str(path)).upper(), "total": u.total, "used": u.used, "free": u.free}
    except OSError:
        return None


def build_report(repo: Path, trees: list[Worktree], usage: Optional[dict], now: Optional[float] = None) -> dict:
    now = time.time() if now is None else now
    junk_total = {c: 0 for c in CATEGORIES}
    for w in trees:
        for j in w.junk:
            junk_total[j.category] += j.bytes
    safe = [w for w in trees if w.verdict == "safe"]
    return {
        "generatedAt": now,
        "generated": time.strftime("%Y-%m-%d %H:%M", time.localtime(now)),
        "repo": str(repo),
        "usage": usage,
        "worktrees": [asdict(w) for w in trees],
        "safeCount": len(safe),
        "safeBytes": sum(w.bytes for w in safe),
        "keepCount": len(trees) - len(safe),
        "junkBytes": junk_total,
        "readOnly": True,
    }


def _row(w: dict) -> str:
    branch = w["branch"] or ("(detached " + w["head"][:8] + ")" if w["head"] else "(none)")
    merged = {True: "yes", False: "no", None: "?"}[w["merged"]]
    dirty = {True: f"yes ({w['dirty_count']})", False: "no", None: "?"}[w["dirty"]]
    return f"| `{w['path']}` | {w['drive']} | `{branch}` | {gb(w['bytes'])} | {merged} | {dirty} | {w['reason']} |"


def to_markdown(rep: dict) -> str:
    L: list[str] = []
    L.append("# Dev drive cleanup report")
    L.append("")
    L.append(f"Generated {rep['generated']} by `scripts/dev_drive_report.py`. **Read-only:** nothing was deleted, "
             "pruned or moved. Every removal waits for Nic's OK and is done by hand.")
    L.append("")
    u = rep.get("usage")
    if u:
        L.append(f"**{u['drive']}** {gb(u['used'])} used of {gb(u['total'])} ({gb(u['free'])} free).")
    else:
        L.append("Drive usage could not be read.")
    L.append("")
    ws = rep["worktrees"]
    safe = [w for w in ws if w["verdict"] == "safe"]
    keep = [w for w in ws if w["verdict"] != "safe"]
    hdr = ["| Worktree | Drive | Branch | Size | Merged into main | Uncommitted | Why |", "|---|---|---|---|---|---|---|"]
    L.append(f"## Safe to remove after Nic's OK ({len(safe)}, {gb(rep['safeBytes'])})")
    L.append("")
    L.append("Clean and already merged into main. Remove with `git worktree remove <path>` only after Nic says yes, "
             "and only once no Claude session or app is still working in it (locked worktrees are always kept).")
    L.append("")
    if safe:
        L += hdr + [_row(w) for w in sorted(safe, key=lambda w: -w["bytes"])]
    else:
        L.append("_None._")
    L.append("")
    L.append(f"## Keep (dirty / unmerged) ({len(keep)})")
    L.append("")
    if keep:
        L += hdr + [_row(w) for w in sorted(keep, key=lambda w: -w["bytes"])]
    else:
        L.append("_None._")
    L.append("")
    L.append("## Regenerable folders inside worktrees")
    L.append("")
    L.append("Build output and caches that rebuild themselves. Clearing them also waits for Nic's OK; in a "
             "worktree marked Keep, clear only build output, never source.")
    L.append("")
    L.append("| Category | Total |")
    L.append("|---|---|")
    for c in CATEGORIES:
        L.append(f"| {c} | {gb(rep['junkBytes'].get(c, 0))} |")
    L.append("")
    big = sorted(((w, j) for w in ws for j in w["junk"]), key=lambda x: -x[1]["bytes"])
    big = [x for x in big if x[1]["bytes"] >= 50 * 1024 ** 2][:40]
    if big:
        L.append("Largest (50 MB and up):")
        L.append("")
        L.append("| Worktree | Folder | Category | Size | Worktree verdict |")
        L.append("|---|---|---|---|---|")
        for w, j in big:
            L.append(f"| `{w['path']}` | `{j['path']}` | {j['category']} | {gb(j['bytes'])} | {w['verdict']} |")
        L.append("")
    linked = [(w["path"], p) for w in ws for p in w["linked"]]
    if linked:
        L.append(f"Skipped {len(linked)} junction / symlink folder(s) (e.g. node_modules linked to the main tree): "
                 "they hold no data of their own.")
        L.append("")
    L.append("Models stay on D:. Nothing in this report touches them.")
    L.append("")
    return redact("\n".join(L))


def headline(rep: dict) -> str:
    u = rep.get("usage") or {}
    used = f"{u['used'] / 1024 ** 3:.0f} GB" if u.get("used") is not None else "? GB"
    return f"{u.get('drive') or 'G:'} is {used} used, cleanup report ready"


def generate(repo: Path = ROOT, git: Runner = run_git, sizes: bool = True) -> dict:
    trees = inspect(repo, git=git, sizes=sizes)
    return build_report(repo, trees, drive_usage(repo))


def main(argv: Optional[list[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Read-only dev drive cleanup report (never deletes).")
    ap.add_argument("--repo", default=str(ROOT))
    ap.add_argument("--out", help="write the markdown here")
    ap.add_argument("--json", help="write the JSON report here")
    ap.add_argument("--no-sizes", action="store_true", help="skip folder sizes (fast)")
    a = ap.parse_args(argv)
    rep = generate(Path(a.repo), sizes=not a.no_sizes)
    md = to_markdown(rep)
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(md, encoding="utf-8")
    if a.json:
        Path(a.json).parent.mkdir(parents=True, exist_ok=True)
        Path(a.json).write_text(json.dumps(redact_obj(rep), indent=1), encoding="utf-8")
    if not a.out:
        sys.stdout.write(md)
    else:
        print(headline(rep))
    return 0


if __name__ == "__main__":
    sys.exit(main())
