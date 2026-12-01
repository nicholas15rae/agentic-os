"""Remote readiness (items 1, 5, 8): Nic away from the PC, using the S22 over NetBird.

- The phone's silent token check (`GET /api/devices/me`): a live token answers who it is; a
  signed-out one gets 401 from the network lock (the phone's cue to show "Pair this phone").
- The gateway records the phone's activity (`lastSeen`), which the desktop counts as input for
  its base session (Rust `security::presence`); local and lock-screen rows are left out there.
- Item 8: keeping the desktop signed in changes nothing at the gateway. A signed-in phone still
  needs a step-up token (minted only after a PIN / fingerprint) for every Trading, Finance and
  Settings write, a lapsed or revoked one is refused, and the setting itself grants nothing.

Every file goes to a temp dir; nothing touches the real data/.
"""
import base64
import hashlib
import hmac
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import device_registry as dr  # noqa: E402
import security_api as sa  # noqa: E402

KEY = b"0123456789abcdef0123456789abcdef"


def mint(module: str, exp: float, ep: int = 0, key: bytes = KEY) -> str:
    body = base64.urlsafe_b64encode(json.dumps({"m": module, "sid": "s1", "exp": int(exp), "ep": ep}, separators=(",", ":")).encode()).rstrip(b"=").decode()
    tag = base64.urlsafe_b64encode(hmac.new(key, f"v1.{body}".encode(), hashlib.sha256).digest()).rstrip(b"=").decode()
    return f"v1.{body}.{tag}"


class _FakeNetworkLock(BaseHTTPMiddleware):
    """The device half of server.py's ZeroTrustMiddleware, against a temp devices.json."""

    def __init__(self, app, path: Path):
        super().__init__(app)
        self.path = path

    async def dispatch(self, request, call_next):
        sent = request.headers.get("authorization", "")
        sent = sent[7:].strip() if sent.lower().startswith("bearer ") else ""
        dev = dr.match(sent, path=self.path)
        if dev is None:
            return JSONResponse({"detail": "Gateway token required (network lock is on)."}, status_code=401)
        dr.seen(dev["id"], "100.84.0.5", request.headers.get("user-agent", ""), path=self.path)
        request.state.cc_device = dev
        return await call_next(request)


class RemoteReadinessTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.devices = root / "devices.json"
        self.sec = root / "security"
        self.sec.mkdir()
        (self.sec / "elevation.key").write_text(KEY.hex())
        # The desktop's "stay signed in while away" is on: the gateway must not care.
        (self.sec / "security.config.json").write_text(json.dumps({"alerts": {"enabled": False}, "session": {"staySignedInWhileAway": True}}))
        self._env = os.environ.get("AGENTIC_OS_SECURITY_DIR")
        os.environ["AGENTIC_OS_SECURITY_DIR"] = str(self.sec)
        dr._seen_at.clear()

        app = FastAPI()
        app.add_middleware(sa.StepUpMiddleware)
        app.add_middleware(_FakeNetworkLock, path=self.devices)
        app.include_router(dr.router)
        for path in ("/api/trading/mode", "/api/cc/c/income", "/api/cc/finance/statement-import"):
            app.add_api_route(path, lambda: {"ok": True}, methods=["POST"])
        app.add_api_route("/api/cc/config", lambda: {"ok": True}, methods=["PUT"])
        app.add_api_route("/api/cc/c/notes", lambda: {"ok": True}, methods=["POST"])
        self.client = TestClient(app)  # host "testclient": not loopback, like the phone on the mesh

        self.phone, self.token = dr.add("Galaxy S22", "phone", path=self.devices)

    def tearDown(self):
        if self._env is None:
            os.environ.pop("AGENTIC_OS_SECURITY_DIR", None)
        else:
            os.environ["AGENTIC_OS_SECURITY_DIR"] = self._env
        self.tmp.cleanup()

    def auth(self, **extra):
        return {"Authorization": f"Bearer {self.token}", **extra}

    # ── item 5: the silent token check ────────────────────────────────────

    def test_a_live_phone_token_answers_who_it_is_and_records_activity(self):
        r = self.client.get("/api/devices/me", headers=self.auth())
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual((body["ok"], body["id"], body["kind"], body["scope"]), (True, self.phone["id"], "phone", None))
        self.assertNotIn("tokenHash", body)
        row = next(d for d in dr.listing(path=self.devices) if d["id"] == self.phone["id"])
        self.assertIsNotNone(row["lastSeen"], "the desktop counts this as Nic's activity")

    def test_a_signed_out_phone_gets_401_the_cue_for_pair_this_phone(self):
        self.assertTrue(dr.revoke(self.phone["id"], path=self.devices))
        self.assertEqual(self.client.get("/api/devices/me", headers=self.auth()).status_code, 401)
        self.assertEqual(self.client.get("/api/devices/me").status_code, 401, "no token at all")

    def test_tokens_have_no_lifetime(self):
        # A token minted long ago still works: nothing in the registry expires on its own.
        old, tok = dr.add("Old phone", "phone", now=1.0, path=self.devices)
        self.assertEqual(dr.match(tok, path=self.devices)["id"], old["id"])
        ls, ls_tok = dr.add_lockscreen(old, now=2.0, path=self.devices)
        self.assertEqual(dr.match(ls_tok, path=self.devices)["id"], ls["id"])

    # ── item 8: step-ups still required with the base session kept ──────────

    def test_a_signed_in_phone_still_needs_a_step_up_for_every_protected_write(self):
        for method, path in (("POST", "/api/trading/mode"), ("POST", "/api/cc/c/income"), ("POST", "/api/cc/finance/statement-import"), ("PUT", "/api/cc/config")):
            r = self.client.request(method, path, headers=self.auth(), json={})
            self.assertEqual(r.status_code, 423, f"{method} {path}")
            self.assertEqual(r.json()["detail"]["code"], "STEP_UP_REQUIRED")
        # An unprotected write passes on the phone's token alone.
        self.assertEqual(self.client.post("/api/cc/c/notes", headers=self.auth(), json={}).status_code, 200)

    def test_only_a_live_token_for_that_module_opens_it(self):
        good = mint("trading", time.time() + 60)
        self.assertEqual(self.client.post("/api/trading/mode", headers=self.auth(**{"X-CC-Elevation": good}), json={}).status_code, 200)
        lapsed = mint("trading", time.time() - 1)
        self.assertEqual(self.client.post("/api/trading/mode", headers=self.auth(**{"X-CC-Elevation": lapsed}), json={}).status_code, 423, "a lapsed step-up")
        other = mint("settings", time.time() + 60)
        self.assertEqual(self.client.post("/api/cc/c/income", headers=self.auth(**{"X-CC-Elevation": other}), json={}).status_code, 423, "per module")
        # Lock now / a revocation on the desktop bumps the epoch: every earlier token dies.
        (self.sec / "state.json").write_text(json.dumps({"epoch": 1, "hardLocked": False}))
        self.assertEqual(self.client.post("/api/trading/mode", headers=self.auth(**{"X-CC-Elevation": good}), json={}).status_code, 423)
        # The remote failsafe wins over everything.
        (self.sec / "state.json").write_text(json.dumps({"epoch": 1, "hardLocked": True}))
        r = self.client.post("/api/trading/mode", headers=self.auth(**{"X-CC-Elevation": mint("trading", time.time() + 60, 1)}), json={})
        self.assertEqual((r.status_code, r.json()["detail"]["code"]), (423, "HARD_LOCKED"))

    def test_a_lock_screen_token_cannot_reach_the_device_routes(self):
        # The lock-screen token is a device row with a scope: it is not counted as Nic's activity
        # by the desktop (Rust presence.rs) and server.py keeps it to lockscreen.allowed routes.
        import lockscreen

        self.assertFalse(lockscreen.allowed("GET", "/api/devices/me"))
        self.assertFalse(lockscreen.allowed("POST", "/api/devices/lockscreen-token"))


if __name__ == "__main__":
    unittest.main()
