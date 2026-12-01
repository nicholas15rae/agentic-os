"""The fence: one git worktree per job, outside the repo tree, on branch puzzle/<job-id>.

* Worktrees live under the configured root (default F:\\puzzle-worktrees, else system temp).
* The coder may change only the spec's allow-listed files. After every coder turn, `fence_check`
  lists every changed, deleted or new file (tracked diff + untracked + newly created ignored
  files); anything locked or not allow-listed fails the attempt and is restored / deleted.
* `commit_allowed` stages ONLY allow-listed files on the job branch. Nothing here pushes, merges,
  checks out or resets the main working tree, or touches any branch but puzzle/<job-id>.
* `remove_worktree` runs only after the job's branch holds its commit, and only for a folder
  inside the worktree root.

Every git call has a fixed argv and a timeout.
"""
from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

from puzzle.referee import CREATE_NO_WINDOW, scrubbed_env
from puzzle.spec import Spec, is_allowed, norm

GIT_TIMEOUT = 120
BOT = ["-c", "user.name=puzzle-factory", "-c", "user.email=puzzle-factory@localhost"]


class GitError(RuntimeError):
    pass


def git(cwd: Path, *args: str, check: bool = True, timeout: float = GIT_TIMEOUT) -> str:
    kw = {"creationflags": CREATE_NO_WINDOW} if os.name == "nt" else {}
    try:
        r = subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, timeout=timeout,
                           env=scrubbed_env({"GIT_TERMINAL_PROMPT": "0"}), **kw)
    except (OSError, subprocess.SubprocessError) as e:
        raise GitError(f"git {' '.join(args)}: {e}") from e
    out = r.stdout.decode("utf-8", "replace")
    if check and r.returncode != 0:
        raise GitError(f"git {' '.join(args)} failed ({r.returncode}): {r.stderr.decode('utf-8', 'replace').strip()}")
    return out


def resolve(repo: Path, ref: str) -> str:
    if ref.startswith("-"):
        raise GitError(f"bad ref {ref!r}")
    return git(repo, "rev-parse", "--verify", f"{ref}^{{commit}}").strip()


def branch_exists(repo: Path, branch: str) -> bool:
    return bool(git(repo, "branch", "--list", branch).strip())


def _inside(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


def ensure_worktree(repo: Path, root: Path, job_id: str, branch: str, base_sha: str) -> Path:
    """Create (or reuse) the job's worktree. The root must not be inside the repo."""
    if not branch.startswith("puzzle/"):
        raise GitError(f"refusing a non-puzzle branch {branch!r}")
    if _inside(root, repo):
        raise GitError(f"worktree root {root} is inside the repo; pick a folder outside it")
    root.mkdir(parents=True, exist_ok=True)
    wt = root / job_id
    if (wt / ".git").exists():
        head = git(wt, "rev-parse", "--abbrev-ref", "HEAD").strip()
        if head != branch:
            raise GitError(f"{wt} is on {head!r}, expected {branch!r}")
        return wt
    git(repo, "worktree", "prune")
    if branch_exists(repo, branch):
        git(repo, "worktree", "add", str(wt), branch)
    else:
        git(repo, "worktree", "add", "-b", branch, str(wt), base_sha)
    return wt


def remove_worktree(repo: Path, root: Path, wt: Path) -> bool:
    if not wt.exists():
        return False
    if not _inside(wt, root) or wt.resolve() == root.resolve():
        raise GitError(f"refusing to remove {wt}: not inside {root}")
    git(repo, "worktree", "remove", "--force", str(wt))
    return True


def _lines(text: str) -> list[str]:
    return [norm(x) for x in text.splitlines() if x.strip()]


def ignored_files(wt: Path) -> set[str]:
    return set(_lines(git(wt, "ls-files", "--others", "--ignored", "--exclude-standard")))


def changed_files(wt: Path, ignored_before: set[str] | None = None) -> list[str]:
    """Every path that differs from the branch HEAD: modified / deleted / staged tracked files,
    untracked files, and (when a snapshot is given) ignored files created since the snapshot."""
    paths = set(_lines(git(wt, "diff", "--name-only", "HEAD")))
    paths |= set(_lines(git(wt, "ls-files", "--others", "--exclude-standard")))
    if ignored_before is not None:
        paths |= ignored_files(wt) - ignored_before
    return sorted(paths)


@dataclass
class Fence:
    changed: list[str] = field(default_factory=list)
    violations: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.violations


def _in_head(wt: Path, path: str) -> bool:
    kw = {"creationflags": CREATE_NO_WINDOW} if os.name == "nt" else {}
    r = subprocess.run(["git", "-C", str(wt), "cat-file", "-e", f"HEAD:{path}"], capture_output=True,
                       timeout=GIT_TIMEOUT, env=scrubbed_env(), **kw)
    return r.returncode == 0


def _restore(wt: Path, path: str) -> None:
    if _in_head(wt, path):
        git(wt, "restore", "--source=HEAD", "--staged", "--worktree", "--", path)
    else:
        git(wt, "rm", "--cached", "-q", "--ignore-unmatch", "--", path, check=False)
        f = wt / path
        if _inside(f, wt) and (f.is_file() or f.is_symlink()):
            f.unlink()


def fence_check(wt: Path, spec: Spec, always_locked: list[str], ignored_before: set[str] | None = None,
                restore: bool = True) -> Fence:
    changed = changed_files(wt, ignored_before)
    bad = [p for p in changed if not is_allowed(p, spec, always_locked)]
    if restore:
        for p in bad:
            _restore(wt, p)
    return Fence(changed=changed, violations=bad)


def diff_lines(wt: Path) -> int:
    """Added + removed lines vs HEAD, untracked files counted whole."""
    n = 0
    for line in git(wt, "diff", "--numstat", "HEAD").splitlines():
        a, d, *_ = line.split("\t")
        n += (int(a) if a.isdigit() else 0) + (int(d) if d.isdigit() else 0)
    for p in _lines(git(wt, "ls-files", "--others", "--exclude-standard")):
        try:
            n += len((wt / p).read_text(encoding="utf-8", errors="replace").splitlines())
        except OSError:
            pass
    return n


def commit_allowed(wt: Path, spec: Spec, always_locked: list[str], message: str) -> str:
    """Stage only allow-listed changes and commit them on the job branch. Returns the new sha,
    or "" when nothing allowed changed."""
    files = [p for p in changed_files(wt) if is_allowed(p, spec, always_locked)]
    if not files:
        return ""
    git(wt, "add", "-A", "--", *files)
    if not git(wt, "diff", "--cached", "--name-only").strip():
        return ""
    git(wt, *BOT, "commit", "-q", "-m", message)
    return git(wt, "rev-parse", "HEAD").strip()


def diffstat(repo: Path, base: str, branch: str) -> str:
    return git(repo, "diff", "--stat", f"{base}..{branch}", check=False).strip()


def diff_text(repo: Path, base: str, branch: str) -> str:
    return git(repo, "diff", f"{base}..{branch}", check=False)
