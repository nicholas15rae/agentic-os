"""Referee tests for the human-bytes spec (run from the worktree root):
python puzzle/specs/passes/human_bytes_unit.py

Fixed and locked (under puzzle/). Also runs the coder's own tests/test_human_bytes.py and needs
at least 3 of its tests to run and pass.
"""
import importlib.util
import io
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts"))

from human_bytes import human_bytes  # noqa: E402


class HumanBytesUnit(unittest.TestCase):
    def test_below_base(self):
        self.assertEqual(human_bytes(0), "0 B")
        self.assertEqual(human_bytes(1), "1 B")
        self.assertEqual(human_bytes(1023), "1023 B")
        self.assertEqual(human_bytes(999, binary=False), "999 B")

    def test_binary_units(self):
        self.assertEqual(human_bytes(1024), "1.0 KiB")
        self.assertEqual(human_bytes(1536), "1.5 KiB")
        self.assertEqual(human_bytes(5 * 1024 ** 3), "5.0 GiB")
        self.assertEqual(human_bytes(3 * 1024 ** 4), "3.0 TiB")

    def test_decimal_units(self):
        self.assertEqual(human_bytes(1000, binary=False), "1.0 kB")
        self.assertEqual(human_bytes(1234567, binary=False, precision=2), "1.23 MB")
        self.assertEqual(human_bytes(7 * 10 ** 9, binary=False), "7.0 GB")

    def test_precision(self):
        self.assertEqual(human_bytes(1536, precision=0), "2 KiB")
        self.assertEqual(human_bytes(1536, precision=3), "1.500 KiB")

    def test_rounding_carries_to_next_unit(self):
        self.assertEqual(human_bytes(1048575), "1.0 MiB")
        self.assertEqual(human_bytes(999_999, binary=False), "1.0 MB")

    def test_caps_at_peta(self):
        self.assertEqual(human_bytes(1024 ** 6), "1024.0 PiB")
        self.assertEqual(human_bytes(2 * 10 ** 18, binary=False), "2000.0 PB")

    def test_bad_input(self):
        with self.assertRaises(ValueError):
            human_bytes(-1)
        for bad in (1.5, True, "10", None):
            with self.assertRaises(TypeError):
                human_bytes(bad)


class CoderOwnTests(unittest.TestCase):
    def test_own_unit_test_exists_and_passes(self):
        path = ROOT / "tests" / "test_human_bytes.py"
        self.assertTrue(path.is_file(), "tests/test_human_bytes.py is missing")
        spec = importlib.util.spec_from_file_location("_coder_test_human_bytes", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        suite = unittest.defaultTestLoader.loadTestsFromModule(mod)
        res = unittest.TextTestRunner(stream=io.StringIO(), verbosity=0).run(suite)
        self.assertGreaterEqual(res.testsRun, 3, "tests/test_human_bytes.py needs at least 3 tests")
        self.assertTrue(res.wasSuccessful(),
                        "tests/test_human_bytes.py failed: "
                        + "; ".join(str(t) for t, _ in res.failures + res.errors))


if __name__ == "__main__":
    unittest.main()
