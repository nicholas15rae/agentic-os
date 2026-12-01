"""Puzzle factory specs + job queue + configs."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from puzzle_testkit import ROOT, spec  # noqa: E402

from puzzle import config  # noqa: E402
from puzzle.jobqueue import JobQueue, QueueError  # noqa: E402
from puzzle.spec import SpecError, from_dict, is_allowed, load, matches, suggest_split, validate  # noqa: E402

EXAMPLE = ROOT / "puzzle" / "specs" / "examples" / "slugify.json"


class SpecTests(unittest.TestCase):
    def test_example_spec_is_valid(self):
        v = validate(load(EXAMPLE), always_locked=config.ALWAYS_LOCKED)
        self.assertTrue(v.ok, v.errors)
        self.assertEqual(v.warnings, [])

    def test_toml_spec(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "s.toml"
            p.write_text('id = "t-one"\ntitle = "t"\ngoal = "g"\nallow = ["a/b.py"]\n'
                         'tests = [["{python}", "-c", "pass"]]\n[size]\nmax_lines = 5\n', encoding="utf-8")
            s = load(p)
            self.assertEqual(s.tests, [["{python}", "-c", "pass"]])
            self.assertTrue(validate(s).ok)
            (Path(d) / "s.yaml").write_text("id: x")
            with self.assertRaises(SpecError):
                load(Path(d) / "s.yaml")

    def test_bom_is_accepted(self):
        # Found live: PowerShell 5's Set-Content -Encoding utf8 writes a BOM, and json refused it.
        with tempfile.TemporaryDirectory() as d:
            body = EXAMPLE.read_text(encoding="utf-8")
            for name in ("s.json", "s.toml"):
                p = Path(d) / name
                text = body if name.endswith(".json") else 'id = "t-one"\ntitle = "t"\ngoal = "g"\nallow = ["a/b.py"]\ntests = [["{python}", "-c", "pass"]]\n'
                p.write_bytes(b"\xef\xbb\xbf" + text.encode("utf-8"))
                self.assertTrue(load(p).id)
            cfg = Path(d) / "coder.json"
            cfg.write_bytes(b"\xef\xbb\xbf" + b'{"model": "m-bom"}')
            self.assertEqual(config.load_coder(Path(d)).model, "m-bom")

    def test_missing_fields(self):
        with self.assertRaises(SpecError):
            from_dict({"id": "x"})

    def test_too_big_is_rejected_with_a_split(self):
        s = spec(allow=[f"pkg/m{i}.py" for i in range(6)], size={"max_lines": 900})
        v = validate(s)
        self.assertFalse(v.ok)
        self.assertTrue(any("too big" in e for e in v.errors))
        self.assertIn("Split suggestion", v.split)
        self.assertIn("calc-add-1", v.split)

    def test_no_tests_means_invalid(self):
        v = validate(spec(tests=[]))
        self.assertFalse(v.ok)
        self.assertTrue(any("no 'looks fine' path" in e for e in v.errors))

    def test_shell_strings_and_patterns_refused(self):
        v = validate(spec(tests=["python x.py"], allow=["mod/*.py"]))
        self.assertFalse(v.ok)
        self.assertTrue(any("no shell" in e for e in v.errors))
        self.assertTrue(any("not patterns" in e for e in v.errors))

    def test_paths_must_stay_in_repo(self):
        for bad in ("../x.py", "/etc/x", "C:/x.py"):
            self.assertFalse(validate(spec(allow=[bad])).ok, bad)

    def test_allowed_and_locked_conflict(self):
        self.assertFalse(validate(spec(locked=["mod/*"])).ok)
        self.assertFalse(validate(spec(allow=["STATUS.md"]), always_locked=config.ALWAYS_LOCKED).ok)
        self.assertFalse(validate(spec(allow=["puzzle/runner.py"]), always_locked=config.ALWAYS_LOCKED).ok)

    def test_locked_may_be_patterns(self):
        # Docs: `locked` takes files / patterns. A pattern lock used to be refused as "not repo-relative".
        v = validate(spec(locked=["engine/*", "scripts/*.ps1", "command center/*", "tests/test_x?.py"]))
        self.assertTrue(v.ok, v.errors)
        self.assertTrue(matches("engine/sub/x.py", spec(locked=["engine/*"]).locked_patterns()))
        for bad in ("../x/*", "/etc/*", "C:/x/*", "a:b/*", "x/<y>*"):
            self.assertFalse(validate(spec(locked=[bad])).ok, bad)
        self.assertFalse(validate(spec(contract={"signatures": [], "files": ["checks/*.py"]})).ok)

    def test_editable_test_file_warns(self):
        v = validate(spec(allow=["mod/calc.py", "tests/test_calc.py"]))
        self.assertTrue(any("looks like a test" in w for w in v.warnings))

    def test_slug_and_attempt_limits(self):
        self.assertFalse(validate(spec(id="Bad Id")).ok)
        self.assertFalse(validate(spec(max_attempts=0)).ok)
        self.assertFalse(validate(spec(max_attempts=11)).ok)

    def test_matching(self):
        s = spec()
        self.assertTrue(matches("checks/contract_calc.py", s.locked_patterns()))
        self.assertTrue(is_allowed("mod/calc.py", s, []))
        self.assertTrue(is_allowed("./mod/calc.py", s, []))
        self.assertFalse(is_allowed("mod/other.py", s, []))
        self.assertFalse(is_allowed("mod/calc.py", s, ["mod/*"]))

    def test_single_file_split_advice(self):
        self.assertIn("narrow the goal", suggest_split(spec()))


class QueueTests(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory()
        self.addCleanup(self.d.cleanup)
        self.q = JobQueue(Path(self.d.name) / "q.db")

    def test_lifecycle(self):
        a = self.q.add(spec(), base_sha="abc")
        b = self.q.add(spec(id="other"), base_sha="abc")
        self.assertTrue(a.id.startswith("calc-add-"))
        self.assertEqual(a.branch, f"puzzle/{a.id}")
        self.assertEqual((a.state, a.attempts, a.max_attempts), ("queued", 0, 3))
        self.assertEqual(a.spec.allow, ["mod/calc.py"])
        self.assertEqual(self.q.next_runnable().id, a.id)
        self.q.update(a.id, state="running", attempts=1)
        self.assertEqual(self.q.next_runnable().id, b.id)
        self.assertEqual([j.id for j in self.q.list("running")], [a.id])
        self.assertEqual(self.q.recover_stale_running(), [a.id])
        self.assertEqual(self.q.get(a.id).state, "failed_retry")
        self.q.cancel(b.id)
        with self.assertRaises(QueueError):
            self.q.cancel(b.id)
        with self.assertRaises(QueueError):
            self.q.update(a.id, state="merged")
        with self.assertRaises(QueueError):
            self.q.update(a.id, branch="main")
        with self.assertRaises(QueueError):
            self.q.get("nope")
        self.assertNotIn("spec_json", a.to_dict())


class ConfigTests(unittest.TestCase):
    def test_examples_load_and_validate(self):
        with tempfile.TemporaryDirectory() as d:
            made = config.init_configs(Path(d))
            self.assertEqual(len(made), 2)
            self.assertEqual(config.init_configs(Path(d)), [])
            c = config.load_coder(Path(d))
            f = config.load_factory(Path(d))
            self.assertEqual((c.backend, c.device), ("builtin", "cpu"))
            self.assertNotEqual(config.url_port(c.endpoint), config.TONY_PORT)
            self.assertIn("STATUS.md", f.locked_always)

    def test_defaults_without_files(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(config.load_coder(Path(d)).backend, "builtin")

    def test_refuses_tony_port_remote_and_bad_backend(self):
        bad = [config.CoderConfig(endpoint="http://127.0.0.1:1238"),
               config.CoderConfig(endpoint="http://example.com:8000"),
               config.CoderConfig(backend="gpt"),
               config.CoderConfig(device="tpu")]
        for c in bad:
            self.assertTrue(c.validate(), c)
        self.assertEqual(config.CoderConfig(endpoint="http://example.com:8000", allow_remote=True).validate(), [])
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "coder.json").write_text('{"endpoint": "http://localhost:1238"}')
            with self.assertRaises(config.ConfigError):
                config.load_coder(Path(d))
            (Path(d) / "factory.json").write_text('{"busy_url": "http://10.0.0.5/x"}')
            with self.assertRaises(config.ConfigError):
                config.load_factory(Path(d))

    def test_default_worktree_root_is_outside_repo(self):
        root = config.default_worktree_root()
        self.assertFalse(str(root.resolve()).lower().startswith(str(ROOT.resolve()).lower() + "\\"))


if __name__ == "__main__":
    unittest.main()
