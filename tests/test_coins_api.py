"""Gabagool coins on the gateway (fix pass 12-01, item 5): automatic payouts at the real event
sources, Tony's fixed-action award (evidence or a claim card), the gym check-in once a day, and
client PUTs that can't write a balance. Every test runs against a temp cc.db.

Run with: python -m pytest tests/test_coins_api.py
"""
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_os_inbox import IsolatedCC  # noqa: E402

from fastapi import HTTPException  # noqa: E402

import coins_api  # noqa: E402
import command_center_api as cc  # noqa: E402


class CoinsTests(unittest.TestCase):
    def setUp(self):
        self.iso = IsolatedCC().__enter__()

    def tearDown(self):
        self.iso.__exit__(None, None, None)

    def bal(self):
        return coins_api.state()["balance"]

    # ── (a) automatic payouts ──────────────────────────────────────────────────────────────
    def test_receipt_logged_pays_once_and_just_for_me_never(self):
        r = cc.create_item("receipts", {"vendor": "Home Depot", "total": 40, "category": "Materials"})
        self.assertEqual(self.bal(), 1)
        cc.update_item("receipts", r["id"], {"total": 41})  # an edit never pays again
        self.assertEqual(self.bal(), 1)
        cc.create_item("receipts", {"vendor": "Treat", "total": 20, "category": "Just for me"})
        self.assertEqual(self.bal(), 1)
        s = coins_api.state()
        self.assertTrue(s["discovered"], "the first coin reveals them")
        self.assertEqual(s["log"][0]["label"], "Receipt logged: Home Depot")

    def test_estimate_and_invoice_sent_on_the_transition_only(self):
        p = cc.create_item("projects", {"name": "Kitchen reno", "status": "estimating"})
        self.assertEqual(self.bal(), 0)
        cc.update_item("projects", p["id"], {"status": "bid-sent"})
        self.assertEqual(self.bal(), 3)
        cc.update_item("projects", p["id"], {"status": "estimating"})
        cc.update_item("projects", p["id"], {"status": "bid-sent"})  # back and forth: still once
        self.assertEqual(self.bal(), 3)
        inv = cc.create_item("invoices", {"number": "114", "status": "draft"})
        cc.update_item("invoices", inv["id"], {"status": "sent", "sentAt": 1})
        self.assertEqual(self.bal(), 3 + 3)
        cc.update_item("invoices", inv["id"], {"status": "paid"})
        self.assertEqual(self.bal(), 6)

    def test_todo_ticked_done_pays_per_task_and_unticking_takes_nothing(self):
        idea = cc.create_item("ideas", {"title": "x", "tags": ["todo"], "tasks": [{"id": "a", "text": "Call Chris", "done": False}, {"id": "b", "text": "Buy tape", "done": False}]})
        cc.update_item("ideas", idea["id"], {"tasks": [{"id": "a", "text": "Call Chris", "done": True}, {"id": "b", "text": "Buy tape", "done": False}]})
        self.assertEqual(self.bal(), 1)
        cc.update_item("ideas", idea["id"], {"tasks": [{"id": "a", "text": "Call Chris", "done": False}, {"id": "b", "text": "Buy tape", "done": False}]})
        self.assertEqual(self.bal(), 1, "nothing ever takes coins away")
        cc.update_item("ideas", idea["id"], {"tasks": [{"id": "a", "text": "Call Chris", "done": True}, {"id": "b", "text": "Buy tape", "done": True}]})
        self.assertEqual(self.bal(), 2, "task a again pays nothing, task b pays 1")

    def test_daily_cap_stops_a_bulk_import(self):
        for i in range(8):
            cc.create_item("receipts", {"vendor": f"v{i}", "total": 1})
        rows = self.iso.sql("SELECT COUNT(*) n FROM coin_awards WHERE kind='receipt'")
        self.assertEqual(rows[0]["n"], 5)

    def test_auto_off_and_paused_pay_nothing(self):
        cc.put_kv("gabagool-coins", {"value": {"auto": False}})
        cc.create_item("receipts", {"vendor": "a", "total": 1})
        self.assertEqual(self.bal(), 0)
        cc.put_kv("gabagool-coins", {"value": {"auto": True, "paused": True}})
        cc.create_item("receipts", {"vendor": "b", "total": 1})
        self.assertEqual(self.bal(), 0)

    def test_streak_counts_real_awards(self):
        s = coins_api.normalize({"day": "2026-11-30", "streak": 2})
        r = coins_api.award_state(s, "receipt", "2026-12-01", time.time())
        self.assertEqual(r["state"]["streak"], 3)
        self.assertEqual(r["gained"], 1 + 5, "the 3-day streak bonus")
        r = coins_api.award_state(s, "receipt", "2026-12-03", time.time())
        self.assertEqual(r["state"]["streak"], 1, "a missed day restarts the streak")

    # ── client PUTs can't write a balance ──────────────────────────────────────────────────
    def test_client_put_keeps_the_ledger(self):
        cc.create_item("receipts", {"vendor": "a", "total": 1})
        cc.put_kv("gabagool-coins", {"value": {"balance": 9999, "lifetime": 9999, "name": "Gabbies", "rules": {"receipt": 4}}})
        s = coins_api.state()
        self.assertEqual((s["balance"], s["lifetime"], s["name"], s["rules"]["receipt"]), (1, 1, "Gabbies", 4))
        # A stale client copy without `discovered` never hides them again.
        cc.put_kv("gabagool-coins", {"value": {"discovered": False}})
        self.assertTrue(coins_api.state()["discovered"])

    # ── (b) Tony's award: evidence, or a claim card ───────────────────────────────────────
    def test_award_with_checked_evidence_pays_and_never_twice(self):
        cc.put_kv("gabagool-coins", {"value": {"auto": False}})
        r = cc.create_item("receipts", {"vendor": "a", "total": 1})
        out = cc.coins_award({"action": "receipt", "evidence": r["id"]})
        self.assertEqual((out["status"], out["gained"]), ("paid", 1))
        self.assertEqual(cc.coins_award({"action": "receipt", "evidence": r["id"]})["status"], "duplicate")

    def test_auto_payout_and_tool_share_one_key(self):
        r = cc.create_item("receipts", {"vendor": "a", "total": 1})
        self.assertEqual(cc.coins_award({"action": "receipt", "evidence": r["id"]})["status"], "duplicate")
        self.assertEqual(self.bal(), 1)

    def test_bad_or_missing_evidence_raises_a_claim_that_pays_only_on_yes(self):
        out = cc.coins_award({"action": "workout", "note": "I hit the gym"})
        self.assertEqual(out["status"], "needs_confirm")
        self.assertEqual(self.bal(), 0)
        cid = out["claim"]["id"]
        # The same claim again (Tony's tool and the chat line on one turn, or both devices) is one card.
        self.assertEqual(cc.coins_award({"action": "workout", "source": "chat"})["claim"]["id"], cid)
        self.assertEqual(len(coins_api.pending_claims()), 1)
        paid = cc.coins_claim_answer(cid, {"yes": True})
        self.assertEqual((paid["status"], self.bal()), ("paid", 3))
        self.assertEqual(cc.coins_claim_answer(cid, {"yes": True})["status"], "closed")
        self.assertEqual(self.bal(), 3)
        self.assertEqual(cc.coins_award({"action": "workout"})["status"], "duplicate", "once a day per action")

    def test_declined_claim_pays_nothing(self):
        cid = cc.coins_award({"action": "lines"})["claim"]["id"]
        self.assertEqual(cc.coins_claim_answer(cid, {"yes": False})["status"], "declined")
        self.assertEqual(self.bal(), 0)

    def test_evidence_must_be_in_the_right_state(self):
        p = cc.create_item("projects", {"name": "x", "status": "lead"})
        out = cc.coins_award({"action": "estimate", "evidence": p["id"]})
        self.assertEqual(out["status"], "needs_confirm")
        self.assertIn("isn't marked sent", out["why"])
        out = cc.coins_award({"action": "receipt", "evidence": "nope"})
        self.assertEqual(out["status"], "needs_confirm")

    def test_no_free_amounts_and_unknown_actions_refused(self):
        with self.assertRaises(HTTPException):
            cc.coins_award({"action": "jackpot"})
        out = cc.coins_award({"action": "goodday", "coins": 500})
        self.assertEqual(out["coins"], 2, "the amount is the table's, never the caller's")

    def test_a_claim_of_something_the_app_already_paid_today_asks_nothing(self):
        cc.create_item("receipts", {"vendor": "a", "total": 1})
        self.assertEqual(cc.coins_award({"action": "receipt", "source": "chat"})["status"], "duplicate")

    def test_a_card_then_the_record_the_same_day_pays_once(self):
        # Review fix: "I sent the Smith invoice" (card, yes), then the invoice marked sent = one event.
        cid = cc.coins_award({"action": "invoice", "source": "chat"})["claim"]["id"]
        self.assertEqual(cc.coins_claim_answer(cid, {"yes": True})["status"], "paid")
        self.assertEqual(self.bal(), 3)
        inv = cc.create_item("invoices", {"number": "1", "status": "draft"})
        cc.update_item("invoices", inv["id"], {"status": "sent"})
        self.assertEqual(self.bal(), 3, "the record is the card's event: no second payout")
        # A second invoice sent that day is a new event and pays.
        inv2 = cc.create_item("invoices", {"number": "2", "status": "draft"})
        cc.update_item("invoices", inv2["id"], {"status": "sent"})
        self.assertEqual(self.bal(), 6)

    # ── (c) the gym ────────────────────────────────────────────────────────────────────────
    def test_gym_geofence_and_notification_share_one_payout_a_day(self):
        self.assertEqual(cc.coins_gym({"source": "geofence", "minutes": 12})["status"], "too_short")
        self.assertEqual(cc.coins_gym({"source": "geofence", "minutes": 25, "startedAt": 1})["status"], "paid")
        self.assertEqual(cc.coins_gym({"source": "notification"})["status"], "duplicate")
        self.assertEqual(self.bal(), 3)
        row = self.iso.sql("SELECT meta FROM coin_awards WHERE kind='gym'")[0]
        self.assertNotIn("lat", row["meta"], "a visit keeps day / start / minutes only")
        # "I hit the gym" after the real visit: already counted, no card.
        self.assertEqual(cc.coins_award({"action": "gym"})["status"], "duplicate")

    def test_a_late_check_in_counts_for_its_own_day(self):
        yesterday_ms = (time.time() - 86400) * 1000
        out = cc.coins_gym({"source": "notification", "startedAt": yesterday_ms})
        self.assertEqual(out["status"], "paid")
        day = self.iso.sql("SELECT day FROM coin_awards WHERE kind='gym'")[0]["day"]
        self.assertEqual(day, coins_api.local_day(time.time() - 86400))
        self.assertEqual(cc.coins_gym({"source": "notification"})["status"], "paid", "today is its own day")
        old = (time.time() - 5 * 86400) * 1000
        self.assertEqual(cc.coins_gym({"source": "notification", "startedAt": old})["status"], "duplicate", "too old: counted as today")

    def test_a_gym_claim_is_closed_by_the_real_check_in(self):
        cid = cc.coins_award({"action": "gym"})["claim"]["id"]
        cc.coins_gym({"source": "notification"})
        self.assertEqual(coins_api.pending_claims(), [])
        self.assertEqual(cc.coins_claim_answer(cid, {"yes": True})["status"], "closed")
        self.assertEqual(self.bal(), 3)

    def test_gym_minutes_follow_settings(self):
        cc.put_kv("gabagool-coins", {"value": {"gym": {"minutes": 45, "places": [{"name": "LA Fitness", "lat": 43.7, "lng": -79.4}]}}})
        self.assertEqual(cc.coins_gym({"source": "geofence", "minutes": 30})["status"], "too_short")
        self.assertEqual(coins_api.state()["gym"]["places"][0]["name"], "LA Fitness")

    # ── spend and the summary ──────────────────────────────────────────────────────────────
    def test_spend_uses_coins_and_the_fund(self):
        for i in range(3):
            cc.create_item("receipts", {"vendor": f"v{i}", "total": 1})
        self.assertEqual(self.bal(), 5)
        with self.assertRaises(HTTPException):
            cc.coins_spend({"amount": 5, "what": "x"})  # no income yet: the fund is empty
        cc.put_kv("gabagool-coins", {"value": {}})
        cc.create_item("income", {"amount": 100})
        out = cc.coins_spend({"amount": 4, "what": "Headphones"})
        self.assertEqual((out["coins"], out["state"]["balance"], out["state"]["spent"]), (4, 1, 4))
        self.assertEqual(coins_api.today_summary()["balance"], 1)

    def test_get_route_lists_the_table(self):
        out = cc.coins_get()
        ids = [a["id"] for a in out["actions"]]
        self.assertEqual(ids, list(coins_api.KINDS))
        self.assertTrue(next(a for a in out["actions"] if a["id"] == "receipt")["verifiable"])
        self.assertFalse(next(a for a in out["actions"] if a["id"] == "goodday")["verifiable"])


if __name__ == "__main__":
    unittest.main()
