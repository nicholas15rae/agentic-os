"""Trading watch (fix pass 12-01, item 4): Tony reports fills, stop-outs and the day's P&L to the
phone WITHOUT the trading bot being loaded onto Tony.

A small read-only watcher in the gateway process. Every POLL_S it GETs the trading bridge's
snapshot (`/status`: today's IBKR executions + the account's daily P&L) and its trade journal
(`/intel/journal`: closed trades with their exit reason), turns anything new into a short line in
Tony's voice (fixed templates, no model call), and appends it to a small feed that the desktop app
and the phone poll (`GET /api/trading/watch/feed`). The apps raise it as a notification in its
own "Trading watch" category (Settings -> Comms; on Android also its own channel), so it can be
muted on each device, and the phone can optionally have Tony say it out loud when he is idle.

What it can NOT do, by construction:
- place, modify or cancel an order, or touch the kill switch / mode / auto mode: the only bridge
  call in this file is `trading_api._bridge_get` (GET); there is no POST to the bridge at all
  (a unit test checks the source for it);
- load anything onto Tony: no tool, no prompt text, no model call. Tony's voice toggle ("watch the
  trades") only flips `enabled` in data/trading/watch.json through PUT /api/trading/watch.

Idempotent across restarts: seen execution ids, journaled trade ids and the last summary day are
kept in data/trading/watch_state.json. Turning the watch on (or the first run) marks what is
already there as seen, so it never floods the phone with old fills.
"""

from __future__ import annotations

import json
import os
import secrets
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Optional

from fastapi import APIRouter, HTTPException, Request

BASE_DIR = Path(__file__).resolve().parent

POLL_S = 30.0
FIRST_DELAY_S = 20.0
FEED_MAX = 60
FILL_MAX_AGE_S = 6 * 3600  # a fill older than this when first seen (gateway was down) is not announced
SEEN_KEEP_S = 3 * 86400
CLOSED_KEEP = 500
SUMMARY_AFTER_CLOSE_S = 5 * 60
JOURNAL_LIMIT = 50
STOP_REASONS = {"stop_loss": "stop", "premium_stop": "premium stop"}
EVENTS = ("fills", "stops", "summary")

DEFAULT_CONFIG: dict[str, Any] = {
    "enabled": False,
    "events": {"fills": True, "stops": True, "summary": True},
    "quietHours": {"enabled": False, "start": "22:00", "end": "07:00"},
    # Phone: Tony says each line out loud when he is idle (never over Nic or another turn).
    "speak": False,
}

router = APIRouter(prefix="/api/trading/watch", tags=["trading-watch"])

_LOCK = threading.RLock()
_stop = threading.Event()
_thread: Optional[threading.Thread] = None


def watch_dir() -> Path:
    d = os.environ.get("TRADING_WATCH_DIR", "").strip()
    return Path(d) if d else BASE_DIR / "data" / "trading"


# â”€â”€ config + state (small JSON files, atomic writes) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


def _read_json(p: Path) -> dict[str, Any]:
    try:
        v = json.loads(p.read_text(encoding="utf-8"))
        return v if isinstance(v, dict) else {}
    except (OSError, ValueError):
        return {}


def _write_json(p: Path, v: dict[str, Any]) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(json.dumps(v, indent=2), encoding="utf-8")
    os.replace(tmp, p)


def _hhmm(v: Any, default: str) -> str:
    s = str(v or "").strip()
    try:
        h, m = s.split(":")
        if 0 <= int(h) <= 23 and 0 <= int(m) <= 59:
            return f"{int(h):02d}:{int(m):02d}"
    except ValueError:
        pass
    return default


def normalize_config(raw: dict[str, Any] | None) -> dict[str, Any]:
    """Merge onto the defaults, keeping only known keys with the right types."""
    raw = raw if isinstance(raw, dict) else {}
    ev = raw.get("events") if isinstance(raw.get("events"), dict) else {}
    qh = raw.get("quietHours") if isinstance(raw.get("quietHours"), dict) else {}
    dq = DEFAULT_CONFIG["quietHours"]
    return {
        "enabled": bool(raw.get("enabled", DEFAULT_CONFIG["enabled"])),
        "events": {k: bool(ev.get(k, DEFAULT_CONFIG["events"][k])) for k in EVENTS},
        "quietHours": {"enabled": bool(qh.get("enabled", dq["enabled"])), "start": _hhmm(qh.get("start"), dq["start"]), "end": _hhmm(qh.get("end"), dq["end"])},
        "speak": bool(raw.get("speak", DEFAULT_CONFIG["speak"])),
    }


