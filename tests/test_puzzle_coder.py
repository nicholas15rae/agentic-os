"""Puzzle factory coders (builtin against a fake endpoint; opencode / aider wrappers), the referee,
the scheduler guard and the CPU-only llama-server launcher. No model is ever started."""
import io
import json
import os
import socket
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from puzzle_testkit import GOOD, cpu_cfg, spec  # noqa: E402

from puzzle import guard, llm_server  # noqa: E402
from puzzle.coder import (AiderCoder, BuiltinCoder, CoderContext, CoderUnavailable, OpencodeCoder,  # noqa: E402
                          build_prompt, make_coder, parse_files)
from puzzle.config import FactoryConfig  # noqa: E402
from puzzle.referee import judge, scrubbed_env  # noqa: E402


def ctx_for(tmp: Path, s=None, err=""):
    wt = tmp / "wt"
    (wt / "mod").mkdir(parents=True, exist_ok=True)
    (wt / "mod" / "calc.py").write_text("def add(a, b):\n    raise NotImplementedError\n")
    (wt / "checks").mkdir(exist_ok=True)
    (wt / "checks" / "contract_calc.py").write_text("CONTRACT BODY\n")
    return CoderContext(spec=s or spec(), worktree=wt, attempt=2 if err else 1, last_error=err,
                        always_locked=["README.md"], work_dir=tmp / "work")


