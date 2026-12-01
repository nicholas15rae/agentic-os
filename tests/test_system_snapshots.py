"""Rolling system snapshots + what-happened reports (system_snapshots.py).

Every source is a fake: no network, no netbird CLI, no real data/snapshots folder (a temp dir).
Run with: python tests/test_system_snapshots.py
"""
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import system_snapshots as ss  # noqa: E402

SECRET = "sk_live_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6"
PROVIDERS = {
    "providers": [
        {"id": "lmstudio", "label": "Bionic", "kind": "local", "baseUrl": "http://127.0.0.1:1234/v1"},
        {"id": "whisper", "label": "Whisper", "kind": "stt", "engine": "whispercpp", "baseUrl": "http://127.0.0.1:8178/inference"},
        {"id": "n8n", "label": "n8n", "kind": "n8n", "baseUrl": "http://127.0.0.1:5678"},
        {"id": "eleven", "label": "ElevenLabs", "kind": "tts", "engine": "elevenlabs", "baseUrl": "https://api.elevenlabs.io/v1", "needsKey": True},
        {"id": "droplet", "label": "Droplet", "kind": "cloud", "baseUrl": "http://100.84.1.2:8000/v1"},
    ]
}
OS_ON = {"droplet": {"enabled": True, "modelUrl": "http://100.84.1.2:8000/v1"}, "privacy": {"killSwitch": False}}


def fake_get(down=()):
    calls = []

    def get(url, timeout):
        calls.append(url)
        if any(d in url for d in down):
            return False, "URLError", None
        return True, "HTTP 200", 12

    get.calls = calls
    return get


def sources(down=(), os_cfg=OS_ON, crash=None, devices=None, peers=None):
    return ss.Sources(
        stats=lambda: {"hostname": "Mortadella", "cpuPct": 12.5, "cpuTempC": None, "memUsedMb": 9000, "memTotalMb": 32000, "gpu": {"name": "RTX 3060", "utilPct": 40, "vramUsedMb": 7000, "vramTotalMb": 12288, "tempC": 61}},
        providers=lambda: PROVIDERS,
        os_cfg=lambda: os_cfg,
        get=fake_get(down),
        netbird=lambda: {"state": "up", "detail": "ok", "peers": peers if peers is not None else [{"name": "s22", "ip": "100.84.9.9", "status": "connected", "path": "P2P"}]},
        devices=lambda: devices if devices is not None else [{"kind": "phone", "name": "S22", "lastSeen": time.time() - 60, "lastIp": "100.84.9.9"}],
        models_jobs=lambda: ({"loaded": ["qwen/qwen3.5-9b"], "engine": {"enabled": False}}, []),
        ibkr=lambda: {"state": "down", "detail": "trading bridge not running"},
        crash_log=lambda since: list(crash or []),
        cred_names=lambda: {"eleven@api.elevenlabs.io"},
    )


class Tmp(unittest.TestCase):
    def setUp(self):
        self._td = tempfile.TemporaryDirectory()
        self._old = ss.DIR
        ss.configure(Path(self._td.name))

    def tearDown(self):
        ss.configure(self._old)
        self._td.cleanup()


