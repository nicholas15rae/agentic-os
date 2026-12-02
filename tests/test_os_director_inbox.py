"""The phone's Director Suite calls (os_queue kind `director`).

The Android app's Rust side runs on the phone, where the Director's projects and model don't exist,
so the phone's Director page queues each JSON command as {cmd, args} for the desktop to run
(pipeline.rs InboxAction::Director). Only an allowlist of planning / bookkeeping commands passes;
rendering, final approval, path ingest and file reveal never do. Gateway Tony never takes one.

Run with: python -m pytest tests/test_os_director_inbox.py -q -p no:cacheprovider
"""
import re
import sys
import unittest
from pathlib import Path

from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_os_inbox import GatewayCase  # noqa: E402

import gateway_tony as gt  # noqa: E402
import os_api  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
CREATE = {"cmd": "media_project_create", "args": {"title": "Self-tape: Sam"}}


def refused(payload) -> int:
    try:
        os_api._validate_director_payload(payload)
    except HTTPException as e:
        return e.status_code
    return 0


class DirectorPayloadTests(unittest.TestCase):
    def test_the_start_flow_commands_pass(self):
        for p in (
            CREATE,
            {"cmd": "media_projects"},
            {"cmd": "media_project_get", "args": {"slug": "self-tape-sam"}},
            {"cmd": "media_manifest_save", "args": {"slug": "self-tape-sam", "manifest": {"revision": 1}}},
            {"cmd": "media_project_update", "args": {"slug": "self-tape-sam", "brief": {"idea": "x"}}},
            {"cmd": "director_turn", "args": {"req": {"text": "Draft a shot list", "history": [], "context": "", "streamId": "s"}}},
        ):
            self.assertEqual(refused(p), 0, p)

    def test_renders_approvals_paths_and_unknown_shapes_are_refused(self):
        for p in (
            {"cmd": "media_render_execute", "args": {"slug": "a", "planId": "p"}},
            {"cmd": "media_approve_final", "args": {"slug": "a", "renderIds": []}},
            {"cmd": "media_ingest_paths", "args": {"slug": "a", "paths": ["C:\\Users"], "role": "footage"}},
            {"cmd": "media_ingest_begin", "args": {"slug": "a", "name": "a.mp4", "sizeBytes": 3, "role": "clip"}},
            {"cmd": "media_ingest_chunk", "args": {"uploadId": "u", "offset": 0}},
            {"cmd": "media_ingest_finish", "args": {"uploadId": "u"}},
            {"cmd": "media_reveal", "args": {"path": "C:\\"}},
            {"cmd": "media_manifest_restore", "args": {"slug": "a"}},
            {"cmd": "comfy_enqueue", "args": {}},
            {"cmd": "trading_place_order", "args": {}},
            {"cmd": 5},
            {},
            {"cmd": "media_projects", "args": "slug"},
            {**CREATE, "extra": True},
        ):
            self.assertEqual(refused(p), 400, p)

    def test_the_brief_assistant_turn_passes_so_the_gemini_key_stays_on_the_pc(self):
        # The phone's "Talk it through" sends Nic's words only; the PC calls Gemini with its key.
        p = {"cmd": "director_brief_turn", "args": {"req": {"provider": "gemini", "system": "s", "messages": [{"role": "user", "text": "a 30-second TikTok"}], "schema": {}, "attachment": None}}}
        self.assertEqual(refused(p), 0)
        self.assertIn("director_brief_turn", os_api.DIRECTOR_PHONE_CMDS)
        self.assertEqual(refused({**p, "key": "AIza-should-never-be-sent"}), 400)

    def test_a_finished_phone_upload_stages_by_id_only(self):
        # Staging Bin "Add" on the phone: the bytes went to /api/director/uploads; the PC moves that
        # upload into the project by its id (never a PC path from the phone).
        p = {"cmd": "media_ingest_upload", "args": {"slug": "self-tape-sam", "uploadId": "0" * 32, "role": "clip"}}
        self.assertEqual(refused(p), 0)
        self.assertIn("media_ingest_upload", os_api.DIRECTOR_PHONE_CMDS)
        for cmd in ("media_ingest_paths", "media_ingest_begin", "media_ingest_chunk", "media_ingest_finish"):
            self.assertNotIn(cmd, os_api.DIRECTOR_PHONE_CMDS)

    def test_a_thumbnail_is_asked_for_by_slug_and_asset_id(self):
        # The phone's Staging Bin shows the PC's thumbnails: read-only, the PC checks slug and id
        # and reads only that project's working/thumbs/<id>.jpg (media.rs thumb_data).
        p = {"cmd": "media_thumb_data", "args": {"slug": "self-tape-sam", "assetId": "a-k3x9"}}
        self.assertEqual(refused(p), 0)
        self.assertIn("media_thumb_data", os_api.DIRECTOR_PHONE_CMDS)
        # Revealing a file or reading any other path stays on the PC.
        self.assertNotIn("media_reveal", os_api.DIRECTOR_PHONE_CMDS)

    def test_the_largest_phone_thumbnail_fits_a_desktop_result(self):
        # media.rs MAX_PHONE_THUMB_BYTES, base64 + the data: prefix + the result wrapper, under _RESULT_MAX.
        rust = (ROOT / "command center" / "src-tauri" / "src" / "commands" / "media.rs").read_text(encoding="utf-8")
        m = re.search(r"MAX_PHONE_THUMB_BYTES: u64 = (\d+) \* 1024;", rust)
        self.assertIsNotNone(m)
        raw = int(m.group(1)) * 1024
        b64 = 4 * ((raw + 2) // 3)
        wrapped = len('{"ok": true, "result": {"value": "data:image/jpeg;base64,"}}') + b64
        self.assertLess(wrapped, os_api._RESULT_MAX)

    def test_director_is_a_short_lived_kind_gateway_tony_never_takes(self):
        self.assertIn("director", os_api._QUEUE_KINDS)
        self.assertEqual(os_api.QUEUE_TTL["director"], 300.0)
        self.assertFalse(gt.eligible("director", CREATE))
        self.assertFalse(gt.eligible("director", {"text": "draft me a shot list"}))

    def test_the_desktop_keeps_the_same_allowlist(self):
        rust = (ROOT / "command center" / "src-tauri" / "src" / "commands" / "director_remote.rs").read_text(encoding="utf-8")
        block = re.search(r"PHONE_DIRECTOR_CMDS: \[&str; \d+\] = \[(.*?)\];", rust, re.S)
        self.assertIsNotNone(block)
        self.assertEqual(set(re.findall(r'"([a-z_]+)"', block.group(1))), set(os_api.DIRECTOR_PHONE_CMDS))
        ts = (ROOT / "command center" / "src" / "features" / "director" / "remote.ts").read_text(encoding="utf-8")
        block = re.search(r"PHONE_DIRECTOR_CMDS = \[(.*?)\] as const", ts, re.S)
        self.assertIsNotNone(block)
        self.assertEqual(set(re.findall(r'"([a-z_]+)"', block.group(1))), set(os_api.DIRECTOR_PHONE_CMDS))


class DirectorPostTests(GatewayCase):
    def test_post_queues_a_director_call_and_refuses_a_render(self):
        before = self.iso.sql("SELECT COUNT(*) n FROM os_queue WHERE kind='director'")[0]["n"]
        s, d = self.api("POST", "/api/os/inbox", {"kind": "director", "payload": CREATE})
        self.assertEqual((s, d.get("status")), (200, "pending"), d)
        row = self.iso.sql("SELECT kind, status FROM os_queue WHERE id=?", (d["id"],))[0]
        self.assertEqual((row["kind"], row["status"]), ("director", "pending"))
        s, d = self.api("POST", "/api/os/inbox", {"kind": "director", "payload": {"cmd": "media_render_execute", "args": {}}})
        self.assertEqual(s, 400, d)
        self.assertEqual(self.iso.sql("SELECT COUNT(*) n FROM os_queue WHERE kind='director'")[0]["n"], before + 1)

    def test_a_turn_with_a_big_context_fits_but_not_past_the_cap(self):
        ctx = "x" * (os_api._PAYLOAD_MAX + 1000)
        s, d = self.api("POST", "/api/os/inbox", {"kind": "director", "payload": {"cmd": "director_turn", "args": {"req": {"text": "go", "history": [], "context": ctx, "streamId": "s"}}}})
        self.assertEqual(s, 200, d)
        huge = "x" * (os_api._DIRECTOR_PAYLOAD_MAX + 10)
        s, d = self.api("POST", "/api/os/inbox", {"kind": "director", "payload": {"cmd": "director_turn", "args": {"req": {"text": "go", "history": [], "context": huge, "streamId": "s"}}}})
        self.assertEqual(s, 413, d)

    def test_a_brief_turn_queues_but_a_big_attachment_is_refused(self):
        msg = [{"role": "user", "text": "a self-tape audition for a drama"}]
        s, d = self.api("POST", "/api/os/inbox", {"kind": "director", "payload": {"cmd": "director_brief_turn", "args": {"req": {"provider": "gemini", "system": "s", "messages": msg, "schema": {}, "attachment": None}}}})
        self.assertEqual(s, 200, d)
        big = {"name": "x.jpg", "mime": "image/jpeg", "dataBase64": "A" * (os_api._DIRECTOR_PAYLOAD_MAX + 10)}
        s, d = self.api("POST", "/api/os/inbox", {"kind": "director", "payload": {"cmd": "director_brief_turn", "args": {"req": {"provider": "gemini", "system": "s", "messages": msg, "schema": {}, "attachment": big}}}})
        self.assertEqual(s, 413, d)


if __name__ == "__main__":
    unittest.main()