def load_config(d: Path | None = None) -> dict[str, Any]:
    return normalize_config(_read_json((d or watch_dir()) / "watch.json"))


def save_config(patch: dict[str, Any], d: Path | None = None) -> dict[str, Any]:
    """Merge `patch` into the saved config. Turning the watch on re-primes it (no flood of old events)."""
    d = d or watch_dir()
    with _LOCK:
        cur = load_config(d)
        merged = {**cur, **{k: v for k, v in patch.items() if k in DEFAULT_CONFIG}}
        if isinstance(patch.get("events"), dict):
            merged["events"] = {**cur["events"], **patch["events"]}
        if isinstance(patch.get("quietHours"), dict):
            merged["quietHours"] = {**cur["quietHours"], **patch["quietHours"]}
        cfg = normalize_config(merged)
        _write_json(d / "watch.json", cfg)
        if cfg["enabled"] and not cur["enabled"]:
            st = load_state(d)
            st["primed"] = False
            save_state(st, d)
    return cfg


def load_state(d: Path | None = None) -> dict[str, Any]:
    s = _read_json((d or watch_dir()) / "watch_state.json")
    return {
        "primed": bool(s.get("primed")),
        "fills": s.get("fills") if isinstance(s.get("fills"), dict) else {},
        "closed": [str(x) for x in s.get("closed") or []][-CLOSED_KEEP:],
        "summaryDay": str(s.get("summaryDay") or ""),
        "feed": [f for f in s.get("feed") or [] if isinstance(f, dict)][-FEED_MAX:],
        "lastPoll": s.get("lastPoll"),
        "lastError": s.get("lastError"),
    }


def save_state(st: dict[str, Any], d: Path | None = None) -> None:
    _write_json((d or watch_dir()) / "watch_state.json", st)


def push_item(kind: str, title: str, body: str, key: str, *, silent: bool = False, d: Path | None = None) -> dict[str, Any]:
    """Put one line in the feed the apps poll, whether or not the watch is switched on (the trading
    heartbeat's health alert, kind "health": the apps raise it in its own "Trading health" category).
    Idempotent on `key`: the same key already in the feed is returned, not added twice."""
    with _LOCK:
        st = load_state(d)
        for it in st["feed"]:
            if it.get("key") == key:
                return it
        item = {"id": f"tw{secrets.token_hex(6)}", "key": key, "ts": time.time(), "kind": kind, "title": title, "body": body, "silent": silent}
        st["feed"] = (st["feed"] + [item])[-FEED_MAX:]
        save_state(st, d)
        return item


# â”€â”€ Tony's lines (fixed templates) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


def money(x: float | None, signed: bool = True) -> str:
    v = float(x or 0.0)
    s = f"${abs(v):,.2f}"
    if not signed:
        return s
    return f"+{s}" if v > 0 else f"-{s}" if v < 0 else s


def _qty(q: float) -> str:
    return f"{q:g}"


def _what(f: dict[str, Any]) -> str:
    """SPY / SPY 450C 20261218: options read as underlying + strike + right + expiry."""
    sym = f.get("underlying") or f.get("symbol") or "?"
    if f.get("secType") in ("OPT", "FOP") and f.get("strike"):
        return f"{sym} {f['strike']:g}{f.get('right') or ''} {f.get('expiry') or ''}".strip()
    return str(sym)


def fill_line(g: dict[str, Any]) -> dict[str, str]:
    side = "bought" if g["side"] == "BOT" else "sold"
    ref = g.get("orderRef") or ""
    tag = "Stop filled" if ref.startswith("GUARD-STOP-") else "Kill switch fill" if ref.startswith("KILL-") else "Expiry flatten" if ref.startswith("GUARD-EXP-") else "Filled"
    price = f" at {money(g['price'], signed=False)}" if g.get("price") else ""
    return {"title": f"Trading watch: {g['what']}", "body": f"{tag}: {side} {_qty(g['shares'])} {g['what']}{price}."}


