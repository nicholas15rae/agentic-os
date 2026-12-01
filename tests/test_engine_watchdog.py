"""engine/watchdog.py: never acts while off or after a deliberate stop, waits for the GPU baton,
restarts a crashed engine with the same model and logs it, tolerates one bad health check, and
gives up after the start limit (no crash loop)."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from engine.llama_engine import EngineSettings  # noqa: E402
from engine.watchdog import Watchdog  # noqa: E402


class FakeEngine:
    def __init__(self, data: Path, enabled=True):
        self.s = EngineSettings(enabled=enabled)
        self.data = data
        self.pid_file = data / "engine.pid"
        self.health_value = "ok"
        self.starts = []
        self.stops = 0
        self.fail_start = False

    def _pid_info(self):
        try:
            return json.loads(self.pid_file.read_text())
        except (OSError, ValueError):
            return None

    def health(self):
        return self.health_value

    def stop(self):
        self.stops += 1
        self.pid_file.unlink(missing_ok=True)
        return True

    def start(self, model, alias=None, force=False):
        if self.fail_start:
            raise RuntimeError("llama-server exited with 1")
        self.starts.append((model, alias))
        self.data.mkdir(parents=True, exist_ok=True)
        self.pid_file.write_text(json.dumps({"pid": 100 + len(self.starts), "model": model, "alias": alias}))
        self.health_value = "ok"
        return {"pid": 100 + len(self.starts), "health": "ok"}


class WatchdogTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)
        self.eng = FakeEngine(self.d)
        self.now = [1000.0]
        self.alive = {"v": True}
        self.held = {"v": False}
        # backoff_s=0: these tests are about the limit and window; backoff has its own tests below.
        self.wd = Watchdog(self.eng, clock=lambda: self.now[0], alive=lambda pid: self.alive["v"],
                           held=lambda: self.held["v"], log_path=self.d / "wd.jsonl", reload_settings=False,
                           backoff_s=0)

    def tearDown(self):
        self.tmp.cleanup()

    def started(self):
        self.eng.pid_file.write_text(json.dumps({"pid": 42, "model": "tony.gguf", "alias": "qwen/qwen3.5-9b"}))

    def events(self):
        p = self.d / "wd.jsonl"
        return [json.loads(x)["event"] for x in p.read_text().splitlines()] if p.exists() else []

    def test_off_or_stopped_never_acts(self):
        self.eng.s.enabled = False
        self.started()
        self.alive["v"] = False
        self.assertEqual(self.wd.check(), "off")
        self.eng.s.enabled = True
        self.eng.pid_file.unlink()
        self.assertEqual(self.wd.check(), "stopped")
        self.assertEqual(self.eng.starts, [])

    def test_waits_while_baton_held(self):
        self.started()
        self.alive["v"] = False
        self.held["v"] = True
        self.assertEqual(self.wd.check(), "baton")
        self.assertEqual(self.eng.starts, [])

    def test_crash_restarts_same_model_and_logs(self):
        self.started()
        self.assertEqual(self.wd.check(), "ok")
        self.alive["v"] = False
        self.assertEqual(self.wd.check(), "restarted")
        self.assertEqual(self.eng.starts, [("tony.gguf", "qwen/qwen3.5-9b")])
        self.assertEqual(self.events(), ["crash", "restarted"])

    def test_one_bad_health_is_tolerated_then_restart(self):
        self.started()
        self.eng.health_value = "error"
        self.assertEqual(self.wd.check(), "suspect")
        self.assertEqual(self.wd.check(), "restarted")
        self.assertEqual(self.eng.stops, 1)  # the hung process is stopped first

    def test_start_limit_gives_up(self):
        self.started()
        self.alive["v"] = False
        for _ in range(3):
            self.assertEqual(self.wd.check(), "restarted")
            self.now[0] += 10
        self.assertEqual(self.wd.check(), "limit")
        self.assertEqual(self.wd.check(), "gave-up")
        self.assertEqual(len(self.eng.starts), 3)
        self.assertEqual(self.events()[-1], "gave-up")

    def test_old_restarts_age_out_of_the_window(self):
        self.started()
        self.alive["v"] = False
        for _ in range(3):
            self.wd.check()
            self.now[0] += 200  # spread over 600 s > the 300 s window
        self.assertEqual(self.wd.check(), "restarted")

    def test_failed_restart_is_logged_and_counted(self):
        self.started()
        self.alive["v"] = False
        self.eng.fail_start = True
        self.assertEqual(self.wd.check(), "restart-failed")
        self.assertIsNotNone(self.eng._pid_info())  # kept, so the next pass tries (and counts) again
        self.assertEqual(self.wd.check(), "restart-failed")
        self.assertEqual(self.wd.check(), "restart-failed")
        self.assertEqual(self.wd.check(), "limit")
        self.assertIn("restart-failed", self.events())


class BackoffAndCooloffTests(unittest.TestCase):
    """Backoff between restarts, the 30-min retry after a give-up, recovery, exit code, the text log."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)
        self.eng = FakeEngine(self.d)
        self.now = [1000.0]
        self.alive = {"v": True}
        self.text = self.d / "watchdog.log"
        self.wd = Watchdog(self.eng, clock=lambda: self.now[0], alive=lambda pid: self.alive["v"],
                           held=lambda: False, log_path=self.d / "wd.jsonl", text_log_path=self.text,
                           reload_settings=False, backoff_s=15, backoff_max_s=60, cooloff_s=1800,
                           max_restarts=3, window_s=300)
        self.eng.pid_file.write_text(json.dumps({"pid": 42, "model": "tony.gguf", "alias": "qwen/qwen3.5-9b"}))

    def tearDown(self):
        self.tmp.cleanup()

    def test_backoff_for_doubles_and_caps(self):
        from engine.watchdog import backoff_for
        self.assertEqual([backoff_for(n, 15, 60) for n in range(5)], [0, 15, 30, 60, 60])
        self.assertEqual(backoff_for(3, 0, 60), 0)

    def test_exit_code_text(self):
        from engine.watchdog import exit_code_text
        self.assertEqual(exit_code_text(None), "exit code unknown")
        self.assertEqual(exit_code_text(1), "exit code 1")
        self.assertEqual(exit_code_text(3221225477), "exit code 3221225477 (0xC0000005)")

    def test_restarts_that_dont_stick_back_off(self):
        self.alive["v"] = False  # stays dead after every restart
        self.assertEqual(self.wd.check(), "restarted")      # first: at once
        self.now[0] += 10
        self.assertEqual(self.wd.check(), "backoff")        # < 15 s
        self.now[0] += 6
        self.assertEqual(self.wd.check(), "restarted")      # 16 s
        self.now[0] += 20
        self.assertEqual(self.wd.check(), "backoff")        # < 30 s
        self.now[0] += 11
        self.assertEqual(self.wd.check(), "restarted")
        self.assertEqual(len(self.eng.starts), 3)

    def test_a_healthy_pass_resets_the_backoff(self):
        self.alive["v"] = False
        self.assertEqual(self.wd.check(), "restarted")
        self.alive["v"] = True
        self.assertEqual(self.wd.check(), "ok")
        self.alive["v"] = False
        self.now[0] += 1
        self.assertEqual(self.wd.check(), "restarted", "a new crash after a healthy pass restarts at once")

    def test_gives_up_then_retries_after_the_cooloff(self):
        self.alive["v"] = False
        for _ in range(3):
            self.assertEqual(self.wd.check(), "restarted")
            self.now[0] += 61
        self.assertEqual(self.wd.check(), "limit")
        self.now[0] += 600
        self.assertEqual(self.wd.check(), "gave-up")
        self.assertEqual(len(self.eng.starts), 3)
        self.now[0] += 1300  # past 30 min since the give-up
        self.assertEqual(self.wd.check(), "restarted")
        self.assertEqual(len(self.eng.starts), 4)
        events = [json.loads(x)["event"] for x in (self.d / "wd.jsonl").read_text().splitlines()]
        self.assertIn("retry", events)

    def test_a_human_restart_clears_the_give_up(self):
        self.alive["v"] = False
        for _ in range(3):
            self.wd.check()
            self.now[0] += 61
        self.assertEqual(self.wd.check(), "limit")
        self.alive["v"] = True  # Nic loads the model again from the Engine screen
        self.assertEqual(self.wd.check(), "ok")
        self.assertFalse(self.wd.gave_up)
        self.alive["v"] = False
        self.now[0] += 5
        self.assertEqual(self.wd.check(), "restarted", "watched again from scratch, not stuck in gave-up")

    def test_a_stop_still_wins_after_a_give_up(self):
        self.alive["v"] = False
        for _ in range(3):
            self.wd.check()
            self.now[0] += 61
        self.wd.check()
        self.eng.pid_file.unlink()  # unloaded on purpose
        self.now[0] += 4000
        self.assertEqual(self.wd.check(), "stopped")
        self.assertEqual(len(self.eng.starts), 3)

    def test_crash_logs_exit_code_and_text_line(self):
        class P:
            pid = 42

            def poll(self):
                return 3221225477
        self.eng.proc = P()
        self.alive["v"] = False
        self.assertEqual(self.wd.check(), "restarted")
        rec = [json.loads(x) for x in (self.d / "wd.jsonl").read_text().splitlines()][0]
        self.assertEqual(rec["event"], "crash")
        self.assertEqual(rec["exitCode"], 3221225477)
        lines = self.text.read_text().splitlines()
        self.assertRegex(lines[0], r"^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \[engine\] crash: pid 42, "
                                   r"exit code 3221225477 \(0xC0000005\), model tony\.gguf, attempt 1$")
        self.assertIn("[engine] restarted", lines[1])

    def test_exit_code_only_for_the_pid_it_started(self):
        class P:
            pid = 7

            def poll(self):
                return 1
        self.eng.proc = P()
        self.assertIsNone(self.wd._exit_code(42))

    def test_no_text_log_by_default_when_log_path_is_given(self):
        wd = Watchdog(self.eng, log_path=self.d / "x.jsonl", reload_settings=False, held=lambda: False)
        self.assertIsNone(wd.text_log_path)


if __name__ == "__main__":
    unittest.main()