class PureTests(unittest.TestCase):
    def test_redact_strips_secrets_urls_and_mesh_ips(self):
        out = ss.redact(f"failed token={SECRET} at http://100.84.1.2:8000/v1?key=abc peer 100.84.9.9 Bearer abcdefghijkl")
        self.assertNotIn(SECRET, out)
        self.assertNotIn("100.84", out)
        self.assertNotIn("http", out)
        self.assertNotIn("abcdefghijkl", out)

    def test_trim_caps_count_and_bytes_oldest_first(self):
        rows = [{"i": i, "pad": "x" * 50} for i in range(10)]
        self.assertEqual([json.loads(x)["i"] for x in ss.trim(rows, 3, 10_000)], [7, 8, 9])
        small = ss.trim(rows, 10, 200)
        self.assertLessEqual(sum(len(x) + 1 for x in small), 200)
        self.assertEqual(json.loads(small[-1])["i"], 9)

    def test_detect_outage(self):
        now = 1_000_000.0
        self.assertIsNone(ss.detect_outage(now - 5000, None, now, now - 100), "no marker = clean stop, no report")
        pc = ss.detect_outage(now - 5000, {"startedAt": now - 9000}, now, now - 600)
        self.assertEqual(pc["kind"], "pc-restart")
        self.assertIn("nothing was recorded", pc["what"])
        gw = ss.detect_outage(now - 200, {"startedAt": now - 9000}, now, now - 86400)
        self.assertEqual(gw["kind"], "gateway-stop")
        self.assertNotIn("nothing was recorded", gw["what"], "a short gap isn't called out")
        self.assertEqual(gw["downAt"], now - 200)
        self.assertIn("killed or it crashed", gw["what"])

    def test_detect_outage_marker_newer_than_last_snapshot(self):
        """The run died before its first snapshot: down since this run's start, not the old snapshot."""
        now = 1_000_000.0
        o = ss.detect_outage(now - 3 * 86400, {"startedAt": now - 120}, now, now - 7 * 86400)
        self.assertEqual(o["downAt"], now - 120)
        self.assertEqual(o["kind"], "gateway-stop", "the PC booted long before this run started")
        self.assertNotIn("nothing was recorded", o["what"])

    def test_detect_outage_planned_restart(self):
        now = 1_000_000.0
        planned = ss.detect_outage(now - 400, {"startedAt": now - 9000}, now, now - 100, planned_at=now - 300)
        self.assertTrue(planned["planned"])
        self.assertIn("on purpose", planned["what"])
        unplanned = ss.detect_outage(now - 400, {"startedAt": now - 9000}, now, now - 100, planned_at=now - 50_000)
        self.assertFalse(unplanned["planned"], "an older planned restart doesn't explain this one")
        self.assertIn("power cut", unplanned["what"])
        r = ss.start_report(planned, None, {"connectors": []}, now, [])
        self.assertEqual(r["title"], "Mortadella was restarted")
        gw = ss.detect_outage(now - 200, {"startedAt": now - 9000}, now, now - 86400)
        self.assertEqual(ss.start_report(gw, None, {}, now, [])["title"], "The gateway restarted without a clean shutdown")
        self.assertEqual(ss.start_report(gw, None, {}, now, [{"at": 1, "source": "x", "text": "y"}])["title"], "The gateway restarted after a crash")

    def test_parse_event_time(self):
        xml = "<Event><System><TimeCreated SystemTime='2026-11-30T10:00:00.5000000Z'/></System></Event>"
        from datetime import datetime, timezone

        self.assertAlmostEqual(ss.parse_event_time(xml), datetime(2026, 11, 30, 10, tzinfo=timezone.utc).timestamp() + 0.5)
        self.assertIsNone(ss.parse_event_time(""))

    def test_panic_entries_since_and_redacted(self):
        t0 = time.mktime(time.strptime("2026-11-29 10:00:00", "%Y-%m-%d %H:%M:%S"))
        text = (
            "2026-11-29 09:00:00.100 pid=1 thread=main old panic\n"
            f"2026-11-29 11:00:00.250 pid=2 thread=tokio panicked at src/x.rs:1: bad token={SECRET}\n"
            "garbage line\n"
        )
        out = ss.panic_entries(text, t0)
        self.assertEqual(len(out), 1)
        self.assertIn("tokio", out[0]["text"])
        self.assertNotIn(SECRET, out[0]["text"])

    def test_watchdog_entries(self):
        rows = [
            {"at": "2026-11-29 11:00:00", "event": "watching"},
            {"at": "2026-11-29 11:01:00", "event": "restarted", "model": "D:\\models\\tony.gguf", "health": "ok"},
            {"at": "2026-11-29 11:02:00", "event": "gave-up", "restarts": 3},
        ]
        out = ss.watchdog_entries(rows, 0)
        self.assertEqual([e["gaveUp"] for e in out], [False, True])
        self.assertIn("tony.gguf", out[0]["text"])
        self.assertNotIn("D:\\models", out[0]["text"])

    def test_phone_link(self):
        now = time.time()
        self.assertEqual(ss.phone_link([], [], now)["state"], "unknown")
        devs = [{"kind": "phone", "name": "S22", "lastSeen": now - 3600 * 5, "lastIp": "100.84.9.9"}, {"kind": "phone", "name": "lock", "scope": "lockscreen"}]
        down = ss.phone_link(devs, [{"ip": "100.84.9.9", "status": "idle", "path": None}], now)
        self.assertEqual(down["state"], "down")
        up = ss.phone_link(devs, [{"ip": "100.84.9.9", "status": "connected", "path": "Relayed"}], now)
        self.assertEqual(up["state"], "up")
        self.assertIn("Relayed", up["detail"])
        self.assertNotIn("100.84", json.dumps(up), "no mesh IP in the snapshot")

    def test_compare(self):
        def snap(**up):
            return {"services": [{"label": k, "up": v} for k, v in up.items()], "connectors": [{"label": "ComfyUI", "state": "down"}], "droplet": {"state": "off"}}

        before = snap(Bionic=True, Whisper=True, n8n=False)
        after = snap(Bionic=True, Whisper=False, n8n=True)
        back, needs, still = ss.compare(before, after)
        self.assertEqual(back, ["n8n"], "only what was down before and is up now came back; Bionic never went down")
        self.assertEqual(needs, ["Whisper"], "up before and down now; 'off' (Nic's switch) is never listed")
        self.assertEqual(still, ["ComfyUI"], "down in both (idle by design) is not 'needs you'")
        back, needs, still = ss.compare(before, after, all_went_down=True)
        self.assertEqual(back, ["Bionic", "n8n"], "after a PC restart everything up again came back")
        self.assertEqual(ss.compare(None, after)[1], ["ComfyUI", "Whisper"], "nothing to compare with: everything down needs a look")
        partial = {"services": [], "connectors": [{"label": "IBKR / TWS", "state": "partial"}]}
        down = {"services": [], "connectors": [{"label": "IBKR / TWS", "state": "down"}]}
        self.assertEqual(ss.compare(partial, down)[1], ["IBKR / TWS"], "worse than before needs Nic")
        self.assertEqual(ss.compare(down, partial)[2], ["IBKR / TWS"])


