"""Lock-screen quick launch: the lock-screen token's routes, the private-ask list, minting and
revoking the token, and the gateway middleware holding it to its routes."""
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

# device_registry / lockscreen sit at the repo root; tests/run_all.py runs each module on its own.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import device_registry as dr  # noqa: E402
import lockscreen as ls

# The same cases as agents.rs `lockscreen_private_asks_need_the_fingerprint` and
# features/quick/private.test.ts.
PRIVATE = [
    ("read me my latest messages", "messages"),
    ("what did Sam say about the shoot", "messages"),
    ("any new whatsapp", "messages"),
    ("check my email", "email"),
    ("what's on my calendar tomorrow", "calendar"),
    ("how much do I owe ML Talent", "finance"),
    ("log a $42 receipt", "finance"),
    ("what's in my vault about the pilot", "vault"),
    ("how are my positions doing", "trading"),
    ("buy 10 shares of AAPL", "trading"),
    ("what's Chris's phone number", "contacts"),
    ("call mom", "contacts"),
]
PUBLIC = ["what's the weather", "set a timer for ten minutes", "tell me a joke", "how do you say thank you in Italian", "what time is it", "is the droplet up"]


class PrivateAskTests(unittest.TestCase):
    def test_private_asks_need_the_fingerprint(self):
        for text, kind in PRIVATE:
            self.assertEqual(ls.private_ask(text), kind, text)

    def test_everyday_asks_do_not(self):
        for text in PUBLIC + ["", None]:
            self.assertIsNone(ls.private_ask(text), text)

    def test_only_a_marked_payload_is_a_lockscreen_turn(self):
        self.assertTrue(ls.is_lockscreen({"lockscreen": True}))
        for p in ({}, {"lockscreen": "yes"}, {"lockscreen": 1}, None, "x"):
            self.assertFalse(ls.is_lockscreen(p), p)


class RouteListTests(unittest.TestCase):
    QID = "0123456789abcdef0123456789abcdef"

    def test_tony_speech_and_translate_only(self):
        for m, p in [
            ("POST", "/api/os/inbox"),
            ("GET", f"/api/os/inbox/{self.QID}"),
            ("POST", f"/api/os/inbox/{self.QID}/cancel"),
            ("POST", "/api/cc/lang/stt"),
            ("POST", "/api/cc/lang/tts"),
            ("POST", "/api/cc/lang/llm"),
            ("GET", "/api/cc/lang/status"),
            ("GET", "/api/cc/lang/settings/target"),
            ("get", "/api/os/inbox/"),
        ]:
            if p.endswith("inbox/"):
                continue
            self.assertTrue(ls.allowed(m, p), (m, p))

    def test_everything_else_is_refused(self):
        for m, p in [
            ("GET", "/api/os/inbox"),  # the desktop's own list
            ("POST", f"/api/os/inbox/{self.QID}/claim"),
            ("POST", f"/api/os/inbox/{self.QID}/result"),
            ("GET", "/api/os/inbox/../../cc/finance"),
            ("POST", "/api/cc/lang/entries"),  # the phrase library stays behind the unlock
            ("GET", "/api/cc/lang/entries"),
            ("GET", "/api/cc/finance/summary"),
            ("GET", "/api/cc/vault/search"),
            ("POST", "/api/devices/lockscreen-token"),
            ("GET", "/api/comms/threads"),
            ("DELETE", f"/api/os/inbox/{self.QID}"),
            ("GET", "/api/cc/lang/stt"),
        ]:
            self.assertFalse(ls.allowed(m, p), (m, p))


class TokenTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = Path(self.dir.name) / "devices.json"

    def tearDown(self):
        self.dir.cleanup()

    def test_a_new_lockscreen_token_replaces_the_last_and_goes_with_its_phone(self):
        phone, _ = dr.add("Galaxy S22", "phone", now=1.0, path=self.path)
        a, ta = dr.add_lockscreen(phone, now=2.0, path=self.path)
        self.assertEqual((a["scope"], a["parent"], a["name"]), ("lockscreen", phone["id"], "Galaxy S22 (lock screen)"))
        self.assertEqual(dr.match(ta, path=self.path)["scope"], "lockscreen")
        b, tb = dr.add_lockscreen(phone, now=3.0, path=self.path)
        self.assertIsNone(dr.match(ta, path=self.path), "the old lock-screen token is dead")
        self.assertEqual(dr.match(tb, path=self.path)["id"], b["id"])
        self.assertNotIn(tb, self.path.read_text(encoding="utf-8"), "only the hash is stored")
        dr.revoke(phone["id"], now=4.0, path=self.path)
        self.assertIsNone(dr.match(tb, path=self.path), "signing the phone out signs its lock screen out")

    def test_shared_token_phones_get_one_too(self):
        _, t = dr.add_lockscreen(None, now=1.0, path=self.path)
        self.assertEqual(dr.match(t, path=self.path)["parent"], "shared")


