"""Urgent fix pass, item 1: once the phone is paired it stays paired.

The gateway half. Nothing has a clock: a token stops working only when the desktop signs the
device out ("Unpair this phone") or rotates the shared token, and only those two answer
401 TOKEN_REVOKED (the phone's one cue to show "Pair this phone"). A restart, a reboot, a new mesh
address, a day (or a year) going by, or a devices.json / gateway.token being rewritten this instant
never do. Every file lives in a temp dir; nothing touches the real data/.
"""
import importlib
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import device_registry as dr  # noqa: E402


def fresh_process():
    """A gateway restart / PC reboot: every in-memory cache is gone, only the files remain."""
    dr._seen_at.clear()
    dr._last_good.clear()
    dr._shared_seen.clear()


class PairingNeverExpiresTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "devices.json"
        self.shared = "shared-token-" + "a" * 40
        fresh_process()
        self.dev, self.token = dr.add("Nic's S22", "phone", path=self.path)

    def tearDown(self):
        fresh_process()
        self.tmp.cleanup()

    def verdict(self, sent, shared=None):
        return dr.authorize(sent, self.shared if shared is None else shared, path=self.path)[0]

    def test_gateway_restart_and_reboot_keep_the_pairing(self):
        self.assertEqual(self.verdict(self.token), "device")
        self.assertEqual(self.verdict(self.shared), "shared")
        dr.note_shared_token(self.shared, path=self.path)
        for _ in range(3):  # restart the gateway / reboot Mortadella three times
            fresh_process()
            importlib.reload(dr)
            dr.note_shared_token(self.shared, path=self.path)
            self.assertEqual(self.verdict(self.token), "device")
            self.assertEqual(self.verdict(self.shared), "shared")
        data = json.loads(self.path.read_text())
        self.assertNotIn("retiredShared", data, "the same shared token is never retired by a restart")

    def test_no_clock_anywhere_a_year_later_still_paired(self):
        year = 365 * 86400
        with mock.patch("time.time", return_value=time.time() + year):
            dr.seen(self.dev["id"], "100.84.84.190", "S22", path=self.path)
            self.assertEqual(self.verdict(self.token), "device")
            self.assertEqual(self.verdict(self.shared), "shared")

    def test_wifi_to_mobile_data_a_new_address_is_the_same_device(self):
        dr.seen(self.dev["id"], "100.84.84.190", "S22 wifi", now=1000.0, path=self.path)
        dr.seen(self.dev["id"], "100.84.12.7", "S22 lte", now=2000.0, path=self.path)
        self.assertEqual(self.verdict(self.token), "device")
        row = next(d for d in dr.listing(path=self.path) if d["id"] == self.dev["id"])
        self.assertEqual(row["lastIp"], "100.84.12.7")
        self.assertFalse(row["revokedAt"])
        self.assertEqual(sum(1 for d in dr.listing(path=self.path) if d["kind"] == "phone"), 1)

    def test_a_devices_file_mid_rewrite_is_busy_never_revoked_and_never_wiped(self):
        self.assertEqual(self.verdict(self.token), "device")  # cached as last good
        good = self.path.read_text()
        self.path.write_text("{ half written")
        with mock.patch("time.sleep"):
            self.assertEqual(self.verdict(self.token), "device", "falls back to the last good copy")
            fresh_process()  # and with nothing cached: busy (503), not a 401
            self.assertEqual(self.verdict(self.token), "busy")
            # A writer during the hiccup must not save an empty registry over the phone.
            dr.seen("shared-100.84.0.9", "100.84.0.9", "x", path=self.path, name="s", kind="shared")
        self.assertEqual(self.path.read_text(), "{ half written")
        self.path.write_text(good)
        self.assertEqual(self.verdict(self.token), "device")

    def test_an_unreadable_token_file_is_busy_not_a_401(self):
        self.assertEqual(self.verdict(self.shared, shared=""), "busy")
        self.assertEqual(dr.authorize(self.shared, None, path=self.path)[0], "busy")
        self.assertEqual(self.verdict("", shared=""), "missing")

    def test_no_token_sent_is_missing_not_revoked(self):
        self.assertEqual(self.verdict(""), "missing")

    def test_only_an_explicit_unpair_revokes(self):
        self.assertTrue(dr.revoke(self.dev["id"], path=self.path))
        self.assertEqual(self.verdict(self.token), "revoked")
        fresh_process()  # still revoked after a restart
        self.assertEqual(self.verdict(self.token), "revoked")
        self.assertEqual(self.verdict("never-issued-token"), "unknown")

    def test_a_rotated_shared_token_is_revoked_even_across_a_restart(self):
        dr.note_shared_token(self.shared, path=self.path)
        fresh_process()  # the gateway was down while the desktop rotated it
        new = "shared-token-" + "b" * 40
        dr.note_shared_token(new, path=self.path)
        self.assertEqual(dr.authorize(self.shared, new, path=self.path)[0], "revoked")
        self.assertEqual(dr.authorize(new, new, path=self.path)[0], "shared")
        self.assertEqual(dr.authorize(self.token, new, path=self.path)[0], "device", "per-device tokens are untouched")


