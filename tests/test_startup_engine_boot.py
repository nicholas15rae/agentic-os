"""Startup glitch, cause 2 (docs/reports/startup-glitch-2026-12-01.md): server.py's lifespan used to
wait for the built-in engine's ~100 s model load, so the gateway stayed silent past the logon
launcher's 60 s wait and the desktop app started a second gateway on the same ports. The engine now
boots on a background thread and lifespan returns at once. Fake boot, fake start-up modules: no
real engine, scheduler, Gateway Tony or snapshots."""
import asyncio
import os
import sys
import threading
import time
import types
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import server  # noqa: E402
import engine.api  # noqa: E402


def _stub(name, **attrs):
    m = types.ModuleType(name)
    for k, v in attrs.items():
        setattr(m, k, v)
    return m


class _FakeScheduler:
    def start(self):
        pass

    def stop(self):
        pass


class StartEngineBootTests(unittest.TestCase):
    def test_returns_before_a_slow_boot_finishes(self):
        release, done = threading.Event(), threading.Event()

        def slow_boot():
            release.wait(10)
            done.set()
            return {"enabled": True, "started": {"health": "ok"}}
        t0 = time.monotonic()
        t = server.start_engine_boot(slow_boot)
        self.assertLess(time.monotonic() - t0, 1.0)
        self.assertTrue(t.is_alive() and not done.is_set(), "boot still running in the background")
        self.assertEqual(t.name, "engine-boot")
        self.assertTrue(t.daemon, "a stuck load never holds the gateway's exit")
        release.set()
        t.join(5)
        self.assertTrue(done.is_set())

    def test_a_failing_boot_is_reported_not_raised(self):
        def bad():
            raise RuntimeError("no llama-server")
        t = server.start_engine_boot(bad)
        t.join(5)
        self.assertFalse(t.is_alive())


class LifespanTests(unittest.TestCase):
    def test_lifespan_returns_before_the_engine_boot_finishes(self):
        release, done = threading.Event(), threading.Event()

        def slow_boot():
            release.wait(10)
            done.set()
            return {"enabled": True}
        fakes = {
            "scheduler.scheduler": _stub("scheduler.scheduler", CronScheduler=_FakeScheduler),
            "gateway_tony": _stub("gateway_tony", start=lambda: None),
            "system_snapshots": _stub("system_snapshots", start=lambda: None, stop=lambda: None),
            "dev_drive_api": _stub("dev_drive_api", start=lambda: None, stop=lambda: None),
        }
        reached = {}

        async def run():
            t0 = time.monotonic()
            async with server.lifespan(server.app):
                reached["secs"] = time.monotonic() - t0
                reached["boot_done"] = done.is_set()
                reached["threads"] = [t.name for t in threading.enumerate()]

        # Run the gateway's own start-up branch (`python server.py`) with every other start-up step faked.
        with mock.patch.dict(sys.modules, fakes), mock.patch.object(server, "__name__", "__main__"), \
                mock.patch.object(server, "_scheduler_instance", None), \
                mock.patch.object(engine.api, "boot", slow_boot):
            try:
                asyncio.run(run())
            finally:
                release.set()
            for t in threading.enumerate():
                if t.name == "engine-boot":
                    t.join(5)
        self.assertLess(reached["secs"], 2.0, "the gateway answers while the engine loads")
        self.assertFalse(reached["boot_done"], "lifespan did not wait for the engine")
        self.assertIn("engine-boot", reached["threads"])
        self.assertTrue(done.is_set())


if __name__ == "__main__":
    unittest.main()
