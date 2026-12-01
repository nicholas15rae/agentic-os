"""Trading heartbeat (12-01): a one-line, read-only check every 5 minutes during market hours.

Every check answers "is the system alive, and why didn't it trade?" in one line, e.g.

    13:25 ET · 7 symbols · data fresh · 0 signals · no trade: no setup (SPY trend/breakout/volume; ...); next scan 15:45 ET

What a check does (all GETs to the trading bridge, through `trading_api._bridge_get`):
  /status (connection, positions), /desk (mode, kill-switch lock, halt), /rules (Engine R: enabled,
  active params, hard limits, universe, scan time, entries today), /engines (Engine A auto-scan),
  /bars 1d per universe symbol (the daily bars Engine R's rule reads) and /bars 1m for the first
  symbol (the newest bar = how fresh the market data is).
Then it runs Engine R's own rule, `rule_signal.signal` (the SAME function the live engine and the
backtest use, loaded by path, pure stdlib), on each symbol's latest daily bars and lists the
conditions that fail per symbol, plus the real blockers in effect.

What it can NOT do, by construction: place, modify or cancel an order, or change the mode, the
rules, the limits, the kill switch or any setting. The only bridge call in this file is a GET;
there is no POST, no executor or desk import (a unit test checks the source).

Schedule: weekdays 09:30 to the close (13:00 on half days), NYSE holidays skipped, from
trading/market_calendar.py (America/New_York via zoneinfo, never the PC's zone). Checks run on
the clock (09:30, 09:35, ...) plus one at gateway startup when inside hours. Off hours the thread
sleeps in 10-minute chunks and does nothing else.

Freshness. The bridge's market data is IBKR type 4 (delayed-frozen) unless IBKR_MARKET_DATA_TYPE
says otherwise, and its historical bars then lag the clock by about 15 minutes (measured 12-01:
at 13:26:11 ET the newest 1-minute SPY bar was 13:10-13:11). So freshness is measured against the
expected delay: lag = (now - delay) - newest bar end, and the data is STALE when lag >= 10
minutes during market hours (on delayed data: no bar newer than ~25 minutes). Before the first
bar of the day can exist (09:30 + delay) the session open is the reference, so a quiet first few
minutes don't read as stale. With live data (type 1/2) the delay is 0.

Stale alert: exactly one phone notification per stale episode (it first passes 10 minutes during
market hours; the episode ends when data is fresh again). The episode is kept on disk, so a gateway
restart doesn't resend. It goes through the trading watch feed (the same path the apps already
poll, even when the trade watch is switched off) as kind "health", which the apps raise in their own
"Trading health" notification category (mutable per device).

Files (gitignored data folder): data/trading/heartbeat.jsonl (one record per check, with the
human line; records older than KEEP_DAYS are dropped once a day) and heartbeat_state.json.
"""

from __future__ import annotations

import importlib.util
import json
import os
import threading
import time
import urllib.parse
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable, Optional

from fastapi import APIRouter

BASE_DIR = Path(__file__).resolve().parent
TRADING_DIR = BASE_DIR / "trading"

CHECK_EVERY_S = 5 * 60
STALE_AFTER_S = 10 * 60
DELAYED_S = 15 * 60          # IBKR delayed data (types 3 / 4)
TICK_S = 60.0                # in hours: wake each minute (staleness / notification without a bridge call)
OFF_HOURS_SLEEP_S = 600.0
FIRST_DELAY_S = 25.0
KEEP_DAYS = 7
HISTORY_DEFAULT = 12
HISTORY_MAX = 100
SCAN_GRACE_S = 10 * 60       # rule_engine.SCAN_GRACE_S: the scan is due for 10 minutes from scan_time_et
LINE_SYMBOLS = 3             # per-symbol detail in the one-liner (the rest: "+N more")
NOTIFY_KIND = "health"

router = APIRouter(prefix="/api/trading/heartbeat", tags=["trading-heartbeat"])

