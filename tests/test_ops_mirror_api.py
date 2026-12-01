"""Operations mirror (ops_mirror_api.py /api/ops/mirror), mobile pass 12-01 item 4.

- the desktop (loopback, app origin or none, JSON) PUTs the snapshot; the phone GETs it
- the phone, even with the gateway token, can't write it; a tunnel on loopback can't either
- a foreign Origin (a page in a browser on the PC) and text/plain bodies are refused
- shape checks, the 512 KB cap, the age, 404 before the first snapshot
- the gateway mounts the router behind the token middleware

Every test runs against a temp CC_DIR (IsolatedCC), never data/.

Run with: python -m pytest tests/test_ops_mirror_api.py -q -p no:cacheprovider
"""
import os
import sys
import tempfile

if "command_center_api" not in sys.modules:
    os.environ["CC_DATA_DIR"] = tempfile.mkdtemp(prefix="agentic-os-cc-import-")

import json  # noqa: E402
import time  # noqa: E402
import unittest  # noqa: E402
from pathlib import Path  # noqa: E402
from unittest import mock  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_os_inbox import IsolatedCC  # noqa: E402

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import ops_mirror_api  # noqa: E402

os.environ.pop("CC_DATA_DIR", None)

PC = ("127.0.0.1", 50000)
PHONE = ("100.72.14.3", 51000)
TOKEN = "t0k3n-for-tests"


def business(bid, name, status="active"):
    return {"businessId": bid, "displayName": name, "status": status, "aliases": [], "crossDomainBlocklist": []}


def snapshot(**extra):
    return {
        "businesses": [business("acting", "Acting"), business("trades_contracting", "Trades"), business("supplements_ecom", "Supplements")],
        "review": {"pending": 2, "groups": [], "recentlyResolved": [], "integrity": None},
        "audit": {"rows": [], "chain": {"ok": True, "rows": 12}},
        "integrity": {"failClosed": None, "files": []},
        "settings": {"config": {"digestHour": 9, "threshold": 10, "webhookEnabled": False}, "webhookConfigured": False, "webhookHost": None},
        "errors": {},
        "publishedAtMs": int(time.time() * 1000),
        **extra,
    }


class MirrorCase(unittest.TestCase):
    def setUp(self):
        self.iso = IsolatedCC().__enter__()
        self.addCleanup(self.iso.__exit__, None, None, None)
        app = FastAPI()
        app.include_router(ops_mirror_api.router)
        self.pc = TestClient(app, client=PC)
        self.phone = TestClient(app, client=PHONE)

    def put(self, body=None, client=None, headers=None):
        data = body if isinstance(body, (str, bytes)) else json.dumps(body if body is not None else snapshot())
        return (client or self.pc).put("/api/ops/mirror", content=data, headers={"content-type": "application/json", **(headers or {})})


class MirrorTests(MirrorCase):
    def test_404_before_the_first_snapshot(self):
        r = self.phone.get("/api/ops/mirror")
        self.assertEqual(r.status_code, 404)
        self.assertEqual(r.json()["detail"], "no snapshot")

    def test_the_desktop_publishes_and_the_phone_reads_all_three_businesses(self):
        self.assertEqual(self.put().status_code, 200)
        r = self.phone.get("/api/ops/mirror")
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertEqual([b["businessId"] for b in body["snapshot"]["businesses"]], ["acting", "trades_contracting", "supplements_ecom"])
        self.assertEqual(body["snapshot"]["review"]["pending"], 2)
        self.assertTrue(body["snapshot"]["audit"]["chain"]["ok"])
        self.assertLessEqual(body["ageS"], 2)
        self.assertTrue((self.iso.tmp / "ops-mirror.json").exists())

    def test_a_newer_snapshot_replaces_the_old_one(self):
        self.put()
        self.put(snapshot(businesses=[business("acting", "Acting", "archived")]))
        bs = self.phone.get("/api/ops/mirror").json()["snapshot"]["businesses"]
        self.assertEqual(bs, [business("acting", "Acting", "archived")])

    def test_age_counts_from_when_the_pc_built_it(self):
        self.put(snapshot(publishedAtMs=int(time.time() * 1000) - 90_000))
        self.assertGreaterEqual(self.phone.get("/api/ops/mirror").json()["ageS"], 89)

    def test_the_phone_is_never_a_writer(self):
        r = self.put(client=self.phone, headers={"authorization": f"Bearer {TOKEN}"})
        self.assertEqual(r.status_code, 403)
        self.assertFalse((self.iso.tmp / "ops-mirror.json").exists())

    def test_a_tunnel_on_loopback_is_not_the_pc(self):
        self.assertEqual(self.put(headers={"x-forwarded-for": "203.0.113.9"}).status_code, 403)

    def test_cross_site_writes_are_refused(self):
        self.assertEqual(self.put(headers={"origin": "https://evil.example"}).status_code, 403)
        r = self.pc.put("/api/ops/mirror", content=json.dumps(snapshot()), headers={"content-type": "text/plain"})
        self.assertEqual(r.status_code, 415)
        self.assertEqual(self.put(headers={"origin": "http://tauri.localhost"}).status_code, 200)

    def test_shape_checks(self):
        bad = [
            "not json",
            json.dumps([]),
            json.dumps(snapshot(businesses="three")),
            json.dumps(snapshot(businesses=[{"displayName": "no id"}])),
            json.dumps(snapshot(review=["x"])),
            json.dumps(snapshot(errors={"review": 5})),
            json.dumps(snapshot(publishedAtMs=0)),
            json.dumps(snapshot(publishedAtMs=True)),
            json.dumps(snapshot(businesses=[business(f"b{i}", "B") for i in range(ops_mirror_api.MAX_BUSINESSES + 1)])),
        ]
        for body in bad:
            self.assertEqual(self.put(body).status_code, 400, body[:80])
        # null sections (a Rust command failed) are fine; its error rides along.
        self.assertEqual(self.put(snapshot(audit=None, errors={"audit": "the audit log isn't open"})).status_code, 200)

    def test_the_size_cap(self):
        big = snapshot(audit={"rows": [{"detail": "x" * 1000}] * 600, "chain": {"ok": True}})
        self.assertEqual(self.put(big).status_code, 413)


class AuthTests(MirrorCase):
    """The real ZeroTrustMiddleware in front (token file = network lock on)."""

    def setUp(self):
        super().setUp()
        import server  # noqa: F401

        self.server = server
        tok = self.iso.tmp / "gateway.token"
        tok.write_text(TOKEN, encoding="utf-8")
        p = mock.patch.object(server.ZeroTrustMiddleware, "TOKEN_FILE", tok)
        p.start()
        self.addCleanup(p.stop)
        app = FastAPI()
        app.add_middleware(server.ZeroTrustMiddleware)
        app.include_router(ops_mirror_api.router)
        self.pc = TestClient(app, client=PC)
        self.phone = TestClient(app, client=PHONE)

    def test_the_gateway_mounts_the_router(self):
        self.assertIn("/api/ops/mirror", set(self.server.app.openapi()["paths"]))

    def test_the_phone_needs_the_token_to_read(self):
        self.put()
        self.assertEqual(self.phone.get("/api/ops/mirror").status_code, 401)
        r = self.phone.get("/api/ops/mirror", headers={"authorization": f"Bearer {TOKEN}"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.json()["snapshot"]["businesses"]), 3)


if __name__ == "__main__":
    unittest.main()
