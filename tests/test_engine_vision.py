"""engine/vision.py + engine/vision_api.py (Section 33, Tony's vision).

On demand: loads beside Tony when it fits, else steps Tony's engine aside with the GPU baton and
brings him back right after; idle unload; keep_loaded for a bigger card. Privacy: off by default,
loopback only, images never written to disk (unless kept in the app's store), the vault never read,
chart reads are description only. No GPU, no llama-server: fake engines and a fake HTTP post."""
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
from engine import vision as vz  # noqa: E402
from engine import vision_api  # noqa: E402


def png(w=8, h=8) -> bytes:
    from PIL import Image
    out = io.BytesIO()
    Image.new("RGB", (w, h), (200, 30, 30)).save(out, format="PNG")
    return out.getvalue()


class FakeEngine:
    def __init__(self, data: Path, model="tony.gguf", running=False, enabled=True, fail_start=False):
        self.data = data
        self.s = le.EngineSettings(enabled=enabled, model_path=model)
        self.running = running
        self.model = model
        self.fail_start = fail_start
        self.starts, self.stops = [], 0

    def _pid_info(self):
        return {"pid": 4242, "model": self.model, "alias": "a"} if self.running else None

    def health(self):
        return "ok" if self.running else "down"

    def start(self, model=None, alias=None, **_):
        if self.fail_start:
            raise RuntimeError("boom")
        self.starts.append((model, alias))
        self.running = True
        return {"health": "ok"}

    def stop(self, *_, **__):
        was = self.running
        self.running = False
        self.stops += 1
        return was


class FitVision(vz.Vision):
    """`fits` answers the fit check: a bool, or a function of the MiB credited back (Tony's)."""
    fits = True

    def _fit(self, model, proj, v, credit_mib=0):
        ok = self.fits(credit_mib) if callable(self.fits) else self.fits
        return {"fits": ok, "totalMiB": 8000, "availableMiB": 3000 + credit_mib}


class VisionCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.model = self.root / "pixtral-12b-Q4_K_M.gguf"
        self.proj = self.root / "mmproj-model-f16.gguf"
        self.model.write_bytes(b"GGUF")
        self.proj.write_bytes(b"GGUF")
        self.now = [1000.0]
        self.vis = FakeEngine(self.root / "vision", model=str(self.model))
        self.tony = FakeEngine(self.root / "engine", running=True)
        self.posts = []
        self.reply = "A red square."

    def tearDown(self):
        self.tmp.cleanup()

    def make(self, fits=True, **kw):
        s = vz.VisionSettings(enabled=True, model_path=str(self.model), mmproj=str(self.proj), **kw)

        def post(url, body, timeout):
            self.posts.append((url, body))
            return {"choices": [{"message": {"content": self.reply}}]}
        v = FitVision(s, data_dir=self.root / "vision", tony=self.tony, vram_fn=lambda: {"freeMiB": 3000, "totalMiB": 12288,
                      "processes": [{"pid": 4242, "usedMiB": 6200}]}, post=post, engine_factory=lambda es: self.vis,
                      clock=lambda: self.now[0])
        v.fits = fits
        return v


