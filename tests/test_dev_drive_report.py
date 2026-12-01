"""Dev drive cleanup report (scripts/dev_drive_report.py) + its gateway side (dev_drive_api.py).

Builds a throwaway git repo with worktrees in a temp dir: one merged and clean, one unmerged, one
merged but dirty. Nothing touches the real repo, G: or the real command-center store (the reminder
tests use their own temp SQLite). The report must never delete anything.
Run with: python -m pytest tests/test_dev_drive_report.py -q
"""
import contextlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import dev_drive_api as api  # noqa: E402
import dev_drive_report as ddr  # noqa: E402


def git(cwd, *args):
    env = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}
    p = subprocess.run(["git", *args], cwd=str(cwd), capture_output=True, text=True, env=env)
    if p.returncode != 0:
        raise RuntimeError(p.stderr)
    return p.stdout


def write(p: Path, n: int = 10):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(b"x" * n)


def snapshot(root: Path) -> set:
    return {str(p.relative_to(root)) for p in root.rglob("*")}


class TempRepo:
    def __enter__(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="ddr-"))
        self.repo = self.tmp / "repo"
        self.repo.mkdir()
        git(self.repo, "init", "-q", "-b", "main")
        git(self.repo, "config", "core.autocrlf", "false")
        write(self.repo / "README.md")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", "init")
        # merged + clean
        git(self.repo, "worktree", "add", "-q", "-b", "done", str(self.tmp / "wt-done"))
        # unmerged: a commit main doesn't have
        git(self.repo, "worktree", "add", "-q", "-b", "wip", str(self.tmp / "wt-wip"))
        write(self.tmp / "wt-wip" / "new.txt")
        git(self.tmp / "wt-wip", "add", "-A")
        git(self.tmp / "wt-wip", "commit", "-q", "-m", "wip")
        # merged but dirty (an untracked file)
        git(self.repo, "worktree", "add", "-q", "-b", "dirty", str(self.tmp / "wt-dirty"))
        write(self.tmp / "wt-dirty" / "notes.txt")
        # regenerable folders in the clean one (gitignored so it stays clean)
        d = self.tmp / "wt-done"
        (d / ".gitignore").write_text("node_modules/\n__pycache__/\ndist/\ntarget/\nscratch/\n", encoding="utf-8")
        git(d, "add", "-A")
        git(d, "commit", "-q", "-m", "ignore")
        git(self.repo, "merge", "-q", "--ff-only", "done")
        write(d / "node_modules" / "pkg" / "index.js", 1000)
        write(d / "app" / "__pycache__" / "m.pyc", 200)
        write(d / "dist" / "a.js", 300)
        write(d / "src-tauri" / "Cargo.toml", 5)
        git(d, "add", "-A")
        git(d, "commit", "-q", "-m", "cargo")
        git(self.repo, "merge", "-q", "--ff-only", "done")
        write(d / "src-tauri" / "target" / "debug" / "app.exe", 5000)
        write(d / "scratch" / "out.log", 70)
        write(d / "docs" / "target" / "notes.md", 40)  # a folder called target that is not a cargo dir
        return self

    def __exit__(self, *exc):
        shutil.rmtree(self.tmp, ignore_errors=True)
        return False


class ParseTests(unittest.TestCase):
    def test_porcelain(self):
        txt = (
            "worktree G:/agentic os\nHEAD aaaa\nbranch refs/heads/main\n\n"
            "worktree G:/x\nHEAD bbbb\ndetached\nlocked reason\n\n"
            "worktree F:/y\nHEAD cccc\nbranch refs/heads/feat/y\nprunable gitdir file points to non-existent location\n"
        )
        ws = ddr.parse_worktrees(txt)
        self.assertEqual([w.path for w in ws], ["G:/agentic os", "G:/x", "F:/y"])
        self.assertTrue(ws[0].main_checkout)
        self.assertEqual(ws[0].branch, "main")
        self.assertTrue(ws[1].detached and ws[1].locked)
        self.assertEqual(ws[2].branch, "feat/y")
        self.assertTrue(ws[2].prunable)

    def test_classify_is_conservative(self):
        w = ddr.Worktree(path="x", merged=True, dirty=False)
        ddr.classify(w)
        self.assertEqual(w.verdict, "safe")
        for kw in ({"merged": True, "dirty": True}, {"merged": False, "dirty": False}, {"merged": None, "dirty": False},
                   {"merged": True, "dirty": None}, {"merged": True, "dirty": False, "locked": True},
                   {"merged": True, "dirty": False, "main_checkout": True}, {"merged": True, "dirty": False, "exists": False}):
            w = ddr.Worktree(path="x", **kw)
            ddr.classify(w)
            self.assertEqual(w.verdict, "keep", kw)

    def test_redact(self):
        s = ddr.redact("Authorization: Bearer abcdef1234567890XYZ token=supersecretvalue sk-abcdefghijklmnop1234 " + "a" * 64)
        for bad in ("abcdef1234567890XYZ", "supersecretvalue", "sk-abcdefghijklmnop1234", "a" * 64):
            self.assertNotIn(bad, s)
        self.assertIn("[REDACTED]", s)
        self.assertEqual(ddr.redact("G:/agentic os/.claude/worktrees/fix-1"), "G:/agentic os/.claude/worktrees/fix-1")


