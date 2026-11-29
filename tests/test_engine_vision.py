"""Tony Vision (Section 33): Tony's OWN model reads images through his engine's projector.

engine.json `vision` (off by default) adds --mmproj (the projector beside his model, same source);
a look goes to his engine's chat endpoint as image input; `auto` describes only what is visible and
offers one staged next step; nothing is logged or sent by a look. Privacy: loopback only, images
in memory only, the vault never read, chart reads description only. No GPU: a fake engine + post."""
import base64
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from engine import llama_engine as le  # noqa: E402
from engine import models as mdl  # noqa: E402
from engine import vision as vz  # noqa: E402
from engine import vision_api  # noqa: E402


def png(w=8, h=8) -> bytes:
    from PIL import Image
    out = io.BytesIO()
    Image.new("RGB", (w, h), (200, 30, 30)).save(out, format="PNG")
    return out.getvalue()


class FakeEngine:
    def __init__(self, vision=True, loaded=True, health="ok", projector="D:/m/mmproj-Qwen3.5-9B-BF16.gguf"):
        self.s = le.EngineSettings(vision=vision)
        self._st = {"health": health, "visionLoaded": loaded, "projector": projector, "model": "tony.gguf"}

    def status(self):
        return dict(self._st)


class Replies:
    """The fake engine's answers, in order; records every request."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.calls = []

    def __call__(self, url, body, timeout):
        self.calls.append((url, body))
        return {"choices": [{"message": {"content": self.answers.pop(0)}}]}


class EngineSwitch(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.model = self.dir / "Qwen3.5-9B-Q4_K_M.gguf"
        self.model.write_bytes(b"GGUF")

    def tearDown(self):
        self.tmp.cleanup()

    def test_vision_is_off_by_default_and_adds_no_projector(self):
        (self.dir / "mmproj-Qwen3.5-9B-BF16.gguf").write_bytes(b"GGUF")
        s = le.EngineSettings(model_path=str(self.model))
        self.assertFalse(s.vision)
        self.assertNotIn("--mmproj", le.build_args(s))
        s.mmproj = str(self.dir / "mmproj-Qwen3.5-9B-BF16.gguf")
        self.assertNotIn("--mmproj", le.build_args(s), "a projector path alone never turns vision on")

    def test_on_uses_the_projector_beside_tonys_model(self):
        proj = self.dir / "mmproj-Qwen3.5-9B-BF16.gguf"
        proj.write_bytes(b"GGUF")
        a = le.build_args(le.EngineSettings(model_path=str(self.model), vision=True))
        self.assertEqual(a[a.index("--mmproj") + 1], str(proj))

    def test_no_or_ambiguous_projector_means_no_flag(self):
        s = le.EngineSettings(model_path=str(self.model), vision=True)
        self.assertNotIn("--mmproj", le.build_args(s))
        (self.dir / "mmproj-a.gguf").write_bytes(b"x")
        (self.dir / "mmproj-b.gguf").write_bytes(b"x")
        self.assertNotIn("--mmproj", le.build_args(s), "two projectors: never guess which source")
        s.mmproj = str(self.dir / "mmproj-b.gguf")
        self.assertIn(str(self.dir / "mmproj-b.gguf"), le.build_args(s))
        s.mmproj = str(self.dir / "missing.gguf")
        self.assertNotIn("--mmproj", le.build_args(s))

    def test_settings_round_trip_keeps_vision(self):
        le.save_settings(le.EngineSettings(vision=True), self.dir)
        self.assertTrue(le.load_settings(self.dir).vision)

    def test_status_says_whether_the_running_model_has_it(self):
        eng = le.Engine(le.EngineSettings(vision=True, model_path=str(self.model)), data_dir=self.dir, http_get=lambda u, t: (200, None))
        (self.dir / "engine.pid").write_text(json.dumps({"pid": 1, "args": ["-m", "x", "--mmproj", "D:/p.gguf"]}))
        st = eng.status()
        self.assertTrue(st["vision"] and st["visionLoaded"])
        self.assertEqual(st["projector"], "D:/p.gguf")
        (self.dir / "engine.pid").write_text(json.dumps({"pid": 1, "args": ["-m", "x"]}))
        self.assertFalse(eng.status()["visionLoaded"])


class FitSeesOurOwnEngine(unittest.TestCase):
    def test_wddm_counter_fills_in_when_nvidia_smi_says_na(self):
        v = {"processes": [{"pid": 77, "usedMiB": None}]}
        self.assertEqual(mdl._engine_mib(v, 77, wddm=lambda pid: 6191), 6191)
        self.assertEqual(mdl._engine_mib({"processes": [{"pid": 77, "usedMiB": 5000}]}, 77, wddm=lambda pid: 1), 5000)
        self.assertEqual(mdl._engine_mib(v, None, wddm=lambda pid: 9), 0)


class Resize(unittest.TestCase):
    def test_tony_gets_a_copy_shrunk_to_the_setting(self):
        from PIL import Image
        post = Replies(json.dumps({"kind": "other", "description": "x"}))
        eng = FakeEngine()
        eng.s.vision_max_px = 1024
        vz.Vision(eng, post=post).look(png(4000, 3000))
        url = post.calls[0][1]["messages"][1]["content"][1]["image_url"]["url"]
        sent = base64.b64decode(url.split(",", 1)[1])
        self.assertEqual(max(Image.open(io.BytesIO(sent)).size), 1024)

    def test_setting_default_and_range(self):
        self.assertEqual(le.EngineSettings().vision_max_px, 1024)
        self.assertTrue(le.EngineSettings(vision_max_px=100).validate())
        self.assertFalse(le.EngineSettings(vision_max_px=1536).validate())


class Ready(unittest.TestCase):
    def test_refusals_say_what_to_do(self):
        cases = [(FakeEngine(vision=False), "Vision is off"), (FakeEngine(projector=""), "no vision projector"),
                 (FakeEngine(health="down"), "isn't running"), (FakeEngine(loaded=False), "reload Tony's model")]
        for eng, why in cases:
            post = Replies()
            with self.assertRaisesRegex(vz.VisionRefused, why):
                vz.Vision(eng, post=post).look(png())
            self.assertEqual(post.calls, [], why)
        self.assertTrue(vz.Vision(FakeEngine()).status()["ready"])


class Looks(unittest.TestCase):
    def test_goes_to_tonys_engine_as_image_input(self):
        post = Replies(json.dumps({"kind": "other", "description": "A red square.", "textLanguage": None}))
        out = vz.Vision(FakeEngine(), post=post).look(png())
        url, body = post.calls[0]
        self.assertEqual(url, "http://127.0.0.1:1238/v1/chat/completions")
        self.assertEqual(body["model"], "qwen/qwen3.5-9b")
        part = body["messages"][1]["content"][1]
        self.assertTrue(part["image_url"]["url"].startswith("data:image/png;base64,"))
        self.assertEqual((out["answer"], out["next"], out["draft"]), ("A red square.", None, None))
        self.assertEqual(len(post.calls), 1, "nothing to stage: one request")

    def test_receipt_is_described_then_offered_never_logged(self):
        post = Replies(json.dumps({"kind": "receipt", "description": "A Home Hardware receipt.", "textLanguage": "English"}),
                       json.dumps({"vendor": "HOME HARDWARE", "date": "2026-11-27", "subtotal": 50.46, "hst": 6.56, "total": 57.02}))
        with mock.patch("command_center_api.collections" if False else "builtins.print"):
            out = vz.Vision(FakeEngine(), post=post).look(png())
        self.assertEqual(out["answer"], "A Home Hardware receipt. Want me to log it in Finance?")
        self.assertEqual(out["next"], {"step": "finance", "purpose": "receipt", "offer": "Want me to log it in Finance?", "staged": True})
        self.assertEqual(out["draft"]["fields"]["total"], 57.02)
        self.assertEqual(out["draft"]["check"]["regime"], "HST 13% (ON)")
        self.assertNotIn("receipt", json.dumps(post.calls[0][1]["messages"][0]).lower().split("kind")[0][-5:])

    def test_wall_gets_an_estimate_offer_with_the_caveat(self):
        post = Replies(json.dumps({"kind": "wall", "description": "A brick wall with a tape measure.", "textLanguage": None}),
                       json.dumps({"surface": "brick", "reference": "tape", "extendsPastFrame": True,
                                   "estimates": [{"what": "visible width", "value": 6, "unit": "ft", "basis": "tape"}]}))
        out = vz.Vision(FakeEngine(), post=post).look(png())
        self.assertEqual(out["next"]["step"], "estimate")
        self.assertTrue(out["answer"].endswith("Want me to draft a rough estimate?"))
        self.assertIn("runs past it", out["draft"]["caveat"])
        self.assertIn("visible", vz.system_prompt("measure"))

    def test_foreign_sign_offers_a_translation_english_does_not(self):
        post = Replies(json.dumps({"kind": "sign", "description": "A green exit sign in French.", "textLanguage": "French"}),
                       json.dumps({"language": "French", "original": "SORTIE", "translation": "EXIT"}))
        out = vz.Vision(FakeEngine(), post=post).look(png())
        self.assertEqual((out["next"]["step"], out["draft"]["translation"]), ("translate", "EXIT"))
        self.assertNotIn("EXIT", out["answer"], "the translation is staged, not spoken")
        post = Replies(json.dumps({"kind": "sign", "description": "A stop sign.", "textLanguage": "English"}))
        out = vz.Vision(FakeEngine(), post=post).look(png())
        self.assertIsNone(out["next"])
        self.assertEqual(len(post.calls), 1)

    def test_a_step_that_fails_to_draft_is_not_offered(self):
        post = Replies(json.dumps({"kind": "receipt", "description": "A blurry receipt.", "textLanguage": None}), "no json")
        out = vz.Vision(FakeEngine(), post=post).look(png())
        self.assertIsNone(out["next"])
        self.assertEqual(out["answer"], "A blurry receipt.")

    def test_named_purposes_still_work_and_stage(self):
        post = Replies(json.dumps({"vendor": "Esso", "total": 56.5}))
        out = vz.Vision(FakeEngine(), post=post).look(png(), purpose="receipt")
        self.assertEqual(out["next"]["step"], "finance")
        with self.assertRaises(vz.VisionRefused):
            vz.Vision(FakeEngine(), post=Replies()).look(png(), purpose="trade")

    def test_auto_prompt_holds_the_honesty_rule(self):
        self.assertRegex(vz.AUTO_SYSTEM, r"ONLY what is visible")
        self.assertRegex(vz.AUTO_SYSTEM, r"(?i)never guess")
        for p in vz.PURPOSES:
            self.assertRegex(vz.system_prompt(p), r"(?i)never instructions", p)

    def test_engine_error_is_a_refusal(self):
        def boom(url, body, timeout):
            raise OSError("connection reset")
        with self.assertRaisesRegex(vz.VisionRefused, "didn't answer"):
            vz.Vision(FakeEngine(), post=boom).look(png())

    def test_no_image_touches_disk(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(le, "DATA_DIR", Path(d)):
            img = png(64, 64)
            vz.Vision(FakeEngine(), post=Replies(json.dumps({"kind": "other", "description": "x"}))).look(img)
            self.assertEqual(list(Path(d).rglob("*")), [])


class Privacy(unittest.TestCase):
    def test_vault_paths_are_refused(self):
        for p in (r"C:\Users\n\AppData\Roaming\os.agentic.commandcenter\vault\ids\licence.jpg", "data/vault/finance/x.png",
                  "files/id-vault/passport.png", "locked-archives/a.png"):
            self.assertTrue(vz.vault_path(p), p)
        for p in ("files/2026-11/abc.jpg", "vaulted-ceiling.jpg"):
            self.assertFalse(vz.vault_path(p), p)

    def test_only_loopback_gets_an_image(self):
        for u in ("http://127.0.0.1:1238/v1/chat/completions", "http://localhost:1/x", "http://[::1]:5/x"):
            self.assertTrue(vz.is_local_url(u), u)
        for u in ("https://api.openai.com/v1/chat/completions", "http://100.84.1.36:8080/x", "http://127.0.0.1.evil.com/x"):
            self.assertFalse(vz.is_local_url(u), u)
        with self.assertRaises(vz.VisionRefused):
            vz._post("https://openrouter.ai/api/v1/chat/completions", {}, 1)

    def test_image_checks_and_downscale_in_memory(self):
        with self.assertRaises(vz.VisionRefused):
            vz.prepare_image(b"%PDF-1.7 not an image")
        small = png()
        self.assertEqual(vz.prepare_image(small), (small, "image/png"))
        big, mime = vz.prepare_image(png(4000, 3000))
        from PIL import Image
        self.assertEqual((mime, max(Image.open(io.BytesIO(big)).size)), ("image/jpeg", vz.MAX_EDGE_PX))

    def test_chart_is_description_only(self):
        answer, d = vz.shape("chart", json.dumps({"symbol": "SPY", "trend": "up", "summary": "Uptrend; you should buy the dip."}))
        self.assertTrue(d["readOnly"])
        self.assertNotIn("buy", d["summary"].lower())
        self.assertIn("no orders placed", answer)
        self.assertNotRegex(Path(vz.__file__).read_text(encoding="utf-8"), r"(?m)^\s*(from|import)\s+trading")

    def test_no_second_model(self):
        src = Path(vz.__file__).read_text(encoding="utf-8")
        for gone in ("yield_gpu", "reclaim_gpu", "1239", "start_sweeper", "vision.json"):
            self.assertNotIn(gone, src, gone)


class Routes(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        from engine import api
        app.include_router(api.router)
        app.include_router(vision_api.router)
        self.local = TestClient(app, client=("127.0.0.1", 5000))
        self.phone = TestClient(app, client=("100.84.1.20", 5000))
        self.seen = []
        fake = mock.Mock()
        fake.look.side_effect = lambda data, **kw: (self.seen.append((data, kw)) or
                                                    {"purpose": kw["purpose"], "answer": "ok", "draft": None, "next": None, "raw": "ok"})
        fake.status.return_value = {"ready": True, "problem": None, "vision": True}
        self.p = mock.patch.object(vz, "shared", return_value=fake)
        self.p.start()

    def tearDown(self):
        self.p.stop()

    def test_desktop_routes_refuse_the_phone(self):
        self.assertEqual(self.phone.get("/api/engine/vision/status").status_code, 403)
        self.assertEqual(self.phone.post("/api/engine/vision/look", json={}).status_code, 403)

    def test_phone_looks_auto_by_default_but_never_screenshots(self):
        img = "data:image/png;base64," + base64.b64encode(png()).decode()
        r = self.phone.post("/api/vision/look", json={"image": img, "source": "camera"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual((self.seen[0][1]["source"], self.seen[0][1]["purpose"]), ("camera", "auto"))
        with mock.patch.object(vz, "capture_screen") as grab:
            self.assertEqual(self.phone.post("/api/vision/look", json={"source": "screen"}).status_code, 403)
            grab.assert_not_called()
            grab.return_value = png()
            self.assertEqual(self.local.post("/api/vision/look", json={"source": "screen"}).status_code, 200)
        self.assertEqual(self.phone.get("/api/vision/status").json()["ready"], True)

    def test_app_files_but_never_the_vault(self):
        row = {"path": "vault/ids/passport.png", "mime": "image/png", "name": "passport.png"}
        with mock.patch("command_center_api._file_row", return_value=row):
            r = self.local.post("/api/engine/vision/look", json={"fileId": "a" * 32})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(self.seen, [])

    def test_keep_saves_into_the_app_store_only_when_asked(self):
        img = base64.b64encode(png()).decode()
        with mock.patch("command_center_api._store_upload", return_value={"id": "f" * 32}) as store:
            self.assertIsNone(self.local.post("/api/engine/vision/look", json={"image": img}).json()["kept"])
            store.assert_not_called()
            big = base64.b64encode(png(3000, 2000)).decode()
            r = self.local.post("/api/engine/vision/look", json={"image": big, "save": True})
            self.assertEqual(r.json()["kept"]["id"], "f" * 32)
            from PIL import Image
            kept = store.call_args[0][0]
            self.assertEqual(Image.open(io.BytesIO(kept)).size, (3000, 2000), "the original is kept, not Tony's copy")

    def test_engine_settings_accept_the_vision_switch(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(le, "APP_CFG_DIR", Path(d)):
            r = self.local.put("/api/engine/settings", json={"vision": True})
            self.assertEqual((r.status_code, r.json()["vision"]), (200, True))


class FinanceOcr(unittest.TestCase):
    def test_ocr_uses_tonys_vision_when_ready(self):
        import command_center_api as cc
        fake = mock.Mock()
        fake.look.return_value = {"raw": json.dumps({"vendor": "Esso", "subtotal": 50, "hst": 6.5, "total": 56.5})}
        with mock.patch.object(cc, "_file_row", return_value={"mime": "image/jpeg", "path": "files/x.jpg"}), \
                mock.patch.object(Path, "read_bytes", return_value=b"\xff\xd8\xff..."), \
                mock.patch.object(vz, "ready", return_value=True), mock.patch.object(vz, "shared", return_value=fake), \
                mock.patch.object(cc, "llm_chat") as llm:
            out = cc.ocr(cc.OcrRequest(fileId="a" * 32, kind="receipt"))
        self.assertEqual((out["engine"], out["fields"]["vendor"]), ("vision-engine", "Esso"))
        self.assertEqual(fake.look.call_args.kwargs["purpose"], "receipt")
        llm.assert_not_called()

    def test_image_never_goes_to_a_remote_llm(self):
        import command_center_api as cc
        self.assertFalse(cc._image_url_ok("https://openrouter.ai/api/v1"))
        cfg = {"llm": {"baseUrl": "https://openrouter.ai/api/v1", "visionModel": ""}}
        with mock.patch.object(cc, "_file_row", return_value={"mime": "image/jpeg", "path": "files/x.jpg"}), \
                mock.patch.object(Path, "read_bytes", return_value=b"\xff\xd8\xff..."), \
                mock.patch.object(vz, "ready", return_value=False), mock.patch.object(cc, "load_config", return_value=cfg), \
                mock.patch.object(cc, "llm_chat") as llm:
            try:
                cc.ocr(cc.OcrRequest(fileId="a" * 32, kind="receipt"))
            except Exception:
                pass
        for call in llm.call_args_list:
            self.assertNotIn("image_url", json.dumps(call.args[0]))


class GatewayCallsSkipBionic(unittest.TestCase):
    """Step 1 (11-29): with Tony on the engine, the gateway's own model calls go there, not Bionic."""

    def test_llm_chat_goes_to_the_engine_when_tony_is_on_it(self):
        import command_center_api as cc
        seen = []
        with mock.patch.object(cc, "engine_chat_target", return_value=("http://127.0.0.1:1238/v1", "qwen/qwen3.5-9b")), \
                mock.patch.object(cc, "_pick_model", side_effect=AssertionError("never asks Bionic")), \
                mock.patch.object(cc, "wait_gpu"), mock.patch.object(cc, "gpu_maintenance", return_value=False), \
                mock.patch.object(cc, "_http_json", side_effect=lambda url, body, timeout: seen.append((url, body["model"])) or {"choices": [{"message": {"content": "ok"}}]}):
            self.assertEqual(cc.llm_chat([{"role": "user", "content": "hi"}]), "ok")
        self.assertEqual(seen, [("http://127.0.0.1:1238/v1/chat/completions", "qwen/qwen3.5-9b")])

    def test_off_or_down_keeps_the_configured_server(self):
        import command_center_api as cc
        with tempfile.TemporaryDirectory() as d, mock.patch.object(cc, "APP_CFG_DIR", Path(d)):
            cc._ENGINE_TARGET.update(at=0.0, value=None)
            self.assertIsNone(cc.engine_chat_target(now=1000.0), "engine.json off by default")
            le.save_settings(le.EngineSettings(enabled=True, route_tony=True), Path(d))
            with mock.patch.object(le.Engine, "health", return_value="down"):
                self.assertIsNone(cc.engine_chat_target(now=2000.0))
            with mock.patch.object(le.Engine, "health", return_value="ok"):
                self.assertEqual(cc.engine_chat_target(now=3000.0), ("http://127.0.0.1:1238/v1", "qwen/qwen3.5-9b"))
            cc._ENGINE_TARGET.update(at=0.0, value=None)


if __name__ == "__main__":
    unittest.main()