def stop_line(rec: dict[str, Any]) -> dict[str, str]:
    sym = rec.get("symbol") or "?"
    pnl = float(rec.get("pnl") or 0.0)
    r = rec.get("rMultiple")
    kind = STOP_REASONS.get(rec.get("exitReason") or "", "stop")
    cur = rec.get("currency") or "USD"
    res = f"Lost {money(abs(pnl), signed=False)}" if pnl < 0 else f"Out at {money(pnl)}"
    rtxt = f" ({r:+.1f}R)" if isinstance(r, (int, float)) else ""
    ccy = "" if cur == "USD" else f" {cur}"
    return {"title": f"Trading watch: stop hit on {sym}", "body": f"Stopped out of {sym} on the {kind}. {res}{ccy}{rtxt}."}


def summary_line(pnl: dict[str, Any] | None, trades: list[dict[str, Any]], day_label: str, closed: bool = True) -> dict[str, str]:
    """The day's P&L: the account's daily P&L from IBKR when the bridge has it, plus the journal's closed trades."""
    pnl = pnl or {}
    n = len(trades)
    wins = sum(1 for t in trades if (t.get("pnl") or 0) > 0)
    losses = sum(1 for t in trades if (t.get("pnl") or 0) < 0)
    stops = sum(1 for t in trades if t.get("exitReason") in STOP_REASONS)
    realized_j = round(sum(float(t.get("pnl") or 0) for t in trades), 2)
    daily = pnl.get("daily")
    lead = "Market's closed." if closed else "So far today:"
    if daily is None and not n:
        body = f"{lead} No trades today, and no P&L from the broker."
    elif not n and abs(float(daily or 0)) < 0.005:
        body = f"{lead} No trades today. P&L flat."
    else:
        parts = [f"{lead} Day P&L {money(daily if daily is not None else realized_j)}"]
        if n:
            parts.append(f"on {n} closed trade{'s' if n != 1 else ''} ({wins} win{'s' if wins != 1 else ''}, {losses} loss{'es' if losses != 1 else ''})")
        body = " ".join(parts) + "."
        if stops:
            body += f" {stops} stop{'s' if stops != 1 else ''} hit."
        unreal = pnl.get("unrealized")
        if unreal is not None and abs(float(unreal)) >= 0.005:
            body += f" Open positions {money(unreal)}."
    return {"title": f"Trading watch: P&L {day_label}", "body": body}


# â”€â”€ quiet hours â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


def in_quiet_hours(cfg: dict[str, Any], local: datetime) -> bool:
    qh = cfg.get("quietHours") or {}
    if not qh.get("enabled"):
        return False
    s, e = qh.get("start", "22:00"), qh.get("end", "07:00")
    now = local.strftime("%H:%M")
    if s == e:
        return False
    return (s <= now < e) if s < e else (now >= s or now < e)


# â”€â”€ the watcher â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


