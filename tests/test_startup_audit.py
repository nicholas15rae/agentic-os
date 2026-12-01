"""Startup audit (scripts/startup_audit.py): parsing and marking only, every source faked.

No registry, no schtasks, no real Startup folder is read here; the audit itself is read-only.
Run with: python -m pytest tests/test_startup_audit.py -q
"""
import shutil
import struct
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import startup_audit as sa  # noqa: E402

CSV = (
    '"HostName","TaskName","Next Run Time","Status","Logon Mode","Last Run Time","Last Result","Author","Task To Run","Start In","Comment","Scheduled Task State","Schedule Type"\n'
    '"PC","\\AI Stack Startup","N/A","Ready","Interactive only","x","0","me","powershell.exe -File G:\\ai-startup\\start-ai-stack.ps1 -Token abcdefghijklmnopqrstuvwxyz0123456789ABCDEF","","","Enabled","At logon time"\n'
    '"PC","\\AI Stack Startup","N/A","Ready","Interactive only","x","0","me","powershell.exe -File G:\\ai-startup\\start-ai-stack.ps1 -Token abcdefghijklmnopqrstuvwxyz0123456789ABCDEF","","","Enabled","At system start up"\n'
    '"PC","\\Microsoft\\Windows\\Foo","N/A","Ready","","x","0","MS","foo.exe","","","Enabled","At logon time"\n'
    '"PC","\\Weekly thing","N/A","Ready","","x","0","me","other.exe","","","Enabled","Weekly"\n'
    '"HostName","TaskName","Next Run Time","Status","Logon Mode","Last Run Time","Last Result","Author","Task To Run","Start In","Comment","Scheduled Task State","Schedule Type"\n'
    '"PC","\\Agentic OS nightly backup","N/A","Ready","","x","0","me","powershell.exe -File G:\\agentic os\\scripts\\nightly-backup.ps1","","","Disabled","Daily"\n'
)

AI_STACK = """# header
# ===================================================== 1. Bionic / Qwen ===
Start-Process bionic
# ===================================================== 1b. Gateway (8080) ===
# ================================================== 3. Ollama (11434) ===
# =====================================
"""
CC_START = """New-Svc 'gateway' 'Gateway (server.py)' "127.0.0.1:$GATEWAY_PORT" 90 (& $L 'gateway') `
New-Svc 'anythingllm' 'AnythingLLM RAG' "127.0.0.1:$ANYTHINGLLM_PORT" 120 'x' `
New-Svc 'kokoro' 'Kokoro TTS (Docker)' '127.0.0.1:8880' 240 'docker logs kokoro' `
"""

CC_SCRIPT = """<#
 Starts (only what isn't already running):
   Quantgress :8000 -> Gateway server.py :8080
   -> Whisper STT :8178

 Output goes to logs.
#>
# ----------------------------------------------------------- service table ---
New-Svc 'gateway' 'Gateway (server.py)' "127.0.0.1:$GATEWAY_PORT" 90 (& $L 'gateway') `
# ------------------------------------------------------------------ run ---
Say ''
# Quantgress first, so the trading bridge finds it.
# ---------------------------------------------------------------- summary ---
# --------------------------------------------------------------- desktop app ---
if ($x) {
    # indented note
}
"""


def make_lnk(target: str, args: str = "") -> bytes:
    """A minimal Shell Link: header + LinkInfo (local base path) + unicode arguments."""
    flags = 0x2 | 0x80 | (0x20 if args else 0)
    header = struct.pack("<I", 0x4C) + b"\0" * 16 + struct.pack("<I", flags) + b"\0" * (0x4C - 24)
    base = target.encode("latin-1") + b"\0"
    li_header = 28
    li = struct.pack("<IIIIIII", li_header + len(base) + 1, li_header, 0x1, 0, li_header, 0, li_header + len(base)) + base + b"\0"
    out = header + li
    if args:
        out += struct.pack("<H", len(args)) + args.encode("utf-16-le")
    return out