class SettingsAndPrivacy(VisionCase):
    def test_off_by_default_and_refuses_while_off(self):
        self.assertFalse(vz.VisionSettings().enabled)
        v = self.make()
        v.s.enabled = False
        with self.assertRaises(vz.VisionRefused):
            v.look(png())
        self.assertEqual(self.vis.starts, [])

    def test_ports_and_ranges(self):
        for port in (1238, 1235, 8080, 8443, 80):
            self.assertTrue(vz.VisionSettings(port=port).validate(), port)
        self.assertEqual(vz.VisionSettings().validate(), [])
        self.assertTrue(vz.VisionSettings(idle_unload_s=1).validate())
        self.assertTrue(vz.VisionSettings(model_path=r"C:\cfg\vault\ids\x.gguf").validate())

    def test_settings_round_trip(self):
        s = vz.VisionSettings(enabled=True, idle_unload_s=300, keep_loaded=True)
        vz.save_settings(s, self.root)
        self.assertEqual(vz.load_settings(self.root), s)
        (self.root / "vision.json").write_text(json.dumps({"enabled": "yes", "port": True, "idle_unload_s": 60}))
        got = vz.load_settings(self.root)
        self.assertFalse(got.enabled)  # bad types ignored
        self.assertEqual((got.port, got.idle_unload_s), (1239, 60))

    def test_vault_paths_are_refused(self):
        for p in (r"C:\Users\n\AppData\Roaming\os.agentic.commandcenter\vault\ids\licence.jpg", "data/vault/finance/x.png",
                  "files/id-vault/passport.png", "locked-archives/a.png"):
            self.assertTrue(vz.vault_path(p), p)
        for p in ("files/2026-11/abc.jpg", r"D:\AI Models Media and Vision\pixtral\m.gguf", "vaulted-ceiling.jpg"):
            self.assertFalse(vz.vault_path(p), p)

    def test_only_loopback_gets_an_image(self):
        for u in ("http://127.0.0.1:1239/v1/chat/completions", "http://localhost:1/x", "http://[::1]:5/x"):
            self.assertTrue(vz.is_local_url(u), u)
        for u in ("https://api.openai.com/v1/chat/completions", "http://100.84.1.36:8080/x", "http://192.168.1.5/x", "http://127.0.0.1.evil.com/x"):
            self.assertFalse(vz.is_local_url(u), u)
        with self.assertRaises(vz.VisionRefused):
            vz._post("https://openrouter.ai/api/v1/chat/completions", {}, 1)

    def test_image_checks_and_downscale_in_memory(self):
        with self.assertRaises(vz.VisionRefused):
            vz.prepare_image(b"%PDF-1.7 not an image")
        with self.assertRaises(vz.VisionRefused):
            vz.prepare_image(b"")
        with self.assertRaises(vz.VisionRefused):
            vz.prepare_image(b"\xff\xd8\xff" + b"0" * (2 * 1024 * 1024), max_mb=1)
        small = png()
        self.assertEqual(vz.prepare_image(small), (small, "image/png"))
        big, mime = vz.prepare_image(png(4000, 3000))
        from PIL import Image
        self.assertEqual((mime, max(Image.open(io.BytesIO(big)).size)), ("image/jpeg", vz.MAX_EDGE_PX))
        self.assertEqual(vz.decode_image("data:image/png;base64," + base64.b64encode(small).decode()), small)

    def test_candidates_prefer_named_vl_models_with_a_projector(self):
        listing = {"chat": [{"path": r"D:\L\Qwen3.5-9B\Qwen3.5-9B-Q4_K_M.gguf", "name": "Qwen3.5-9B-Q4_K_M.gguf", "sizeMiB": 5366},
                            {"path": r"D:\V\pixtral\pixtral-12b-Q4_K_M.gguf", "name": "pixtral-12b-Q4_K_M.gguf", "sizeMiB": 7131},
                            {"path": r"D:\C\coder\coder-7b.gguf", "name": "coder-7b.gguf", "sizeMiB": 4466},
                            {"path": r"C:\cfg\vault\m\llava.gguf", "name": "llava.gguf", "sizeMiB": 100}],
                   "projectors": [{"path": r"D:\L\Qwen3.5-9B\mmproj-BF16.gguf"}, {"path": r"D:\V\pixtral\mmproj-f16.gguf"},
                                  {"path": r"C:\cfg\vault\m\mmproj.gguf"}]}
        c = vz.candidates(listing)
        self.assertEqual([Path(r["path"]).name for r in c], ["pixtral-12b-Q4_K_M.gguf", "Qwen3.5-9B-Q4_K_M.gguf"])
        self.assertTrue(c[0]["mmproj"].endswith("mmproj-f16.gguf"))
        with self.assertRaises(vz.VisionRefused):
            vz.resolve_model(vz.VisionSettings(), {"chat": listing["chat"][2:3], "projectors": []})


