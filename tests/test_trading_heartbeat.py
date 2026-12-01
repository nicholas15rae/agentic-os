"""Trading heartbeat (12-01): market-hours schedule (weekends, NYSE holidays, half days, DST), the
freshness rule on delayed data, the one-line text for each "why no trade", one phone notification
per stale episode (also across a gateway restart), the route shape, and read-only by construction."""

import ast
import json
import re
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "trading"))

import market_calendar as mc  # noqa: E402
import rule_signal  # noqa: E402
import trading_heartbeat as hb  # noqa: E402
import trading_watch as tw  # noqa: E402

NY = ZoneInfo("America/New_York")
PARAMS = {"sma_fast": 20, "sma_slow": 50, "breakout_lookback": 20, "min_rel_volume": 1.2, "atr_period": 14, "stop_atr_mult": 2.0,
          "target_atr_mult": 3.0, "max_atr_pct": 4.0, "risk_per_trade_pct": 0.25, "disabled_symbols": []}
LIMITS = {"max_trades_per_day": 3, "scan_time_et": "15:45", "universe": ["SPY", "QQQ"]}


def ny(y, mo, d, h=12, mi=0, s=0):
    return datetime(y, mo, d, h, mi, s, tzinfo=NY).timestamp()


def daily(trend: str, end=date(2026, 12, 1), n=80):
    """Bridge /bars 1d candles ending on `end`: 'up' = a clean breakout on volume, 'down' = a downtrend."""
    days, d = [], end
    while len(days) < n:
        if d.weekday() < 5:
            days.append(d)
        d -= timedelta(days=1)
    days.reverse()
    out = []
    for i, day in enumerate(days):
        c = 100 + i * 0.5 if trend == "up" else 200 - i * 0.5
        last = i == n - 1
        out.append({"t": int(datetime(day.year, day.month, day.day, 21, tzinfo=timezone.utc).timestamp()),
                    "o": c - 0.2, "h": c + 0.3, "l": c - 0.5, "c": c, "v": 3_000_000 if last and trend == "up" else 1_000_000})
    return out


class FakeBridge:
    """GET-only fake of the bridge. `newest` = the newest 1-minute bar START (epoch s)."""

    def __init__(self, newest: float | None):
        self.down = False
        self.state = "CONNECTED"
        self.mode = "FULL_AUTO"
        self.lock = None
        self.halted = False
        self.enabled = True
        self.entries = 0
        self.auto_scan = 0
        self.trend = {"SPY": "down", "QQQ": "down"}
        self.newest = newest
        self.calls: list[str] = []
        self.fail_1m = 0          # how many 1-minute bar requests fail next (a flaky TWS answer)
        self.limits = LIMITS
        self.pnl: dict | None = None
        self.positions: list[dict] = []

    def get(self, path: str, timeout: float):
        self.calls.append(path)
        if self.down:
            raise OSError("connection refused")
        if path == "/status":
            return {"state": self.state, "mode": "PAPER", "port": 7497, "positions": self.positions, "openOrders": [],
                    **({"pnl": self.pnl} if self.pnl is not None else {})}
        if path == "/desk":
            return {"mode": self.mode, "agentHalted": self.halted, "lock": self.lock}
        if path == "/rules":
            return {"enabled": self.enabled, "blocked": None, "active": {"params": PARAMS}, "limits": self.limits, "entriesToday": self.entries}
        if path == "/engines":
            return {"autoScanMinutes": self.auto_scan}
        if path.startswith("/bars?"):
            q = dict(x.split("=") for x in path[6:].split("&"))
            if q["interval"] == "1d":
                return {"ok": True, "candles": daily(self.trend[q["symbol"]])}
            if self.fail_1m:
                self.fail_1m -= 1
                raise OSError("503 from the bridge")
            return {"ok": True, "candles": [] if self.newest is None else [{"t": int(self.newest), "o": 1, "h": 1, "l": 1, "c": 1, "v": 1}]}
        raise AssertionError(f"unexpected GET {path}")


class Clock:
    def __init__(self, t):
        self.t = t

    def __call__(self):
        return self.t


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)
        self.sent: list[tuple[str, str, str]] = []

    def tearDown(self):
        self.tmp.cleanup()

    def hb(self, bridge, clock, delay_s=900):
        # A new Heartbeat each time = a gateway restart (state only on disk).
        return hb.Heartbeat(fetch=bridge.get, calendar=mc, notify=lambda k, t, b: self.sent.append((k, t, b)),
                            signal_fn=rule_signal.signal, delay_s=delay_s, clock=clock, d=self.d)


