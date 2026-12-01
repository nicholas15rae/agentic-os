"""Remote readiness item 4: the gateway records when the phone was last seen (remote_presence.py)."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import remote_presence as rp  # noqa: E402



_SAVED_FILE = None
_TMP = None


def setUpModule():
    """Never the checkout's real presence file, whichever runner loads this module."""
    global _SAVED_FILE, _TMP
    _SAVED_FILE = rp.FILE
    _TMP = tempfile.TemporaryDirectory()
    rp.FILE = Path(_TMP.name) / "remote-presence.json"


def tearDownModule():
    rp.FILE = _SAVED_FILE
    _TMP.cleanup()

class PresenceTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = Path(self.dir.name) / "remote-presence.json"
        rp._reset_for_tests()

    def tearDown(self):
        rp._reset_for_tests()
        self.dir.cleanup()

    def test_nothing_seen_is_not_active(self):
        self.assertIsNone(rp.last_seen(self.path))
        self.assertFalse(rp.active(600, now=1000.0, path=self.path))

    def test_a_request_makes_the_phone_active_for_the_window_only(self):
        rp.note("dev-abc", "phone", now=1000.0, path=self.path)
        self.assertTrue(rp.active(600, now=1000.0, path=self.path))
        self.assertTrue(rp.active(600, now=1599.0, path=self.path))
        self.assertFalse(rp.active(600, now=1600.0, path=self.path))
        self.assertFalse(rp.active(0, now=1000.0, path=self.path), "a zero window is off")

    def test_the_file_is_written_throttled_and_holds_nothing_secret(self):
        rp.note("dev-abc", "phone", now=1000.0, path=self.path)
        body = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual(body, {"lastSeen": 1000.0, "lastSeenMs": 1_000_000, "device": "dev-abc", "kind": "phone"})
        rp.note("dev-abc", "phone", now=1005.0, path=self.path)
        self.assertEqual(json.loads(self.path.read_text(encoding="utf-8"))["lastSeen"], 1000.0, "throttled")
        self.assertEqual(rp.last_seen(self.path), 1005.0, "memory is always current")
        rp.note("dev-abc", "phone", now=1016.0, path=self.path)
        self.assertEqual(json.loads(self.path.read_text(encoding="utf-8"))["lastSeen"], 1016.0)

    def test_a_restarted_gateway_reads_the_last_file(self):
        rp.note("shared", "shared", now=2000.0, path=self.path)
        rp._reset_for_tests()
        self.assertEqual(rp.last_seen(self.path), 2000.0)
        s = rp.status(600, now=2030.0, path=self.path)
        self.assertEqual((s["active"], s["secondsAgo"]), (True, 30))

    def test_the_default_file_is_read_per_call_so_tests_never_touch_the_real_one(self):
        real = Path(rp.__file__).parent / "data" / "command-center" / "remote-presence.json"
        saved = rp.FILE
        rp.FILE = self.path
        try:
            rp.note("dev-abc", "phone", now=3000.0)
        finally:
            rp.FILE = saved
        self.assertEqual(json.loads(self.path.read_text(encoding="utf-8"))["lastSeen"], 3000.0)
        self.assertNotEqual(rp.FILE, real, "conftest.py / run_all.py / setUpModule point FILE at a temp dir")

    def test_presence_route_is_desktop_only(self):
        app = FastAPI()
        app.include_router(rp.router)
        local = TestClient(app, client=("127.0.0.1", 5000))
        self.assertEqual(local.get("/api/remote/presence").status_code, 200)
        self.assertEqual(local.get("/api/remote/presence", headers={"x-forwarded-for": "1.2.3.4"}).status_code, 403)
        remote = TestClient(app, client=("100.84.0.5", 5000))
        self.assertEqual(remote.get("/api/remote/presence").status_code, 403)


if __name__ == "__main__":
    unittest.main()
