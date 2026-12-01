"""Startup audit (READ-ONLY): everything that launches at logon, for "Cutting the fat".

Section pass, Efficiency pass -> Cutting the fat (docs/gabagoul-section-by-section-pass.md). Lists:
  * the Startup folders (yours and All Users), shortcut targets read from the .lnk bytes;
  * the Run / RunOnce registry keys (HKCU, HKLM, HKLM WOW6432Node), opened with KEY_READ only, plus
    whether Task Manager has the entry switched off (StartupApproved);
  * scheduled tasks that start at logon or boot (`schtasks /query /fo csv /v`, a query only), and
    any task that runs something from G:\\ai-startup or the repo;
  * what G:\\ai-startup\\*.ps1 does, step by step (its "# === N. Step ===" headers);
  * scripts/start-command-center.ps1: its launch order and "# ---- section ---" steps, then its
    services table.

Each item is marked "needed by Tony", "Model Lab only" or "unknown", with a short reason. The
marks are a starting point for Nic, not a decision: nothing is switched off here.

This script never modifies anything: no registry writes, no schtasks change / delete calls, no edits to
the startup scripts. Token-looking values in command lines are redacted.

Usage:
  python scripts/startup_audit.py                 # markdown to stdout
  python scripts/startup_audit.py --out docs/reports/startup-audit-YYYY-MM-DD.md
Standard library only.
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
import struct
import subprocess
import sys
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Callable, Optional

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from dev_drive_report import redact  # noqa: E402  (one redaction rule for both reports)

AI_STARTUP = Path(r"G:\ai-startup")
CC_START = ROOT / "scripts" / "start-command-center.ps1"
ENGINE_JSON = Path(os.environ.get("APPDATA", str(Path.home()))) / "os.agentic.commandcenter" / "engine.json"

TONY, LAB, UNKNOWN = "needed by Tony", "Model Lab only", "unknown"


@dataclass
class Item:
    source: str
    name: str
    command: str = ""
    enabled: Optional[bool] = None  # None = no on/off state known
    tag: str = UNKNOWN
    why: str = ""
    detail: str = ""


# ── classification ───────────────────────────────────────────────────────────


def tony_on_engine(path: Path = ENGINE_JSON) -> Optional[bool]:
    """engine.json enabled AND route_tony (real booleans), the same test as start-ai-stack.ps1.
    None when it can't be read."""
    try:
        cfg = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(cfg, dict):
        return None
    return cfg.get("enabled") is True and cfg.get("route_tony") is True


def rules(on_engine: Optional[bool]) -> list[tuple[re.Pattern, str, str]]:
    """(pattern, tag, why), first match wins. Lower-case text is matched."""
    if on_engine:
        bionic = (LAB, "Tony answers on the built-in engine (engine.json route_tony on); Bionic / LM Studio only feeds Model Lab")
        inst2 = (LAB, "Tony is on the built-in engine, so this second llama-server copy of his model isn't his path")
    elif on_engine is False:
        bionic = (TONY, "engine.json route_tony is off, so Tony's model still loads on Bionic / LM Studio")
        inst2 = (UNKNOWN, "an older second host for Tony's model; check whether anything still calls :1236")
    else:
        bionic = (UNKNOWN, "engine.json unreadable here: Tony is on Bionic unless the built-in engine is switched on")
        inst2 = (UNKNOWN, "an older second host for Tony's model; check whether anything still calls :1236")
    R = [
        (r"ai-stack\.config", TONY, "settings (paths, ports) that start-ai-stack.ps1 reads"),
        (r"^(?:stop|restart)-ai-stack|[\\/ ](?:stop|restart)-ai-stack", UNKNOWN, "a stop / restart helper, not a logon step"),
        (r"health-check", UNKNOWN, "a health check helper, run by hand"),
        (r"^register-|register-[a-z-]+\.ps1", UNKNOWN, "a one-time setup helper that registers a scheduled task; not run at logon"),
        (r"start-ai-stack|ai-startup|register-startup-task|agenticos-startup|ai stack", TONY, "the logon script that brings up Tony's stack"),
        (r"start-command-center|gabagool|gabagoul|command center|commandcenter|command-center", TONY, "the Command Center app / launcher Tony runs in"),
        (r"\bgateway\b|server\.py|:8080|port 8080|8443", TONY, "the gateway: phone turns, Gateway Tony, the shared store"),
        (r"netbird", TONY, "the phone reaches the gateway over NetBird"),
        (r"whisper|\bstt\b|:817[78]|8177|8178|fw_server", TONY, "speech to text for Tony's voice"),
        (r"kokoro|:8880", TONY, "Kokoro: Tony's fallback voice (ElevenLabs is primary)"),
        (r"llama-server \(tony\)|instance2|:1236|1236", *inst2),
        (r"built-in engine|:1238|1238", TONY, "the built-in engine (Tony's model when route_tony is on)"),
        (r"embedder|:1237|1237|nomic", UNKNOWN, "vault embeddings on the CPU; vault search falls back to plain text without it"),
        (r"bionic|lm studio|lmstudio|lms\.exe|:1235|1235", *bionic),
        (r"anythingllm|:3001", UNKNOWN, "AnythingLLM is being retired (Section 26 import done); uninstalling is Nic's call"),
        (r"ollama|11434", LAB, "Ollama: model experiments, not on Tony's path"),
        (r"comfyui|:8188", UNKNOWN, "ComfyUI renders (idle-time); not needed for Tony to answer"),
        (r"\bn8n\b|5678", UNKNOWN, "n8n still carries the Gmail / Calendar mirror; whether the gateway agents replace it is unchecked"),
        (r"docker", UNKNOWN, "Docker hosts Kokoro (Tony's fallback voice) and n8n"),
        (r"whatsapp|wa-ingest", UNKNOWN, "WhatsApp bridge / ingester: off unless switched on"),
        (r"\btws\b|ibkr|trader workstation|trading bridge|bridge\.log", UNKNOWN, "trading (IBKR paper), separate from Tony"),
        (r"quantgress", UNKNOWN, "Quantgress feeds trading_rag, not Tony's answers"),
        (r"nightly-backup|backup", UNKNOWN, "backups: keep, but they don't need to run at logon"),
    ]
    return [(re.compile(p, re.I), t, w) for p, t, w in R]