class ScheduleTests(unittest.TestCase):
    def test_a_normal_day_is_every_5_minutes_0930_to_1555(self):
        slots = hb.check_slots(mc, ny(2026, 12, 1))  # Tuesday
        self.assertEqual(len(slots), 78)
        self.assertEqual((slots[0], slots[1], slots[-1]), ("09:30", "09:35", "15:55"))

    def test_weekends_and_holidays_have_no_checks(self):
        self.assertEqual(hb.check_slots(mc, ny(2026, 12, 5)), [])     # Saturday
        self.assertEqual(hb.check_slots(mc, ny(2026, 12, 6)), [])     # Sunday
        self.assertEqual(hb.check_slots(mc, ny(2026, 11, 26)), [])    # Thanksgiving
        self.assertEqual(hb.check_slots(mc, ny(2026, 12, 25)), [])    # Christmas
        self.assertFalse(hb.in_hours(mc, ny(2026, 11, 26, 11, 0)))

    def test_half_day_stops_at_the_1300_close(self):
        slots = hb.check_slots(mc, ny(2026, 11, 27))
        self.assertEqual((slots[0], slots[-1], len(slots)), ("09:30", "12:55", 42))

    def test_dst_uses_new_york_time_not_the_pc_zone(self):
        # 2026-03-08 the US moves to EDT: 09:30 NY is 14:30 UTC before, 13:30 UTC after.
        before, after = ny(2026, 3, 6, 9, 30), ny(2026, 3, 9, 9, 30)
        self.assertEqual(datetime.fromtimestamp(before, timezone.utc).hour, 14)
        self.assertEqual(datetime.fromtimestamp(after, timezone.utc).hour, 13)
        self.assertEqual(hb.next_check_at(mc, ny(2026, 3, 6, 16, 1)), after)  # Friday after close → Monday open
        self.assertEqual(hb.check_slots(mc, after)[0], "09:30")
        # 2026-11-01 back to EST: the Monday open is 14:30 UTC again.
        self.assertEqual(datetime.fromtimestamp(hb.next_check_at(mc, ny(2026, 10, 30, 17)), timezone.utc).hour, 14)

    def test_next_check_is_on_the_clock(self):
        self.assertEqual(hb.next_check_at(mc, ny(2026, 12, 1, 13, 26, 10)), ny(2026, 12, 1, 13, 30))
        self.assertEqual(hb.next_check_at(mc, ny(2026, 12, 1, 13, 30)), ny(2026, 12, 1, 13, 35))
        self.assertEqual(hb.next_check_at(mc, ny(2026, 12, 1, 8, 0)), ny(2026, 12, 1, 9, 30))
        self.assertEqual(hb.next_check_at(mc, ny(2026, 12, 1, 15, 57)), ny(2026, 12, 2, 9, 30))
        self.assertEqual(hb.next_check_at(mc, ny(2026, 12, 4, 15, 57)), ny(2026, 12, 7, 9, 30))  # Fri → Mon
        self.assertEqual(hb.next_check_at(mc, ny(2026, 11, 25, 16, 30)), ny(2026, 11, 27, 9, 30))  # skips Thanksgiving
        self.assertEqual(hb.slot_key(mc, ny(2026, 12, 1, 13, 29, 59)), "20261201-1325")


