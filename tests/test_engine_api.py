"""engine/api.py: every route is loopback-only, settings PUT validates and rejects unknown keys,
load is refused while the engine is off, boot() starts nothing but the watchdog while off.
Uses FastAPI's TestClient with the engine's paths pointed at a temp folder."""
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

from engine import api  # noqa: E402
from engine import llama_engine as le  # noqa: E402


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.cfg = Path(self.tmp.name)
        self.patches = [mock.patch.object(le, "APP_CFG_DIR", self.cfg),
                        mock.patch.object(le, "DATA_DIR", self.cfg / "data")]
        for p in self.patches:
            p.start()
        app = FastAPI()
        app.include_router(api.router)
        self.local = TestClient(app, client=("127.0.0.1", 5000))
        self.remote = TestClient(app, client=("100.84.1.20", 5000))

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()

    def test_phone_is_refused_everywhere(self):
        for method, path in (("get", "/api/engine/status"), ("get", "/api/engine/settings"), ("put", "/api/engine/settings"),
                             ("get", "/api/engine/models"), ("post", "/api/engine/load"), ("post", "/api/engine/unload"),
                             ("post", "/api/engine/download"), ("post", "/api/engine/delete"), ("get", "/api/engine/downloads"),
                             ("get", "/api/engine/watchdog")):
            kw = {"json": {}} if method in ("put", "post") else {}
            r = getattr(self.remote, method)(path, **kw)
            self.assertEqual(r.status_code, 403, (method, path, r.text))
        r = self.local.get("/api/engine/settings", headers={"X-Forwarded-For": "100.84.1.20"})
        self.assertEqual(r.status_code, 403)  # proxied

    def test_settings_roundtrip_and_validation(self):
        r = self.local.get("/api/engine/settings")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.json()["enabled"])
        self.assertEqual(self.local.put("/api/engine/settings", json={"ctx": 16384}).json()["ctx"], 16384)
        self.assertEqual(le.load_settings(self.cfg).ctx, 16384)
        self.assertEqual(self.local.put("/api/engine/settings", json={"host": "0.0.0.0"}).status_code, 400)
        self.assertEqual(self.local.put("/api/engine/settings", json={"rm_rf": True}).status_code, 400)
        self.assertFalse(le.load_settings(self.cfg).enabled)

    def test_load_refused_while_off(self):
        f = self.cfg / "m.gguf"
        f.write_bytes(b"GGUF")
        r = self.local.post("/api/engine/load", json={"path": str(f)})
        self.assertEqual(r.status_code, 409)
        self.assertIn("off", r.json()["detail"])

    def test_load_waits_for_the_start_up_load(self):
        f = self.cfg / "m.gguf"
        f.write_bytes(b"GGUF")
        with mock.patch.object(api, "_booting") as ev, mock.patch.object(api.mdl.ModelManager, "load") as load:
            ev.is_set.return_value = True
            r = self.local.post("/api/engine/load", json={"path": str(f)})
        self.assertEqual(r.status_code, 409)
        self.assertIn("still loading", r.json()["detail"])
        load.assert_not_called()

    def test_reclaim_yield_unload_wait_for_the_start_up_load(self):
        # During boot llama-server's health reads "down": a reclaim would start a second one, and a
        # yield or an unload would stop the process boot() is waiting on.
        from engine import baton
        with mock.patch.object(api, "_booting") as ev, mock.patch.object(baton, "reclaim_gpu") as rec, \
                mock.patch.object(baton, "yield_gpu") as yld, mock.patch.object(api.mdl.ModelManager, "unload") as unl:
            ev.is_set.return_value = True
            for path, body in (("/api/engine/reclaim", None), ("/api/engine/yield", {"holder": "comfyui"}),
                               ("/api/engine/unload", None)):
                r = self.local.post(path, json=body) if body is not None else self.local.post(path)
                self.assertEqual(r.status_code, 409, path)
                self.assertIn("still loading", r.json()["detail"])
        rec.assert_not_called()
        yld.assert_not_called()
        unl.assert_not_called()

    def test_download_and_delete_validate_before_doing_anything(self):
        with mock.patch.object(api.mdl, "library_roots", return_value=[str(self.cfg)]):
            r = self.local.post("/api/engine/download", json={"repo": "../etc", "filename": "x.gguf", "destRoot": str(self.cfg)})
            self.assertEqual(r.status_code, 400)
            m = self.cfg / "keep.gguf"
            m.write_bytes(b"x")
            r = self.local.post("/api/engine/delete", json={"path": str(m), "confirm": "yes"})
            self.assertEqual(r.status_code, 400)
            self.assertTrue(m.exists())

    def test_watchdog_log_tail(self):
        log = self.cfg / "data" / "logs"
        log.mkdir(parents=True)
        (log / "watchdog.jsonl").write_text('{"event":"crash"}\nnot json\n{"event":"restarted"}\n')
        self.assertEqual([e["event"] for e in self.local.get("/api/engine/watchdog").json()], ["crash", "restarted"])