def group_fills(fills: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Partial executions of one order on one contract and side â†’ one line (VWAP price)."""
    out: dict[tuple, dict[str, Any]] = {}
    for f in fills:
        sh = float(f.get("shares") or 0)
        if sh <= 0:
            continue
        key = (f.get("orderId"), f.get("conId"), f.get("side"))
        g = out.setdefault(key, {"what": _what(f), "side": f.get("side"), "shares": 0.0, "notional": 0.0, "orderRef": f.get("orderRef") or "",
                                 "time": f.get("time") or 0, "execIds": []})
        g["shares"] += sh
        g["notional"] += sh * float(f.get("price") or 0)
        g["time"] = max(g["time"], f.get("time") or 0)
        g["execIds"].append(str(f.get("execId") or ""))
    for g in out.values():
        g["price"] = g["notional"] / g["shares"] if g["shares"] else None
    return sorted(out.values(), key=lambda g: g["time"])


class Watcher:
    """One poll = `tick()`. Injected fetchers and clock so the tests run on fake journal events."""

    def __init__(
        self,
        *,
        fetch_status: Callable[[], dict[str, Any]],
        fetch_journal: Callable[[], list[dict[str, Any]]],
        calendar: Any = None,
        clock: Callable[[], float] = time.time,
        local_now: Callable[[float], datetime] | None = None,
        d: Path | None = None,
    ) -> None:
        self.fetch_status = fetch_status
        self.fetch_journal = fetch_journal
        self.cal = calendar
        self.clock = clock
        self.local_now = local_now or (lambda t: datetime.fromtimestamp(t))
        self.d = d

    # The feed: what the apps poll. Each item has a stable id (no duplicate notification per device).
    def _push(self, st: dict[str, Any], kind: str, line: dict[str, str], key: str, silent: bool) -> dict[str, Any]:
        item = {"id": f"tw{secrets.token_hex(6)}", "key": key, "ts": self.clock(), "kind": kind, "title": line["title"], "body": line["body"], "silent": silent}
        st["feed"] = (st["feed"] + [item])[-FEED_MAX:]
        return item

    def _ny_day(self, now: float) -> tuple[str, Any]:
        if self.cal is not None:
            t = self.cal.ny_now(now)
            return t.strftime("%Y-%m-%d"), t
        return datetime.fromtimestamp(now).strftime("%Y-%m-%d"), None

    def _after_close(self, now: float) -> bool:
        """A trading day, five minutes after its close (13:00 on half days). No calendar â†’ never automatic."""
        if self.cal is None:
            return False
        t = self.cal.ny_now(now)
        if not self.cal.is_trading_day(t.date()):
            return False
        ct = self.cal.close_time(t.date())
        if ct is None:
            return False
        close_at = t.replace(hour=ct.hour, minute=ct.minute, second=0, microsecond=0).timestamp()
        return now >= close_at + SUMMARY_AFTER_CLOSE_S

    def _today_trades(self, journal: list[dict[str, Any]], now: float) -> list[dict[str, Any]]:
        if self.cal is None:
            start = datetime.fromtimestamp(now).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
        else:
            start = self.cal.ny_now(now).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
        return [t for t in journal if float(t.get("closedAt") or 0) >= start]

    def summary_now(self, closed: bool = False) -> dict[str, str]:
        """On demand: today's P&L so far (read-only, pushes nothing)."""
        now = self.clock()
        snap = self.fetch_status()
        trades = self._today_trades(self.fetch_journal(), now)
        day, _ = self._ny_day(now)
        return summary_line(snap.get("pnl"), trades, day, closed=closed)

    def tick(self, *, force_summary: bool = False) -> list[dict[str, Any]]:
        """Poll once; returns the items added to the feed. Never raises on a bridge that is down."""
        now = self.clock()
        with _LOCK:
            cfg = load_config(self.d)
            st = load_state(self.d)
            if not cfg["enabled"] and not force_summary:
                return []
            try:
                snap = self.fetch_status()
                journal = self.fetch_journal()
            except Exception as e:  # noqa: BLE001 - bridge down / offline: try next poll
                st["lastError"] = f"{type(e).__name__}"
                st["lastPoll"] = now
                save_state(st, self.d)
                return []
            if snap.get("state") == "BRIDGE_OFFLINE":
                st["lastError"], st["lastPoll"] = "bridge offline", now
                save_state(st, self.d)
                return []
            fills = [f for f in snap.get("fills") or [] if isinstance(f, dict) and f.get("execId")]
            added: list[dict[str, Any]] = []
            quiet = in_quiet_hours(cfg, self.local_now(now))
            day, _ = self._ny_day(now)

            if not st["primed"] and snap.get("state") != "CONNECTED":
                # Not primed yet and IBKR isn't connected: the bridge's fill list is empty or stale, so
                # priming now would mark nothing as seen and every fill of the day would be announced
                # as news on reconnect. Wait for CONNECTED (an on-demand summary still goes out below).
                pass
            elif not st["primed"]:
                # First run / just turned on: what's already there is history, not news.
                for f in fills:
                    st["fills"][str(f["execId"])] = f.get("time") or now
                st["closed"] = (st["closed"] + [str(t.get("intentId")) for t in journal if t.get("intentId")])[-CLOSED_KEEP:]
                if self._after_close(now):
                    st["summaryDay"] = day  # turned on after today's close: the first summary is tomorrow's
                st["primed"] = True
            elif cfg["enabled"]:
                # Fills (grouped per order), each execution announced once.
                new = [f for f in fills if str(f["execId"]) not in st["fills"]]
                for f in new:
                    st["fills"][str(f["execId"])] = f.get("time") or now
                if cfg["events"]["fills"]:
                    for g in group_fills(new):
                        if g["time"] and now - g["time"] > FILL_MAX_AGE_S:
                            continue
                        added.append(self._push(st, "fill", fill_line(g), f"fill:{g['execIds'][0]}", quiet))
                # Stop-outs: journaled trades closed by a stop.
                seen = set(st["closed"])
                for t in sorted(journal, key=lambda r: float(r.get("closedAt") or 0)):
                    iid = str(t.get("intentId") or "")
                    if not iid or iid in seen:
                        continue
                    seen.add(iid)
                    st["closed"].append(iid)
                    if cfg["events"]["stops"] and t.get("exitReason") in STOP_REASONS:
                        added.append(self._push(st, "stop", stop_line(t), f"stop:{iid}", quiet))
                st["closed"] = st["closed"][-CLOSED_KEEP:]

            # Daily P&L after the close (once per trading day), or on demand.
            want_summary = force_summary or (cfg["enabled"] and cfg["events"]["summary"] and st["summaryDay"] != day and self._after_close(now))
            if want_summary:
                line = summary_line(snap.get("pnl"), self._today_trades(journal, now), day, closed=self._after_close(now))
                added.append(self._push(st, "summary", line, f"summary:{day}" + (f":{int(now)}" if force_summary else ""), quiet and not force_summary))
                if not force_summary:
                    st["summaryDay"] = day

            # Forget old executions (IBKR's list is per session anyway).
            cutoff = now - SEEN_KEEP_S
            st["fills"] = {k: v for k, v in st["fills"].items() if float(v or now) >= cutoff}
            st["lastPoll"], st["lastError"] = now, None
            save_state(st, self.d)
            return added


# â”€â”€ live wiring (GETs to the bridge through trading_api) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


def _live_watcher() -> Watcher:
    import trading_api  # noqa: PLC0415 - gateway module; read-only helpers only

    def status() -> dict[str, Any]:
        return trading_api._bridge_get("/status", timeout=5.0)

    def journal() -> list[dict[str, Any]]:
        return trading_api._bridge_get(f"/intel/journal?limit={JOURNAL_LIMIT}", timeout=8.0).get("trades") or []

    return Watcher(fetch_status=status, fetch_journal=journal, calendar=trading_api._market_calendar())


def _loop() -> None:
    if _stop.wait(FIRST_DELAY_S):
        return
    w = _live_watcher()
    while not _stop.is_set():
        try:
            if load_config()["enabled"]:
                w.tick()
        except Exception as e:  # noqa: BLE001 - never kill the gateway thread
            print(f"[trading-watch] poll failed: {type(e).__name__}")
        if _stop.wait(POLL_S):
            return


def start() -> bool:
    global _thread
    if _thread and _thread.is_alive():
        return False
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="trading-watch", daemon=True)
    _thread.start()
    return True