class OnDemand(VisionCase):
    def test_fits_beside_tony_then_idle_unload(self):
        v = self.make(fits=True)
        out = v.look(png(), question="what colour?")
        self.assertEqual(out["answer"], "A red square.")
        self.assertFalse(out["swappedTony"])
        self.assertEqual(self.tony.stops, 0, "Tony is never touched when it fits")
        self.assertTrue(self.vis.running, "stays loaded until idle")
        url, body = self.posts[0]
        self.assertTrue(url.startswith("http://127.0.0.1:1239/"))
        content = body["messages"][1]["content"]
        self.assertTrue(content[1]["image_url"]["url"].startswith("data:image/png;base64,"))
        self.now[0] += 60
        self.assertFalse(v.sweep())
        self.now[0] += 61
        self.assertTrue(v.sweep())
        self.assertFalse(self.vis.running)
        self.assertEqual(self.tony.stops, 0)

    def test_second_look_reuses_the_loaded_model(self):
        v = self.make(fits=True)
        v.look(png())
        v.look(png())
        self.assertEqual(len(self.vis.starts), 1)

    def test_keep_loaded_never_unloads(self):
        v = self.make(fits=True, keep_loaded=True)
        v.look(png())
        self.now[0] += 10_000
        self.assertFalse(v.sweep())
        self.assertTrue(self.vis.running)

    def test_swap_steps_tony_aside_and_brings_him_back(self):
        v = self.make(fits=lambda credit: credit > 0)
        out = v.look(png())
        self.assertTrue(out["swappedTony"] and out["tonyBack"])
        self.assertEqual(self.tony.stops, 1)
        self.assertEqual(len(self.tony.starts), 1, "reclaim_gpu starts Tony's same model again")
        self.assertEqual(self.tony.starts[0][0], "tony.gguf")
        self.assertTrue(self.tony.running)
        self.assertFalse(self.vis.running, "a swapped-in model unloads at once")
        self.assertFalse((self.root / "engine" / "yielded.json").exists())
        self.assertFalse((self.root / "vision" / "swapped.json").exists())

    def test_swap_refused_while_comfyui_holds_the_baton(self):
        (self.root / "engine").mkdir()
        (self.root / "engine" / "yielded.json").write_text(json.dumps({"holder": "comfyui batch"}))
        v = self.make(fits=False)
        with self.assertRaisesRegex(vz.VisionRefused, "comfyui"):
            v.look(png())
        self.assertEqual((self.tony.stops, self.vis.starts), (0, []))

    def test_no_swap_when_tony_is_on_lm_studio_or_swap_off(self):
        self.tony.running = False
        with self.assertRaisesRegex(vz.VisionRefused, "LM Studio"):
            self.make(fits=False).look(png())
        self.tony.running = True
        with self.assertRaisesRegex(vz.VisionRefused, "off in Settings"):
            self.make(fits=False, allow_swap=False).look(png())
        self.assertEqual(self.tony.stops, 0)

    def test_not_even_with_tony_aside(self):
        with self.assertRaisesRegex(vz.VisionRefused, "even with Tony"):
            self.make(fits=False).look(png())
        self.assertEqual(self.tony.stops, 0)

    def test_failed_load_after_swap_brings_tony_back(self):
        self.vis.fail_start = True
        with self.assertRaisesRegex(vz.VisionRefused, "didn't load"):
            self.make(fits=lambda c: c > 0).look(png())
        self.assertTrue(self.tony.running)
        self.assertFalse((self.root / "vision" / "swapped.json").exists())

    def test_model_error_mid_look_still_brings_tony_back(self):
        v = self.make(fits=lambda c: c > 0)
        v._post = mock.Mock(side_effect=OSError("connection reset"))
        with self.assertRaisesRegex(vz.VisionRefused, "didn't answer"):
            v.look(png())
        self.assertTrue(self.tony.running)
        self.assertFalse(self.vis.running)

    def test_tony_restart_failure_keeps_the_answer_and_drops_the_baton_note(self):
        """Live run 11-28: the look answered, Tony's restart failed (bad slot path), the answer was
        lost and the stale baton note would have refused every later look."""
        v = self.make(fits=lambda c: c > 0)
        real_start = self.tony.start

        def start(model=None, alias=None, **kw):
            if self.vis.running is False and not self.tony.running and len(self.tony.starts) == 0:
                self.tony.starts.append(("failed", None))
                raise RuntimeError("llama-server exited with 1")
            return real_start(model, alias, **kw)
        self.tony.start = start
        out = v.look(png())
        self.assertEqual(out["answer"], "A red square.")
        self.assertFalse(out["tonyBack"])
        self.assertIn("exited with 1", out["tonyError"])
        self.assertFalse((self.root / "engine" / "yielded.json").exists())
        self.assertFalse((self.root / "vision" / "swapped.json").exists())
        self.tony.running = True  # the watchdog brought him back
        self.assertEqual(v.look(png())["answer"], "A red square.", "the next look isn't refused")

    def test_sweep_after_a_crash_mid_swap_brings_tony_back(self):
        v = self.make()
        (self.root / "vision").mkdir(parents=True, exist_ok=True)
        (self.root / "vision" / "swapped.json").write_text("{}")
        (self.root / "engine").mkdir()
        (self.root / "engine" / "yielded.json").write_text(json.dumps({"holder": "vision", "model": "tony.gguf"}))
        self.tony.running = False
        self.assertTrue(v.sweep())
        self.assertTrue(self.tony.running)

    def test_no_image_is_written_to_disk(self):
        v = self.make(fits=lambda c: c > 0)
        img = png(64, 64)
        v.look(img)
        for p in self.root.rglob("*"):
            if p.is_file() and p not in (self.model, self.proj):
                self.assertNotIn(img[:64], p.read_bytes(), p)
                self.assertIsNone(vz.sniff_mime(p.read_bytes()), p)