class Tests(unittest.TestCase):
    def test_read_lnk(self):
        info = sa.read_lnk(make_lnk(r"C:\Program Files\App\app.exe", "--hidden"))
        self.assertEqual(info["target"], r"C:\Program Files\App\app.exe")
        self.assertEqual(info["arguments"], "--hidden")
        self.assertEqual(sa.read_lnk(b"not a link"), {})
        self.assertEqual(sa.read_lnk(make_lnk("C:\\x.exe")[:0x50]), {})  # truncated: no crash

    def test_startup_folder_items(self):
        tmp = Path(tempfile.mkdtemp(prefix="sa-"))
        try:
            (tmp / "AnythingLLM.lnk").write_bytes(make_lnk(r"C:\Apps\AnythingLLM.exe"))
            (tmp / "desktop.ini").write_text("x")
            (tmp / "netbird.cmd").write_text("x")
            items = sa.startup_folder_items([("Startup folder (you)", tmp)], approved={"netbird.cmd": False})
            by = {i.name: i for i in items}
            self.assertEqual(set(by), {"AnythingLLM.lnk", "netbird.cmd"})
            self.assertEqual(by["AnythingLLM.lnk"].command, r"C:\Apps\AnythingLLM.exe")
            self.assertTrue(by["AnythingLLM.lnk"].enabled)
            self.assertFalse(by["netbird.cmd"].enabled)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_run_keys_and_approved(self):
        def read(hive, path):
            if path.endswith(r"CurrentVersion\Run") and hive == "HKCU":
                return [("Docker Desktop", r"C:\Docker\Docker Desktop.exe"), ("Discord", "discord.exe"), ("", "default")]
            if path.endswith(r"StartupApproved\Run") and hive == "HKCU":
                return [("Discord", b"\x03\0\0\0"), ("Docker Desktop", b"\x02\0\0\0")]
            return []

        items = {i.name: i for i in sa.run_key_items(read)}
        self.assertEqual(set(items), {"Docker Desktop", "Discord"})
        self.assertTrue(items["Docker Desktop"].enabled)
        self.assertFalse(items["Discord"].enabled)
        self.assertEqual(items["Discord"].source, "HKCU Run")

    def test_task_items(self):
        items, ms = sa.task_items(CSV)
        names = [i.name for i in items]
        self.assertEqual(names, ["\\AI Stack Startup", "\\Agentic OS nightly backup"])
        self.assertEqual(ms, 1)
        self.assertIn("At logon time", items[0].detail)
        self.assertIn("At system start up", items[0].detail)
        self.assertFalse(items[1].enabled)

    def test_scripts(self):
        self.assertEqual(sa.ps1_steps(AI_STACK), ["1. Bionic / Qwen", "1b. Gateway (8080)", "3. Ollama (11434)"])
        self.assertEqual(sa.ps1_steps("# Stops the stack.\n# Second line.\n$x = 1\n# later"), ["Stops the stack.", "Second line."])
        self.assertEqual([s[0] for s in sa.cc_services(CC_START)], ["gateway", "anythingllm", "kokoro"])

    def test_classify_depends_on_tony_host(self):
        bionic = sa.Item("step", "1. Bionic / Qwen")
        self.assertEqual(sa.classify(bionic, sa.rules(True)).tag, sa.LAB)
        self.assertEqual(sa.classify(sa.Item("step", "1. Bionic / Qwen"), sa.rules(False)).tag, sa.TONY)
        self.assertEqual(sa.classify(sa.Item("step", "1. Bionic / Qwen"), sa.rules(None)).tag, sa.UNKNOWN)
        R = sa.rules(True)
        self.assertEqual(sa.classify(sa.Item("svc", "Gateway (server.py)"), R).tag, sa.TONY)
        self.assertEqual(sa.classify(sa.Item("svc", "Ollama"), R).tag, sa.LAB)
        self.assertEqual(sa.classify(sa.Item("svc", "AnythingLLM RAG"), R).tag, sa.UNKNOWN)
        self.assertEqual(sa.classify(sa.Item("run", "Spotify", "spotify.exe"), R).tag, sa.UNKNOWN)
        self.assertEqual(sa.classify(sa.Item("ps1", "register-startup-task.ps1"), R).tag, sa.UNKNOWN)

    def test_classify_name_before_detail(self):
        """A script summary that names another script must not decide the mark."""
        R = sa.rules(True)
        cfg = sa.Item("ai-startup\\*.ps1", "ai-stack.config.ps1",
                      detail="AI STACK CONFIG; Edit THIS file only. start-ai-stack.ps1 / health-check.ps1 / stop-ai-stack.ps1 all read it")
        self.assertEqual(sa.classify(cfg, R).tag, sa.TONY)
        hc = sa.Item("ai-startup\\*.ps1", "health-check.ps1", detail="the gateway's embedder row ...")
        self.assertEqual(sa.classify(hc, R).why, "a health check helper, run by hand")
        stop = sa.Item("ai-startup\\*.ps1", "stop-ai-stack.ps1", detail="Stop the vault embedder")
        self.assertEqual(sa.classify(stop, R).why, "a stop / restart helper, not a logon step")
        # Nothing in the name: the detail still counts.
        self.assertEqual(sa.classify(sa.Item("task", "\\Thing", "x.exe", detail="runs ollama"), R).tag, sa.LAB)

    def test_cc_steps(self):
        steps = dict(sa.cc_steps(CC_SCRIPT))
        self.assertIn("launch order", steps)
        self.assertIn("Quantgress :8000 -> Gateway server.py :8080", steps["launch order"])
        self.assertEqual([s for s, _ in sa.cc_steps(CC_SCRIPT)], ["launch order", "service table", "run", "summary", "desktop app"])
        self.assertIn("Quantgress first", steps["run"])
        self.assertNotIn("indented", steps["desktop app"])

    def test_names_keep_their_label(self):
        edge = "MicrosoftEdgeAutoLaunch_" + "0123456789ABCDEF0123456789ABCDEF"
        self.assertEqual(sa.redact_name(edge), edge)
        self.assertEqual(sa.redact_name("Docker Desktop"), "Docker Desktop")
        self.assertNotIn("sk-abcdefghijklmnopqrstuv", sa.redact_name("x sk-abcdefghijklmnopqrstuv"))

    def test_tony_on_engine(self):
        tmp = Path(tempfile.mkdtemp(prefix="sa-"))
        try:
            p = tmp / "engine.json"
            self.assertIsNone(sa.tony_on_engine(p))
            p.write_text('{"enabled": true, "route_tony": true}')
            self.assertTrue(sa.tony_on_engine(p))
            p.write_text('{"enabled": true, "route_tony": "yes"}')  # only real booleans count
            self.assertFalse(sa.tony_on_engine(p))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_report_end_to_end_redacts(self):
        tmp = Path(tempfile.mkdtemp(prefix="sa-"))
        try:
            ai = tmp / "ai-startup"
            ai.mkdir()
            (ai / "start-ai-stack.ps1").write_text(AI_STACK)
            cc = tmp / "start-command-center.ps1"
            cc.write_text(CC_START)
            src = sa.Sources(
                folders=lambda: [],
                run_keys=lambda: [sa.Item("HKCU Run", "Thing", "thing.exe --api-key=sk-abcdefghijklmnopqrstuv", True)],
                tasks_csv=lambda: CSV,
                scripts=lambda: sa.script_items(ai, cc),
                on_engine=lambda: True,
            )
            md = sa.to_markdown(sa.collect(src))
            self.assertNotIn("sk-abcdefghijklmnopqrstuv", md)
            self.assertNotIn("abcdefghijklmnopqrstuvwxyz0123456789ABCDEF", md)
            self.assertIn("[REDACTED]", md)
            self.assertIn("Read-only", md)
            self.assertIn("1. Bionic / Qwen", md)
            self.assertIn("## Candidates to cut (Nic decides)", md)
            self.assertIn("_None found._", md)  # empty Startup folders section
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_never_writes(self):
        """The module has no write calls into the registry or the task scheduler."""
        src = (ROOT / "scripts" / "startup_audit.py").read_text(encoding="utf-8")
        for bad in ("SetValue", "DeleteValue", "DeleteKey", "CreateKey", "/change", "/delete", "/create", "KEY_WRITE", "KEY_ALL_ACCESS", "Register-ScheduledTask"):
            self.assertNotIn(bad, src)


if __name__ == "__main__":
    unittest.main()