_LOCK = threading.RLock()
_stop = threading.Event()
_thread: Optional[threading.Thread] = None
_SIGNAL = None


def hb_dir() -> Path:
    d = os.environ.get("TRADING_HEARTBEAT_DIR", "").strip()
    return Path(d) if d else BASE_DIR / "data" / "trading"


def _rule_signal():
    """trading/rule_signal.py loaded by path (stdlib only), like trading_api._market_calendar."""
    global _SIGNAL
    if _SIGNAL is None:
        spec = importlib.util.spec_from_file_location("trading_rule_signal", TRADING_DIR / "rule_signal.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)  # type: ignore[union-attr]
        _SIGNAL = mod
    return _SIGNAL


# ── market data type → expected delay ─────────────────────────────────────────


def market_data_type(env: dict[str, str] | None = None, dotenv: Path | None = None) -> int:
    """IBKR_MARKET_DATA_TYPE as trading/config.py reads it (env over the repo .env), default 4."""
    raw = (env if env is not None else os.environ).get("IBKR_MARKET_DATA_TYPE", "").strip()
    if not raw:
        try:
            for line in (dotenv or BASE_DIR / ".env").read_text(encoding="utf-8").splitlines():
                k, _, v = line.partition("=")
                if k.strip() == "IBKR_MARKET_DATA_TYPE":
                    raw = v.strip().strip('"').strip("'")
        except OSError:
            pass
    try:
        v = int(raw)
    except ValueError:
        return 4
    return v if v in (1, 2, 3, 4) else 4


def expected_delay_s(md_type: int) -> int:
    return DELAYED_S if md_type in (3, 4) else 0


# ── schedule (pure; `cal` = trading/market_calendar.py) ───────────────────────


def in_hours(cal: Any, now: float) -> bool:
    return bool(cal is not None and cal.regular_session_open(now))


def slot_start(cal: Any, now: float) -> float:
    """The 5-minute boundary on the New York clock at or before `now`."""
    t = cal.ny_now(now)
    return t.replace(minute=t.minute - t.minute % 5, second=0, microsecond=0).timestamp()


def slot_key(cal: Any, now: float) -> str:
    return cal.ny_now(slot_start(cal, now)).strftime("%Y%m%d-%H%M")


def session_open_ts(cal: Any, now: float) -> float:
    t = cal.ny_now(now)
    return t.replace(hour=cal.OPEN.hour, minute=cal.OPEN.minute, second=0, microsecond=0).timestamp()


def next_check_at(cal: Any, now: float) -> float:
    """The next on-the-clock check strictly after `now`: the next 5-minute slot today, else the next open."""
    if in_hours(cal, now):
        nxt = slot_start(cal, now) + CHECK_EVERY_S
        if in_hours(cal, nxt):
            return nxt
    return cal.next_open(now).timestamp()


def check_slots(cal: Any, day_ts: float) -> list[str]:
    """Every check time ('HH:MM' NY) of the trading day containing `day_ts` (empty on weekends / holidays)."""
    t = cal.ny_now(day_ts)
    if cal.close_time(t.date()) is None:
        return []
    out, at = [], session_open_ts(cal, day_ts)
    while in_hours(cal, at):
        out.append(cal.ny_now(at).strftime("%H:%M"))
        at += CHECK_EVERY_S
    return out


# ── freshness (pure) ──────────────────────────────────────────────────────────


def freshness(newest_end: float | None, now: float, delay_s: float, open_ts: float) -> dict[str, Any]:
    """lag = (now - expected delay) - max(newest bar end, today's open). Stale at >= 10 minutes."""
    ref = max(float(newest_end or 0.0), open_ts)
    lag = (now - delay_s) - ref
    return {"fresh": lag < STALE_AFTER_S, "lagS": max(0.0, lag), "ref": ref}


# ── one check (pure: inputs → record) ─────────────────────────────────────────


def candles_to_daily(candles: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Bridge /bars 1d candles ({t, o, h, l, c, v}; daily ones stamped 21:00 UTC) → Engine R's bar rows."""
    out = []
    for c in candles or []:
        try:
            day = datetime.fromtimestamp(int(c["t"]), timezone.utc).strftime("%Y-%m-%d")
        except (KeyError, TypeError, ValueError, OSError):
            continue
        out.append({"date": day, "open": c.get("o"), "high": c.get("h"), "low": c.get("l"), "close": c.get("c"), "volume": c.get("v")})
    return out


def daily_range(params: dict[str, Any]) -> str:
    """Smallest bridge range that holds enough sessions for the rule (SMA slow, lookback, ATR)."""
    need = max(int(params.get("sma_slow") or 50), int(params.get("breakout_lookback") or 20) + 1, int(params.get("atr_period") or 14) + 1) + 5
    return "3mo" if need <= 60 else "6mo" if need <= 120 else "1y"


def _held(status: dict[str, Any] | None) -> set[str]:
    """Symbols held or with a working DAY buy: Engine R's own open_symbols (it skips them)."""
    return _rule_signal().open_symbols(status or {})


LIMIT_KEYS = ("max_daily_loss_base", "max_trades_per_day", "max_open_positions")


def _limit_block(limits: dict[str, Any], status: dict[str, Any] | None, entries: Any, held: set[str]) -> str | None:
    """Engine R's own hard-limit gate (rule_signal.limit_block: daily loss, trades per day, open
    positions; unknown P&L fails closed), on what /rules and /status say. None when it can't be judged."""
    if not all(isinstance(limits.get(k), (int, float)) for k in LIMIT_KEYS) or not isinstance(entries, int):
        return None
    daily_pnl = ((status or {}).get("pnl") or {}).get("daily")
    lim = SimpleNamespace(**{k: limits[k] for k in LIMIT_KEYS})
    return _rule_signal().limit_block(lim, daily_pnl_base=daily_pnl if isinstance(daily_pnl, (int, float)) else None,
                                      entries_today=entries, open_count=len(held))


def scan_window(cal: Any, now: float, scan_time_et: str) -> dict[str, Any]:
    """Engine R's one daily scan: 'due' (inside scan_time .. +10 min), else when the next one is."""
    try:
        h, m = (int(x) for x in scan_time_et.split(":"))
    except (AttributeError, ValueError):
        h, m = 15, 45
    t = cal.ny_now(now)
    hhmm = f"{h:02d}:{m:02d}"
    close = cal.close_time(t.date())
    if close is not None and (h, m) < (close.hour, close.minute):
        start = t.replace(hour=h, minute=m, second=0, microsecond=0).timestamp()
        if start <= now < start + SCAN_GRACE_S:
            return {"due": True, "next": hhmm, "label": f"scan window open ({hhmm} ET)"}
        if now < start:
            return {"due": False, "next": hhmm, "label": f"next scan {hhmm} ET"}
    # today's slot has passed (or there is none today): the next trading day's
    nxt = cal.next_open(now)
    return {"due": False, "next": hhmm, "label": f"next scan {nxt.strftime('%a')} {hhmm} ET"}


def _conds_failed(sig: dict[str, Any]) -> list[str]:
    return [k for k, v in (sig.get("conditions") or {}).items() if not v]


def _fmt_ny(cal: Any, ts: float | None) -> str | None:
    return cal.ny_now(ts).strftime("%H:%M") if ts and cal is not None else None


def evaluate(
    *,
    now: float,
    cal: Any,
    status: dict[str, Any] | None,
    desk: dict[str, Any] | None,
    rules: dict[str, Any] | None,
    engines: dict[str, Any] | None,
    daily: dict[str, Any],
    newest_end: float | None,
    delay_s: float,
    signal_fn: Callable[[list[dict[str, Any]], dict[str, Any]], dict[str, Any]],
    bridge_error: str | None = None,
) -> dict[str, Any]:
    """One heartbeat record from what the bridge answered. `daily`: symbol → candles list, or an error string.
    Pure: no I/O, no clock, no bridge."""
    rules = rules or {}
    limits = rules.get("limits") or {}
    params = (rules.get("active") or {}).get("params") or {}
    universe = [str(s) for s in limits.get("universe") or []]
    disabled = set(params.get("disabled_symbols") or [])
    held = _held(status)
    open_ts = session_open_ts(cal, now)
    fr = freshness(newest_end, now, delay_s, open_ts)
    connected = bridge_error is None and (status or {}).get("state") == "CONNECTED"

    per: list[dict[str, Any]] = []
    signals: list[str] = []
    if connected and params:
        for sym in universe:
            row: dict[str, Any] = {"symbol": sym}
            got = daily.get(sym)
            if sym in disabled:
                row.update(state="disabled", why="disabled by the active rule version")
            elif sym in held:
                row.update(state="held", why="already held / entry working")
            elif not isinstance(got, list) or not got:
                row.update(state="no_bars", why=f"no daily bars ({got if isinstance(got, str) else 'empty'})")
            else:
                sig = signal_fn(candles_to_daily(got), params)
                failed = _conds_failed(sig)
                row.update(state="signal" if sig.get("signal") else "no_setup", why=str(sig.get("why") or ""), failed=failed,
                           close=sig.get("close"), date=sig.get("date"))
                if sig.get("signal"):
                    signals.append(sym)
            per.append(row)
    checked = sum(1 for r in per if r.get("state") in ("signal", "no_setup"))

    # Blockers in effect (all of them), then the one reason that explains "no trade".
    blockers: list[str] = []
    lock = (desk or {}).get("lock")
    mode = (desk or {}).get("mode")
    if bridge_error is not None:
        blockers.append("bridge not reachable")
    elif not connected:
        blockers.append(f"bridge disconnected ({str((status or {}).get('state') or '?').lower()})")
    if lock:
        blockers.append("kill switch locked")
    if (desk or {}).get("agentHalted"):
        blockers.append("autonomous trading halted")
    if mode and mode != "FULL_AUTO":
        blockers.append(f"mode {mode}" + (": entries wait for your approval" if mode == "SEMI_AUTO" else ": logs only" if mode == "ADVISORY" else ""))
    if rules and rules.get("enabled") is False:
        blockers.append("Engine R switched off")
    eng_r_blocked = rules.get("blocked")
    if eng_r_blocked and not any(k in str(eng_r_blocked) for k in ("kill switch", "halted", "switched off", "not connected")):
        blockers.append(f"Engine R blocked: {eng_r_blocked}")
    if not rules and bridge_error is None:
        blockers.append("Engine R not answering")
    cap = limits.get("max_trades_per_day")
    entries = rules.get("entriesToday")
    # Engine R's hard-limit gate, as the scan would apply it to an entry right now (the same function).
    limit = _limit_block(limits, status, entries, held) if connected else None
    if limit is None and isinstance(cap, int) and isinstance(entries, int) and entries >= cap:
        limit = f"daily cap hit ({entries}/{cap})"
    elif limit is not None and limit.startswith("max trades per day reached"):
        limit = f"daily cap hit ({entries}/{cap})"
    if limit:
        blockers.append(limit)
    win = scan_window(cal, now, str(limits.get("scan_time_et") or "15:45"))
    if not win["due"]:
        blockers.append(f"outside the scan window: {win['label']}")
    if not fr["fresh"]:
        blockers.append("no fresh market data")
    if engines is not None and not (engines.get("autoScanMinutes") or 0):
        blockers.append("Engine A auto-scan off")

    if bridge_error is not None or not connected:
        reason = "bridge disconnected" if bridge_error is None else "bridge not reachable"
    elif lock:
        reason = "kill switch locked"
    elif (desk or {}).get("agentHalted"):
        reason = "autonomous trading halted"
    elif not fr["fresh"]:
        reason = "no fresh market data"
    elif not rules:
        reason = "Engine R not answering"
    elif not signals:
        detail = [f"{r['symbol']} {'/'.join(r['failed'])}" for r in per if r.get("state") == "no_setup" and r.get("failed")]
        more = f" +{len(detail) - LINE_SYMBOLS} more" if len(detail) > LINE_SYMBOLS else ""
        reason = "no setup" + (f" ({'; '.join(detail[:LINE_SYMBOLS])}{more})" if detail else "")
    elif mode and mode != "FULL_AUTO":
        reason = f"setup on {', '.join(signals)}, but mode is {mode}"
    elif rules.get("enabled") is False:
        reason = f"setup on {', '.join(signals)}, but Engine R is off"
    elif limit:
        reason = f"setup on {', '.join(signals)}, but a hard limit stops entries: {limit}"
    elif not win["due"]:
        reason = f"setup on {', '.join(signals)}; Engine R enters only at its scan"
    else:
        reason = f"setup on {', '.join(signals)}; the scan is due now"

    at_ny = cal.ny_now(now).strftime("%H:%M")
    last_data = newest_end
    data_txt = "data fresh" if fr["fresh"] else f"data stale (last {_fmt_ny(cal, last_data)} ET)" if last_data else "data stale (none received)"
    n_sig = len(signals)
    line = f"{at_ny} ET · {checked} symbol{'s' if checked != 1 else ''} · {data_txt} · {n_sig} signal{'s' if n_sig != 1 else ''} · no trade: {reason}"
    # The other standing blockers would stop an entry even with a setup: said too, so the line is the whole truth.
    if reason not in ("bridge disconnected", "bridge not reachable", "kill switch locked", "autonomous trading halted"):
        standing = []
        if mode and mode != "FULL_AUTO" and f"mode is {mode}" not in reason:
            standing.append(f"mode {mode}")
        if rules.get("enabled") is False and "Engine R is off" not in reason:
            standing.append("Engine R off")
        if eng_r_blocked and f"Engine R blocked: {eng_r_blocked}" in blockers:
            standing.append(f"Engine R blocked ({eng_r_blocked})")
        if limit and limit not in reason:
            standing.append(limit)
        for s in standing:
            line += f"; {s}"
    if isinstance(entries, int) and entries > 0:
        line += f"; {entries} entr{'y' if entries == 1 else 'ies'} today"
    if not win["due"] and "bridge" not in reason:
        line += f"; {win['label']}"
    return {
        "at": now, "atNy": at_ny, "dateNy": cal.ny_now(now).strftime("%Y-%m-%d"),
        "symbols": universe, "symbolsChecked": checked, "fresh": fr["fresh"], "lastDataAt": last_data,
        "lagMin": round(fr["lagS"] / 60, 1), "delayMin": round(delay_s / 60), "signals": signals, "perSymbol": per,
        "blockers": blockers, "reason": reason, "scanWindow": win, "mode": mode, "line": line,
    }


# ── files ─────────────────────────────────────────────────────────────────────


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


def load_state(d: Path | None = None) -> dict[str, Any]:
    s = _read_json((d or hb_dir()) / "heartbeat_state.json")
    ep = s.get("episode") if isinstance(s.get("episode"), dict) else None
    return {"lastDataAt": s.get("lastDataAt"), "lastSlot": str(s.get("lastSlot") or ""), "episode": ep,
            "prunedDay": str(s.get("prunedDay") or ""), "lastCheckAt": s.get("lastCheckAt"),
            "probeSymbol": str(s.get("probeSymbol") or "")}


def save_state(st: dict[str, Any], d: Path | None = None) -> None:
    _write_json((d or hb_dir()) / "heartbeat_state.json", st)


def log_path(d: Path | None = None) -> Path:
    return (d or hb_dir()) / "heartbeat.jsonl"


def append_record(rec: dict[str, Any], d: Path | None = None) -> None:
    p = log_path(d)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec, separators=(",", ":")) + "\n")