class RepoTests(unittest.TestCase):
    def test_report_on_temp_repo_and_nothing_deleted(self):
        with TempRepo() as t:
            before = snapshot(t.tmp)
            trees = ddr.inspect(t.repo)
            after = snapshot(t.tmp)
            self.assertEqual(before, after, "the report must never create or delete files")
            by = {Path(w.path).name: w for w in trees}
            self.assertEqual(by["repo"].verdict, "keep")
            self.assertEqual(by["repo"].reason, "main checkout")
            self.assertEqual(by["wt-done"].verdict, "safe")
            self.assertEqual((by["wt-wip"].verdict, by["wt-wip"].merged), ("keep", False))
            self.assertEqual((by["wt-dirty"].verdict, by["wt-dirty"].dirty), ("keep", True))
            junk = {j.category: j.bytes for j in by["wt-done"].junk}
            self.assertEqual(junk["node_modules"], 1000)
            self.assertEqual(junk["__pycache__"], 200)
            self.assertEqual(junk["dist"], 300)
            self.assertEqual(junk["Tauri / cargo target"], 5000)
            self.assertEqual(junk["scratch / temp / test output"], 70)
            self.assertNotIn("docs/target", [j.path for j in by["wt-done"].junk])
            self.assertGreaterEqual(by["wt-done"].bytes, 6570)

            rep = ddr.build_report(t.repo, trees, {"drive": "G:", "total": 299 * 1024 ** 3, "used": 175 * 1024 ** 3, "free": 124 * 1024 ** 3})
            md = ddr.to_markdown(rep)
            self.assertIn("Safe to remove after Nic's OK (1,", md)
            self.assertIn("Keep (dirty / unmerged) (3)", md)
            self.assertIn("Read-only", md)
            self.assertEqual(ddr.headline(rep), "G: is 175 GB used, cleanup report ready")
            safe_section = md.split("## Keep")[0]
            self.assertIn("wt-done", safe_section)
            self.assertNotIn("wt-wip", safe_section)
            self.assertNotIn("wt-dirty", safe_section)

    @unittest.skipUnless(os.name == "nt", "junctions are Windows-only")
    def test_junction_not_counted(self):
        with TempRepo() as t:
            target = t.tmp / "big"
            write(target / "blob.bin", 9000)
            link = t.tmp / "wt-wip" / "node_modules"
            subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(target)], capture_output=True, check=True)
            try:
                s = ddr.scan_tree(t.tmp / "wt-wip")
                self.assertLess(s.total, 9000)
                self.assertIn("node_modules", s.linked)
                self.assertEqual(ddr.dir_size(t.tmp / "wt-wip") < 9000, True)
            finally:
                os.rmdir(link)  # removes the junction only, never its target
            self.assertTrue((target / "blob.bin").exists())


class FakeCC:
    """Just enough of command_center_api: _db_lock + db() over a temp SQLite items table."""

    def __init__(self, path: Path):
        self.path = path
        self._db_lock = threading.Lock()
        with contextlib.closing(sqlite3.connect(path)) as c:
            c.execute("CREATE TABLE items(id TEXT PRIMARY KEY, collection TEXT, data TEXT, created REAL, updated REAL, deleted INTEGER)")
            c.commit()

    @contextlib.contextmanager
    def db(self):
        c = sqlite3.connect(self.path)
        c.row_factory = sqlite3.Row
        try:
            yield c
            c.commit()
        finally:
            c.close()

    def row(self):
        with self.db() as c:
            r = c.execute("SELECT * FROM items WHERE id=?", (api.REMINDER_ID,)).fetchone()
        return dict(r) if r else None


class GatewayTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="ddr-api-"))
        self._saved = (api.DIR, api.DOCS_REPORTS)
        api.configure(self.tmp / "state", self.tmp / "docs-reports")
        self.cc = FakeCC(self.tmp / "cc.db")

    def tearDown(self):
        api.DIR, api.DOCS_REPORTS = self._saved
        shutil.rmtree(self.tmp, ignore_errors=True)

    def fake_report(self, used_gb=175, at=None):
        return ddr.build_report(Path("G:/repo"), [], {"drive": "G:", "total": 299 * 1024 ** 3, "used": used_gb * 1024 ** 3, "free": 1}, now=at)

    def client(self):
        app = FastAPI()
        app.include_router(api.router)
        return TestClient(app)

    def test_endpoint_404_then_report(self):
        c = self.client()
        self.assertEqual(c.get("/api/dev-drive/report").status_code, 404)
        rep = self.fake_report()
        api.save_report(rep, ddr.to_markdown(rep))
        r = c.get("/api/dev-drive/report")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertTrue(body["readOnly"])
        self.assertEqual(body["headline"], "G: is 175 GB used, cleanup report ready")
        md = c.get("/api/dev-drive/report?format=md")
        self.assertIn("# Dev drive cleanup report", md.text)
        self.assertEqual(c.get("/api/dev-drive/report?format=exe").status_code, 422)

    def test_endpoint_falls_back_to_docs_copy(self):
        (self.tmp / "docs-reports").mkdir()
        (self.tmp / "docs-reports" / "dev-drive-report-2026-11-30.md").write_text("# Dev drive cleanup report\nold", encoding="utf-8")
        r = self.client().get("/api/dev-drive/report").json()
        self.assertEqual(r["source"], "docs/reports/dev-drive-report-2026-11-30.md")

    def test_reminder_created_updated_and_respects_delete(self):
        now = datetime(2026, 11, 30, 15, 0)
        self.assertEqual(api.ensure_reminder("G: is 175 GB used, cleanup report ready", now, cc=self.cc), "created")
        row = self.cc.row()
        data = json.loads(row["data"])
        self.assertEqual(data["repeat"], "monthly")
        self.assertEqual(data["kind"], "reminder")
        self.assertEqual(datetime.fromtimestamp(data["dueAt"] / 1000), datetime(2026, 12, 1, 10, 0))
        self.assertIn(api.REPORT_LINK, data["notes"])
        self.assertIn("Nothing is removed automatically", data["notes"])
        # The app rolled it forward; a refresh keeps its dueAt and changes only the words.
        data["dueAt"] = 123
        with self.cc.db() as c:
            c.execute("UPDATE items SET data=? WHERE id=?", (json.dumps(data), api.REMINDER_ID))
        self.assertEqual(api.ensure_reminder("G: is 180 GB used, cleanup report ready", now, cc=self.cc), "updated")
        data = json.loads(self.cc.row()["data"])
        self.assertEqual((data["dueAt"], data["title"]), (123, "G: is 180 GB used, cleanup report ready"))
        with self.cc.db() as c:
            c.execute("UPDATE items SET deleted=1 WHERE id=?", (api.REMINDER_ID,))
        self.assertEqual(api.ensure_reminder("G: is 1 GB used, cleanup report ready", now, cc=self.cc), "off")
        self.assertEqual(json.loads(self.cc.row()["data"])["title"], "G: is 180 GB used, cleanup report ready")

    def test_next_first_of_month(self):
        self.assertEqual(api.next_first_of_month(datetime(2026, 12, 5, 9)), datetime(2027, 1, 1, 10))
        self.assertEqual(api.next_first_of_month(datetime(2026, 12, 1, 9)), datetime(2026, 12, 1, 10))

    def test_tick_once_a_month(self):
        calls = []

        def gen():
            calls.append(1)
            return self.fake_report(at=time.time())

        self.assertEqual(api.tick(generate=gen, cc=self.cc), "created")
        self.assertIsNone(api.tick(generate=gen, cc=self.cc))  # same month: nothing to do
        self.assertEqual(len(calls), 1)
        last_month = time.time() - 40 * 86400
        self.assertTrue(api.due_for_refresh({"report": {"generatedAt": last_month}}))


if __name__ == "__main__":
    unittest.main()
