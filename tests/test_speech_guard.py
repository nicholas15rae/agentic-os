"""Sensitive data rule on the gateway: speech_guard.py against the case list Rust and the webview share,
and POST /api/cc/lang/tts applying it before every engine (ElevenLabs, Kokoro, XTTS).

Run with: python -m pytest tests/test_speech_guard.py -q
"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import speech_guard as sg  # noqa: E402

CASES = json.loads((ROOT / "command center" / "src-tauri" / "tests" / "fixtures" / "speech_guard_cases.json").read_text(encoding="utf-8"))


class SpeechGuardCases(unittest.TestCase):
    def test_luhn(self):
        self.assertTrue(sg.luhn("4111111111111111"))
        self.assertTrue(sg.luhn("046454286"))
        self.assertFalse(sg.luhn("4111111111111112"))
        self.assertFalse(sg.luhn(""))

    def test_every_shared_must_redact_case(self):
        self.assertGreater(len(CASES["redact"]), 40)
        for src, out in CASES["redact"]:
            self.assertEqual(sg.speech_redact(src)[0], out, src)
            self.assertEqual(sg.speech_redact(out)[0], out, f"idempotent: {out}")

    def test_every_shared_must_keep_case(self):
        self.assertGreater(len(CASES["keep"]), 40)
        for t in CASES["keep"]:
            self.assertEqual(sg.speech_redact(t)[0], t, t)

    def test_kinds_only(self):
        self.assertEqual(sg.speech_redact("PIN 4821 and 4111111111111111")[1], ["card", "pin/code"])
        self.assertEqual(sg.speech_redact("hello Nic")[1], [])


class GatewayTtsIsGuarded(unittest.TestCase):
    """Any client (an old phone build, a direct call): the engines never get the secret."""

    SECRET = "Your Visa is 4111 1111 1111 1111 and the **PIN:** 4821. Call 416-555-1234."
    SAFE = "Your Visa is the card ending in 1111 and the PIN: on your screen. Call 416-555-1234."

    def setUp(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        import language_hub_api as lh

        self.lh = lh
        app = FastAPI()
        app.include_router(lh.router)
        self.c = TestClient(app)
        self.heard = []
        self.saved = {k: getattr(lh, k) for k in ("_providers", "_tts_providers", "_kokoro", "_eleven_tts", "_kokoro_tts")}
        providers = {
            "providers": [
                {"id": "kokoro", "kind": "tts", "engine": "kokoro", "baseUrl": "http://127.0.0.1:1/v1", "model": "kokoro", "voice": "am_michael"},
                {"id": "elevenlabs", "kind": "tts", "engine": "elevenlabs", "baseUrl": "https://api.elevenlabs.io/v1", "model": "eleven_v4_turbo", "voice": "QhEKgDl6KUJsO1FPiuSD"},
            ],
            "agentVoices": {"general": {"engine": "elevenlabs", "voice": "QhEKgDl6KUJsO1FPiuSD"}},
        }
        lh._providers = lambda: providers
        lh._tts_providers = lambda: providers["providers"]
        lh._kokoro = lambda: providers["providers"][0]
        lh._eleven_tts = lambda t, v, m: self.heard.append(("elevenlabs", t)) or b"MP3"
        lh._kokoro_tts = lambda p, t, v: self.heard.append(("kokoro", t)) or b"MP3"

    def tearDown(self):
        for k, v in self.saved.items():
            setattr(self.lh, k, v)

    def test_agent_line_elevenlabs(self):
        r = self.c.post("/api/cc/lang/tts", json={"text": self.SECRET, "lang": "en", "agent": "general"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.heard, [("elevenlabs", self.SAFE)])

    def test_explicit_elevenlabs_and_kokoro(self):
        self.c.post("/api/cc/lang/tts", json={"text": self.SECRET, "lang": "en", "engine": "elevenlabs"})
        self.c.post("/api/cc/lang/tts", json={"text": self.SECRET, "lang": "en"})
        self.assertEqual(self.heard, [("elevenlabs", self.SAFE), ("kokoro", self.SAFE)])

    def test_plain_text_is_untouched(self):
        self.c.post("/api/cc/lang/tts", json={"text": "Call me at 416-555-1234, **Nic**.", "lang": "en"})
        self.assertEqual(self.heard, [("kokoro", "Call me at 416-555-1234, **Nic**.")])


if __name__ == "__main__":
    unittest.main()