class FreshnessTests(unittest.TestCase):
    OPEN = ny(2026, 12, 1, 9, 30)

    def test_delayed_data_is_measured_against_its_15_minute_delay(self):
        newest_end = ny(2026, 12, 1, 13, 11)  # what the bridge returned at 13:26 on 12-01
        self.assertTrue(hb.freshness(newest_end, ny(2026, 12, 1, 13, 26, 11), 900, self.OPEN)["fresh"])
        self.assertTrue(hb.freshness(newest_end, ny(2026, 12, 1, 13, 35, 59), 900, self.OPEN)["fresh"])
        self.assertFalse(hb.freshness(newest_end, ny(2026, 12, 1, 13, 36), 900, self.OPEN)["fresh"])  # 10 min past the delay

    def test_live_data_has_no_allowance(self):
        newest_end = ny(2026, 12, 1, 13, 20)
        self.assertTrue(hb.freshness(newest_end, ny(2026, 12, 1, 13, 29, 59), 0, self.OPEN)["fresh"])
        self.assertFalse(hb.freshness(newest_end, ny(2026, 12, 1, 13, 30), 0, self.OPEN)["fresh"])

    def test_the_first_minutes_after_the_open_are_not_stale(self):
        yesterday = ny(2026, 11, 30, 16, 0)
        self.assertTrue(hb.freshness(yesterday, ny(2026, 12, 1, 9, 40), 900, self.OPEN)["fresh"])
        self.assertTrue(hb.freshness(None, ny(2026, 12, 1, 9, 54), 900, self.OPEN)["fresh"])
        self.assertFalse(hb.freshness(yesterday, ny(2026, 12, 1, 9, 55), 900, self.OPEN)["fresh"])

    def test_market_data_type_and_delay(self):
        self.assertEqual(hb.market_data_type({"IBKR_MARKET_DATA_TYPE": "1"}), 1)
        self.assertEqual(hb.market_data_type({"IBKR_MARKET_DATA_TYPE": "9"}), 4)
        with tempfile.TemporaryDirectory() as t:
            env = Path(t) / ".env"
            env.write_text("OTHER=1\nIBKR_MARKET_DATA_TYPE=3\n", encoding="utf-8")
            self.assertEqual(hb.market_data_type({}, env), 3)
            self.assertEqual(hb.market_data_type({}, Path(t) / "missing.env"), 4)
        self.assertEqual((hb.expected_delay_s(4), hb.expected_delay_s(3), hb.expected_delay_s(1)), (900, 900, 0))