def prune(now: float, d: Path | None = None, keep_days: int = KEEP_DAYS) -> int:
    """Drop records older than keep_days (rewrite in place). Returns how many were kept."""
    p = log_path(d)
    cutoff = now - keep_days * 86400
    try:
        lines = p.read_text(encoding="utf-8").splitlines()
    except OSError:
        return 0
    keep = []
    for ln in lines:
        try:
            if float(json.loads(ln).get("at") or 0) >= cutoff:
                keep.append(ln)
        except (ValueError, AttributeError):
            continue
    tmp = p.with_suffix(".jsonl.tmp")
    tmp.write_text("".join(x + "\n" for x in keep), encoding="utf-8")
    os.replace(tmp, p)
    return len(keep)


def history(limit: int = HISTORY_DEFAULT, d: Path | None = None) -> list[dict[str, Any]]:
    """The last `limit` records, oldest first."""
    out: deque[dict[str, Any]] = deque(maxlen=max(1, limit))
    try:
        with log_path(d).open("r", encoding="utf-8") as f:
            for ln in f:
                try:
                    r = json.loads(ln)
                except ValueError:
                    continue
                if isinstance(r, dict):
                    out.append(r)
    except OSError:
        pass
    return list(out)


# ── the heartbeat (clock and bridge injected for the tests) ───────────────────


