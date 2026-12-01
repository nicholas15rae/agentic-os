"""Dev drive cleanup report on the gateway (section pass: Dev drive cleanup audit). READ-ONLY.

  * GET /api/dev-drive/report        the last report as JSON (+ its markdown); `?format=md` = markdown.
    Token-gated like every /api route (server.py ZeroTrustMiddleware).
  * A monthly loop (the real gateway process only, see server.py lifespan): at the first check of a
    new month it re-runs scripts/dev_drive_report.py and keeps one shared-store reminder
    ("G: is X GB used, cleanup report ready", repeat monthly, the 1st at 10:00) up to date. The
    reminder fires through the app's normal reminder scheduler on whichever device is open.

Nothing here deletes, prunes or moves anything; the report lists what could go, and Nic removes it by
hand after saying yes. Deleting the reminder in the app turns it off for good (a soft-deleted row is
never recreated).
"""
from __future__ import annotations

import json
import sys
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import PlainTextResponse

ROOT = Path(__file__).parent.resolve()
DIR = ROOT / "data" / "dev-drive"  # gitignored
DOCS_REPORTS = ROOT / "docs" / "reports"
REMINDER_ID = "dev-drive-monthly"
REMINDER_HOUR = 10
CHECK_EVERY_S = 6 * 3600
FIRST_DELAY_S = 600  # let the startup task finish before walking the drive
REPORT_LINK = "/api/dev-drive/report?format=md"

_lock = threading.Lock()
_stop = threading.Event()
_thread: Optional[threading.Thread] = None


def configure(directory: Path, docs_reports: Optional[Path] = None) -> None:
    """Point the store somewhere else (tests)."""
    global DIR, DOCS_REPORTS
    DIR = Path(directory)
    if docs_reports is not None:
        DOCS_REPORTS = Path(docs_reports)


def _report_mod():
    scripts = str(ROOT / "scripts")
    if scripts not in sys.path:
        sys.path.insert(0, scripts)
    import dev_drive_report  # noqa: WPS433 (scripts/ is not a package)

    return dev_drive_report


# ── store ────────────────────────────────────────────────────────────────────


def save_report(rep: dict, markdown: str) -> None:
    mod = _report_mod()
    DIR.mkdir(parents=True, exist_ok=True)
    with _lock:
        tmp = DIR / "last.json.tmp"
        tmp.write_text(json.dumps(mod.redact_obj(rep), indent=1), encoding="utf-8")
        tmp.replace(DIR / "last.json")
        (DIR / "last.md").write_text(markdown, encoding="utf-8")


def load_report() -> Optional[dict]:
    """{report, markdown, headline} from the last saved run, else the newest committed copy in
    docs/reports/ (markdown only), else None."""
    mod = _report_mod()
    with _lock:
        j, m = DIR / "last.json", DIR / "last.md"
        if j.is_file():
            try:
                rep = json.loads(j.read_text(encoding="utf-8"))
                md = m.read_text(encoding="utf-8") if m.is_file() else mod.to_markdown(rep)
                return {"report": rep, "markdown": md, "headline": mod.headline(rep), "source": "gateway"}
            except (OSError, ValueError):
                pass
    docs = sorted(DOCS_REPORTS.glob("dev-drive-report-*.md")) if DOCS_REPORTS.is_dir() else []
    if docs:
        md = docs[-1].read_text(encoding="utf-8")
        return {"report": None, "markdown": md, "headline": None, "source": f"docs/reports/{docs[-1].name}"}
    return None


# ── reminder (the shared store's reminders collection, same rows the app's scheduler fires) ──


def next_first_of_month(now: datetime, hour: int = REMINDER_HOUR) -> datetime:
    first = now.replace(day=1, hour=hour, minute=0, second=0, microsecond=0)
    if first > now:
        return first
    return first.replace(year=now.year + 1, month=1) if now.month == 12 else first.replace(month=now.month + 1)


def reminder_body(headline: str, due_ms: int) -> dict:
    return {
        "title": headline,
        "kind": "reminder",
        "dueAt": due_ms,
        "repeat": "monthly",
        "source": "local",
        "notes": f"Dev drive cleanup report: {REPORT_LINK} (also docs/reports/). Nothing is removed "
                 "automatically; worktrees and build folders go only after you say yes. Delete this "
                 "reminder to turn it off.",
    }


def ensure_reminder(headline: str, now: Optional[datetime] = None, cc: Any = None) -> str:
    """Create or refresh the monthly reminder. Returns "created", "updated" or "off" (Nic deleted it)."""
    if cc is None:
        import command_center_api as cc
    now = now or datetime.now()
    with cc._db_lock, cc.db() as c:
        r = c.execute("SELECT * FROM items WHERE id=? AND collection='reminders'", (REMINDER_ID,)).fetchone()
        ts = time.time()
        if r is not None and r["deleted"]:
            return "off"
        if r is not None:
            data = json.loads(r["data"])
            body = reminder_body(headline, int(data.get("dueAt") or 0))
            data.update(title=body["title"], notes=body["notes"])  # keep dueAt / firedAt / repeat as the app left them
            c.execute("UPDATE items SET data=?, updated=? WHERE id=?", (json.dumps(data), ts, REMINDER_ID))
            return "updated"
        due = int(next_first_of_month(now).timestamp() * 1000)
        c.execute(
            "INSERT INTO items(id,collection,data,created,updated,deleted) VALUES(?,'reminders',?,?,?,0)",
            (REMINDER_ID, json.dumps(reminder_body(headline, due)), ts, ts),
        )
        return "created"


def due_for_refresh(rep: Optional[dict], now: Optional[float] = None) -> bool:
    """A new report at the first check of each calendar month (or when there is none)."""
    if not rep or not rep.get("report"):
        return True
    at = float(rep["report"].get("generatedAt") or 0)
    now = time.time() if now is None else now
    return time.strftime("%Y-%m", time.localtime(at)) != time.strftime("%Y-%m", time.localtime(now))


def tick(generate: Optional[Callable[[], dict]] = None, cc: Any = None) -> Optional[str]:
    mod = _report_mod()
    if not due_for_refresh(load_report()):
        return None
    rep = (generate or mod.generate)()
    save_report(rep, mod.to_markdown(rep))
    return ensure_reminder(mod.headline(rep), cc=cc)


def _loop() -> None:
    if _stop.wait(FIRST_DELAY_S):
        return
    while True:
        try:
            r = tick()
            if r:
                print(f"[dev-drive] report refreshed; reminder {r}")
        except Exception as e:  # never take the gateway down
            print(f"[dev-drive] check failed: {type(e).__name__}: {str(e)[:160]}")
        if _stop.wait(CHECK_EVERY_S):
            return


def start() -> bool:
    """Start the monthly check (the real gateway process only). Idempotent."""
    global _thread
    if _thread and _thread.is_alive():
        return False
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="dev-drive-report", daemon=True)
    _thread.start()
    return True


def stop() -> None:
    _stop.set()


# ── HTTP ─────────────────────────────────────────────────────────────────────

router = APIRouter(prefix="/api/dev-drive", tags=["dev-drive"])


@router.get("/report")
def http_report(format: str = Query("json", pattern="^(json|md)$")):
    rep = load_report()
    if rep is None:
        raise HTTPException(404, "No dev drive report yet (the gateway makes one each month).")
    if format == "md":
        return PlainTextResponse(rep["markdown"], media_type="text/markdown; charset=utf-8")
    return {"ok": True, "readOnly": True, **rep}