class LineTests(Base):
    def check(self, bridge, at):
        return self.hb(bridge, Clock(at)).check()

    def test_no_setup_names_the_failing_conditions(self):
        b = FakeBridge(ny(2026, 12, 1, 13, 10))
        r = self.check(b, ny(2026, 12, 1, 13, 25, 30))
        self.assertEqual(r["line"], "13:25 ET · 2 symbols · data fresh · 0 signals · no trade: no setup (SPY trend/breakout/volume; QQQ trend/breakout/volume); next scan 15:45 ET")
        self.assertEqual([p["failed"] for p in r["perSymbol"]], [["trend", "breakout", "volume"]] * 2)
        self.assertIn("outside the scan window: next scan 15:45 ET", r["blockers"])
        self.assertIn("Engine A auto-scan off", r["blockers"])
        self.assertTrue(r["fresh"])

    def test_it_uses_engine_rs_own_rule(self):
        b = FakeBridge(ny(2026, 12, 1, 13, 10))
        r = self.check(b, ny(2026, 12, 1, 13, 25))
        bars = hb.candles_to_daily(daily("down"))
        self.assertEqual(r["perSymbol"][0]["why"], rule_signal.signal(bars, PARAMS)["why"])
        import rule_engine  # the live engine re-exports the very same functions

        self.assertIs(rule_engine.signal, rule_signal.signal)

    def test_a_setup_outside_the_scan_window(self):
        b = FakeBridge(ny(2026, 12, 1, 13, 10))
        b.trend["SPY"] = "up"
        r = self.check(b, ny(2026, 12, 1, 13, 25))
        self.assertEqual(r["signals"], ["SPY"])
        self.assertTrue(r["line"].endswith("1 signal · no trade: setup on SPY; Engine R enters only at its scan; next scan 15:45 ET"), r["line"])

    def test_inside_and_after_the_scan_window(self):
        b = FakeBridge(ny(2026, 12, 1, 15, 31))
        r = self.check(b, ny(2026, 12, 1, 15, 47))
        self.assertTrue(r["scanWindow"]["due"])
        self.assertNotIn("next scan", r["line"])
        b.newest = ny(2026, 12, 1, 15, 41)
        r = self.check(b, ny(2026, 12, 1, 15, 56))
        self.assertTrue(r["line"].endswith("; next scan Wed 15:45 ET"), r["line"])

    def test_kill_switch_locked(self):
        b = FakeBridge(ny(2026, 12, 1, 13, 10))
        b.lock = {"reason": "manual", "at": 1}
        r = self.check(b, ny(2026, 12, 1, 13, 25))
        self.assertIn("· no trade: kill switch locked; next scan 15:45 ET", r["line"])
        self.assertIn("kill switch locked", r["blockers"])

    def test_bridge_down(self):
        b = FakeBridge(None)
        b.down = True
        r = self.check(b, ny(2026, 12, 1, 13, 25))
        self.assertEqual(r["line"], "13:25 ET · 0 symbols · data stale (none received) · 0 signals · no trade: bridge not reachable")
        self.assertEqual(b.calls, ["/status"])  # nothing else is asked of a bridge that isn't there
        b.down, b.state = False, "DISCONNECTED"
        r = self.check(b, ny(2026, 12, 1, 13, 30))
        self.assertIn("no trade: bridge disconnected", r["line"])
        self.assertFalse(any(c.startswith("/bars") for c in b.calls))

    def test_stale_data(self):
        b = FakeBridge(ny(2026, 12, 1, 12, 59))  # newest bar 12:59-13:00, i.e. 25+ min old at 13:25 on a delayed feed
        r = self.check(b, ny(2026, 12, 1, 13, 25))
        self.assertIn("· data stale (last 13:00 ET) · 0 signals · no trade: no fresh market data; next scan 15:45 ET", r["line"])
        self.assertFalse(r["fresh"])

    def test_mode_cap_and_engine_off_show_as_blockers(self):
        b = FakeBridge(ny(2026, 12, 1, 15, 32))
        b.trend["SPY"] = "up"
        b.mode, b.entries = "SEMI_AUTO", 3
        r = self.check(b, ny(2026, 12, 1, 15, 47))
        self.assertIn("mode SEMI_AUTO: entries wait for your approval", r["blockers"])
        self.assertIn("daily cap hit (3/3)", r["blockers"])
        self.assertIn("no trade: setup on SPY, but mode is SEMI_AUTO", r["line"])
        b.mode, b.enabled = "FULL_AUTO", False
        r = self.check(b, ny(2026, 12, 1, 15, 48))
        self.assertIn("Engine R switched off", r["blockers"])

    def test_engine_rs_hard_limits_are_named(self):
        full = {**LIMITS, "max_daily_loss_base": 1500.0, "max_open_positions": 1}
        b = FakeBridge(ny(2026, 12, 1, 15, 32))
        b.trend["SPY"] = "up"
        b.limits, b.pnl = full, {"daily": 0.0}
        b.positions = [{"symbol": "IWM", "position": 10}]  # one position held, all sources: max 1 reached
        r = self.check(b, ny(2026, 12, 1, 15, 47))
        self.assertIn("max open positions reached (1/1)", r["blockers"])
        self.assertIn("no trade: setup on SPY, but a hard limit stops entries: max open positions reached (1/1)", r["line"])
        b.positions, b.pnl = [], {"daily": -1600.0}
        r = self.check(b, ny(2026, 12, 1, 15, 48))
        self.assertIn("daily loss limit hit: P&L -1600.00 <= -1500.00", r["blockers"])
        b.pnl = None  # P&L unknown: Engine R fails closed, and the line says so
        r = self.check(b, ny(2026, 12, 1, 15, 49))
        self.assertIn("daily P&L unknown (fails closed)", r["line"])
        b.pnl, b.trend["SPY"] = {"daily": 0.0}, "down"
        r = self.check(b, ny(2026, 12, 1, 15, 50))
        self.assertNotIn("hard limit", r["line"])
        self.assertEqual(r["blockers"], ["Engine A auto-scan off"])

    def test_no_setup_still_names_a_mode_that_would_block_and_todays_entries(self):
        b = FakeBridge(ny(2026, 12, 1, 13, 10))
        b.mode, b.entries = "ADVISORY", 1
        r = self.check(b, ny(2026, 12, 1, 13, 25))
        self.assertTrue(r["line"].endswith("no trade: no setup (SPY trend/breakout/volume; QQQ trend/breakout/volume); mode ADVISORY; 1 entry today; next scan 15:45 ET"), r["line"])
        b.trend["SPY"] = "up"
        r = self.check(b, ny(2026, 12, 1, 13, 30))
        self.assertEqual(r["line"].count("ADVISORY"), 1, r["line"])  # said once, in the reason

    def test_log_is_one_jsonl_record_per_check_and_pruned_after_7_days(self):
        b = FakeBridge(ny(2026, 11, 20, 13, 10))
        self.check(b, ny(2026, 11, 20, 13, 25))
        b.newest = ny(2026, 12, 1, 13, 10)
        self.check(b, ny(2026, 12, 1, 13, 25))   # a new day: prunes the 11-20 record
        self.check(b, ny(2026, 12, 1, 13, 30))
        rows = [json.loads(x) for x in (self.d / "heartbeat.jsonl").read_text(encoding="utf-8").splitlines()]
        self.assertEqual([r["slot"] for r in rows], ["20261201-1325", "20261201-1330"])
        self.assertTrue(all(r["line"] for r in rows))
        self.assertEqual([r["slot"] for r in hb.history(1, self.d)], ["20261201-1330"])


