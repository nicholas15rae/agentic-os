"""The fence: one git worktree per job, outside the repo tree, on branch puzzle/<job-id>.

* Worktrees live under the configured root (default F:\\puzzle-worktrees, else system temp).
* The coder may change only the spec's allow-listed files. After every coder turn (and again
  after the tests ran), `fence_check` lists every changed, deleted or new file (tracked diff +
  untracked + newly created ignored files); anything locked or not allow-listed fails the
  attempt and is restored / deleted. A restore that doesn't stick raises GitError.
* `verify_worktree` checks that the worktree still belongs to its own branch and gitdir: HEAD is
  refs/heads/puzzle/<job-id>, the gitdir is <repo common dir>/worktrees/<name> and points back
  at this folder, and the `.git` gitlink file is unchanged. Code the coder wrote can rewrite the
  gitlink (git diff never lists it) or run `git switch`; this catches both before any commit.
* `commit_allowed` verifies the worktree, then stages ONLY allow-listed files on the job branch.
  Nothing here pushes, merges, checks out or resets the main working tree, or touches any branch
  but puzzle/<job-id>.
* `remove_worktree` runs only after the job's branch holds its commit, and only for a folder
  inside the worktree root.

Every git call has a fixed argv, a timeout, hooks and fsmonitor switched off (`core.hooksPath`
points at the null device, so a hook planted in the shared .git/hooks never runs) and
`core.quotepath=off`; path lists use NUL-separated output (-z).
"""
from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

from puzzle.referee import CREATE_NO_WINDOW, scrubbed_env
from puzzle.spec import Spec, is_allowed, norm

GIT_TIMEOUT = 120
SAFE = ["-c", f"core.hooksPath={os.devnull}", "-c", "core.fsmonitor=false", "-c", "core.quotepath=off",
        "-c", "core.untrackedCache=false"]
BOT = ["-c", "user.name=puzzle-factory", "-c", "user.email=puzzle-factory@localhost",
       "-c", "commit.gpgsign=false"]


class GitError(RuntimeError):
    pass


class WorktreeTampered(GitError):
    """The worktree no longer belongs to its job branch / gitdir: flag the job, commit nothing."""


def _run(cwd: Path, args: tuple, timeout: float):
    kw = {"creationflags": CREATE_NO_WINDOW} if os.name == "nt" else {}
    try:
        return subprocess.run(["git", *SAFE, "-C", str(cwd), *args], capture_output=True, timeout=timeout,
                              env=scrubbed_env({"GIT_TERMINAL_PROMPT": "0", "GIT_OPTIONAL_LOCKS": "0"}), **kw)
    except (OSError, subprocess.SubprocessError) as e:
        raise GitError(f"git {' '.join(args)}: {e}") from e


def git(cwd: Path, *args: str, check: bool = True, timeout: float = GIT_TIMEOUT) -> str:
    r = _run(cwd, args, timeout)
    out = r.stdout.decode("utf-8", "replace")
    if check and r.returncode != 0:
        raise GitError(f"git {' '.join(args)} failed ({r.returncode}): {r.stderr.decode('utf-8', 'replace').strip()}")
    return out


def git_ok(cwd: Path, *args: str) -> bool:
    return _run(cwd, args, GIT_TIMEOUT).returncode == 0


def resolve(repo: Path, ref: str) -> str:
    if ref.startswith("-"):
        raise GitError(f"bad ref {ref!r}")
    return git(repo, "rev-parse", "--verify", f"{ref}^{{commit}}").strip()


def branch_exists(repo: Path, branch: str) -> bool:
    return bool(git(repo, "branch", "--list", branch).strip())


def exists_at(repo: Path, sha: str, path: str) -> bool:
    """Is `path` a file in commit `sha`?"""
    return git_ok(repo, "cat-file", "-e", f"{sha}:{norm(path)}")