def stop() -> None:
    _stop.set()


# â”€â”€ routes: config + feed (nothing here reaches the broker except GETs) â”€â”€â”€â”€â”€â”€â”€â”€â”€


def _view(d: Path | None = None) -> dict[str, Any]:
    st = load_state(d)
    return {**load_config(d), "lastPoll": st["lastPoll"], "lastError": st["lastError"], "running": bool(_thread and _thread.is_alive())}


@router.get("")
def watch_get():
    return _view()


@router.put("")
async def watch_put(request: Request):
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(400, "body must be JSON") from None
    if not isinstance(body, dict):
        raise HTTPException(400, "body must be a JSON object")
    save_config(body)
    return _view()


@router.get("/feed")
def watch_feed(since: float = 0, limit: int = 20):
    """The apps poll this; newest last. `silent` items arrived in quiet hours (listed, not buzzed)."""
    items = [i for i in load_state()["feed"] if float(i.get("ts") or 0) > since]
    cfg = load_config()
    # `speak` rides along so a phone picks up a change made on the desktop without reopening Settings.
    return {"items": items[-max(1, min(limit, FEED_MAX)):], "now": time.time(), "enabled": cfg["enabled"], "speak": cfg["speak"]}


@router.get("/summary")
def watch_summary():
    """Today's P&L so far, as Tony would say it (reads the bridge; pushes nothing)."""
    try:
        return _live_watcher().summary_now()
    except Exception as e:  # noqa: BLE001
        raise HTTPException(503, f"trading bridge not reachable ({type(e).__name__})") from None


@router.post("/summary")
def watch_summary_push():
    """On demand: put today's P&L line in the feed now (the phone gets it like the after-close one)."""
    added = _live_watcher().tick(force_summary=True)
    if not added:
        raise HTTPException(503, "trading bridge not reachable")
    return added[-1]
