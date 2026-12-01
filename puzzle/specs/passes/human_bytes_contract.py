"""Contract test for the human-bytes spec: the interface report scripts rely on.

    def human_bytes(n: int, binary: bool = True, precision: int = 1) -> str
"""
import inspect
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "scripts"))

import human_bytes as mod  # noqa: E402


class HumanBytesContract(unittest.TestCase):
    def test_signature(self):
        sig = inspect.signature(mod.human_bytes)
        self.assertEqual(list(sig.parameters), ["n", "binary", "precision"])
        self.assertIs(sig.parameters["binary"].default, True)
        self.assertEqual(sig.parameters["precision"].default, 1)

    def test_returns_str(self):
        self.assertIsInstance(mod.human_bytes(123456789), str)


if __name__ == "__main__":
    unittest.main()