class CompanionPairConfirmTests(unittest.TestCase):
    """The phone confirms a QR pairing by itself (no approval within 2 minutes needed)."""

    def setUp(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        import security_api as sa
        self.sa = sa
        sa._PAIR_CONFIRM.clear()
        app = FastAPI()
        app.include_router(sa.router)
        self.phone = TestClient(app, client=("100.84.84.190", 5000))
        self.desk = TestClient(app, client=("127.0.0.1", 5000))

    def test_the_phone_leaves_it_and_only_the_desktop_takes_it_once(self):
        sig = "ab" * 32
        self.assertEqual(self.phone.post("/api/security/companion/pair-confirm", json={"device": "S22-1", "sig": sig}).status_code, 200)
        self.assertEqual(self.phone.get("/api/security/companion/pair-confirm").status_code, 403)
        self.assertEqual(self.desk.get("/api/security/companion/pair-confirm").json(), {"device": "S22-1", "sig": sig})
        self.assertEqual(self.desk.get("/api/security/companion/pair-confirm").json(), {"device": None, "sig": None})

    def test_junk_is_refused_and_an_old_one_is_dropped(self):
        for body in ({"device": "", "sig": "ab" * 32}, {"device": "x", "sig": "zz"}, {"device": "x"}):
            self.assertEqual(self.phone.post("/api/security/companion/pair-confirm", json=body).status_code, 400)
        self.phone.post("/api/security/companion/pair-confirm", json={"device": "S22-1", "sig": "cd" * 32})
        self.sa._PAIR_CONFIRM["at"] -= self.sa.PAIR_CONFIRM_TTL_S + 1
        self.assertEqual(self.desk.get("/api/security/companion/pair-confirm").json()["device"], None)


class MiddlewareCodesTests(unittest.TestCase):
    """server.py's network lock: the 401 carries a code, a busy moment is a 503."""

    def test_the_middleware_maps_verdicts_to_codes(self):
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        self.assertIn('"revoked": "TOKEN_REVOKED"', src)
        self.assertIn('"missing": "TOKEN_MISSING"', src)
        self.assertIn('"GATEWAY_BUSY"', src)
        self.assertIn("device_registry.authorize", src)


class MiddlewareEndToEndTests(unittest.TestCase):
    """The real network lock over a temp token file + temp devices.json (review pass): what the
    phone actually receives through restarts, rotation, unpair and a missing token."""

    @classmethod
    def setUpClass(cls):
        import server

        cls.server = server

    def setUp(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        self.tok = d / "gateway.token"
        self.path = d / "devices.json"
        self.tok.write_text("shared-A-" + "x" * 40, encoding="utf-8")
        fresh_process()
        self.dev, self.dev_token = dr.add("Nic's S22", "phone", path=self.path)
        app = FastAPI()

        @app.api_route("/api/{rest:path}", methods=["GET"])
        async def echo(rest: str):
            return {"ok": True}

        app.add_middleware(self.server.ZeroTrustMiddleware)
        real_auth, real_note = dr.authorize, dr.note_shared_token
        self.patches = [
            mock.patch.object(self.server.ZeroTrustMiddleware, "TOKEN_FILE", self.tok),
            mock.patch.object(self.server, "_in_mesh", return_value=True),
            mock.patch.object(dr, "authorize", side_effect=lambda s, t: real_auth(s, t, path=self.path)),
            mock.patch.object(dr, "note_shared_token", side_effect=lambda t: real_note(t, path=self.path)),
            mock.patch.object(dr, "seen"),
            mock.patch.object(dr, "note_shared"),
            mock.patch.object(self.server.security_api, "note_unknown_device"),
            mock.patch.object(self.server.remote_presence, "note"),
        ]
        for p in self.patches:
            p.start()
        self.c = TestClient(app)

    def tearDown(self):
        for p in self.patches:
            p.stop()
        fresh_process()
        self.tmp.cleanup()

    def get(self, token):
        return self.c.get("/api/devices/me", headers={"Authorization": f"Bearer {token}"} if token else {})

    def test_restart_rotation_unpair_and_missing_token(self):
        old_shared = self.tok.read_text(encoding="utf-8")
        self.assertEqual(self.get(old_shared).status_code, 200)
        self.assertEqual(self.get(self.dev_token).status_code, 200)
        # Gateway restart / PC reboot: only the files remain; both tokens still work.
        fresh_process()
        self.assertEqual(self.get(old_shared).status_code, 200)
        self.assertEqual(self.get(self.dev_token).status_code, 200)
        # A call that went out before the Keystore read finished: TOKEN_MISSING, never revoked.
        r = self.get("")
        self.assertEqual((r.status_code, r.json()["code"]), (401, "TOKEN_MISSING"))
        # A token never issued here: TOKEN_UNKNOWN (the phone stays calm, no "Pair this phone").
        r = self.get("never-issued")
        self.assertEqual((r.status_code, r.json()["code"]), (401, "TOKEN_UNKNOWN"))
        # The desktop rotates the shared token ("Unpair this phone" on a shared-token row), then the
        # gateway restarts: the old one is TOKEN_REVOKED, the new one works.
        self.tok.write_text("shared-B-" + "y" * 40, encoding="utf-8")
        self.assertEqual(self.get("shared-B-" + "y" * 40).status_code, 200)
        fresh_process()
        r = self.get(old_shared)
        self.assertEqual((r.status_code, r.json()["code"]), (401, "TOKEN_REVOKED"))
        # "Unpair this phone" on a per-device row: TOKEN_REVOKED for that phone only.
        self.assertTrue(dr.revoke(self.dev["id"], path=self.path))
        r = self.get(self.dev_token)
        self.assertEqual((r.status_code, r.json()["code"]), (401, "TOKEN_REVOKED"))
        self.assertEqual(self.get("shared-B-" + "y" * 40).status_code, 200)

    def test_an_empty_token_file_mid_write_is_busy_not_a_401(self):
        self.tok.write_text("", encoding="utf-8")
        r = self.get("shared-A-" + "x" * 40)
        self.assertEqual((r.status_code, r.json()["code"]), (503, "GATEWAY_BUSY"))


if __name__ == "__main__":
    unittest.main()