def _inside(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


def _same(a: Path, b: Path) -> bool:
    return os.path.normcase(str(a.resolve())) == os.path.normcase(str(b.resolve()))


def common_dir(repo: Path) -> Path:
    p = Path(git(repo, "rev-parse", "--git-common-dir").strip())
    return p if p.is_absolute() else (repo / p)


def ensure_worktree(repo: Path, root: Path, job_id: str, branch: str, base_sha: str) -> Path:
    """Create (or reuse) the job's worktree. The root must not be inside the repo."""
    if not branch.startswith("puzzle/"):
        raise GitError(f"refusing a non-puzzle branch {branch!r}")
    if _inside(root, repo):
        raise GitError(f"worktree root {root} is inside the repo; pick a folder outside it")
    root.mkdir(parents=True, exist_ok=True)
    wt = root / job_id
    if (wt / ".git").exists():
        verify_worktree(repo, wt, branch)
        return wt
    git(repo, "worktree", "prune")
    if branch_exists(repo, branch):
        git(repo, "worktree", "add", str(wt), branch)
    else:
        git(repo, "worktree", "add", "-b", branch, str(wt), base_sha)
    verify_worktree(repo, wt, branch)
    return wt


def gitlink(wt: Path) -> str:
    try:
        return (wt / ".git").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def verify_worktree(repo: Path, wt: Path, branch: str, expected_gitlink: str | None = None) -> None:
    """Raise WorktreeTampered unless `wt` is still the job's own worktree on `branch`."""
    def bad(why: str):
        raise WorktreeTampered(f"worktree {wt} no longer belongs to {branch}: {why}")

    if not branch.startswith("puzzle/"):
        bad("not a puzzle/ branch")
    link = wt / ".git"
    if link.is_symlink() or not link.is_file():
        bad("its .git is not a gitlink file")
    if expected_gitlink is not None and gitlink(wt) != expected_gitlink:
        bad("its .git gitlink file was rewritten")
    try:
        head = git(wt, "symbolic-ref", "-q", "HEAD").strip()
        gd = Path(git(wt, "rev-parse", "--absolute-git-dir").strip())
        top = Path(git(wt, "rev-parse", "--show-toplevel").strip())
        wts = common_dir(repo) / "worktrees"
    except GitError as e:
        bad(str(e))
    if head != f"refs/heads/{branch}":
        bad(f"HEAD is {head or 'detached'!r}")
    if not _same(gd.parent, wts):
        bad(f"its gitdir is {gd}, not under {wts}")
    if not _same(top, wt):
        bad(f"git sees the top level as {top}")
    try:
        back = Path((gd / "gitdir").read_text(encoding="utf-8").strip())
    except OSError as e:
        bad(f"no gitdir back-link ({e})")
    if not _same(back, link):
        bad(f"the gitdir back-link points at {back}")


def remove_worktree(repo: Path, root: Path, wt: Path) -> bool:
    if not wt.exists():
        return False
    if not _inside(wt, root) or wt.resolve() == root.resolve():
        raise GitError(f"refusing to remove {wt}: not inside {root}")
    git(repo, "worktree", "remove", "--force", str(wt))
    return True


def _zlines(text: str) -> list[str]:
    return [norm(x) for x in text.split("\0") if x]


def ignored_files(wt: Path) -> set[str]:
    return set(_zlines(git(wt, "ls-files", "-z", "--others", "--ignored", "--exclude-standard")))


def changed_files(wt: Path, ignored_before: set[str] | None = None) -> list[str]:
    """Every path that differs from the branch HEAD: modified / deleted / staged tracked files,
    untracked files, and (when a snapshot is given) ignored files created since the snapshot."""
    paths = set(_zlines(git(wt, "diff", "--name-only", "--no-renames", "--no-ext-diff", "-z", "HEAD")))
    paths |= set(_zlines(git(wt, "ls-files", "-z", "--others", "--exclude-standard")))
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


def _restore(wt: Path, path: str) -> None:
    if exists_at(wt, "HEAD", path):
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
    if restore and bad:
        for p in bad:
            _restore(wt, p)
        left = [p for p in changed_files(wt, ignored_before) if not is_allowed(p, spec, always_locked)]
        if left:
            raise GitError(f"fence could not restore {', '.join(left)}")
    return Fence(changed=changed, violations=bad)


def diff_lines(wt: Path) -> int:
    """Added + removed lines vs HEAD, untracked files counted whole."""
    n = 0
    for line in git(wt, "diff", "--numstat", "--no-renames", "--no-ext-diff", "HEAD").splitlines():
        a, d, *_ = line.split("\t")
        n += (int(a) if a.isdigit() else 0) + (int(d) if d.isdigit() else 0)
    for p in _zlines(git(wt, "ls-files", "-z", "--others", "--exclude-standard")):
        try:
            n += len((wt / p).read_text(encoding="utf-8", errors="replace").splitlines())
        except OSError:
            pass
    return n


def commit_allowed(wt: Path, spec: Spec, always_locked: list[str], message: str, *, repo: Path, branch: str,
                   expected_gitlink: str | None = None) -> str:
    """Verify the worktree is still the job's own, then stage only allow-listed changes and
    commit them on the job branch (hooks off, --no-verify). Returns the new sha, or "" when
    nothing allowed changed."""
    verify_worktree(repo, wt, branch, expected_gitlink)
    files = [p for p in changed_files(wt) if is_allowed(p, spec, always_locked)]
    if not files:
        return ""
    git(wt, "add", "-A", "--", *files)
    staged = _zlines(git(wt, "diff", "--cached", "--name-only", "--no-renames", "-z"))
    if not staged:
        return ""
    stray = [p for p in staged if not is_allowed(p, spec, always_locked)]
    if stray:
        git(wt, "reset", "-q", "--", *stray, check=False)
        raise GitError(f"refusing to commit files that are not allow-listed: {', '.join(stray)}")
    git(wt, *BOT, "commit", "-q", "--no-verify", "-m", message)
    verify_worktree(repo, wt, branch, expected_gitlink)
    return git(wt, "rev-parse", "HEAD").strip()


def diffstat(repo: Path, base: str, branch: str) -> str:
    return git(repo, "diff", "--no-ext-diff", "--no-textconv", "--stat", f"{base}..{branch}", check=False).strip()


def diff_text(repo: Path, base: str, branch: str) -> str:
    return git(repo, "diff", "--no-ext-diff", "--no-textconv", f"{base}..{branch}", check=False)