class NotifyTests(Base):
    def test_one_notification_per_episode_also_across_a_restart(self):
        b = FakeBridge(ny(2026, 12, 1, 13, 0))
        clock = Clock(ny(2026, 12, 1, 13, 15))
        self.hb(b, clock).step(force=True)  # 13:01 data at 13:15: fresh
        self.assertEqual(self.sent, [])
        b.down = True  # the feed stops
        for m in (20, 25, 26, 30):
            clock.t = ny(2026, 12, 1, 13, m)
            self.hb(b, clock).step()  # each one a fresh instance = a gateway restart
        self.assertEqual(len(self.sent), 1)
        key, title, body = self.sent[0]
        self.assertEqual(title, "Trading health: no fresh market data")
        self.assertEqual(body, "No fresh market data since 13:01 ET (15-minute delayed feed). Trading is paused until data returns.")
        st = hb.load_state(self.d)
        self.assertTrue(st["episode"]["notified"])
        # Data comes back: episode over. A later stale spell is a new episode: one more notification.
        b.down, b.newest = False, ny(2026, 12, 1, 13, 20)
        clock.t = ny(2026, 12, 1, 13, 35)
        self.hb(b, clock).step()
        self.assertIsNone(hb.load_state(self.d)["episode"])
        b.down = True
        for m in (40, 47, 50, 55):
            clock.t = ny(2026, 12, 1, 13, m)
            self.hb(b, clock).step()
        self.assertEqual(len(self.sent), 2)
        self.assertNotEqual(self.sent[0][0], self.sent[1][0])

    def test_one_failed_bar_request_does_not_page(self):
        b = FakeBridge(ny(2026, 12, 1, 13, 10))
        clock = Clock(ny(2026, 12, 1, 13, 25))
        self.hb(b, clock).step(force=True)
        b.newest, b.fail_1m = ny(2026, 12, 1, 13, 15), 1  # the 13:30 check's 1-minute request fails once
        clock.t = ny(2026, 12, 1, 13, 30)
        self.hb(b, clock).step()
        for m in (36, 37, 38):  # 13:11 data is 10+ min late by now, but the bridge has 13:16: confirmed fresh
            clock.t = ny(2026, 12, 1, 13, m)
            self.hb(b, clock).step()
        self.assertEqual(self.sent, [])
        self.assertIsNone(hb.load_state(self.d)["episode"])
        self.assertEqual(hb.load_state(self.d)["lastDataAt"], ny(2026, 12, 1, 13, 16))
        # Truly stuck (the bridge keeps answering, with nothing new): one notification, then no more probes.
        clock.t = ny(2026, 12, 1, 13, 41)
        self.hb(b, clock).step()
        self.assertEqual(len(self.sent), 1)
        n = len(b.calls)
        clock.t = ny(2026, 12, 1, 13, 42)
        self.hb(b, clock).step()
        self.assertEqual(len(b.calls), n)

    def test_never_notifies_outside_market_hours(self):
        b = FakeBridge(None)
        b.down = True
        for t in (ny(2026, 12, 1, 17, 0), ny(2026, 12, 5, 12, 0), ny(2026, 11, 26, 12, 0), ny(2026, 12, 1, 9, 0)):
            h = self.hb(b, Clock(t))
            self.assertGreater(h.step(), 1)
            self.assertFalse(h.stale_now()["stale"])
        self.assertEqual(self.sent, [])
        self.assertFalse((self.d / "heartbeat.jsonl").exists())  # off hours: no check at all

    def test_the_alert_goes_through_the_trading_watch_feed_even_when_the_watch_is_off(self):
        self.assertFalse(tw.load_config(self.d)["enabled"])
        a = tw.push_item("health", "Trading health: no fresh market data", "x", "health:stale:1", d=self.d)
        again = tw.push_item("health", "Trading health: no fresh market data", "x", "health:stale:1", d=self.d)
        self.assertEqual(a["id"], again["id"])
        feed = tw.load_state(self.d)["feed"]
        self.assertEqual([(i["kind"], i["key"]) for i in feed], [("health", "health:stale:1")])

    def test_step_runs_a_check_once_per_slot_and_sleeps_to_the_next(self):
        b = FakeBridge(ny(2026, 12, 1, 13, 10))
        clock = Clock(ny(2026, 12, 1, 13, 25, 0))
        self.assertEqual(self.hb(b, clock).step(), 60)
        n = b.calls.count("/status")
        clock.t = ny(2026, 12, 1, 13, 29, 30)
        self.assertEqual(self.hb(b, clock).step(), 30)  # same slot: no new check, wakes at 13:30
        self.assertEqual(b.calls.count("/status"), n)
        clock.t = ny(2026, 12, 1, 13, 30, 0)
        self.hb(b, clock).step()
        self.assertEqual(b.calls.count("/status"), n + 1)