class CollectTests(Tmp):
    def test_collect_shape_and_no_secrets(self):
        snap = ss.collect(sources(down=("8178",)), now=1_000.0)
        self.assertEqual(snap["mortadella"]["gpu"]["tempC"], 61)
        self.assertEqual({c["id"] for c in snap["connectors"]}, ss.CONNECTOR_IDS)
        st = {c["id"]: c["state"] for c in snap["connectors"]}
        self.assertEqual(st["whisper"], "down")
        self.assertEqual(st["engine"], "up")
        self.assertEqual(st["ibkr"], "down")
        self.assertEqual(st["elevenlabs"], "configured")
        self.assertEqual(st["gmail"], "unknown")
        self.assertEqual(snap["droplet"]["state"], "up")
        self.assertEqual(snap["phone"]["state"], "up")
        blob = json.dumps(snap)
        for leak in ("http://", "https://", "100.84.", SECRET):
            self.assertNotIn(leak, blob)
        self.assertLess(len(blob), 8_000, "a snapshot stays small")

    def test_droplet_off_or_kill_switch_is_never_contacted(self):
        for cfg in ({"droplet": {"enabled": False, "modelUrl": "http://100.84.1.2:8000/v1"}}, {"droplet": {"enabled": True, "modelUrl": "http://100.84.1.2:8000/v1"}, "privacy": {"killSwitch": True}}):
            src = sources(os_cfg=cfg)
            snap = ss.collect(src)
            self.assertEqual(snap["droplet"]["state"], "off")
            self.assertFalse([u for u in src.get.calls if "100.84" in u], "the droplet is not contacted")

    def test_remote_providers_are_not_probed(self):
        src = sources()
        ss.collect(src)
        self.assertFalse([u for u in src.get.calls if "elevenlabs" in u], "a cloud service is never called")

    def test_store_rotates(self):
        old = ss.MAX_SNAPSHOTS
        ss.MAX_SNAPSHOTS = 3
        try:
            for i in range(5):
                ss.append_snapshot({"at": i})
            self.assertEqual([s["at"] for s in ss.read_snapshots()], [2, 3, 4])
            self.assertEqual(ss.last_snapshot()["at"], 4)
        finally:
            ss.MAX_SNAPSHOTS = old

    def test_marker_roundtrip(self):
        self.assertIsNone(ss.read_marker())
        ss.write_marker(123.0)
        self.assertEqual(ss.read_marker()["startedAt"], 123.0)
        ss.stop()
        self.assertIsNone(ss.read_marker(), "a clean stop removes the marker")


