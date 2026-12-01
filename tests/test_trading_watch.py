"""Trading watch (fix pass 12-01, item 4): fake bridge snapshots / journal events → feed lines,
dedupe across restarts, the after-close daily summary, quiet hours, and read-only by construction."""

import re
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "trading"))

import market_calendar as mc  # noqa: E402
import trading_watch as tw  # noqa: E402

NY = ZoneInfo("America/New_York")


def ny(y, mo, d, h=12, mi=0):
    return datetime(y, mo, d, h, mi, tzinfo=NY).timestamp()


def fill(eid, *, oid=1, sym="SPY", side="BOT", sh=10, px=500.0, t=None, ref="I1", con=756733):
    return {"execId": eid, "orderId": oid, "conId": con, "symbol": sym, "underlying": sym, "secType": "STK", "side": side,
            "shares": sh, "price": px, "time": t, "orderRef": ref}


class Fake:
    def __init__(self, now):
        self.now = now
        self.fills = []
        self.journal = []
        self.pnl = {"daily": 0.0, "unrealized": 0.0, "realized": 0.0}
        self.down = False

    def status(self):
        if self.down:
            raise OSError("bridge down")
        return {"state": getattr(self, "state", "CONNECTED"), "fills": list(self.fills), "pnl": dict(self.pnl)}

    def journal_(self):
        if self.down:
            raise OSError("bridge down")
        return list(self.journal)


class WatchTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)
        self.f = Fake(ny(2026, 12, 1, 11, 0))  # Tuesday, market open

    def tearDown(self):
        self.tmp.cleanup()

    def w(self):
        # A new Watcher each time = a gateway restart (state only on disk).
        return tw.Watcher(fetch_status=self.f.status, fetch_journal=self.f.journal_, calendar=mc, clock=lambda: self.f.now,
                          local_now=lambda t: datetime.fromtimestamp(t, NY), d=self.d)

    def on(self, **kw):
        return tw.save_config({"enabled": True, **kw}, self.d)

    def test_off_by_default_and_does_nothing(self):
        self.assertFalse(tw.load_config(self.d)["enabled"])
        self.f.fills = [fill("e1", t=self.f.now)]
        self.assertEqual(self.w().tick(), [])
        self.assertFalse((self.d / "watch_state.json").exists())

    def test_turning_on_primes_without_flooding_old_fills(self):
        self.f.fills = [fill("old1", t=self.f.now - 600)]
        self.f.journal = [{"intentId": "OLD", "symbol": "SPY", "pnl": -10, "exitReason": "stop_loss", "closedAt": self.f.now - 500}]
        self.on()
        self.assertEqual(self.w().tick(), [])  # primed: history, not news
        self.f.now += 30
        self.f.fills.append(fill("e2", oid=2, side="SLD", sh=5, px=501.25, t=self.f.now))
        out = self.w().tick()
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["kind"], "fill")
        self.assertIn("Filled: sold 5 SPY at $501.25.", out[0]["body"])

    def test_partial_fills_group_and_dedupe_across_restarts(self):
        self.on()
        self.w().tick()
        self.f.now += 30
        self.f.fills = [fill("a1", oid=7, sh=4, px=100.0, t=self.f.now), fill("a2", oid=7, sh=6, px=101.0, t=self.f.now)]
        out = self.w().tick()
        self.assertEqual(len(out), 1)
        self.assertIn("bought 10 SPY at $100.60", out[0]["body"])
        # Restart (new Watcher, same state dir): the same executions are never announced again.
        self.f.now += 30
        self.assertEqual(self.w().tick(), [])
        self.assertEqual(len(tw.load_state(self.d)["feed"]), 1)

    def test_stop_hit_from_journal_once(self):
        self.on()
        self.w().tick()
        self.f.now += 60
        self.f.journal = [
            {"intentId": "I9", "symbol": "QQQ", "pnl": -42.1, "rMultiple": -1.0, "exitReason": "stop_loss", "closedAt": self.f.now, "currency": "USD"},
            {"intentId": "I10", "symbol": "AAPL", "pnl": 30.0, "exitReason": "take_profit", "closedAt": self.f.now},
        ]
        out = self.w().tick()
        self.assertEqual([o["kind"] for o in out], ["stop"])
        self.assertEqual(out[0]["body"], "Stopped out of QQQ on the stop. Lost $42.10 (-1.0R).")
        self.f.now += 30
        self.assertEqual(self.w().tick(), [])

    def test_guard_stop_fill_is_labelled(self):
        self.on()
        self.w().tick()
        self.f.now += 30
        self.f.fills = [fill("g1", oid=9, side="SLD", sh=2, px=1.5, ref="GUARD-STOP-I1", t=self.f.now)]
        self.assertIn("Stop filled: sold 2 SPY", self.w().tick()[0]["body"])

    def test_event_switches(self):
        self.on(events={"fills": False})
        self.w().tick()
        self.f.now += 30
        self.f.fills = [fill("x1", t=self.f.now)]
        self.assertEqual(self.w().tick(), [])
        # Muted fills are still marked seen: switching fills back on doesn't replay them.
        tw.save_config({"events": {"fills": True}}, self.d)
        self.f.now += 30
        self.assertEqual(self.w().tick(), [])

    def test_daily_summary_after_close_once(self):
        self.on()
        self.w().tick()
        self.f.journal = [
            {"intentId": "A", "symbol": "SPY", "pnl": 120.0, "exitReason": "take_profit", "closedAt": ny(2026, 12, 1, 11, 30)},
            {"intentId": "B", "symbol": "QQQ", "pnl": -40.0, "exitReason": "stop_loss", "closedAt": ny(2026, 12, 1, 14, 0)},
            {"intentId": "Y", "symbol": "IWM", "pnl": 999.0, "exitReason": "take_profit", "closedAt": ny(2026, 11, 30, 14, 0)},
        ]
        self.f.pnl = {"daily": 80.0, "unrealized": 0.0, "realized": 80.0}
        self.f.now = ny(2026, 12, 1, 16, 2)  # before close + 5 min
        self.assertNotIn("summary", [o["kind"] for o in self.w().tick()])
        self.f.now = ny(2026, 12, 1, 16, 6)
        out = [o for o in self.w().tick() if o["kind"] == "summary"]
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["body"], "Market's closed. Day P&L +$80.00 on 2 closed trades (1 win, 1 loss). 1 stop hit.")
        self.f.now += 60
        self.assertEqual([o for o in self.w().tick() if o["kind"] == "summary"], [])  # once a day, across restarts

    def test_no_summary_on_weekend(self):
        self.on()
        self.f.now = ny(2026, 12, 5, 17, 0)  # Saturday
        self.w().tick()
        self.f.now += 60
        self.assertEqual(self.w().tick(), [])

    def test_quiet_day_summary(self):
        line = tw.summary_line({"daily": 0.0, "unrealized": 0.0}, [], "2026-12-01")
        self.assertEqual(line["body"], "Market's closed. No trades today. P&L flat.")

    def test_on_demand_summary_even_when_off(self):
        self.f.pnl = {"daily": -12.5, "unrealized": -12.5}
        out = self.w().tick(force_summary=True)
        self.assertEqual(len(out), 1)
        self.assertIn("So far today: Day P&L -$12.50.", out[0]["body"])
        self.assertIn("Open positions -$12.50.", out[0]["body"])

    def test_quiet_hours_mark_items_silent(self):
        self.on(quietHours={"enabled": True, "start": "10:00", "end": "12:00"})
        self.w().tick()
        self.f.now += 30
        self.f.fills = [fill("q1", t=self.f.now)]
        out = self.w().tick()
        self.assertTrue(out[0]["silent"])

    def test_quiet_hours_wrap_midnight(self):
        cfg = tw.normalize_config({"quietHours": {"enabled": True, "start": "22:00", "end": "07:00"}})
        self.assertTrue(tw.in_quiet_hours(cfg, datetime(2026, 12, 1, 23, 30)))
        self.assertTrue(tw.in_quiet_hours(cfg, datetime(2026, 12, 1, 6, 59)))
        self.assertFalse(tw.in_quiet_hours(cfg, datetime(2026, 12, 1, 7, 0)))

    def test_bridge_down_is_quiet_and_recovers(self):
        self.on()
        self.w().tick()
        self.f.down = True
        self.f.now += 30
        self.assertEqual(self.w().tick(), [])
        self.assertEqual(tw.load_state(self.d)["lastError"], "OSError")
        self.f.down = False
        self.f.now += 30
        self.f.fills = [fill("r1", t=self.f.now)]
        self.assertEqual(len(self.w().tick()), 1)

    def test_old_fills_seen_late_are_not_announced(self):
        self.on()
        self.w().tick()
        self.f.now += 30
        self.f.fills = [fill("late", t=self.f.now - tw.FILL_MAX_AGE_S - 60)]
        self.assertEqual(self.w().tick(), [])

    def test_no_priming_while_ibkr_is_disconnected(self):
        # Review: turned on while TWS is down, the bridge lists no fills yet. Priming then would mark
        # nothing seen, and the whole day's fills would be announced when IBKR reconnects.
        self.f.state = "DISCONNECTED"
        self.on()
        self.assertEqual(self.w().tick(), [])
        self.assertFalse(tw.load_state(self.d)["primed"])
        self.f.now += 30
        self.f.state = "CONNECTED"
        self.f.fills = [fill("early1", t=self.f.now - 3600), fill("early2", oid=2, t=self.f.now - 1800)]
        self.assertEqual(self.w().tick(), [])  # primed now: the morning's fills are history
        self.assertTrue(tw.load_state(self.d)["primed"])
        self.f.now += 30
        self.f.fills.append(fill("new1", oid=3, t=self.f.now))
        out = self.w().tick()
        self.assertEqual([o["key"] for o in out], ["fill:new1"])

    def test_config_normalised(self):
        cfg = tw.save_config({"enabled": "yes", "quietHours": {"start": "25:99"}, "bogus": 1, "events": {"stops": False}}, self.d)
        self.assertTrue(cfg["enabled"])
        self.assertEqual(cfg["quietHours"]["start"], "22:00")
        self.assertFalse(cfg["events"]["stops"])
        self.assertNotIn("bogus", cfg)

    def test_read_only_towards_the_broker(self):
        src = (ROOT / "trading_watch.py").read_text(encoding="utf-8")
        self.assertNotIn("_bridge_post", src)
        for bad in ("kill-switch", "/intents", "/mode", "/orders", "/engines", "placeOrder", "cancelOrder"):
            self.assertNotIn(bad, src, bad)
        self.assertEqual(set(re.findall(r"_bridge_get\(\s*f?\"(/[a-z/]+)", src)), {"/status", "/intel/journal"})