def stale_line(cal: Any, last_data: float | None, delay_s: float) -> dict[str, str]:
    since = _fmt_ny(cal, last_data)
    note = " (15-minute delayed feed)" if delay_s else ""
    body = (f"No fresh market data since {since} ET{note}. Trading is paused until data returns." if since
            else "No market data has arrived yet today. Trading is paused until data returns.")
    return {"title": "Trading health: no fresh market data", "body": body}


class Heartbeat:
    def __init__(
        self,
        *,
        fetch: Callable[[str, float], dict[str, Any]],
        calendar: Any,
        notify: Callable[[str, str, str], Any],
        signal_fn: Callable[[list[dict[str, Any]], dict[str, Any]], dict[str, Any]] | None = None,
        delay_s: float | None = None,
        clock: Callable[[], float] = time.time,
        d: Path | None = None,
    ) -> None:
        self.fetch = fetch          # GET only: (path, timeout) -> JSON
        self.cal = calendar
        self.notify = notify        # (key, title, body)
        self.signal_fn = signal_fn or _rule_signal().signal
        self.delay_s = expected_delay_s(market_data_type()) if delay_s is None else delay_s
        self.clock = clock
        self.d = d

    def _get(self, path: str, timeout: float) -> tuple[Any, str | None]:
        try:
            return self.fetch(path, timeout), None
        except Exception as e:  # noqa: BLE001 - bridge down / 503 / HTTP error: recorded, never raised
            return None, type(e).__name__

    def check(self) -> dict[str, Any]:
        """One full check: GETs, Engine R's rule on the latest bars, one JSONL record. Never raises."""
        now = self.clock()
        status, err = self._get("/status", 5.0)
        desk = rules = engines = None
        daily: dict[str, Any] = {}
        newest_end: float | None = None
        probe_sym = ""
        if err is None:
            desk, _ = self._get("/desk", 6.0)
            rules, _ = self._get("/rules", 8.0)
            engines, _ = self._get("/engines", 6.0)
        if err is None and (status or {}).get("state") == "CONNECTED" and rules:
            params = (rules.get("active") or {}).get("params") or {}
            universe = [str(s) for s in (rules.get("limits") or {}).get("universe") or []]
            rng = daily_range(params)
            for sym in universe:
                qs = urllib.parse.urlencode({"symbol": sym, "interval": "1d", "range": rng})
                got, e = self._get(f"/bars?{qs}", 65.0)
                daily[sym] = (got or {}).get("candles") or (got or {}).get("error") or "empty" if e is None else e
            if universe:
                probe_sym = universe[0]
                newest_end = self._newest_bar_end(probe_sym, 65.0)
        with _LOCK:
            st = load_state(self.d)
            if newest_end is not None and newest_end > float(st["lastDataAt"] or 0):
                st["lastDataAt"] = newest_end
            last_data = st["lastDataAt"]
            rec = evaluate(now=now, cal=self.cal, status=status, desk=desk, rules=rules, engines=engines, daily=daily,
                           newest_end=last_data, delay_s=self.delay_s, signal_fn=self.signal_fn, bridge_error=err)
            rec["slot"] = slot_key(self.cal, now)
            append_record(rec, self.d)
            st["lastSlot"], st["lastCheckAt"] = rec["slot"], now
            if probe_sym:
                st["probeSymbol"] = probe_sym
            day = rec["dateNy"]
            if st["prunedDay"] != day:
                prune(now, self.d)
                st["prunedDay"] = day
            save_state(st, self.d)
        self.watch_stale()
        return rec

    def _newest_bar_end(self, sym: str, timeout: float) -> float | None:
        """End of the newest 1-minute bar the bridge has for `sym` (one GET), or None."""
        qs = urllib.parse.urlencode({"symbol": sym, "interval": "1m", "range": "1d"})
        got, _ = self._get(f"/bars?{qs}", timeout)
        c = (got or {}).get("candles") if isinstance(got, dict) else None
        try:
            return float(c[-1]["t"]) + 60.0 if c else None
        except (KeyError, TypeError, ValueError):
            return None

    def confirm_stale(self) -> None:
        """Before the alert goes out, ask the bridge once more for the newest bar (one GET, cheap: the
        bridge caches 1-minute bars 20 s), so a single failed bar request at the last check can't page Nic."""
        sym = load_state(self.d)["probeSymbol"]
        if not sym:
            return
        newest = self._newest_bar_end(sym, 20.0)
        if newest is None:
            return
        with _LOCK:
            st = load_state(self.d)
            if newest > float(st["lastDataAt"] or 0):
                st["lastDataAt"] = newest
                save_state(st, self.d)

    def stale_now(self, now: float | None = None, st: dict[str, Any] | None = None) -> dict[str, Any]:
        """Staleness right now from the last data time on disk (no bridge call). Never stale off hours."""
        now = self.clock() if now is None else now
        st = st or load_state(self.d)
        if not in_hours(self.cal, now):
            return {"stale": False, "lagS": 0.0}
        fr = freshness(st["lastDataAt"], now, self.delay_s, session_open_ts(self.cal, now))
        return {"stale": not fr["fresh"], "lagS": fr["lagS"]}

    def watch_stale(self) -> dict[str, Any] | None:
        """Open / close the stale episode; ONE notification per episode (persisted: a restart doesn't resend)."""
        now = self.clock()
        with _LOCK:
            st = load_state(self.d)
            pending = self.stale_now(now, st)["stale"] and not (st["episode"] or {}).get("notified")
        if pending:
            self.confirm_stale()  # outside the lock: a bridge GET
        with _LOCK:
            st = load_state(self.d)
            s = self.stale_now(now, st)
            ep = st["episode"]
            sent = None
            if s["stale"]:
                if ep is None:
                    ep = {"since": now, "lastDataAt": st["lastDataAt"], "notified": False}
                if not ep.get("notified"):
                    line = stale_line(self.cal, st["lastDataAt"], self.delay_s)
                    key = f"health:stale:{int(ep['since'])}"
                    try:
                        sent = self.notify(key, line["title"], line["body"])
                        ep["notified"], ep["notifiedAt"] = True, now
                    except Exception as e:  # noqa: BLE001 - retried on the next tick
                        print(f"[trading-heartbeat] notify failed: {type(e).__name__}")
                st["episode"] = ep
                save_state(st, self.d)
            elif ep is not None and in_hours(self.cal, now):
                st["episode"] = None  # fresh again: the next stale spell is a new episode
                save_state(st, self.d)
            return sent

    def step(self, *, force: bool = False) -> float:
        """One wake of the thread. Returns how long to sleep."""
        now = self.clock()
        if not in_hours(self.cal, now):
            return min(OFF_HOURS_SLEEP_S, max(1.0, next_check_at(self.cal, now) - now))
        if force or load_state(self.d)["lastSlot"] != slot_key(self.cal, now):
            self.check()
        else:
            self.watch_stale()
        now = self.clock()
        return min(TICK_S, max(1.0, next_check_at(self.cal, now) - now))


