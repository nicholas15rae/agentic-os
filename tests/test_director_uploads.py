"""Phone -> PC media uploads for the Director's Staging Bin (director_upload_api.py).

Resumable 8 MiB chunks over the gateway: begin (idempotent on clientKey), PUT ?offset=, status,
cancel, finish. Runs against an in-process gateway with a temp cc store (IsolatedCC), a temp
security folder and a temp audit file; free disk space is injected.

Run with: python tests/run_all.py "test_director_upload*.py"
"""
import json
import os
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_os_inbox import GatewayCase  # noqa: E402

import director_upload_api as du  # noqa: E402
import lockscreen  # noqa: E402

GB = 1024 ** 3
MP4 = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 8
BASE = "/api/director/uploads"


def mp4_bytes(n: int) -> bytes:
    return (MP4 + bytes(range(256)) * (n // 256 + 1))[:n]


class PureTests(unittest.TestCase):
    def test_slugs_names_and_types_match_media_rs(self):
        for good in ("self-tape-sam", "a", "x" * 48, "2026-reel"):
            self.assertTrue(du.valid_slug(good), good)
        for bad in ("", "-a", "A", "a b", "a/b", "..", "x" * 49, None, 5):
            self.assertFalse(du.valid_slug(bad), bad)
        self.assertEqual(du.safe_file_name(r"..\..\evil:name?.mp4"), "evil_name_.mp4")
        self.assertEqual(du.safe_file_name("C:/clips/take 1.MOV"), "take 1.MOV")
        self.assertEqual(du.safe_file_name("..."), "media")
        long = du.safe_file_name("a" * 200 + ".mp4")
        self.assertEqual((len(long), long[-4:]), (104, ".mp4"))
        self.assertEqual(du.kind_for_ext("mov"), "video")
        self.assertEqual(du.kind_for_ext("tif"), "image")
        self.assertEqual(du.kind_for_ext("opus"), "audio")
        self.assertIsNone(du.kind_for_ext("exe"))
        self.assertIsNone(du.kind_for_ext("gif"))

    def test_the_lists_are_media_rs_own(self):
        import re
        rs = (Path(__file__).resolve().parents[1] / "command center" / "src-tauri" / "src" / "commands" / "media.rs").read_text(encoding="utf-8")
        for const, mine in (("VIDEO_EXT", du.VIDEO_EXT), ("IMAGE_EXT", du.IMAGE_EXT), ("AUDIO_EXT", du.AUDIO_EXT), ("ROLES", du.ROLES)):
            block = re.search(rf"const {const}: \[&str; \d+\] = \[(.*?)\];", rs, re.S)
            self.assertIsNotNone(block, const)
            self.assertEqual(tuple(re.findall(r'"([a-z0-9]+)"', block.group(1))), mine, const)

    def test_the_sniff_checks_the_first_bytes(self):
        self.assertTrue(du.looks_like("mp4", MP4))
        self.assertFalse(du.looks_like("mp4", b"<html><body>"))
        self.assertTrue(du.looks_like("mov", b"\x00\x00\x00\x08wide...."))
        self.assertTrue(du.looks_like("webm", b"\x1a\x45\xdf\xa3...."))
        self.assertTrue(du.looks_like("jpg", b"\xff\xd8\xff\xe0"))
        self.assertTrue(du.looks_like("png", b"\x89PNG\r\n\x1a\n"))
        self.assertTrue(du.looks_like("wav", b"RIFF\x00\x00\x00\x00WAVE"))
        self.assertFalse(du.looks_like("wav", b"RIFF\x00\x00\x00\x00AVI "))
        self.assertTrue(du.looks_like("mp3", b"ID3\x04"))
        self.assertTrue(du.looks_like("flac", b"fLaC"))
        self.assertFalse(du.looks_like("png", b"MZ\x90\x00"))

    def test_a_lockscreen_token_never_reaches_the_routes(self):
        for m, p in (("POST", BASE), ("PUT", f"{BASE}/{'a' * 32}"), ("GET", f"{BASE}/{'a' * 32}"), ("POST", f"{BASE}/{'a' * 32}/finish"), ("DELETE", f"{BASE}/{'a' * 32}")):
            self.assertFalse(lockscreen.allowed(m, p), (m, p))


class UploadRouteTests(GatewayCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.sec = tempfile.TemporaryDirectory()
        cls._env = mock.patch.dict(os.environ, {"AGENTIC_OS_SECURITY_DIR": cls.sec.name})
        cls._env.start()
        cls.audit = Path(cls.sec.name) / "audit.log"
        cls._audit = mock.patch.object(du, "AUDIT_FILE", cls.audit)
        cls._audit.start()

    @classmethod
    def tearDownClass(cls):
        cls._audit.stop()
        cls._env.stop()
        cls.sec.cleanup()
        super().tearDownClass()

    def setUp(self):
        self.free = 500 * GB
        self._free = mock.patch.object(du, "free_bytes", side_effect=lambda _p: self.free)
        self._free.start()
        state = Path(self.sec.name) / "state.json"
        if state.exists():
            state.unlink()
        d = du.upload_dir()
        if d.is_dir():
            for p in d.iterdir():
                p.unlink()

    def tearDown(self):
        self._free.stop()

    # ── helpers ──
    def raw(self, method, path, body=b"", headers=None):
        req = urllib.request.Request(self.h.base_url + path, data=body if method in ("PUT", "POST") else None, method=method, headers={"Content-Type": "application/octet-stream", **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                return r.status, json.loads(r.read() or b"null")
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                return e.code, json.loads(raw)
            except ValueError:
                return e.code, raw.decode("utf-8", "replace")

    def begin(self, **over):
        body = {"slug": "self-tape", "name": "take 1.mp4", "size": 20, "mime": "video/mp4", "role": "clip", "clientKey": "take1-20-1700"}
        body.update(over)
        return self.api("POST", BASE, body)

    def put(self, uid, offset, data):
        return self.raw("PUT", f"{BASE}/{uid}?offset={offset}", data)

    # ── tests ──
    def test_a_whole_upload_in_pieces_then_finish(self):
        data = mp4_bytes(20)
        s, b = self.begin()
        self.assertEqual(s, 200, b)
        uid = b["uploadId"]
        self.assertRegex(uid, r"^[0-9a-f]{32}$")
        self.assertEqual((b["received"], b["total"], b["state"], b["chunkBytes"]), (0, 20, "open", 8 * 1024 * 1024))
        self.assertEqual(self.put(uid, 0, data[:8]), (200, {"received": 8, "total": 20}))
        self.assertEqual(self.put(uid, 8, data[8:]), (200, {"received": 20, "total": 20}))
        s, st = self.api("GET", f"{BASE}/{uid}")
        self.assertEqual((s, st["received"], st["state"]), (200, 20, "open"))
        s, f = self.api("POST", f"{BASE}/{uid}/finish")
        self.assertEqual((s, f["state"], f["received"]), (200, "complete", 20), f)
        part = du.upload_dir() / f"{uid}.part"
        self.assertEqual(part.read_bytes(), data)
        meta = json.loads((du.upload_dir() / f"{uid}.json").read_text(encoding="utf-8"))
        self.assertEqual((meta["slug"], meta["name"], meta["role"], meta["state"], meta["device"]), ("self-tape", "take 1.mp4", "clip", "complete", "local"))
        # finish again is harmless; a late piece is told where it stands
        self.assertEqual(self.api("POST", f"{BASE}/{uid}/finish")[0], 200)
        s, b = self.put(uid, 20, b"x")
        self.assertEqual((s, b["received"]), (409, 20))
        log = self.audit.read_text(encoding="utf-8")
        self.assertIn("director_upload_begin", log)
        self.assertIn("director_upload_finish", log)
        self.assertNotIn("Bearer", log)

    def test_a_wrong_offset_says_where_to_carry_on_and_gaps_and_overruns_are_refused(self):
        data = mp4_bytes(20)
        uid = self.begin()[1]["uploadId"]
        self.assertEqual(self.put(uid, 0, data[:5])[0], 200)
        # a gap (the phone thinks it sent more) and a repeat (the phone missed the answer): 409 + received
        for off in (10, 0, 4):
            s, b = self.put(uid, off, data[off:off + 5])
            self.assertEqual((s, b["received"]), (409, 5), off)
        # resume from the returned offset
        self.assertEqual(self.put(uid, 5, data[5:12])[1]["received"], 12)
        # past the declared size
        s, b = self.put(uid, 12, data[12:] + b"extra")
        self.assertEqual(s, 400, b)
        self.assertEqual(self.api("GET", f"{BASE}/{uid}")[1]["received"], 12)
        # empty piece, no offset
        self.assertEqual(self.put(uid, 12, b"")[0], 400)
        self.assertEqual(self.raw("PUT", f"{BASE}/{uid}", b"abc")[0], 400)
        # finish before the whole file is there
        s, b = self.api("POST", f"{BASE}/{uid}/finish")
        self.assertEqual((s, b["detail"]["received"]), (409, 12))

    def test_a_piece_over_9_mib_is_refused(self):
        uid = self.begin(size=10 * 1024 * 1024)[1]["uploadId"]
        s, b = self.put(uid, 0, b"\0" * (9 * 1024 * 1024 + 1))
        self.assertEqual(s, 413, b)
        self.assertEqual(self.api("GET", f"{BASE}/{uid}")[1]["received"], 0)

    def test_the_same_file_picked_again_resumes(self):
        data = mp4_bytes(20)
        a = self.begin()[1]
        self.put(a["uploadId"], 0, data[:7])
        s, b = self.begin(role="slate")
        self.assertEqual((s, b["uploadId"], b["received"]), (200, a["uploadId"], 7))
        meta = json.loads((du.upload_dir() / f"{a['uploadId']}.json").read_text(encoding="utf-8"))
        self.assertEqual(meta["role"], "slate")
        # another key, another project or another size is a new upload
        self.assertNotEqual(self.begin(clientKey="other")[1]["uploadId"], a["uploadId"])
        self.assertNotEqual(self.begin(slug="another")[1]["uploadId"], a["uploadId"])
        self.assertNotEqual(self.begin(size=21)[1]["uploadId"], a["uploadId"])
        # no key: always new
        self.assertNotEqual(self.begin(clientKey=None)[1]["uploadId"], self.begin(clientKey=None)[1]["uploadId"])

    def test_bad_ids_and_traversal_are_refused(self):
        for uid in ("0" * 31, "0" * 33, "G" * 32, "A" * 32, "..%5C..%5Csecret", "%2E%2E"):
            s, _ = self.api("GET", f"{BASE}/{uid}")
            self.assertIn(s, (400, 404), uid)
            s, _ = self.put(uid, 0, b"x")
            self.assertIn(s, (400, 404, 405), uid)
        s, b = self.api("GET", f"{BASE}/{'0' * 32}")
        self.assertEqual(s, 404)
        self.assertIn("Add the file again", b["detail"]["message"])
        # nothing escaped the upload folder
        self.assertFalse((du.upload_dir().parent / "secret").exists())

    def test_refused_names_types_slugs_roles_and_sizes(self):
        for over, code in (
            ({"slug": "../x"}, 400), ({"slug": "Self-Tape"}, 400), ({"slug": "-a"}, 400),
            ({"name": "virus.exe"}, 400), ({"name": "clip.gif"}, 400), ({"name": ""}, 400), ({"name": "noext"}, 400),
            ({"role": "director"}, 400), ({"size": 0}, 400), ({"size": -5}, 400), ({"size": "20"}, 400), ({"size": True}, 400),
            ({"size": 8 * GB + 1}, 413), ({"clientKey": "has space"}, 400), ({"mime": 5}, 400),
        ):
            s, b = self.begin(**over)
            self.assertEqual(s, code, (over, b))
            self.assertIsInstance(b["detail"]["message"], str)
        # a path in the name only keeps the file name
        s, b = self.begin(name="..\\..\\Windows\\take.mov", clientKey=None)
        self.assertEqual(s, 200, b)
        meta = json.loads((du.upload_dir() / f"{b['uploadId']}.json").read_text(encoding="utf-8"))
        self.assertEqual(meta["name"], "take.mov")

    def test_the_disk_guard(self):
        self.free = 10 * GB + 10
        s, b = self.begin(size=20)
        self.assertEqual((s, b["detail"]["message"]), (507, du.NO_ROOM_MESSAGE))
        self.free = 500 * GB
        held = [self.begin(size=8 * GB, clientKey=k)[1]["uploadId"] for k in ("a", "b", "c")]
        self.assertEqual(len(set(held)), 3)
        s, b = self.begin(size=7 * GB, clientKey="d")
        self.assertEqual((s, b["detail"]["message"]), (507, du.TOO_MANY_MESSAGE))
        self.assertEqual(self.begin(size=9 * GB, clientKey="x")[0], 413)  # over 8 GB on its own
        self.assertEqual(self.begin(size=6 * GB, clientKey="e")[0], 200)  # exactly 30 GB held
        # resuming one already held is never refused
        self.assertEqual(self.begin(size=8 * GB, clientKey="a")[1]["uploadId"], held[0])
        for uid in held:
            self.api("DELETE", f"{BASE}/{uid}")
        # the disk filling up mid-upload stops the next piece
        uid = self.begin(size=20, clientKey="f")[1]["uploadId"]
        self.free = 10 * GB
        self.assertEqual(self.put(uid, 0, mp4_bytes(8))[0], 507)

    def test_finish_checks_the_file_on_disk(self):
        uid = self.begin(clientKey="junk")[1]["uploadId"]
        self.put(uid, 0, b"<html>not a video!!")
        self.put(uid, 19, b"!")
        s, b = self.api("POST", f"{BASE}/{uid}/finish")
        self.assertEqual(s, 400, b)
        self.assertIn("doesn't look like", b["detail"]["message"])
        self.assertFalse((du.upload_dir() / f"{uid}.part").exists())
        # a part file that lost bytes on disk
        data = mp4_bytes(20)
        uid = self.begin(clientKey="short")[1]["uploadId"]
        self.put(uid, 0, data)
        with open(du.upload_dir() / f"{uid}.part", "r+b") as f:
            f.truncate(10)
        s, b = self.api("POST", f"{BASE}/{uid}/finish")
        self.assertEqual(s, 400, b)
        self.assertIn("wrong size", b["detail"]["message"])

    def test_cancel_removes_both_files(self):
        uid = self.begin()[1]["uploadId"]
        self.put(uid, 0, mp4_bytes(5))
        s, b = self.api("DELETE", f"{BASE}/{uid}")
        self.assertEqual((s, b["removed"]), (200, True))
        self.assertEqual(list(du.upload_dir().glob(f"{uid}*")), [])
        self.assertEqual(self.api("GET", f"{BASE}/{uid}")[0], 404)
        self.assertEqual(self.api("DELETE", f"{BASE}/{uid}")[1]["removed"], False)
        self.assertIn("director_upload_cancel", self.audit.read_text(encoding="utf-8"))

    def test_the_sweep_drops_idle_and_unstaged_uploads(self):
        old = self.begin(clientKey="old")[1]["uploadId"]
        fresh = self.begin(clientKey="fresh")[1]["uploadId"]
        done = self.begin(clientKey="done")[1]["uploadId"]
        self.put(done, 0, mp4_bytes(20))
        self.api("POST", f"{BASE}/{done}/finish")
        now = time.time()
        # 47 h idle: kept; 49 h idle: gone; finished 25 h ago and never staged: gone
        for uid, field, age in ((old, "touched", 49 * 3600), (fresh, "touched", 47 * 3600), (done, "completedAt", 25 * 3600)):
            mp = du.upload_dir() / f"{uid}.json"
            m = json.loads(mp.read_text(encoding="utf-8"))
            m[field] = now - age
            mp.write_text(json.dumps(m), encoding="utf-8")
        stray = du.upload_dir() / f"{'f' * 32}.part"
        stray.write_bytes(b"x")
        os.utime(stray, (now - 49 * 3600, now - 49 * 3600))
        gone = du.sweep(now)
        self.assertEqual(set(gone), {old, done, "f" * 32})
        self.assertTrue((du.upload_dir() / f"{fresh}.part").exists())
        self.assertFalse((du.upload_dir() / f"{old}.json").exists())
        self.assertFalse(stray.exists())

    def test_finished_but_unstaged_uploads_count_as_held(self):
        # A finished file waits on the PC's disk until the desktop stages it: it counts too.
        uid = self.begin(size=20, clientKey="done")[1]["uploadId"]
        self.put(uid, 0, mp4_bytes(20))
        self.assertEqual(self.api("POST", f"{BASE}/{uid}/finish")[0], 200)
        mp = du.upload_dir() / f"{uid}.json"
        m = json.loads(mp.read_text(encoding="utf-8"))
        m["size"] = 25 * GB  # pretend it was a big one (only the meta is read for the total)
        mp.write_text(json.dumps(m), encoding="utf-8")
        s, b = self.begin(size=6 * GB, clientKey="next")
        self.assertEqual((s, b["detail"]["message"]), (507, du.TOO_MANY_MESSAGE))
        self.assertEqual(self.begin(size=5 * GB, clientKey="fits")[0], 200)

    def test_the_sweep_keeps_an_upload_touched_while_it_looked(self):
        uid = self.begin(clientKey="busy")[1]["uploadId"]
        mp = du.upload_dir() / f"{uid}.json"
        fresh = json.loads(mp.read_text(encoding="utf-8"))
        old = {**fresh, "touched": time.time() - 49 * 3600}
        # The sweep listed an old copy, but a piece arrived before it took the upload's lock.
        with mock.patch.object(du, "_all_meta", return_value=[old]):
            self.assertEqual(du.sweep(), [])
        self.assertTrue((du.upload_dir() / f"{uid}.part").exists())
        self.assertTrue(mp.exists())

    def test_the_failsafe_hard_lock_refuses_everything(self):
        uid = self.begin()[1]["uploadId"]
        (Path(self.sec.name) / "state.json").write_text(json.dumps({"epoch": 1, "hardLocked": True}), encoding="utf-8")
        for m, p, body in (("POST", BASE, {"slug": "self-tape", "name": "a.mp4", "size": 3, "role": "clip"}), ("GET", f"{BASE}/{uid}", None), ("POST", f"{BASE}/{uid}/finish", None), ("DELETE", f"{BASE}/{uid}", None)):
            s, b = self.api(m, p, body)
            self.assertEqual((s, b["detail"]["code"]), (423, "HARD_LOCKED"), (m, p))
        s, b = self.put(uid, 0, b"abc")
        self.assertEqual(s, 423, b)
        self.assertTrue((du.upload_dir() / f"{uid}.part").exists())


class LockscreenStateTests(unittest.TestCase):
    """Even if a lock-screen request got past the middleware, the routes refuse it."""

    def test_routes_refuse_a_lockscreen_request(self):
        from types import SimpleNamespace
        from fastapi import HTTPException
        req = SimpleNamespace(state=SimpleNamespace(lockscreen=True))
        with self.assertRaises(HTTPException) as e:
            du._guard(req)
        self.assertEqual((e.exception.status_code, e.exception.detail["code"]), (403, "LOCKSCREEN"))


if __name__ == "__main__":
    unittest.main()
