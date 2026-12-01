"""End to end: the committed example spec, the builtin coder, and a stub OpenAI-compatible endpoint
on a free loopback port (stands in for the CPU-only llama-server; no model is loaded)."""
import json
import shutil
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from puzzle_testkit import ROOT, TempRepo, cpu_cfg, git, idle  # noqa: E402

from puzzle import joblog, report  # noqa: E402
from puzzle.runner import Runner  # noqa: E402
from puzzle.spec import load  # noqa: E402

WRONG = '''import re


def slugify(text, max_len=60):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:max_len]
'''
RIGHT = '''import re
import unicodedata


def slugify(text: str, max_len: int = 60) -> str:
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")
    return slug[:max_len].rstrip("-")
'''


class StubLLM(BaseHTTPRequestHandler):
    replies: list = []
    prompts: list = []

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        StubLLM.prompts.append(body["messages"][-1]["content"])
        code = StubLLM.replies.pop(0) if StubLLM.replies else RIGHT
        content = f"Here you go.\n=== FILE: examples/puzzle/slugify.py ===\n{code}=== END FILE ===\n"
        out = json.dumps({"choices": [{"message": {"role": "assistant", "content": content}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, *a):
        pass


class ExampleSpecEndToEnd(unittest.TestCase):
    def setUp(self):
        self.t = TempRepo()
        self.addCleanup(self.t.cleanup)
        ex = self.t.repo / "puzzle" / "specs" / "examples"
        shutil.copytree(ROOT / "puzzle" / "specs" / "examples", ex)
        git(self.t.repo, "add", "-A")
        git(self.t.repo, "commit", "-q", "-m", "example spec")
        self.base = git(self.t.repo, "rev-parse", "HEAD").strip()
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), StubLLM)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.addCleanup(self.srv.server_close)
        self.addCleanup(self.srv.shutdown)
        StubLLM.replies, StubLLM.prompts = [WRONG], []

    def test_builtin_coder_retries_with_the_error_and_passes(self):
        cfg = cpu_cfg(endpoint=f"http://127.0.0.1:{self.srv.server_address[1]}", timeout_s=30)
        r = Runner(self.t.data, cfg, self.t.factory(), guard_get=idle)
        s = load(ROOT / "puzzle" / "specs" / "examples" / "slugify.json")
        job = r.queue.add(s, base_ref="main", base_sha=self.base)
        res = r.run_next()
        self.assertEqual(res["state"], "passed", r.queue.get(job.id).last_error)
        self.assertEqual(r.queue.get(job.id).attempts, 2)
        self.assertEqual(len(StubLLM.prompts), 2)
        self.assertIn("def slugify(text: str, max_len: int = 60) -> str", StubLLM.prompts[0])
        self.assertIn("(new file: create it)", StubLLM.prompts[0])
        self.assertIn("creme-brulee", StubLLM.prompts[1])  # the failing assertion went back to the coder
        files = git(self.t.repo, "diff", "--name-only", f"{self.base}..{res['branch']}").split()
        self.assertEqual(files, ["examples/puzzle/slugify.py"])
        att = [x for x in joblog.read(self.t.data, job.id) if x["event"] == "attempt"]
        self.assertGreater(att[0]["prompt_chars"], 500)
        text = report.build(r.queue, self.t.repo, self.t.data, all_jobs=True)
        self.assertIn("unicodedata", text)


if __name__ == "__main__":
    unittest.main()