# ── live wiring ───────────────────────────────────────────────────────────────


def _live() -> Heartbeat:
    import trading_api  # noqa: PLC0415 - read-only helpers only (GET + the calendar)
    import trading_watch  # noqa: PLC0415 - the feed the apps already poll

    def fetch(path: str, timeout: float) -> dict[str, Any]:
        return trading_api._bridge_get(path, timeout=timeout)

    def notify(key: str, title: str, body: str) -> dict[str, Any]:
        return trading_watch.push_item(NOTIFY_KIND, title, body, key)

    return Heartbeat(fetch=fetch, calendar=trading_api._market_calendar(), notify=notify)


def _loop() -> None:
    if _stop.wait(FIRST_DELAY_S):
        return
    try:
        hb = _live()
    except Exception as e:  # noqa: BLE001
        print(f"[trading-heartbeat] not started: {type(e).__name__}")
        return
    if hb.cal is None:
        print("[trading-heartbeat] no market calendar (zoneinfo data missing): not running")
        return
    first = True
    while not _stop.is_set():
        try:
            wait = hb.step(force=first)
        except Exception as e:  # noqa: BLE001 - never kill the gateway thread
            print(f"[trading-heartbeat] check failed: {type(e).__name__}")
            wait = TICK_S
        first = False
        if _stop.wait(wait):
            return