class ReportTests(Tmp):
    def test_tick_after_unclean_exit_builds_start_report(self):
        before = ss.collect(sources(), now=1_000.0)
        outage = ss.detect_outage(1_000.0, {"startedAt": 500.0}, 9_000.0, 8_000.0)
        crash = [{"at": 990.0, "source": "desktop app panic.log", "text": "thread main: WebView2 failed"}]
        snap, reports = ss.tick(before, outage, before, sources(down=("8178",), crash=crash), now=9_000.0)
        self.assertEqual(len(reports), 1)
        r = reports[0]
        self.assertEqual(r["kind"], "pc-restart")
        self.assertIn("Whisper", r["needsNic"])
        self.assertIn("Bionic", r["recovered"])
        self.assertEqual(r["crashLog"][0]["text"], "thread main: WebView2 failed")
        self.assertIn("Needs you: ", r["oneLine"])
        self.assertEqual(ss.list_reports()[0]["id"], r["id"])
        text = ss.tony_text(r)
        self.assertIn("Last snapshot before it", text)
        self.assertIn("WebView2", text)

    def test_tick_without_outage_is_quiet_unless_panic_or_droplet_back(self):
        prev = ss.collect(sources(down=("100.84.1.2",)), now=1_000.0)
        self.assertEqual(prev["droplet"]["state"], "down")
        _, quiet = ss.tick(prev, None, None, sources(down=("100.84.1.2",)), now=1_300.0)
        self.assertEqual(quiet, [])
        _, back = ss.tick(prev, None, None, sources(), now=1_600.0)
        self.assertEqual([r["source"] for r in back], ["droplet"])
        crash = [{"at": 1_700.0, "source": "desktop app panic.log", "text": "boom"}]
        last = ss.last_snapshot()
        _, app = ss.tick(last, None, None, sources(crash=crash), now=1_900.0)
        self.assertEqual([r["kind"] for r in app], ["app-crash"])

    def test_reconnect_retries_dropped_once_and_dedups(self):
        calls = {"n": 0}
        base = sources()

        def flaky(url, timeout):
            if "8188" in url:
                calls["n"] += 1
                return (calls["n"] > 1), "URLError", None
            return True, "HTTP 200", 5

        base.get = flaky
        slept = []
        r = ss.reconnect_report("phone", 1_000.0, [{"id": "gmail", "state": "up", "detail": "ok"}, {"id": "evil", "state": "up"}], base, now=2_000.0, sleep=slept.append)
        self.assertEqual(slept, [ss.RETRY_DELAY_S], "one short wait, then one more health check")
        self.assertEqual(r["reconnectedOnRetry"], ["ComfyUI"])
        st = {c["id"]: c["state"] for c in r["connectors"]}
        self.assertEqual(st["gmail"], "up")
        self.assertNotIn("evil", st)
        self.assertIn("IBKR / TWS", r["needsNic"])
        self.assertIn("the phone", r["title"])
        again = ss.reconnect_report("app", None, [], base, now=2_030.0, sleep=slept.append)
        self.assertEqual(again["id"], r["id"], "a second reconnect within a minute returns the same report")

    def test_droplet_back_report_does_not_stand_in_for_a_reconnect_sweep(self):
        ss.add_report(ss.build_report("reconnect", "The droplet is reachable again", "w", None, None, None, [], 2_000.0, source="droplet"))
        r = ss.reconnect_report("app", 1_000.0, [], sources(), now=2_010.0, sleep=lambda s: None)
        self.assertEqual(r["source"], "app", "a fresh sweep, not the droplet's report")
        self.assertEqual(len(r["connectors"]), len(ss.CONNECTORS))

    def test_concurrent_reconnects_file_one_report(self):
        import threading

        gate = threading.Event()
        results = []

        def slow_sleep(_s):
            gate.wait(2)

        src = sources(down=("8188",))  # ComfyUI down: the sweep waits for its second check
        t1 = threading.Thread(target=lambda: results.append(ss.reconnect_report("app", None, [], src, now=5_000.0, sleep=slow_sleep)))
        t1.start()
        time.sleep(0.2)  # t1 holds the sweep
        t2 = threading.Thread(target=lambda: results.append(ss.reconnect_report("phone", None, [], src, now=5_001.0, sleep=lambda s: None)))
        t2.start()
        time.sleep(0.2)
        gate.set()
        t1.join(5)
        t2.join(5)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0]["id"], results[1]["id"], "the second caller waited and got the first report")
        self.assertEqual(len([r for r in ss.list_reports() if r["kind"] == "reconnect"]), 1)

    def test_mark_seen(self):
        r = ss.add_report(ss.build_report("reconnect", "t", "w", None, None, None, [], 1.0))
        self.assertTrue(ss.mark_seen(r["id"]))
        self.assertFalse(ss.mark_seen(r["id"]))
        self.assertTrue(ss.list_reports()[0]["seen"])