class RouteTests(Base):
    def test_route_shape(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        b = FakeBridge(ny(2026, 12, 1, 13, 10))
        self.hb(b, Clock(ny(2026, 12, 1, 13, 25))).check()
        app = FastAPI()
        app.include_router(hb.router)
        now = ny(2026, 12, 1, 13, 40)  # 13:11 data, 15-min delay: 14 min late → stale
        with mock.patch.dict("os.environ", {"TRADING_HEARTBEAT_DIR": str(self.d), "IBKR_MARKET_DATA_TYPE": "4"}), \
                mock.patch.object(hb.time, "time", return_value=now):
            r = TestClient(app).get("/api/trading/heartbeat?limit=5").json()
        for k in ("latest", "line", "lastDataAt", "lastDataNy", "stale", "staleSince", "history", "marketOpen", "delayMin", "nextCheckAt"):
            self.assertIn(k, r)
        self.assertEqual(r["line"], r["latest"]["line"])
        self.assertEqual(r["lastDataNy"], "13:11")
        self.assertTrue(r["stale"] and r["marketOpen"])
        self.assertEqual(r["delayMin"], 15)
        self.assertEqual(len(r["history"]), 1)
        self.assertEqual(hb.router.prefix, "/api/trading/heartbeat")  # under /api: ZeroTrustMiddleware auth like /api/trading

    def test_route_off_hours_is_never_stale(self):
        v = hb.view(cal=mc, now=ny(2026, 12, 5, 12), delay_s=900, d=self.d)
        self.assertFalse(v["stale"])
        self.assertIsNone(v["latest"])
        self.assertEqual(v["nextCheckAt"], ny(2026, 12, 7, 9, 30))


class ReadOnlyTests(unittest.TestCase):
    SRC = (ROOT / "trading_heartbeat.py").read_text(encoding="utf-8")

    def test_never_posts_to_the_bridge_or_imports_order_placement(self):
        self.assertNotIn("_bridge_post", self.SRC)
        self.assertIsNone(re.search(r"method\s*=\s*[\"']POST", self.SRC))
        self.assertNotIn("urlopen", self.SRC)
        self.assertNotIn("@router.post", self.SRC)
        self.assertNotIn("@router.put", self.SRC)
        tree = ast.parse(self.SRC)
        mods = {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)} | {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
        for bad in ("executor", "desk", "kill_switch", "tws_adapter", "safety_actions", "rule_engine", "master_stop", "ib_async", "requests", "httpx"):
            self.assertNotIn(bad, mods)
        for path in re.findall(r"_get\(f?\"(/[a-z]+)", self.SRC):
            self.assertIn(path, ("/status", "/desk", "/rules", "/engines", "/bars"))
        self.assertEqual({m for r in hb.router.routes for m in r.methods}, {"GET"})

    def test_rule_signal_is_pure_stdlib(self):
        src = (ROOT / "trading" / "rule_signal.py").read_text(encoding="utf-8")
        tree = ast.parse(src)
        mods = {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)} | {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
        self.assertTrue(mods <= {"__future__", "math", "typing"}, mods)

    def test_the_moved_functions_are_the_same_objects(self):
        import backtest
        import rule_engine
        from engines import common

        self.assertIs(rule_engine.signal_at, rule_signal.signal_at)
        self.assertIs(rule_engine.signal, rule_signal.signal)
        self.assertIs(backtest.prepare, rule_signal.prepare)
        self.assertIs(backtest.norm_date, rule_signal.norm_date)
        self.assertIs(common.clean_bars, rule_signal.clean_bars)
        self.assertIs(rule_engine.limit_block, rule_signal.limit_block)
        self.assertIs(rule_engine.open_symbols, rule_signal.open_symbols)
        # and the gateway's by-path copy computes the same answer
        bars = hb.candles_to_daily(daily("up"))
        self.assertEqual(hb._rule_signal().signal(bars, PARAMS), rule_engine.signal(bars, PARAMS))
        self.assertTrue(rule_engine.signal(bars, PARAMS)["signal"])


if __name__ == "__main__":
    unittest.main()