def classify(item: Item, rule_list: list[tuple[re.Pattern, str, str]]) -> Item:
    """Name + command first; the detail (a script's summary, which often names other scripts) only
    when nothing matched those."""
    for text in (" ".join([item.name, item.command]).lower(), item.detail.lower()):
        if not text.strip():
            continue
        for pat, tag, why in rule_list:
            if pat.search(text):
                item.tag, item.why = tag, why
                return item
    item.tag, item.why = UNKNOWN, "not part of the AI stack as far as this script can tell"
    return item


# ── Startup folders (.lnk read from its bytes; nothing is opened or run) ─────


def read_lnk(data: bytes) -> dict:
    """Target path, arguments and working dir from a Shell Link (.lnk) file. {} when unreadable."""
    try:
        if len(data) < 0x4C or struct.unpack_from("<I", data, 0)[0] != 0x4C:
            return {}
        flags = struct.unpack_from("<I", data, 0x14)[0]
        pos = 0x4C
        if flags & 0x1:  # HasLinkTargetIDList
            pos += 2 + struct.unpack_from("<H", data, pos)[0]
        out: dict = {}
        if flags & 0x2:  # HasLinkInfo
            li_size = struct.unpack_from("<I", data, pos)[0]
            li_flags = struct.unpack_from("<I", data, pos + 8)[0]
            base_off = struct.unpack_from("<I", data, pos + 16)[0]
            suffix_off = struct.unpack_from("<I", data, pos + 24)[0]

            def cstr(o: int) -> str:
                end = data.index(b"\0", pos + o)
                return data[pos + o:end].decode("mbcs" if os.name == "nt" else "latin-1", "replace")

            if li_flags & 0x1 and base_off:
                out["target"] = cstr(base_off) + (cstr(suffix_off) if suffix_off else "")
            pos += li_size
        unicode = bool(flags & 0x80)
        for bit, key in ((0x4, "name"), (0x8, "relative"), (0x10, "workdir"), (0x20, "arguments"), (0x40, "icon")):
            if flags & bit:
                n = struct.unpack_from("<H", data, pos)[0]
                pos += 2
                size = n * 2 if unicode else n
                raw = data[pos:pos + size]
                out[key] = raw.decode("utf-16-le" if unicode else "latin-1", "replace")
                pos += size
        if "target" not in out and out.get("relative"):
            out["target"] = out["relative"]
        return out
    except (struct.error, ValueError, IndexError):
        return {}


def startup_folder_dirs() -> list[tuple[str, Path]]:
    dirs = []
    if os.environ.get("APPDATA"):
        dirs.append(("Startup folder (you)", Path(os.environ["APPDATA"]) / r"Microsoft\Windows\Start Menu\Programs\Startup"))
    if os.environ.get("PROGRAMDATA"):
        dirs.append(("Startup folder (all users)", Path(os.environ["PROGRAMDATA"]) / r"Microsoft\Windows\Start Menu\Programs\StartUp"))
    return dirs