@unittest.skipUnless(sys.platform == "win32", "the stop scripts are Windows PowerShell")
class StopScriptMarkerTests(unittest.TestCase):
    """The stop / restart scripts force-kill the gateway, so they remove its run marker themselves
    (cc-common.ps1). Runs against a temp root and a dummy `server.py` this test starts itself."""

    COMMON = Path(__file__).resolve().parent.parent / "scripts" / "cc-common.ps1"

    def _ps(self, root: str, body: str) -> "subprocess.CompletedProcess":
        import subprocess

        # Both roots point at the temp dir, so the real data\snapshots is never touched.
        script = f". '{self.COMMON}'; $CC_ROOT = '{root}'; $GATEWAY_WORKDIR = '{root}'; {body}"
        return subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], capture_output=True, text=True, timeout=60)

    def _marker(self, root: Path, pid: int) -> Path:
        f = root / "data" / "snapshots" / "gateway.running"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps({"pid": pid, "startedAt": 1.0}), encoding="utf-8")
        return f

    def test_clear_marker_only_for_the_stopped_pid(self):
        with tempfile.TemporaryDirectory() as td:
            f = self._marker(Path(td), 4242)
            self._ps(td, "Clear-CcGatewayMarker @(1111)")
            self.assertTrue(f.exists(), "another gateway's marker stays")
            self._ps(td, "Clear-CcGatewayMarker @(1111, 4242)")
            self.assertFalse(f.exists())

    def test_stop_cc_tree_on_a_gateway_clears_its_marker(self):
        import subprocess

        with tempfile.TemporaryDirectory() as td:
            dummy = Path(td) / "server.py"
            dummy.write_text("import time\ntime.sleep(60)\n", encoding="utf-8")
            p = subprocess.Popen([sys.executable, str(dummy)], creationflags=0x0800_0000)
            try:
                f = self._marker(Path(td), p.pid)
                out = self._ps(td, f"Stop-CcTree {p.pid} 'test'")
                self.assertTrue(f.exists() is False, out.stderr)
            finally:
                p.kill()


class HttpTests(Tmp):
    def test_routes(self):
        app = FastAPI()
        app.include_router(ss.router)
        c = TestClient(app)
        self.assertEqual(c.get("/api/snapshots/latest").json(), {})
        ss.append_snapshot({"at": 5, "id": "a"})
        self.assertEqual(c.get("/api/snapshots?limit=5").json()["snapshots"][0]["at"], 5)
        r = ss.add_report(ss.build_report("reconnect", "t", "w", None, None, None, [], 1.0))
        self.assertEqual(c.get("/api/snapshots/reports").json()["reports"][0]["id"], r["id"])
        self.assertTrue(c.post(f"/api/snapshots/reports/{r['id']}/seen").json()["ok"])
        self.assertEqual(c.post("/api/snapshots/reports/zz/seen").status_code, 400)


if __name__ == "__main__":
    unittest.main()
