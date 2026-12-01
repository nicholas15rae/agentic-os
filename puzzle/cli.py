"""python -m puzzle <command>   (see docs/puzzle-factory.md)

    init                      copy coder/factory example configs into data/puzzle/ (never overwrites)
    validate SPEC...          check spec(s); too-big ones get a split suggestion
    add SPEC [--base REF]     queue a job (the spec is snapshotted; base resolved to a sha now)
    list [--state S]          jobs, oldest first
    show JOB                  one job, its log tail
    cancel JOB                stop a job (a running one stops before its next attempt)
    run [--loop] [--serve]    run the next job (or keep running); --serve starts a CPU-only
                              llama-server for the coder first and always stops it after
    guard                     would an attempt run right now? (Tony / GPU / pause checks)
    pause | resume            set / clear the PAUSE flag
    serve [--port N]          run the CPU-only coder model until Ctrl-C
    report [--date D] [--all] write data/puzzle/reports/<date>.md and print it
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

from puzzle import config, gitops, guard, joblog, report
from puzzle.jobqueue import JobQueue, QueueError
from puzzle.spec import SpecError, load, validate


def _q(ddir: Path) -> JobQueue:
    return JobQueue(ddir / "queue.db")


def _ts(t) -> str:
    return datetime.fromtimestamp(t).strftime("%Y-%m-%d %H:%M") if t else "-"


def cmd_validate(a, ddir: Path) -> int:
    fac = config.load_factory(ddir)
    rc = 0
    for p in a.specs:
        try:
            v = validate(load(p), always_locked=fac.locked_always)
        except SpecError as e:
            print(f"{p}: INVALID: {e}")
            rc = 1
            continue
        print(f"{p}: {'ok' if v.ok else 'INVALID'}")
        for e in v.errors:
            print(f"  error: {e}")
        for w in v.warnings:
            print(f"  warning: {w}")
        if v.split:
            print(v.split)
        rc |= 0 if v.ok else 1
    return rc


def cmd_add(a, ddir: Path) -> int:
    fac = config.load_factory(ddir)
    try:
        s = load(a.spec)
    except SpecError as e:
        print(f"INVALID: {e}")
        return 1
    v = validate(s, always_locked=fac.locked_always)
    if not v.ok:
        print("INVALID spec, not queued:\n  " + "\n  ".join(v.errors))
        if v.split:
            print(v.split)
        return 1
    sha = gitops.resolve(fac.repo_path(), a.base)
    j = _q(ddir).add(s, base_ref=a.base, base_sha=sha, spec_path=str(Path(a.spec).resolve()))
    joblog.append(ddir, j.id, "added", spec=s.id, base=a.base, base_sha=sha)
    print(f"queued {j.id} on {j.branch} (base {a.base} = {sha[:10]})")
    return 0


def cmd_list(a, ddir: Path) -> int:
    jobs = _q(ddir).list(a.state)
    if not jobs:
        print("no jobs")
    for j in jobs:
        print(f"{j.id:48} {j.state:12} {j.attempts}/{j.max_attempts}  {_ts(j.created_at)}  {j.note.splitlines()[0] if j.note else ''}")
    return 0


def cmd_show(a, ddir: Path) -> int:
    j = _q(ddir).get(a.job)
    print(json.dumps(j.to_dict(), indent=2, default=str))
    for r in joblog.read(ddir, j.id)[-10:]:
        print(json.dumps(r)[:400])
    return 0


def cmd_cancel(a, ddir: Path) -> int:
    j = _q(ddir).cancel(a.job)
    print(f"{j.id}: {j.state}")
    return 0


def cmd_guard(a, ddir: Path) -> int:
    g = guard.check(config.load_coder(ddir), config.load_factory(ddir), ddir)
    print(("go: " if g.ok else "wait: ") + g.reason)
    return 0 if g.ok else 3


def cmd_pause(a, ddir: Path) -> int:
    ddir.mkdir(parents=True, exist_ok=True)
    (ddir / "PAUSE").write_text(time.strftime("%Y-%m-%d %H:%M:%S"), encoding="utf-8")
    print("paused")
    return 0


def cmd_resume(a, ddir: Path) -> int:
    (ddir / "PAUSE").unlink(missing_ok=True)
    print("resumed")
    return 0


def _server(cfg: config.CoderConfig, ddir: Path, port: int | None = None):
    from puzzle.llm_server import LlamaServer
    if not cfg.gguf:
        raise SystemExit("coder.json has no 'gguf': set the small model file to serve")
    u = urlparse(cfg.endpoint)
    return LlamaServer(cfg.gguf, port or u.port or 1250, exe=cfg.llama_server_exe or None,
                       host=u.hostname or "127.0.0.1", ctx=cfg.context, threads=cfg.threads,
                       alias=cfg.model, log_dir=ddir / "logs", pid_file=ddir / "llama-server.pid")


def cmd_serve(a, ddir: Path) -> int:
    cfg = config.load_coder(ddir)
    with _server(cfg, ddir, a.port) as srv:
        print(f"CPU-only coder model on {srv.base_url} (Ctrl-C stops it)")
        try:
            while srv.proc and srv.proc.poll() is None:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
    print("stopped")
    return 0


def cmd_run(a, ddir: Path) -> int:
    from puzzle.runner import Runner, RunnerBusy
    cfg, fac = config.load_coder(ddir), config.load_factory(ddir)
    r = Runner(ddir, cfg, fac)

    def show(res):
        print(json.dumps(res))

    def go():
        if a.loop:
            r.loop(max_passes=a.max_passes, on_result=show)
        else:
            show(r.run_next())

    try:
        if a.serve:
            if not _q(ddir).next_runnable():
                print(json.dumps({"state": "idle", "reason": "queue empty"}))
                return 0
            g = r.guard()
            if not g.ok and not a.loop:  # don't load a model just to wait
                print(json.dumps({"state": "waiting", "reason": g.reason}))
                return 0
            with _server(cfg, ddir):
                go()
        else:
            go()
    except RunnerBusy as e:
        print(str(e))
        return 2
    except KeyboardInterrupt:
        print("interrupted")
        return 130
    return 0


def cmd_report(a, ddir: Path) -> int:
    fac = config.load_factory(ddir)
    p = report.write(_q(ddir), fac.repo_path(), ddir, a.date, a.all)
    print(p.read_text(encoding="utf-8"))
    print(f"(written to {p})")
    return 0


def cmd_init(a, ddir: Path) -> int:
    made = config.init_configs(ddir)
    print("\n".join(f"wrote {m}" for m in made) or "configs already exist")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="python -m puzzle", description="the puzzle factory")
    ap.add_argument("--data-dir", help="default data/puzzle (or $PUZZLE_DATA_DIR)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init")
    p = sub.add_parser("validate"); p.add_argument("specs", nargs="+")
    p = sub.add_parser("add"); p.add_argument("spec"); p.add_argument("--base", default="HEAD")
    p = sub.add_parser("list"); p.add_argument("--state")
    p = sub.add_parser("show"); p.add_argument("job")
    p = sub.add_parser("cancel"); p.add_argument("job")
    p = sub.add_parser("run"); p.add_argument("--loop", action="store_true")
    p.add_argument("--serve", action="store_true"); p.add_argument("--max-passes", type=int)
    sub.add_parser("guard"); sub.add_parser("pause"); sub.add_parser("resume")
    p = sub.add_parser("serve"); p.add_argument("--port", type=int)
    p = sub.add_parser("report"); p.add_argument("--date"); p.add_argument("--all", action="store_true")
    a = ap.parse_args(argv)
    ddir = config.data_dir(a.data_dir)
    fn = globals()[f"cmd_{a.cmd}"]
    try:
        return fn(a, ddir)
    except (config.ConfigError, QueueError, gitops.GitError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