def startup_folder_items(dirs: Optional[list[tuple[str, Path]]] = None, approved: Optional[dict] = None) -> list[Item]:
    items: list[Item] = []
    approved = approved or {}
    for label, d in dirs if dirs is not None else startup_folder_dirs():
        if not d.is_dir():
            continue
        for f in sorted(d.iterdir()):
            if f.name.lower() == "desktop.ini" or not f.is_file():
                continue
            cmd = str(f)
            if f.suffix.lower() == ".lnk":
                try:
                    info = read_lnk(f.read_bytes())
                except OSError:
                    info = {}
                cmd = " ".join(x for x in (info.get("target", "(unreadable shortcut)"), info.get("arguments", "")) if x)
            items.append(Item(label, f.name, cmd, approved.get(f.name.lower(), True)))  # no entry = on
    return items


# ── Run keys (winreg, KEY_READ only) ─────────────────────────────────────────

RUN_KEYS = [
    ("HKCU", r"Software\Microsoft\Windows\CurrentVersion\Run"),
    ("HKCU", r"Software\Microsoft\Windows\CurrentVersion\RunOnce"),
    ("HKLM", r"Software\Microsoft\Windows\CurrentVersion\Run"),
    ("HKLM", r"Software\Microsoft\Windows\CurrentVersion\RunOnce"),
    ("HKLM", r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run"),
    ("HKLM", r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\RunOnce"),
]
APPROVED = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved"


def _read_values(hive: str, path: str) -> list[tuple[str, object]]:
    try:
        import winreg
    except ImportError:
        return []
    root = {"HKCU": winreg.HKEY_CURRENT_USER, "HKLM": winreg.HKEY_LOCAL_MACHINE}[hive]
    out = []
    try:
        with winreg.OpenKey(root, path, 0, winreg.KEY_READ) as k:
            i = 0
            while True:
                try:
                    name, value, _ = winreg.EnumValue(k, i)
                except OSError:
                    break
                out.append((name, value))
                i += 1
    except OSError:
        pass
    return out


def approved_states(sub: str, read: Callable = _read_values) -> dict[str, bool]:
    """StartupApproved\\<sub>: first byte even (02/06) = on, odd (03/07) = switched off in Task Manager."""
    out: dict[str, bool] = {}
    for hive in ("HKCU", "HKLM"):
        for name, value in read(hive, APPROVED + "\\" + sub):
            if isinstance(value, (bytes, bytearray)) and value:
                out[name.lower()] = value[0] % 2 == 0
    return out


def run_key_items(read: Callable = _read_values) -> list[Item]:
    on = approved_states("Run", read)
    on32 = approved_states("Run32", read)
    items = []
    for hive, path in RUN_KEYS:
        for name, value in read(hive, path):
            if not name:
                continue
            state = (on32 if "WOW6432Node" in path else on).get(name.lower(), True)  # no entry = on
            short = path.split("CurrentVersion\\")[-1] + (" (32-bit)" if "WOW6432Node" in path else "")
            items.append(Item(f"{hive} {short}", name, str(value), state))
    return items


# ── scheduled tasks (schtasks /query: a query only) ──────────────────────────


def query_schtasks() -> str:
    try:
        p = subprocess.run(["schtasks", "/query", "/fo", "csv", "/v"], capture_output=True, text=True, errors="replace",
                           timeout=120, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return p.stdout or ""
    except (OSError, subprocess.SubprocessError):
        return ""


STACK_HINT = re.compile(r"ai-startup|agentic os|agentic-os|quantgress|command center|gabag", re.I)


def task_items(csv_text: str) -> tuple[list[Item], int]:
    """Tasks that start at logon / boot, or run something from the stack. Microsoft's own tasks are
    counted, not listed. Returns (items, microsoft_logon_count)."""
    rows = list(csv.reader(io.StringIO(csv_text)))
    header: Optional[list[str]] = None
    seen: dict[str, Item] = {}
    ms = set()
    for r in rows:
        if not r:
            continue
        if r[0] == "HostName":
            header = r
            continue
        if header is None or len(r) != len(header):
            continue
        d = dict(zip(header, r))
        name = d.get("TaskName", "")
        sched = d.get("Schedule Type", "")
        run = d.get("Task To Run", "")
        at_logon = bool(re.search(r"logon|log on|start ?up|boot", sched, re.I))
        if not (at_logon or STACK_HINT.search(run) or STACK_HINT.search(name)):
            continue
        if name.lower().startswith("\\microsoft\\"):
            if at_logon:
                ms.add(name)
            continue
        state = d.get("Scheduled Task State", "")
        it = seen.get(name)
        if it is None:
            it = Item("Scheduled task", name, run, None if not state else state.lower() == "enabled", detail=sched)
            seen[name] = it
        elif sched and sched not in it.detail:
            it.detail += f"; {sched}"
    return list(seen.values()), len(ms)


# ── startup scripts (summarised: the step headers, never the whole script) ──

STEP = re.compile(r"^#\s*=+\s*([^=]*[A-Za-z][^=]*?)\s*=+\s*$")
SVC = re.compile(r"^New-Svc\s+'([^']+)'\s+'([^']+)'\s+(\S+)")


def ps1_steps(text: str) -> list[str]:
    steps = [m.group(1) for m in map(STEP.match, text.splitlines()) if m]
    if steps:
        return steps
    # No step headers: the first comment block stands in for a summary.
    out = []
    for ln in text.splitlines():
        s = ln.strip()
        if s.startswith("#") and len(s) > 2 and not s.startswith("#Requires"):
            out.append(s.lstrip("# ").strip())
        elif out and s and not s.startswith("#"):
            break
    return out[:4]


def cc_services(text: str) -> list[tuple[str, str, str]]:
    return [(m.group(1), m.group(2), m.group(3).strip('"')) for m in map(SVC.match, text.splitlines()) if m]


SECTION = re.compile(r"^#\s*-{3,}\s*([A-Za-z][^-]*?)\s*-{3,}\s*$")


def cc_steps(text: str) -> list[tuple[str, str]]:
    """start-command-center.ps1's own steps: the launch order from its header ("Starts ..."), then
    each "# ---- name ---" section with its first top-level comments as the summary."""
    lines = text.splitlines()
    out: list[tuple[str, str]] = []
    order: list[str] = []
    for i, ln in enumerate(lines):
        if ln.strip().startswith("Starts"):
            for nxt in lines[i + 1:]:
                if not nxt.strip() or nxt.strip().startswith("="):
                    break
                order.append(" ".join(nxt.split()))
            break
    if order:
        out.append(("launch order", " ".join(order)))
    cur: Optional[str] = None
    notes: list[str] = []
    for ln in lines:
        m = SECTION.match(ln)
        if m:
            if cur is not None:
                out.append((cur, " ".join(notes[:3])))
            cur, notes = m.group(1), []
        elif cur is not None and ln.startswith("# "):
            notes.append(ln[2:].strip())
    if cur is not None:
        out.append((cur, " ".join(notes[:3])))
    return out


def script_items(ai_dir: Path = AI_STARTUP, cc_start: Path = CC_START) -> list[Item]:
    items: list[Item] = []
    if ai_dir.is_dir():
        for f in sorted(ai_dir.glob("*.ps1")):
            try:
                steps = ps1_steps(f.read_text(encoding="utf-8", errors="replace"))
            except OSError:
                steps = []
            if f.name.lower() == "start-ai-stack.ps1":
                for s in steps:
                    items.append(Item(f"{f.name} step", s, "", None))
            else:
                items.append(Item(f"{ai_dir.name}\\*.ps1", f.name, "", None, detail="; ".join(steps)[:300]))
    if cc_start.is_file():
        text = cc_start.read_text(encoding="utf-8", errors="replace")
        for step, summary in cc_steps(text):
            # The launcher's own steps: marked as the launcher (the services below carry their own marks).
            items.append(Item("start-command-center.ps1 step", step, "start-command-center.ps1", None, detail=summary[:300]))
        for key, name, endpoint in cc_services(text):
            items.append(Item("start-command-center.ps1 service", name, endpoint, None, detail=key))
    return items


# ── report ───────────────────────────────────────────────────────────────────


@dataclass
class Sources:
    folders: Callable[[], list[Item]] = startup_folder_items
    run_keys: Callable[[], list[Item]] = run_key_items
    tasks_csv: Callable[[], str] = query_schtasks
    scripts: Callable[[], list[Item]] = script_items
    on_engine: Callable[[], Optional[bool]] = tony_on_engine


def collect(src: Optional[Sources] = None) -> dict:
    src = src or Sources()
    on_engine = src.on_engine()
    R = rules(on_engine)
    if src.folders is startup_folder_items:
        folders = startup_folder_items(approved=approved_states("StartupFolder"))
    else:
        folders = src.folders()
    tasks, ms_count = task_items(src.tasks_csv())
    groups = {
        "Startup folders": folders,
        "Registry Run keys": src.run_keys(),
        "Scheduled tasks (logon / boot, or from the stack)": tasks,
        "Startup scripts": src.scripts(),
    }
    for items in groups.values():
        for it in items:
            classify(it, R)
            it.command = redact(it.command)
            it.detail = redact(it.detail)
            it.name = redact_name(it.name)
    return {"groups": {k: [asdict(i) for i in v] for k, v in groups.items()}, "microsoftLogonTasks": ms_count,
            "tonyOnEngine": on_engine, "generatedAt": time.time()}


_NAME_ID = re.compile(r"^([A-Za-z][A-Za-z ]*_)([A-Fa-f0-9]{8,64})$")


def redact_name(name: str) -> str:
    """Entry names are labels, not secrets, but apps append ids to them (Edge's Run value is
    `MicrosoftEdgeAutoLaunch_<profile hash>`). A readable prefix + hex id stays as it is, so Nic can
    tell which entry it is; anything else goes through the usual token redaction."""
    if _NAME_ID.match(name or ""):
        return name
    return redact(name)


def _esc(s: str) -> str:
    return (s or "").replace("|", "\\|").replace("\n", " ")


def to_markdown(rep: dict) -> str:
    L = ["# Startup audit", ""]
    L.append(f"Generated {time.strftime('%Y-%m-%d %H:%M', time.localtime(rep['generatedAt']))} by `scripts/startup_audit.py`. "
             "**Read-only:** nothing was switched off, edited or removed. The marks below are a starting point; "
             "what to cut from startup is Nic's call.")
    L.append("")
    oe = rep.get("tonyOnEngine")
    L.append("Tony's model host: " + ("the built-in engine (engine.json `enabled` and `route_tony` on)." if oe else
                                     "Bionic / LM Studio (engine.json `route_tony` off)." if oe is False else
                                     "unknown (engine.json not readable)."))
    L.append("")
    counts = {TONY: 0, LAB: 0, UNKNOWN: 0}
    for items in rep["groups"].values():
        for it in items:
            counts[it["tag"]] = counts.get(it["tag"], 0) + 1
    L.append(f"**{counts[TONY]}** needed by Tony, **{counts[LAB]}** Model Lab only, **{counts[UNKNOWN]}** unknown.")
    L.append("")
    for title, items in rep["groups"].items():
        L.append(f"## {title} ({len(items)})")
        L.append("")
        if not items:
            L.append("_None found._")
            L.append("")
            continue
        L.append("| Where | Name | Runs | On | Mark | Why |")
        L.append("|---|---|---|---|---|---|")
        for it in items:
            on = {True: "on", False: "off", None: ""}[it["enabled"]]
            cmd, detail, name = redact(it["command"]), redact(it["detail"]), redact_name(it["name"])
            runs = cmd or detail
            if cmd and detail:
                runs = f"{cmd} ({detail})"
            L.append(f"| {_esc(it['source'])} | {_esc(name)} | `{_esc(runs)[:220]}` | {on} | {it['tag']} | {_esc(it['why'])} |" if runs else
                     f"| {_esc(it['source'])} | {_esc(name)} |  | {on} | {it['tag']} | {_esc(it['why'])} |")
        L.append("")
    if rep.get("microsoftLogonTasks"):
        L.append(f"Also {rep['microsoftLogonTasks']} Windows (\\Microsoft\\) tasks start at logon or boot; they are not listed.")
        L.append("")
    L.append("## Candidates to cut (Nic decides)")
    L.append("")
    cand = [it for items in rep["groups"].values() for it in items if it["tag"] == LAB]
    if cand:
        for it in cand:
            L.append(f"- {_esc(redact_name(it['name']))} ({_esc(it['source'])}): {_esc(it['why'])}")
    else:
        L.append("- Nothing is marked Model Lab only.")
    L.append("- Every \"unknown\" row needs a yes / no from Nic before anything changes.")
    L.append("")
    # Every value from the machine was redacted field by field above (names with the label rule), so
    # no whole-page pass: it would mask the id-suffixed names again.
    return "\n".join(L)


def main(argv: Optional[list[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Read-only startup audit (never modifies anything).")
    ap.add_argument("--out", help="write the markdown here")
    a = ap.parse_args(argv)
    md = to_markdown(collect())
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(md, encoding="utf-8")
        print(f"wrote {a.out}")
    else:
        sys.stdout.write(md)
    return 0


if __name__ == "__main__":
    sys.exit(main())