class BootTests(unittest.TestCase):
    def test_off_starts_only_the_watchdog(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(le, "APP_CFG_DIR", Path(d)), \
                mock.patch.object(api, "_booted", False), mock.patch.object(api.threading, "Thread") as T, \
                mock.patch.object(api.Engine, "start") as start:
            r = api.boot()
            self.assertEqual((r["enabled"], r["started"]), (False, None))
            start.assert_not_called()
            self.assertEqual(T.call_args.kwargs["name"], "engine-watchdog")
            self.assertEqual(api.boot(), {"booted": "already"})

    def test_booting_while_the_engine_starts_then_the_watchdog(self):
        seen = []
        with tempfile.TemporaryDirectory() as d, mock.patch.object(le, "APP_CFG_DIR", Path(d)), \
                mock.patch.object(api, "_booted", False), mock.patch.object(api.threading, "Thread") as T, \
                mock.patch.object(api.Engine, "health", return_value="down"):
            (Path(d) / "engine.json").write_text(json.dumps({"enabled": True}))

            def start(*a, **k):
                seen.append((api.booting(), T.called))
                return {"health": "ok"}
            with mock.patch.object(api.Engine, "start", side_effect=start):
                r = api.boot()
            self.assertEqual(r["started"], {"health": "ok"})
            self.assertEqual(seen, [(True, False)], "booting() during the load, watchdog not started yet")
            self.assertFalse(api.booting())
            self.assertEqual(T.call_args.kwargs["name"], "engine-watchdog")

    def test_a_failed_start_clears_booting(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(le, "APP_CFG_DIR", Path(d)), \
                mock.patch.object(api, "_booted", False), mock.patch.object(api.threading, "Thread"), \
                mock.patch.object(api.Engine, "health", return_value="down"), \
                mock.patch.object(api.Engine, "start", side_effect=RuntimeError("llama-server exited")):
            (Path(d) / "engine.json").write_text(json.dumps({"enabled": True}))
            self.assertIn("error", api.boot()["started"])
            self.assertFalse(api.booting())


if __name__ == "__main__":
    unittest.main()


class AgentRouteTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.cfg = Path(self.tmp.name)
        self.p = [mock.patch.object(le, "APP_CFG_DIR", self.cfg), mock.patch.object(le, "DATA_DIR", self.cfg / "data")]
        for p in self.p:
            p.start()
        app = FastAPI()
        app.include_router(api.router)
        self.local = TestClient(app, client=("127.0.0.1", 5000))
        self.remote = TestClient(app, client=("100.84.1.20", 5000))

    def tearDown(self):
        for p in self.p:
            p.stop()
        self.tmp.cleanup()

    def test_off_by_default_and_desktop_only(self):
        self.assertEqual(self.remote.post("/api/engine/agents/coder/run", json={"text": "hi"}).status_code, 403)
        self.assertEqual(self.remote.get("/api/engine/agents").status_code, 403)
        r = self.local.post("/api/engine/agents/coder/run", json={"text": "hi"})
        self.assertEqual(r.status_code, 409)
        self.assertIn("route_agents=false", r.json()["detail"])
        self.assertFalse(self.local.get("/api/engine/agents").json()["routeAgents"])

    def test_agents_summary_has_no_prompt_text(self):
        from engine import agent_runner as ar
        t = self.cfg / "agents.json"
        t.write_text(json.dumps({"agents": {"coder": {"prompt": "SECRET PROMPT TEXT", "promptSource": "built in", "toolAccess": [{"tool": "fetch", "access": "write"}]}}}))
        with mock.patch.object(ar, "TABLE", t):
            r = self.local.get("/api/engine/agents").json()
        self.assertTrue(r["agents"]["coder"]["hasPrompt"])
        self.assertNotIn("SECRET PROMPT TEXT", json.dumps(r))


class DocRouteTests(unittest.TestCase):
    def test_note_route_is_tony_only_and_desktop_only(self):
        app = FastAPI()
        app.include_router(api.router)
        local, remote = TestClient(app, client=("127.0.0.1", 5000)), TestClient(app, client=("100.84.1.20", 5000))
        self.assertEqual(remote.post("/api/engine/docs/note", json={"role": "tony", "title": "t", "text": "x"}).status_code, 403)
        self.assertEqual(remote.post("/api/engine/docs/scrolls/sync").status_code, 403)
        r = local.post("/api/engine/docs/note", json={"role": "coder", "title": "t", "text": "x"})
        self.assertEqual(r.status_code, 403)
        self.assertIn("only Tony", r.json()["detail"])
        self.assertEqual(local.post("/api/engine/docs/note", json={"role": "tony", "title": "", "text": "x"}).status_code, 400)