class MintRouteTests(unittest.TestCase):
    def client(self, dev):
        app = FastAPI()

        @app.middleware("http")
        async def who(request, call_next):
            if dev is not None:
                request.state.cc_device = dev
            return await call_next(request)

        app.include_router(dr.router)
        return TestClient(app)

    def test_only_a_signed_in_phone_can_mint(self):
        with mock.patch.object(dr, "add_lockscreen", return_value=({"id": "dev-x", "tokenHash": "h", "scope": "lockscreen"}, "tok")) as add:
            r = self.client({"id": "dev-1", "name": "S22"}).post("/api/devices/lockscreen-token")
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json(), {"device": {"id": "dev-x", "scope": "lockscreen"}, "token": "tok"})
            add.assert_called_once_with({"id": "dev-1", "name": "S22"})
            self.assertEqual(self.client({"id": "shared"}).post("/api/devices/lockscreen-token").status_code, 200)
            self.assertEqual(add.call_args.args, (None,))
            self.assertEqual(self.client(None).post("/api/devices/lockscreen-token").status_code, 403)
            self.assertEqual(self.client({"id": "dev-2", "scope": "lockscreen"}).post("/api/devices/lockscreen-token").status_code, 403)


class MiddlewareTests(unittest.TestCase):
    """server.ZeroTrustMiddleware with a lock-screen token from the mesh."""

    @classmethod
    def setUpClass(cls):
        import server

        cls.server = server

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        tok = Path(self.dir.name) / "gateway.token"
        tok.write_text("shared-secret", encoding="utf-8")
        app = FastAPI()
        seen = self.seen = []

        @app.api_route("/api/{rest:path}", methods=["GET", "POST"])
        async def echo(rest: str, request: __import__("fastapi").Request):
            seen.append((rest, getattr(request.state, "lockscreen", False), getattr(request.state, "cc_device", None)))
            return {"ok": True}

        app.add_middleware(self.server.ZeroTrustMiddleware)
        self.patches = [
            mock.patch.object(self.server.ZeroTrustMiddleware, "TOKEN_FILE", tok),
            mock.patch.object(self.server, "_in_mesh", return_value=True),
            mock.patch.object(dr, "seen"),
            mock.patch.object(dr, "note_shared"),
            mock.patch.object(dr, "match", side_effect=lambda t, *_: {"id": "dev-ls", "scope": "lockscreen"} if t == "ls-token" else ({"id": "dev-1", "kind": "phone"} if t == "full" else None)),
            # Never the live data/command-center/devices.json from a test.
            mock.patch.object(dr, "was_revoked", return_value=False),
            mock.patch.object(dr, "note_shared_token"),
            # Never the live data/command-center/remote-presence.json from a test.
            mock.patch.object(self.server.remote_presence, "note"),
        ]
        for p in self.patches:
            p.start()
        self.note = self.patches[-1].target.note
        self.c = TestClient(app)

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.dir.cleanup()

    def call(self, method, path, token):
        return self.c.request(method, path, headers={"Authorization": f"Bearer {token}"})

    def test_a_lockscreen_token_reaches_its_routes_marked(self):
        r = self.call("POST", "/api/os/inbox", "ls-token")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.seen[-1][:2], ("os/inbox", True))

    def test_and_nothing_else(self):
        for m, p in [("GET", "/api/cc/finance/summary"), ("GET", "/api/os/inbox"), ("POST", "/api/devices/lockscreen-token"), ("POST", "/api/cc/lang/entries")]:
            r = self.call(m, p, "ls-token")
            self.assertEqual(r.status_code, 403, (m, p))
            self.assertEqual(r.json()["detail"]["code"], "LOCKSCREEN")
        self.assertEqual(self.seen, [])

    def test_full_tokens_are_unchanged_and_say_who_they_are(self):
        self.assertEqual(self.call("GET", "/api/cc/finance/summary", "full").status_code, 200)
        self.assertEqual(self.seen[-1][1:], (False, {"id": "dev-1", "kind": "phone"}))
        self.assertEqual(self.call("GET", "/api/cc/finance/summary", "shared-secret").status_code, 200)
        self.assertEqual(self.seen[-1][2], {"id": "shared"})
        r = self.call("GET", "/api/cc/finance/summary", "nope")
        self.assertEqual((r.status_code, r.json()["code"]), (401, "TOKEN_UNKNOWN"))

    def test_only_a_desktop_unpair_says_revoked_and_a_busy_moment_is_a_503(self):
        with mock.patch.object(dr, "was_revoked", return_value=True):
            r = self.call("GET", "/api/devices/me", "old-phone-token")
        self.assertEqual((r.status_code, r.json()["code"]), (401, "TOKEN_REVOKED"))
        r = self.c.get("/api/devices/me")
        self.assertEqual((r.status_code, r.json()["code"]), (401, "TOKEN_MISSING"))
        with mock.patch.object(dr, "match", side_effect=dr.RegistryUnavailable("mid-rewrite")):
            r = self.call("GET", "/api/devices/me", "full")
        self.assertEqual((r.status_code, r.json()["code"]), (503, "GATEWAY_BUSY"))
        # gateway.token mid-rewrite (empty): the shared token is busy, never a 401.
        self.patches[0].stop()
        empty = Path(self.dir.name) / "empty-token"
        empty.write_text("")
        with mock.patch.object(self.server.ZeroTrustMiddleware, "TOKEN_FILE", empty):
            r = self.call("GET", "/api/devices/me", "shared-secret")
        self.patches[0].start()
        self.assertEqual(r.status_code, 503)

    def test_remote_requests_mark_the_phone_present_refused_ones_do_not(self):
        self.call("GET", "/api/cc/finance/summary", "full")
        self.call("GET", "/api/cc/finance/summary", "shared-secret")
        self.call("GET", "/api/cc/finance/summary", "nope")
        self.assertEqual([c.args for c in self.note.call_args_list], [("dev-1", "phone"), ("shared", "shared")])

    def test_the_desktop_and_preflights_never_count_as_the_phone(self):
        local = TestClient(self.c.app, client=("127.0.0.1", 5000))
        self.assertEqual(local.get("/api/cc/finance/summary").status_code, 200)
        self.c.options("/api/cc/finance/summary")
        self.c.get("/api/cc/finance/summary", headers={"Authorization": "Bearer full", "x-forwarded-for": "8.8.8.8"})
        self.assertEqual(self.note.call_count, 0, "loopback, OPTIONS and tunnel traffic are not the phone")

    def test_lock_off_a_mesh_peer_counts(self):
        self.patches[0].stop()
        gone = Path(self.dir.name) / "no-token"
        with mock.patch.object(self.server.ZeroTrustMiddleware, "TOKEN_FILE", gone):
            self.assertEqual(self.c.get("/api/cc/finance/summary").status_code, 200)
        self.patches[0].start()
        self.assertEqual([c.args for c in self.note.call_args_list], [("mesh", "mesh")])


