"""engine/bench_turns.py: reading the inbox result and following one turn (no gateway)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from engine import bench_turns as b  # noqa: E402


class AnswerTests(unittest.TestCase):
    def test_the_desktops_nested_result_is_read(self):
        res = {"ok": True, "result": {"answer": "Hey Nic.", "answeredBy": "os", "tool": "time.now"}}
        self.assertEqual(b._answer(res), ("Hey Nic.", "os", "time.now"))

    def test_a_flat_result_and_errors(self):
        self.assertEqual(b._answer({"answer": "ok"}), ("ok", None, None))
        self.assertEqual(b._answer({"ok": False, "error": "boom"}), ("boom", None, None))
        self.assertEqual(b._answer(None), ("", None, None))


class OneTurnTests(unittest.TestCase):
    def test_first_word_and_done_from_a_nested_answer(self):
        t = [0.0]

        def clock():
            t[0] += 0.1
            return t[0]

        polls = iter([
            {"status": "running", "partial": "Hey", "partialSeq": 1},
            {"status": "done", "partialSeq": 2, "partial": "Hey Nic.", "result": {"ok": True, "result": {"answer": "Hey Nic.", "answeredBy": "os"}}},
        ])

        def get(method, url, body=None, timeout=30.0):
            return {"id": "q1"} if method == "POST" else next(polls)

        r = b.one_turn("Hey Tony", get=get, clock=clock)
        self.assertEqual((r["status"], r["answer"], r["by"]), ("done", "Hey Nic.", "os"))
        self.assertIsNotNone(r["firstSecs"])
        self.assertLessEqual(r["firstSecs"], r["doneSecs"])


if __name__ == "__main__":
    unittest.main()
