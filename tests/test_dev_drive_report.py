"""Dev drive cleanup report (scripts/dev_drive_report.py) + its gateway side (dev_drive_api.py).

Builds a throwaway git repo with worktrees in a temp dir: one merged and clean, one unmerged, one
merged but dirty. Nothing touches the real repo, G: or the real command-center store (the reminder
tests use a temp cc.db via IsolatedCC). The report must never delete anything.
Run with: python -m pytest tests/test_dev_drive_report.py -q
"""
import os
import sys
import tempfile

# Isolation before any gateway import: point the store at a temp dir when this module is the first
# to import it (server / command_center_api).
if "command_center_api" not in sys.modules:
    os.environ["CC_DATA_DIR"] = tempfile.mkdtemp(prefix="agentic-os-cc-import-")

import json  # noqa: E402
import shutil  # noqa: E402
import subprocess  # noqa: E402
import time  # noqa: E402
import unittest  # noqa: E402
from datetime import datetime  # noqa: E402
from pathlib import Path  # noqa: E402
from unittest import mock  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import command_center_api as cc  # noqa: E402
import dev_drive_api as api  # noqa: E402
import dev_drive_report as ddr  # noqa: E402
from test_os_inbox import IsolatedCC  # noqa: E402

os.environ.pop("CC_DATA_DIR", None)

LATER = time.time() + 10 * 86400  # "now" for the scan: nothing in the temp repo counts as recent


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
        (d / ".gitignore").write_text("node_modules/\n__pycache__/\ndist/\ntarget/\nscratch/\ndata/\n", encoding="utf-8")
        write(d / "docs" / "target" / "notes.md", 40)  # a folder called target that is not a cargo dir (tracked)
        git(d, "add", "-A")
        git(d, "add", "-f", "docs/target/notes.md")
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
                   {"merged": True, "dirty": False, "main_checkout": True}, {"merged": True, "dirty": False, "exists": False},
                   {"merged": True, "dirty": False, "ignored_local": ["data/"]},
                   {"merged": True, "dirty": False, "recently_active": True}):
            w = ddr.Worktree(path="x", **kw)
            ddr.classify(w)
            self.assertEqual(w.verdict, "keep", kw)

    def test_parse_status_and_regenerable(self):
        changed, ignored = ddr.parse_status(" M a.py\n?? b.txt\n!! node_modules/\n!! data/\n!! .env\n")
        self.assertEqual(changed, [" M a.py", "?? b.txt"])
        self.assertEqual(ignored, ["node_modules/", "data/", ".env"])
        root = Path(tempfile.mkdtemp(prefix="ddr-r-"))
        try:
            write(root / "src-tauri" / "Cargo.toml")
            self.assertTrue(ddr.is_regenerable("command center/node_modules", root))
            self.assertTrue(ddr.is_regenerable("app/__pycache__/", root))
            self.assertTrue(ddr.is_regenerable("src-tauri/target/", root))
            self.assertFalse(ddr.is_regenerable("docs/target/", root))  # no Cargo.toml beside it
            self.assertFalse(ddr.is_regenerable("data/", root))
            self.assertFalse(ddr.is_regenerable(".env", root))
            self.assertFalse(ddr.is_regenerable("backups/command-center/", root))
            self.assertFalse(ddr.is_regenerable("data/command-center/gateway.token", root))
            for regen in ("command center/src-tauri/gen/schemas/", "command center/tsconfig.tsbuildinfo",
                          "mcp/x/.venv/", "src-tauri/gen/android/.gradle/"):
                self.assertTrue(ddr.is_regenerable(regen, root), regen)
        finally:
            shutil.rmtree(root, ignore_errors=True)

    def test_redact(self):
        s = ddr.redact("Authorization: Bearer abcdef1234567890XYZ token=supersecretvalue sk-abcdefghijklmnop1234 " + "a" * 64)
        for bad in ("abcdef1234567890XYZ", "supersecretvalue", "sk-abcdefghijklmnop1234", "a" * 64):
            self.assertNotIn(bad, s)
        self.assertIn("[REDACTED]", s)
        self.assertEqual(ddr.redact("G:/agentic os/.claude/worktrees/fix-1"), "G:/agentic os/.claude/worktrees/fix-1")

    def test_git_runs_without_optional_locks(self):
        seen = []

        def fake_run(cmd, **kw):
            seen.append(cmd)
            return subprocess.CompletedProcess(cmd, 0, "", "")

        with mock.patch.object(ddr.subprocess, "run", side_effect=fake_run):
            ddr.run_git(["status", "--porcelain"], Path("."))
        self.assertEqual(seen[0][:2], ["git", "--no-optional-locks"])


