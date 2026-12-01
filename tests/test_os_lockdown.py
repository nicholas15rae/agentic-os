"""The phone's kill switch (mobile pass unit 0): POST /api/os/lockdown asks the DESKTOP app to engage
its outbound lockdown through the inbox, waits for its answer and never fakes one.

- auth: behind the real ZeroTrustMiddleware (the phone needs the gateway token; a lock-screen token
  and off-mesh peers are refused);
- engage only: turning it off is refused (403 PC_ONLY), here and as an inbox `command`;
- fail safe and visible: no desktop app = 503 with nothing queued; a desktop that never claims it
  = 504 and the request is taken back (it can't engage later behind the phone's back);
- audited: every request, refusal and failure lands in the security audit chain with source "phone".

Every test runs against a temp cc.db and a temp security dir; a fake desktop answers the queue.

Run with: python -m pytest tests/test_os_lockdown.py
"""
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_os_inbox import IsolatedCC  # noqa: E402

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import command_center_api as cc  # noqa: E402
import os_api  # noqa: E402
import security_api  # noqa: E402

PC = ("127.0.0.1", 50000)
PHONE = ("100.72.14.3", 51000)  # a NetBird mesh peer
STRANGER = ("203.0.113.9", 4000)
TOKEN = "t0k3n-for-lockdown-tests"
AUTH = {"authorization": f"Bearer {TOKEN}"}


class FakeDesktop(threading.Thread):
    """Claims the lockdown command the way pipeline.rs does and answers it (or never claims it)."""

    def __init__(self, answer=None, claim=True, delay=0.05):
        super().__init__(daemon=True)
        self.answer, self.claim, self.delay = answer, claim, delay
        self.payloads = []
        self.stop = threading.Event()
        self.start()

    def run(self):
        while not self.stop.is_set():
            os_api._DESKTOP_SEEN["at"] = time.time()  # polling the inbox
            with cc._db_lock, cc.db() as c:
                r = c.execute("SELECT id, payload FROM os_queue WHERE kind='command' AND status='pending'").fetchone()
                if r and self.claim:
                    c.execute("UPDATE os_queue SET status='running', lease_until=?, claim_token='t' WHERE id=?", (time.time() + 300, r["id"]))
            if r and self.claim:
                self.payloads.append(json.loads(r["payload"]))
                os_api._notify_queue_change()
                time.sleep(self.delay)
                if self.answer is not None:
                    with cc._db_lock, cc.db() as c:
                        c.execute("UPDATE os_queue SET status=?, result=?, lease_until=NULL WHERE id=?", ("done" if self.answer.get("ok") else "error", json.dumps(self.answer), r["id"]))
                    os_api._notify_queue_change()
                return
            time.sleep(0.02)


class LockdownCase(unittest.TestCase):
    def setUp(self):
        self.iso = IsolatedCC().__enter__()
        self.addCleanup(self.iso.__exit__, None, None, None)
        self.sec = Path(tempfile.mkdtemp(prefix="agentic-os-sec-"))
        for p in (
            mock.patch.dict(os.environ, {"AGENTIC_OS_SECURITY_DIR": str(self.sec)}),
            mock.patch.object(security_api, "maybe_alert", lambda *a, **k: None),  # no real alert goes out
            mock.patch.object(security_api, "note_unknown_device", lambda *a, **k: None),
            mock.patch.object(os_api, "LOCKDOWN_WAIT_SECS", 1.5),
        ):
            p.start()
            self.addCleanup(p.stop)
        os_api._DESKTOP_SEEN.update(at=0.0, resultAt=0.0)
        import server  # noqa: F401  (heavy import: the real middleware)

        tok = self.iso.tmp / "gateway.token"
        tok.write_text(TOKEN, encoding="utf-8")
        p = mock.patch.object(server.ZeroTrustMiddleware, "TOKEN_FILE", tok)
        p.start()
        self.addCleanup(p.stop)
        app = FastAPI()
        app.add_middleware(server.ZeroTrustMiddleware)
        app.include_router(os_api.inbox_router)
        self.pc = TestClient(app, client=PC)
        self.phone = TestClient(app, client=PHONE)
        self.stranger = TestClient(app, client=STRANGER)

    def engage(self, body=None, client=None, headers=AUTH):
        return (client or self.phone).post("/api/os/lockdown", json=body if body is not None else {"engage": True, "source": "phone top bar"}, headers=headers)

    def audit(self):
        p = self.sec / "security_audit.jsonl"
        return [json.loads(ln) for ln in p.read_text(encoding="utf-8").splitlines() if ln.strip()] if p.exists() else []

    def queue(self):
        return self.iso.sql("SELECT kind, status, payload FROM os_queue")


