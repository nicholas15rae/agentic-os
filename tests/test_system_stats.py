import sys
import unittest
from pathlib import Path

# system_stats.py sits at the repo root; tests/run_all.py runs each module on its own.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import system_stats  # noqa: E402


class SystemStatsTest(unittest.TestCase):
    def test_parse_nvidia_smi(self):
        g = system_stats.parse_nvidia_smi("NVIDIA GeForce RTX 3060, 26, 11572, 12288, 55.16")
        self.assertEqual(g, {"name": "NVIDIA GeForce RTX 3060", "utilPct": 26.0, "vramUsedMb": 11572.0, "vramTotalMb": 12288.0, "tempC": 55.16})
        self.assertIsNone(system_stats.parse_nvidia_smi("garbage"))
        self.assertEqual(system_stats.parse_nvidia_smi("GPU, [N/A], 10, 20, [N/A]")["tempC"], None)

    def test_cpu_pct_between(self):
        self.assertAlmostEqual(system_stats.cpu_pct_between((100, 1000), (150, 1100)), 50.0)
        self.assertEqual(system_stats.cpu_pct_between((0, 10), (0, 10)), 0.0)

    def test_snapshot_shape(self):
        s = system_stats.snapshot()
        for k in ("hostname", "cpuPct", "memUsedMb", "memTotalMb", "gpu", "at"):
            self.assertIn(k, s)
        self.assertGreater(s["memTotalMb"], 0)
        self.assertTrue(0 <= s["cpuPct"] <= 100)


if __name__ == "__main__":
    unittest.main()