class RepoTests(unittest.TestCase):
    def test_report_on_temp_repo_and_nothing_deleted(self):
        with TempRepo() as t:
            before = snapshot(t.tmp)
            trees = ddr.inspect(t.repo, now=LATER)
            after = snapshot(t.tmp)
            self.assertEqual(before, after, "the report must never create or delete files")
            by = {Path(w.path).name: w for w in trees}
            self.assertEqual(by["repo"].verdict, "keep")
            self.assertEqual(by["repo"].reason, "main checkout")
            self.assertEqual(by["wt-done"].verdict, "safe", by["wt-done"].reason)
            self.assertEqual(by["wt-done"].ignored_local, [])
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

    def test_ignored_local_files_keep_the_worktree(self):
        """`git worktree remove` would delete a gitignored data/x.db: such a tree is never 'safe'."""
        with TempRepo() as t:
            write(t.tmp / "wt-done" / "data" / "x.db", 50)
            by = {Path(w.path).name: w for w in ddr.inspect(t.repo, sizes=False, now=LATER)}
            w = by["wt-done"]
            self.assertFalse(w.dirty)
            self.assertTrue(w.merged)
            self.assertEqual(w.verdict, "keep")
            self.assertEqual(w.ignored_local, ["data/"])
            self.assertEqual(w.reason, "ignored local files: data/")

    def test_recently_used_worktree_is_kept(self):
        with TempRepo() as t:
            f = t.tmp / "wt-done" / "README.md"
            os.utime(f, (LATER - 3600, LATER - 3600))  # touched an hour before "now"
            by = {Path(w.path).name: w for w in ddr.inspect(t.repo, sizes=False, now=LATER)}
            self.assertEqual(by["wt-done"].verdict, "keep")
            self.assertTrue(by["wt-done"].recently_active)
            self.assertEqual(by["wt-done"].reason, f"used in the last {ddr.ACTIVE_DAYS} days")
            # A fresh build folder alone doesn't count as use.
            os.utime(f, (time.time() - 86400, time.time() - 86400))
            os.utime(t.tmp / "wt-done" / "dist" / "a.js", (LATER - 60, LATER - 60))
            by = {Path(w.path).name: w for w in ddr.inspect(t.repo, sizes=False, now=LATER)}
            self.assertEqual(by["wt-done"].verdict, "safe")
            # With the real clock the just-made worktree is recent.
            by = {Path(w.path).name: w for w in ddr.inspect(t.repo, sizes=False)}
            self.assertEqual(by["wt-done"].verdict, "keep")

    def test_index_untouched(self):
        """No index refresh / index.lock: the index of each worktree keeps its mtime and bytes."""
        with TempRepo() as t:
            os.utime(t.tmp / "wt-done" / "README.md", (time.time() - 100, time.time() - 100))  # stat-dirty
            gd = Path(git(t.tmp / "wt-done", "rev-parse", "--absolute-git-dir").strip())
            idx = gd / "index"
            before = (idx.stat().st_mtime_ns, idx.read_bytes())
            ddr.inspect(t.repo, sizes=False, now=LATER)
            self.assertEqual((idx.stat().st_mtime_ns, idx.read_bytes()), before)
            self.assertFalse((gd / "index.lock").exists())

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