class AuthTests(LockdownCase):
    def test_refused_without_a_valid_phone_token(self):
        desk = FakeDesktop(answer={"ok": True, "result": {"killSwitch": True}})
        self.addCleanup(desk.stop.set)
        self.assertEqual(self.engage(headers={}).status_code, 401)
        self.assertEqual(self.engage(headers={"authorization": "Bearer wrong"}).status_code, 401)
        self.assertEqual(self.engage(client=self.stranger).status_code, 403)
        self.assertEqual(self.queue(), [], "nothing reaches the PC without the token")

    def test_engages_with_a_valid_phone_token(self):
        desk = FakeDesktop(answer={"ok": True, "result": {"killSwitch": True, "computeMode": "local", "micEnabled": True}})
        self.addCleanup(desk.stop.set)
        r = self.engage()
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual((r.json()["engaged"], r.json()["killSwitch"]), (True, True))
        desk.join(2)
        # The desktop got an engage-only command naming where it came from.
        self.assertEqual(desk.payloads, [{"killSwitch": True, "lockdownSource": "phone top bar", "lockdownDevice": "shared"}])
        self.assertEqual([q["status"] for q in self.queue()], ["done"])
        # Audited with source "phone".
        rows = [a for a in self.audit() if a["event"] == "kill_switch_request"]
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0]["source"], rows[0]["detail"]["device"], rows[0]["detail"]["via"]), ("phone", "shared", "phone top bar"))

    def test_a_lock_screen_token_never_reaches_it(self):
        import lockscreen

        self.assertFalse(lockscreen.allowed("POST", "/api/os/lockdown"))
        self.assertFalse(lockscreen.allowed("POST", "/api/os/lockdown/"))

    def test_the_pc_on_loopback_reaches_it_too(self):
        desk = FakeDesktop(answer={"ok": True, "result": {"killSwitch": True}})
        self.addCleanup(desk.stop.set)
        r = self.engage(client=self.pc, headers={})
        self.assertEqual(r.status_code, 200, r.text)


class EngageOnlyTests(LockdownCase):
    def test_disengage_is_refused_and_audited(self):
        desk = FakeDesktop(answer={"ok": True, "result": {"killSwitch": False}})
        self.addCleanup(desk.stop.set)
        r = self.engage({"engage": False})
        self.assertEqual(r.status_code, 403, r.text)
        self.assertEqual(r.json()["detail"]["code"], "PC_ONLY")
        self.assertIn("on the PC", r.json()["detail"]["message"])
        self.assertEqual(self.queue(), [], "nothing is queued for the PC")
        refused = [a for a in self.audit() if a["event"] == "kill_switch_refused"]
        self.assertEqual((len(refused), refused[0]["source"], refused[0]["outcome"]), (1, "phone", "failure"))

    def test_an_inbox_command_cannot_turn_it_off_either(self):
        r = self.phone.post("/api/os/inbox", json={"kind": "command", "payload": {"killSwitch": False}}, headers=AUTH)
        self.assertEqual(r.status_code, 403, r.text)
        self.assertEqual(r.json()["detail"]["code"], "PC_ONLY")
        r = self.phone.post("/api/os/inbox", json={"kind": "command", "payload": {"killSwitch": True}}, headers=AUTH)
        self.assertEqual(r.status_code, 200, r.text)  # engaging stays open (the HUD's path)

    def test_a_desktop_that_says_it_is_still_off_is_not_reported_as_engaged(self):
        desk = FakeDesktop(answer={"ok": True, "result": {"killSwitch": False}})
        self.addCleanup(desk.stop.set)
        r = self.engage()
        self.assertEqual(r.status_code, 502, r.text)
        self.assertEqual(r.json()["detail"]["code"], "PC_REFUSED")

    def test_a_desktop_error_is_passed_on(self):
        desk = FakeDesktop(answer={"ok": False, "error": "os.json is read-only"})
        self.addCleanup(desk.stop.set)
        r = self.engage()
        self.assertEqual(r.status_code, 502, r.text)
        self.assertIn("os.json is read-only", r.json()["detail"]["message"])


class FailSafeTests(LockdownCase):
    def test_no_desktop_app_says_so_and_queues_nothing(self):
        os_api._DESKTOP_SEEN.update(at=time.time() - 3600)
        r = self.engage()
        self.assertEqual(r.status_code, 503, r.text)
        self.assertEqual(r.json()["detail"]["code"], "PC_UNREACHABLE")
        self.assertIn("NOT on", r.json()["detail"]["message"])
        self.assertEqual(self.queue(), [])
        failed = [a for a in self.audit() if a["event"] == "kill_switch_request"]
        self.assertEqual((failed[0]["outcome"], failed[0]["detail"]["reason"]), ("failure", "PC unreachable"))

    def test_a_desktop_that_never_claims_it_gets_it_taken_back(self):
        os_api._DESKTOP_SEEN.update(at=time.time())  # seen just now, then silent
        t0 = time.monotonic()
        r = self.engage()
        self.assertEqual(r.status_code, 504, r.text)
        self.assertEqual(r.json()["detail"]["code"], "PC_NO_ANSWER")
        self.assertLess(time.monotonic() - t0, 5)
        self.assertEqual([q["status"] for q in self.queue()], ["cancelled"], "it can't engage later behind the phone's back")

    def test_a_claimed_request_still_running_reads_pending(self):
        desk = FakeDesktop(answer=None)  # claims, never answers in time
        self.addCleanup(desk.stop.set)
        r = self.engage()
        self.assertEqual(r.status_code, 202, r.text)
        self.assertEqual(r.json(), {"engaged": False, "pending": True, "id": r.json()["id"]})
        self.assertEqual([q["status"] for q in self.queue()], ["running"])


if __name__ == "__main__":
    unittest.main()