def start() -> bool:
    global _thread
    if _thread and _thread.is_alive():
        return False
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="trading-heartbeat", daemon=True)
    _thread.start()
    return True


def stop() -> None:
    _stop.set()


# ── route (reads files only; never reaches the bridge) ────────────────────────


def view(*, cal: Any, now: float, delay_s: float, limit: int = HISTORY_DEFAULT, d: Path | None = None) -> dict[str, Any]:
    st = load_state(d)
    hist = history(min(max(1, limit), HISTORY_MAX), d)
    latest = hist[-1] if hist else None
    open_now = in_hours(cal, now)
    stale, lag = False, 0.0
    if open_now:
        fr = freshness(st["lastDataAt"], now, delay_s, session_open_ts(cal, now))
        stale, lag = not fr["fresh"], fr["lagS"]
    ep = st["episode"] if stale else None
    return {
        "latest": latest, "line": (latest or {}).get("line"), "lastDataAt": st["lastDataAt"], "lastDataNy": _fmt_ny(cal, st["lastDataAt"]),
        "stale": stale, "staleSince": (ep or {}).get("since"), "staleNotified": bool((ep or {}).get("notified")),
        "lagMin": round(lag / 60, 1), "delayMin": round(delay_s / 60), "staleAfterMin": STALE_AFTER_S // 60,
        "marketOpen": open_now, "nextCheckAt": next_check_at(cal, now) if cal is not None else None, "now": now,
        "history": hist, "running": bool(_thread and _thread.is_alive()),
    }


@router.get("")
def heartbeat_get(limit: int = HISTORY_DEFAULT):
    """Latest line + fields, last data time, stale flag, history (oldest first). Authenticated like /api/trading."""
    import trading_api  # noqa: PLC0415

    cal = trading_api._market_calendar()
    return view(cal=cal, now=time.time(), delay_s=expected_delay_s(market_data_type()), limit=limit)
