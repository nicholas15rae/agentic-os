"""The example spec's own tests (run from the worktree root): python puzzle/specs/examples/slugify_unit.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "examples" / "puzzle"))

from slugify import slugify  # noqa: E402


class SlugifyUnit(unittest.TestCase):
    def test_basic(self):
        self.assertEqual(slugify("Hello, World!"), "hello-world")

    def test_accents(self):
        self.assertEqual(slugify("Crème Brûlée à la carte"), "creme-brulee-a-la-carte")

    def test_runs_and_ends(self):
        self.assertEqual(slugify("  --a  b__c--  "), "a-b-c")

    def test_empty(self):
        self.assertEqual(slugify(""), "")
        self.assertEqual(slugify("!!! ???"), "")

    def test_max_len_no_trailing_dash(self):
        s = slugify("alpha beta gamma", max_len=11)
        self.assertLessEqual(len(s), 11)
        self.assertFalse(s.endswith("-"))
        self.assertEqual(s, "alpha-beta")


if __name__ == "__main__":
    unittest.main()
