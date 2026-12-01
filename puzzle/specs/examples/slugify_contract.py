"""The example spec's contract test: the interface other pieces rely on.

    def slugify(text: str, max_len: int = 60) -> str
"""
import inspect
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "examples" / "puzzle"))

import slugify as mod  # noqa: E402


class SlugifyContract(unittest.TestCase):
    def test_signature(self):
        sig = inspect.signature(mod.slugify)
        self.assertEqual(list(sig.parameters), ["text", "max_len"])
        self.assertEqual(sig.parameters["max_len"].default, 60)

    def test_returns_str_within_default_limit(self):
        out = mod.slugify("x" * 200)
        self.assertIsInstance(out, str)
        self.assertLessEqual(len(out), 60)


if __name__ == "__main__":
    unittest.main()