class GatewayTests(unittest.TestCase):
    def setUp(self):
        self.iso = IsolatedCC().__enter__()
        self.addCleanup(self.iso.__exit__, None, None, None)
        self.tmp = self.iso.tmp
        self._saved = (api.DIR, api.DOCS_REPORTS)
        api.configure(self.tmp / "state", self.tmp / "docs-reports")

    def tearDown(self):
        api.DIR, api.DOCS_REPORTS = self._saved

    def row(self):
        rows = self.iso.sql("SELECT * FROM items WHERE id=?", (api.REMINDER_ID,))
        return rows[0] if rows else None

    def set_data(self, data, deleted=None):
        with cc._db_lock, cc.db() as c:
            c.execute("UPDATE items SET data=? WHERE id=?", (json.dumps(data), api.REMINDER_ID))
            if deleted is not None:
                c.execute("UPDATE items SET deleted=? WHERE id=?", (deleted, api.REMINDER_ID))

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
        upserts = []
        real = cc._upsert_vault_text
        with mock.patch.object(cc, "_upsert_vault_text", side_effect=lambda *a: (upserts.append(a), real(*a))):
            self.assertEqual(api.ensure_reminder("G: is 175 GB used, cleanup report ready", now), "created")
        self.assertEqual([a[:2] for a in upserts], [(api.REMINDER_ID, "reminders")])
        row = self.row()
        self.assertEqual(row["collection"], "reminders")
        data = json.loads(row["data"])
        self.assertEqual(data["repeat"], "monthly")
        self.assertEqual(data["kind"], "reminder")
        self.assertEqual(datetime.fromtimestamp(data["dueAt"] / 1000), datetime(2026, 12, 1, 10, 0))
        self.assertIn(api.REPORT_LINK, data["notes"])
        self.assertTrue(api.REPORT_LINK.startswith("http://127.0.0.1:"))
        self.assertIn("Nothing is removed automatically", data["notes"])
        # The app's own list sees it like any other reminder.
        self.assertIn(api.REMINDER_ID, [i["id"] for i in cc.list_items("reminders")["items"]])
        # The app rolled it forward and Nic dismissed it; a refresh changes only the words.
        data.update(dueAt=123, dismissed=True)
        self.set_data(data)
        self.assertEqual(api.ensure_reminder("G: is 180 GB used, cleanup report ready", now), "updated")
        data = json.loads(self.row()["data"])
        self.assertEqual((data["dueAt"], data["dismissed"], data["title"]), (123, True, "G: is 180 GB used, cleanup report ready"))
        self.set_data(data, deleted=1)
        self.assertEqual(api.ensure_reminder("G: is 1 GB used, cleanup report ready", now), "off")
        self.assertEqual(json.loads(self.row()["data"])["title"], "G: is 180 GB used, cleanup report ready")
        self.assertIsNone(api.reminder_due_ms())

    def test_next_first_of_month(self):
        self.assertEqual(api.next_first_of_month(datetime(2026, 12, 5, 9)), datetime(2027, 1, 1, 10))
        self.assertEqual(api.next_first_of_month(datetime(2026, 12, 1, 9)), datetime(2026, 12, 1, 10))

    def test_tick_once_a_month(self):
        calls = []

        def gen():
            calls.append(1)
            return self.fake_report(at=time.time())

        self.assertEqual(api.tick(generate=gen), "created")
        self.assertIsNone(api.tick(generate=gen))  # same month, reminder weeks away: nothing to do
        self.assertEqual(len(calls), 1)
        last_month = time.time() - 40 * 86400
        self.assertTrue(api.due_for_refresh({"report": {"generatedAt": last_month}}))

    def test_refresh_lands_before_the_reminder_rings(self):
        """The report is redone in the hours before dueAt, even in the same month, so the reminder
        never shows last month's figure."""
        due = datetime(2026, 12, 1, 10, 0).timestamp()
        made = datetime(2026, 11, 2, 12, 0).timestamp()
        rep = {"report": {"generatedAt": made}}
        due_ms = int(due * 1000)
        self.assertFalse(api.due_for_refresh(rep, now=datetime(2026, 11, 30, 12).timestamp(), due_ms=due_ms))
        self.assertTrue(api.due_for_refresh(rep, now=due - api.REFRESH_LEAD_S + 60, due_ms=due_ms))
        self.assertTrue(api.due_for_refresh(rep, now=due + 3600, due_ms=due_ms))  # gateway was off: right after
        fresh = {"report": {"generatedAt": due - 600}}
        self.assertFalse(api.due_for_refresh(fresh, now=due - 60, due_ms=due_ms))
        # tick reads the live reminder's dueAt
        api.ensure_reminder("G: is 1 GB used, cleanup report ready", datetime.fromtimestamp(made))
        api.save_report(self.fake_report(at=made), "# x")
        gen_calls = []
        self.assertIsNone(api.tick(generate=lambda: gen_calls.append(1) or self.fake_report(at=made), now=made + 3600))
        self.assertEqual(api.tick(generate=lambda: gen_calls.append(1) or self.fake_report(at=due - 60), now=due - 600), "updated")
        self.assertEqual(len(gen_calls), 1)

    def test_generate_in_subprocess(self):
        with TempRepo() as t:
            rep = api.generate_in_subprocess(timeout=120, repo=t.repo)
        self.assertTrue(rep["readOnly"])
        self.assertEqual(len(rep["worktrees"]), 4)


class AuthTests(unittest.TestCase):
    """The real gateway app: /api/dev-drive/report sits behind ZeroTrustMiddleware."""

    TOKEN = "t0k3n-for-dev-drive-tests"

    def setUp(self):
        self.iso = IsolatedCC().__enter__()
        self.addCleanup(self.iso.__exit__, None, None, None)
        import server  # noqa: F401  (heavy import: only this class needs it)

        self.server = server
        tok = self.iso.tmp / "gateway.token"
        tok.write_text(self.TOKEN, encoding="utf-8")
        p = mock.patch.object(server.ZeroTrustMiddleware, "TOKEN_FILE", tok)
        p.start()
        self.addCleanup(p.stop)
        saved = (api.DIR, api.DOCS_REPORTS)
        api.configure(self.iso.tmp / "state", self.iso.tmp / "docs-reports")
        self.addCleanup(lambda: api.configure(*saved))
        self.phone = TestClient(server.app, client=("100.64.0.5", 51000))

    def test_mesh_client_needs_the_token(self):
        self.assertEqual(self.phone.get("/api/dev-drive/report").status_code, 401)
        self.assertEqual(self.phone.get("/api/dev-drive/report", headers={"authorization": "Bearer wrong"}).status_code, 401)
        r = self.phone.get("/api/dev-drive/report", headers={"authorization": f"Bearer {self.TOKEN}"})
        self.assertIn(r.status_code, (200, 404))


if __name__ == "__main__":
    unittest.main()