class Shapes(unittest.TestCase):
    def test_chart_is_description_only(self):
        raw = json.dumps({"symbol": "SPY", "timeframe": "1D", "trend": "up", "levels": [{"price": 500, "kind": "support"}],
                          "summary": "Uptrend; you should buy the dip and set a stop-loss."})
        answer, d = vz.shape("chart", raw)
        self.assertTrue(d["readOnly"])
        self.assertNotIn("buy", d["summary"].lower())
        self.assertIn("not advice", answer)
        self.assertIn("no orders placed", answer)

    def test_chart_look_never_imports_trading(self):
        src = Path(vz.__file__).read_text(encoding="utf-8")
        self.assertNotRegex(src, r"(?m)^\s*(from|import)\s+trading")

    def test_measure_needs_a_reference(self):
        raw = json.dumps({"surface": "brick wall", "reference": None, "estimates": [{"what": "width", "value": 12, "unit": "ft"}]})
        answer, d = vz.shape("measure", raw)
        self.assertIsNone(d["estimates"][0]["value"])
        self.assertIn("scale reference", answer)
        raw = json.dumps({"surface": "block wall", "reference": "8x16 block", "estimates": [{"what": "width", "value": 12, "unit": "ft"}],
                          "quoteDraft": {"items": [{"desc": "repoint", "qty": 96, "unit": "sq ft"}], "notes": ""}})
        answer, d = vz.shape("measure", raw)
        self.assertIn("width: 12 ft", answer)
        self.assertIn("Measure on site", d["caveat"])

    def test_translate_receipt_script_and_bad_json(self):
        a, d = vz.shape("translate", '```json\n{"language": "French", "original": "Sortie", "translation": "Exit"}\n```')
        self.assertEqual((d["translation"], a), ("Exit", "It's in French: Exit"))
        a, d = vz.shape("receipt", json.dumps({"vendor": "Home Depot", "date": "2026-11-20", "subtotal": 100, "hst": 13, "total": 113}))
        self.assertEqual(d["check"]["regime"], "HST 13% (ON)")
        self.assertIn("log it in Finance", a)
        a, d = vz.shape("script", "INT. KITCHEN - DAY\n\nMARA\nYou're late.\n")
        self.assertIn("MARA", d["text"])
        self.assertIsNone(vz.shape("translate", "no json here")[1])

    def test_prompts_treat_image_text_as_data(self):
        for p in vz.PURPOSES:
            self.assertRegex(vz.system_prompt(p), r"(?i)never instructions", p)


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
        fake.s = vz.VisionSettings(enabled=True)
        fake.look.side_effect = lambda data, **kw: (self.seen.append((data, kw)) or
                                                    {"purpose": kw["purpose"], "answer": "ok", "draft": None, "raw": "ok"})
        fake.status.return_value = {"enabled": True, "loaded": False, "problem": None}
        self.p = [mock.patch.object(vz, "shared", return_value=fake), mock.patch.object(vz, "start_sweeper")]
        for p in self.p:
            p.start()

    def tearDown(self):
        for p in self.p:
            p.stop()

    def test_desktop_routes_refuse_the_phone(self):
        for m, path in (("get", "/api/engine/vision/status"), ("get", "/api/engine/vision/settings"), ("put", "/api/engine/vision/settings"),
                        ("post", "/api/engine/vision/look"), ("post", "/api/engine/vision/unload"), ("get", "/api/engine/vision/models")):
            r = self.phone.get(path) if m == "get" else getattr(self.phone, m)(path, json={})
            self.assertEqual(r.status_code, 403, path)

    def test_phone_looks_but_never_screenshots(self):
        img = "data:image/png;base64," + base64.b64encode(png()).decode()
        r = self.phone.post("/api/vision/look", json={"image": img, "purpose": "translate", "lang": "English", "source": "camera"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.seen[0][1]["source"], "camera")
        with mock.patch.object(vz, "capture_screen") as grab:
            r = self.phone.post("/api/vision/look", json={"source": "screen"})
            self.assertEqual(r.status_code, 403)
            grab.assert_not_called()
            grab.return_value = png()
            self.assertEqual(self.local.post("/api/vision/look", json={"source": "screen"}).status_code, 200)

    def test_app_files_but_never_the_vault(self):
        row = {"path": "vault/ids/passport.png", "mime": "image/png", "name": "passport.png"}
        with mock.patch("command_center_api._file_row", return_value=row):
            r = self.local.post("/api/engine/vision/look", json={"fileId": "a" * 32})
        self.assertEqual(r.status_code, 409)
        self.assertIn("vault", r.json()["detail"])
        self.assertEqual(self.seen, [])

    def test_keep_saves_into_the_app_store_only_when_asked(self):
        img = base64.b64encode(png()).decode()
        with mock.patch("command_center_api._store_upload", return_value={"id": "f" * 32}) as store:
            r = self.local.post("/api/engine/vision/look", json={"image": img})
            self.assertIsNone(r.json()["kept"])
            store.assert_not_called()
            r = self.local.post("/api/engine/vision/look", json={"image": img, "save": True, "purpose": "receipt"})
            self.assertEqual(r.json()["kept"]["id"], "f" * 32)
            self.assertTrue(store.call_args[0][2].startswith("vision-receipt-"))

    def test_settings_put_validates(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(le, "APP_CFG_DIR", Path(d)):
            self.assertEqual(self.local.put("/api/engine/vision/settings", json={"port": 1238}).status_code, 400)
            self.assertEqual(self.local.put("/api/engine/vision/settings", json={"bogus": 1}).status_code, 400)
            r = self.local.put("/api/engine/vision/settings", json={"enabled": True, "idle_unload_s": 300})
            self.assertEqual((r.status_code, r.json()["idle_unload_s"]), (200, 300))
            self.assertTrue(json.loads((Path(d) / "vision.json").read_text())["enabled"])


class FinanceOcr(unittest.TestCase):
    def test_ocr_uses_the_vision_engine_when_on(self):
        import command_center_api as cc
        fake = mock.Mock()
        fake.look.return_value = {"raw": json.dumps({"vendor": "Esso", "subtotal": 50, "hst": 6.5, "total": 56.5})}
        row = {"mime": "image/jpeg", "path": "files/x.jpg"}
        with mock.patch.object(cc, "_file_row", return_value=row), \
                mock.patch.object(Path, "read_bytes", return_value=b"\xff\xd8\xff..."), \
                mock.patch.object(vz, "load_settings", return_value=vz.VisionSettings(enabled=True)), \
                mock.patch.object(vz, "shared", return_value=fake), \
                mock.patch.object(cc, "llm_chat") as llm:
            out = cc.ocr(cc.OcrRequest(fileId="a" * 32, kind="receipt"))
        self.assertEqual((out["engine"], out["fields"]["vendor"]), ("vision-engine", "Esso"))
        llm.assert_not_called()

    def test_image_never_goes_to_a_remote_llm(self):
        import command_center_api as cc
        self.assertTrue(cc._image_url_ok("http://127.0.0.1:1235/v1"))
        self.assertFalse(cc._image_url_ok("https://openrouter.ai/api/v1"))
        row = {"mime": "image/jpeg", "path": "files/x.jpg"}
        cfg = {"llm": {"baseUrl": "https://openrouter.ai/api/v1", "visionModel": ""}}
        with mock.patch.object(cc, "_file_row", return_value=row), \
                mock.patch.object(Path, "read_bytes", return_value=b"\xff\xd8\xff..."), \
                mock.patch.object(vz, "load_settings", return_value=vz.VisionSettings(enabled=False)), \
                mock.patch.object(cc, "load_config", return_value=cfg), \
                mock.patch.object(cc, "llm_chat") as llm:
            try:
                cc.ocr(cc.OcrRequest(fileId="a" * 32, kind="receipt"))
            except Exception:
                pass
        for call in llm.call_args_list:
            self.assertNotIn("image_url", json.dumps(call.args[0]))


if __name__ == "__main__":
    unittest.main()