class RoutesTest(unittest.TestCase):
    """GET/PUT /api/trading/watch and the feed the apps poll (a temp data dir, no bridge)."""

    def setUp(self):
        import os

        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        self.tmp = tempfile.TemporaryDirectory()
        self._old = os.environ.get("TRADING_WATCH_DIR")
        os.environ["TRADING_WATCH_DIR"] = self.tmp.name
        app = FastAPI()
        app.include_router(tw.router)
        self.c = TestClient(app)

    def tearDown(self):
        import os

        if self._old is None:
            os.environ.pop("TRADING_WATCH_DIR", None)
        else:
            os.environ["TRADING_WATCH_DIR"] = self._old
        self.tmp.cleanup()

    def test_put_get_and_feed(self):
        self.assertFalse(self.c.get("/api/trading/watch").json()["enabled"])
        r = self.c.put("/api/trading/watch", json={"enabled": True, "speak": True})
        self.assertTrue(r.json()["enabled"] and r.json()["speak"])
        st = tw.load_state()
        st["feed"] = [{"id": "tw1", "ts": 100.0, "kind": "fill", "title": "t", "body": "b", "silent": False},
                      {"id": "tw2", "ts": 200.0, "kind": "stop", "title": "t", "body": "b", "silent": False}]
        tw.save_state(st)
        feed = self.c.get("/api/trading/watch/feed?since=150").json()
        self.assertEqual([i["id"] for i in feed["items"]], ["tw2"])
        self.assertTrue(feed["enabled"])
        self.assertTrue(feed["speak"])
        self.assertEqual(self.c.put("/api/trading/watch", json=[1]).status_code, 400)


if __name__ == "__main__":
    unittest.main()