class InboxMarkingTests(unittest.TestCase):
    """os_api.inbox_post with a lock-screen request: plain turns only, always marked."""

    def test_marks_and_strips(self):
        import os_api

        req = SimpleNamespace(state=SimpleNamespace(lockscreen=True))
        captured = {}

        def fake_take(c, qid, kind, payload, now, absent):
            captured["payload"] = payload
            return False

        class Conn:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def execute(self, sql, args=()):
                captured["raw"] = args[2] if sql.startswith("INSERT") else captured.get("raw")

        with mock.patch.object(os_api, "_ensure_schema"), mock.patch.object(os_api.cc, "db", return_value=Conn()), mock.patch.object(os_api.gateway_tony, "take_on_post", side_effect=fake_take), mock.patch.object(os_api, "_desktop_report", return_value={}), mock.patch.object(os_api, "_notify_queue_change"):
            os_api.inbox_post(req, {"kind": "turn", "payload": {"text": "what's the weather", "approved": True, "delegationApproved": True, "answering": ["p1"]}})
            self.assertEqual(captured["payload"], {"text": "what's the weather", "lockscreen": True})
            from fastapi import HTTPException

            for kind in ("task", "action", "command", "pipeline", "playplace"):
                with self.assertRaises(HTTPException) as e:
                    os_api.inbox_post(req, {"kind": kind, "payload": {"text": "x"}})
                self.assertIn(e.exception.status_code, (400, 403), kind)
            # An unlocked phone's turn is untouched.
            os_api.inbox_post(SimpleNamespace(state=SimpleNamespace()), {"kind": "turn", "payload": {"text": "hi"}})
            self.assertEqual(captured["payload"], {"text": "hi"})


if __name__ == "__main__":
    unittest.main()
