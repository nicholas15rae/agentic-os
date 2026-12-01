"""python -m puzzle ... against a temp repo and a temp data folder (no model, no gateway)."""
import contextlib
import io
import json
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from puzzle_testkit import ROOT, TempRepo  # noqa: E402

from puzzle.cli import main  # noqa: E402

SPEC = {"id": "calc-add", "title": "add()", "goal": "make add work", "allow": ["mod/calc.py"],
        "contract": {"files": ["checks/contract_calc.py"]},
        "tests": [["{python}", "checks/check_calc.py"]],
        "contract_tests": [["{python}", "checks/contract_calc.py"]], "size": {"max_lines": 10}}


class CliTests(unittest.TestCase):
    def setUp(self):
        self.t = TempRepo()
        self.addCleanup(self.t.cleanup)
        self.t.data.mkdir(parents=True)
        (self.t.data / "factory.json").write_text(json.dumps(
            {"repo": str(self.t.repo), "worktree_root": str(self.t.wts), "busy_url": "http://127.0.0.1:9/x",
             "baton_note": str(self.t.tmp / "none.json")}))
        self.spec = self.t.tmp / "calc.json"
        self.spec.write_text(json.dumps(SPEC))

    def cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            rc = main(["--data-dir", str(self.t.data), *args])
        return rc, out.getvalue()

    def test_flow(self):
        rc, out = self.cli("validate", str(ROOT / "puzzle" / "specs" / "examples" / "slugify.json"))
        self.assertEqual(rc, 0, out)
        rc, out = self.cli("add", str(self.spec), "--base", "main")
        self.assertEqual(rc, 0, out)
        self.assertIn("queued calc-add-", out)
        job = out.split()[1]
        rc, out = self.cli("list")
        self.assertIn(job, out)
        self.assertIn("queued", out)
        rc, out = self.cli("show", job)
        self.assertIn('"state": "queued"', out)
        self.assertIn('"event": "added"', out)
        self.assertEqual(self.cli("pause")[0], 0)
        rc, out = self.cli("guard")
        self.assertEqual(rc, 3)
        self.assertIn("paused", out)
        self.cli("resume")
        self.assertEqual(self.cli("guard")[0], 0)
        rc, out = self.cli("cancel", job)
        self.assertIn("cancelled", out)
        rc, out = self.cli("run")
        self.assertIn('"idle"', out)
        rc, out = self.cli("report", "--all")
        self.assertIn(job, out)
        self.assertTrue(any((self.t.data / "reports").glob("*.md")))
        self.assertEqual(self.cli("cancel", "nope")[0], 1)

    def test_invalid_spec_not_queued(self):
        bad = self.t.tmp / "bad.json"
        bad.write_text(json.dumps({**SPEC, "allow": [f"m{i}.py" for i in range(9)]}))
        rc, out = self.cli("add", str(bad))
        self.assertEqual(rc, 1)
        self.assertIn("Split suggestion", out)
        self.assertIn("no jobs", self.cli("list")[1])

    def test_init_and_bad_config(self):
        rc, out = self.cli("init")
        self.assertIn("coder.json", out)
        (self.t.data / "coder.json").write_text('{"endpoint": "http://127.0.0.1:1238"}')
        rc, out = self.cli("guard")
        self.assertEqual(rc, 1)
        self.assertIn("Tony", out)

    def test_module_entry_point(self):
        r = subprocess.run([sys.executable, "-m", "puzzle", "--help"], cwd=str(ROOT), capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("validate", r.stdout)


if __name__ == "__main__":
    unittest.main()