class FakeResp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class BuiltinCoderTests(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory()
        self.addCleanup(self.d.cleanup)
        self.tmp = Path(self.d.name)

    def test_prompt_has_goal_contract_files_and_error(self):
        p = build_prompt(ctx_for(self.tmp, err="AssertionError: add(2, 3) gave -1"), 50_000)
        for part in ("make add work", "def add(a, b)", "CONTRACT BODY", "raise NotImplementedError",
                     "AssertionError: add(2, 3) gave -1", "checks/check_calc.py", "ATTEMPT 2"):
            self.assertIn(part, p)

    def test_prompt_respects_budget(self):
        p = build_prompt(ctx_for(self.tmp, err="E" * 20_000), 3000)
        self.assertLessEqual(len(p), 3100)

    def test_parse_files(self):
        reply = ("Sure!\n=== FILE: mod/calc.py ===\n```python\ndef add(a, b):\n    return a + b\n```\n"
                 "=== END FILE ===\n=== FILE: other.py ===\nx = 1\n=== END FILE ===\n")
        files = parse_files(reply)
        self.assertEqual(files["mod/calc.py"], GOOD)
        self.assertEqual(files["other.py"], "x = 1\n")
        self.assertEqual(parse_files("no blocks"), {})

    def test_writes_only_allowed_files(self):
        reply = ("=== FILE: mod/calc.py ===\n" + GOOD + "=== END FILE ===\n"
                 "=== FILE: README.md ===\nhacked\n=== END FILE ===\n"
                 "=== FILE: ../escape.py ===\nx\n=== END FILE ===\n"
                 "=== FILE: checks/contract_calc.py ===\nx\n=== END FILE ===\n")
        seen = {}

        def opener(req, timeout):
            seen["url"] = req.full_url
            seen["body"] = json.loads(req.data)
            seen["timeout"] = timeout
            return FakeResp(json.dumps({"choices": [{"message": {"content": reply}}]}).encode())
        cfg = cpu_cfg(endpoint="http://127.0.0.1:1250/", timeout_s=42, model="m1")
        ctx = ctx_for(self.tmp)
        r = BuiltinCoder(cfg, opener=opener).run(ctx)
        self.assertTrue(r.ok)
        self.assertEqual(r.written, ["mod/calc.py"])
        self.assertEqual(sorted(r.rejected), ["../escape.py", "README.md", "checks/contract_calc.py"])
        self.assertEqual((ctx.worktree / "mod" / "calc.py").read_text(), GOOD)
        self.assertFalse((self.tmp / "escape.py").exists())
        self.assertEqual(seen["url"], "http://127.0.0.1:1250/v1/chat/completions")
        self.assertEqual((seen["body"]["model"], seen["timeout"]), ("m1", 42))
        self.assertGreater(r.prompt_chars, 100)

    def test_endpoint_errors_are_failed_attempts(self):
        def down(req, timeout):
            raise OSError("connection refused")
        r = BuiltinCoder(cpu_cfg(), opener=down).run(ctx_for(self.tmp))
        self.assertFalse(r.ok)
        self.assertIn("connection refused", r.note)

        def slow(req, timeout):
            raise TimeoutError()
        self.assertTrue(BuiltinCoder(cpu_cfg(), opener=slow).run(ctx_for(self.tmp)).timed_out)

        def empty(req, timeout):
            return FakeResp(json.dumps({"choices": [{"message": {"content": "I think it's fine"}}]}).encode())
        r = BuiltinCoder(cpu_cfg(), opener=empty).run(ctx_for(self.tmp))
        self.assertFalse(r.ok)
        self.assertIn("no === FILE", r.note)


class CliCoderTests(unittest.TestCase):
    def test_opencode_headless_argv_and_private_config(self):
        oc = OpencodeCoder(cpu_cfg(model="qwen-coder"), exe="opencode")
        a = oc.argv(Path("p.md"))
        self.assertEqual(a[:2], ["opencode", "run"])
        for flag in ("--standalone", "--archived", "--format", "--file"):
            self.assertIn(flag, a)
        self.assertIn("puzzle/qwen-coder", a)
        c = oc.private_config()
        self.assertEqual(c["permission"]["bash"], "deny")
        self.assertEqual(c["permission"]["webfetch"], "deny")
        self.assertEqual(c["provider"]["puzzle"]["options"]["baseURL"], "http://127.0.0.1:1250/v1")

    def test_unavailable_tools(self):
        with tempfile.TemporaryDirectory() as d:
            ctx = ctx_for(Path(d))
            a = AiderCoder(cpu_cfg())
            a.exe = None
            with self.assertRaises(CoderUnavailable):
                a.run(ctx)
            o = OpencodeCoder(cpu_cfg())
            o.exe = None
            with self.assertRaises(CoderUnavailable):
                o.run(ctx)
        argv = AiderCoder(cpu_cfg(), exe="aider").argv(ctx, Path("p.md"))
        self.assertIn("--no-auto-commits", argv)
        self.assertEqual(argv[-1], "mod/calc.py")
        self.assertIsInstance(make_coder(cpu_cfg()), BuiltinCoder)


class RefereeTests(unittest.TestCase):
    def test_pass_fail_timeout(self):
        with tempfile.TemporaryDirectory() as d:
            wt = Path(d)
            ok = spec(tests=[["{python}", "-c", "print('hi')"]], contract_tests=[["{python}", "-c", "pass"]])
            v = judge(ok, wt)
            self.assertTrue(v.passed)
            self.assertEqual(len(v.results), 2)
            bad = spec(tests=[["{python}", "-c", "import sys; print('nope'); sys.exit(3)"]])
            v = judge(bad, wt)
            self.assertFalse(v.passed)
            self.assertIn("nope", v.error_text())
            self.assertIn("exit 3", v.error_text())
            slow = spec(tests=[["{python}", "-c", "import time; time.sleep(30)"]])
            slow.timeout_s = 1
            v = judge(slow, wt)
            self.assertFalse(v.passed)
            self.assertTrue(v.timed_out)
            self.assertIn("TIMEOUT", v.error_text())
            self.assertFalse(judge(spec(tests=[]), wt).passed)
            missing = spec(tests=[["no-such-binary-xyz"]])
            self.assertIn("COULD NOT RUN", judge(missing, wt).error_text())

    def test_env_scrub(self):
        os.environ["PUZZLE_TEST_API_KEY"] = "x"
        os.environ["GIT_DIR"] = "/elsewhere"
        try:
            env = scrubbed_env()
            self.assertNotIn("PUZZLE_TEST_API_KEY", env)
            self.assertNotIn("GIT_DIR", env)
            self.assertIn("PATH", {k.upper() for k in env})
        finally:
            del os.environ["PUZZLE_TEST_API_KEY"], os.environ["GIT_DIR"]


class GuardTests(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory()
        self.addCleanup(self.d.cleanup)
        self.data = Path(self.d.name)
        self.fac = FactoryConfig(baton_note=str(self.data / "yielded.json"))

    def test_cpu(self):
        self.assertTrue(guard.check(cpu_cfg(), self.fac, self.data, get=lambda u: {"active": False}).ok)
        g = guard.check(cpu_cfg(), self.fac, self.data, get=lambda u: {"active": True, "holder": "tony"})
        self.assertFalse(g.ok)
        self.assertIn("tony", g.reason)
        self.assertFalse(guard.check(cpu_cfg(), self.fac, self.data,
                                     get=lambda u: {"active": True, "maintenance": True}).ok)

        def down(u):
            raise OSError
        self.assertTrue(guard.check(cpu_cfg(), self.fac, self.data, get=down).ok)
        self.fac.pause_when_busy = False
        self.assertTrue(guard.check(cpu_cfg(), self.fac, self.data, get=lambda u: {"active": True}).ok)
        (self.data / "PAUSE").write_text("x")
        self.assertFalse(guard.check(cpu_cfg(), self.fac, self.data, get=down).ok)

    def test_gpu(self):
        gpu = cpu_cfg(device="gpu")
        self.assertTrue(guard.check(gpu, self.fac, self.data, get=lambda u: {"active": False}).ok)

        def down(u):
            raise OSError
        self.assertFalse(guard.check(gpu, self.fac, self.data, get=down).ok)
        (self.data / "yielded.json").write_text("{}")
        g = guard.check(gpu, self.fac, self.data, get=lambda u: {"active": False})
        self.assertFalse(g.ok)
        self.assertIn("baton", g.reason)
        self.fac.busy_url = ""
        self.assertFalse(guard.check(gpu, self.fac, self.data).ok)


class FakeProc:
    def __init__(self, exit_code=None):
        self.returncode = exit_code
        self.pid = 4242
        self.terminated = False

    def poll(self):
        return self.returncode

    def terminate(self):
        self.terminated = True
        self.returncode = 0

    def wait(self, timeout=None):
        return self.returncode

    def kill(self):
        self.returncode = -9


class LlamaServerTests(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory()
        self.addCleanup(self.d.cleanup)
        self.tmp = Path(self.d.name)
        self.exe = self.tmp / "llama-server.exe"
        self.exe.write_text("")
        self.gguf = self.tmp / "tiny.gguf"
        self.gguf.write_text("")

    def srv(self, **kw):
        kw.setdefault("in_use", lambda h, p: False)
        kw.setdefault("health", lambda url: True)
        return llm_server.LlamaServer(self.gguf, kw.pop("port", 1250), exe=str(self.exe), **kw)

    def test_refusals(self):
        with self.assertRaises(llm_server.ServerRefused):
            self.srv(port=1238).check()
        with self.assertRaises(llm_server.ServerRefused):
            self.srv(gpu_layers=10).check()
        self.srv(gpu_layers=10, allow_gpu=True).check()
        with self.assertRaises(llm_server.ServerRefused):
            self.srv(host="0.0.0.0").check()
        with self.assertRaises(llm_server.ServerRefused):
            llm_server.LlamaServer(self.tmp / "missing.gguf", 1250, exe=str(self.exe),
                                   in_use=lambda h, p: False).check()
        with self.assertRaises(llm_server.ServerRefused):
            llm_server.LlamaServer(self.gguf, 1250, exe=str(self.tmp / "nope.exe"), in_use=lambda h, p: False).check()

    def test_port_in_use_is_refused(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            s.listen(1)
            port = s.getsockname()[1]
            self.assertTrue(llm_server.port_in_use("127.0.0.1", port))
            with self.assertRaises(llm_server.ServerRefused):
                llm_server.LlamaServer(self.gguf, port, exe=str(self.exe)).check()

    def test_cpu_only_args_and_always_stopped(self):
        launched = {}

        def popen(args, **kw):
            launched["args"], launched["env"] = args, kw["env"]
            launched["proc"] = FakeProc()
            return launched["proc"]
        with self.srv(popen=popen, threads=4) as s:
            self.assertIn(s, llm_server._LIVE)
            a = launched["args"]
            self.assertEqual(a[a.index("-ngl") + 1], "0")
            self.assertEqual(a[a.index("--device") + 1], "none")
            self.assertEqual(a[a.index("--port") + 1], "1250")
            self.assertEqual(a[a.index("-t") + 1], "4")
            self.assertEqual(launched["env"]["CUDA_VISIBLE_DEVICES"], "-1")
        self.assertTrue(launched["proc"].terminated)
        self.assertNotIn(s, llm_server._LIVE)
        # an exception inside the block still stops it
        with self.assertRaises(ValueError):
            with self.srv(popen=popen):
                raise ValueError("boom")
        self.assertTrue(launched["proc"].terminated)
        # atexit hook stops anything still live
        s2 = self.srv(popen=popen).start()
        llm_server._stop_all()
        self.assertTrue(launched["proc"].terminated)
        self.assertIsNone(s2.proc)

    def test_early_exit_and_unhealthy(self):
        with self.assertRaises(RuntimeError):
            self.srv(popen=lambda a, **k: FakeProc(exit_code=1), health=lambda u: False).start()
        p = FakeProc()
        with self.assertRaises(TimeoutError):
            self.srv(popen=lambda a, **k: p, health=lambda u: False, wait_s=0.6).start()
        self.assertTrue(p.terminated)
        self.assertEqual(llm_server._LIVE, set())


if __name__ == "__main__":
    unittest.main()
