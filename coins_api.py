"""Section 28 Gabagool coins: the gateway owns the ledger (fix pass 12-01, item 5).

One ledger: the kv row `gabagool-coins` in cc.db (the same row the app has always used). The
gateway is now its only writer of earned coins:

- Automatic payouts at the real event sources (`on_write`, called by the generic collection
  writes in command_center_api.py): a receipt logged, an estimate (contracting project) moved to
  bid-sent, an invoice marked sent, a to-do task ticked done.
- Tony's `tony.award_coins` tool and Nic's own chat lines (`award`): an action id from the fixed
  ACTIONS table, never an amount. A verifiable action pays only with evidence the gateway can
  check (the record exists and is in the right state); anything else becomes a CLAIM that pays
  only after Nic's yes on a confirm card (`answer_claim`).
- The gym (`gym_visit`): a 20+ minute geofence visit or the LA Fitness check-in notification on the
  phone, once per local day (both share the key `gym:<day>`).

Every payout has a dedupe key (`receipt:<id>`, `task:<idea>:<task>`, `gym:<day>`, `claim:<kind>:<day>`)
in the `coin_awards` table, so edits, re-syncs, two devices and undo / redo never pay twice, and a
daily cap per kind stops a bulk import from flooding. Nothing ever takes coins away (un-ticking a
task, deleting a receipt) except spending them on yourself (`spend`).

Client PUTs to the kv row (Settings) may change settings only: balance, lifetime, streaks and the
log are kept from the stored row (`merge_client_put`), so no client can write itself a balance.
Points only: never money, crypto or tokens.
"""
from __future__ import annotations

import json
import math
import time
import uuid
from typing import Any, Optional

import command_center_api as cc

KV_KEY = "gabagool-coins"

# ── the fixed action table (mirrors command center/src/features/coins/coins.ts) ──────────────

KINDS = ("task", "workout", "audition", "job", "invoice", "lines", "goodday", "receipt", "estimate", "gym")

KIND_LABEL = {
    "task": "Finished a task",
    "workout": "Workout",
    "audition": "Audition / self-tape",
    "job": "Job or gig done",
    "invoice": "Invoice sent",
    "lines": "Lines learned",
    "goodday": "A good day",
    "receipt": "Receipt logged",
    "estimate": "Estimate sent",
    "gym": "Gym visit",
}

DEFAULT_RULES = {"task": 1, "workout": 3, "audition": 5, "job": 5, "invoice": 3, "lines": 3, "goodday": 2, "receipt": 1, "estimate": 3, "gym": 3}
# Most payouts of one kind per local day (0 = none at all). Settings can change them.
DEFAULT_CAPS = {"task": 10, "workout": 2, "audition": 3, "job": 3, "invoice": 5, "lines": 2, "goodday": 1, "receipt": 5, "estimate": 5, "gym": 1}
# The app can see the evidence for these (a record, or the phone's gym check-in).
VERIFIABLE = frozenset({"task", "receipt", "estimate", "invoice", "gym"})

LOG_MAX = 100
DAILY_POWERUPS = {3: 2, 5: 3, 10: 5}
STREAK_BONUS = {3: 5, 7: 10, 14: 20, 30: 50}
JUST_FOR_ME = "Just for me"
# A contracting project at or past "bid-sent" has had its estimate sent.
ESTIMATE_SENT = frozenset({"bid-sent", "won", "in-progress", "invoiced", "paid"})
INVOICE_SENT = frozenset({"sent", "paid", "overdue"})
CLAIM_TTL = 24 * 3600
GYM_MIN_DEFAULT = 20
SOURCES = ("tony", "chat", "wrapup", "app")

DEFAULT_STATE: dict[str, Any] = {
    "enabled": True,
    "paused": False,
    "discovered": False,
    "name": "Gabagool coins",
    "balance": 0,
    "lifetime": 0,
    "rules": DEFAULT_RULES,
    "caps": DEFAULT_CAPS,
    "auto": True,
    "day": "",
    "today": 0,
    "streak": 0,
    "bestStreak": 0,
    "fundPct": 10,
    "perCoin": 1,
    "spent": 0,
    "levelUps": True,
    "gym": {"places": [], "minutes": GYM_MIN_DEFAULT, "notify": {"on": False, "package": "com.lafitness.lafitness", "text": "check(ed)? ?in|welcome"}},
    "wrapUp": {"on": False, "time": "21:30"},
    "log": [],
}

# Settings a client may change (everything else is the ledger, written here only).
CLIENT_FIELDS = ("enabled", "paused", "name", "rules", "caps", "auto", "fundPct", "perCoin", "levelUps", "gym", "wrapUp")


def _num(v: Any, d: float, lo: float = 0, hi: float = 1e9) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v or v in (float("inf"), float("-inf")):
        return d
    return min(hi, max(lo, v))


def _clean_gym(g: Any) -> dict:
    g = g if isinstance(g, dict) else {}
    places = []
    for p in (g.get("places") if isinstance(g.get("places"), list) else [])[:5]:
        if not isinstance(p, dict):
            continue
        lat, lng = p.get("lat"), p.get("lng")
        if not all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in (lat, lng)) or abs(lat) > 90 or abs(lng) > 180:
            continue
        name = str(p.get("name") or "Gym").strip()[:60] or "Gym"
        places.append({"name": name, "lat": float(lat), "lng": float(lng)})
    n = g.get("notify") if isinstance(g.get("notify"), dict) else {}
    dn = DEFAULT_STATE["gym"]["notify"]
    pkg = str(n.get("package") or dn["package"]).strip()[:120]
    text = str(n.get("text") if isinstance(n.get("text"), str) else dn["text"]).strip()[:120]
    return {
        "places": places,
        "minutes": int(round(_num(g.get("minutes"), GYM_MIN_DEFAULT, 5, 240))),
        "notify": {"on": n.get("on") is True, "package": pkg, "text": text},
    }


def _clean_wrap(w: Any) -> dict:
    w = w if isinstance(w, dict) else {}
    t = w.get("time")
    ok = isinstance(t, str) and len(t) == 5 and t[2] == ":" and t[:2].isdigit() and t[3:].isdigit() and int(t[:2]) < 24 and int(t[3:]) < 60
    return {"on": w.get("on") is True, "time": t if ok else DEFAULT_STATE["wrapUp"]["time"]}


def normalize(raw: Any) -> dict:
    """Fill anything missing or bad in a stored state (older versions, hand edits). Pure."""
    r = raw if isinstance(raw, dict) else {}
    rules_in = r.get("rules") if isinstance(r.get("rules"), dict) else {}
    caps_in = r.get("caps") if isinstance(r.get("caps"), dict) else {}
    name = r.get("name")
    log = r.get("log") if isinstance(r.get("log"), list) else []
    return {
        "enabled": r.get("enabled") is not False,
        "paused": r.get("paused") is True,
        "discovered": r.get("discovered") is True,
        "name": name.strip()[:40] if isinstance(name, str) and name.strip() else DEFAULT_STATE["name"],
        "balance": int(round(_num(r.get("balance"), 0))),
        "lifetime": int(round(_num(r.get("lifetime"), 0))),
        "rules": {k: int(round(_num(rules_in.get(k), DEFAULT_RULES[k], 0, 100))) for k in KINDS},
        "caps": {k: int(round(_num(caps_in.get(k), DEFAULT_CAPS[k], 0, 50))) for k in KINDS},
        "auto": r.get("auto") is not False,
        "day": r.get("day") if isinstance(r.get("day"), str) else "",
        "today": int(round(_num(r.get("today"), 0))),
        "streak": int(round(_num(r.get("streak"), 0))),
        "bestStreak": int(round(_num(r.get("bestStreak"), 0))),
        "fundPct": _num(r.get("fundPct"), DEFAULT_STATE["fundPct"], 0, 50),
        "perCoin": _num(r.get("perCoin"), DEFAULT_STATE["perCoin"], 0.1, 100),
        "spent": _num(r.get("spent"), 0),
        "levelUps": r.get("levelUps") is not False,
        "gym": _clean_gym(r.get("gym")),
        "wrapUp": _clean_wrap(r.get("wrapUp")),
        "log": [e for e in log if isinstance(e, dict)][-LOG_MAX:],
    }


def _day_gap(a: str, b: str) -> Optional[int]:
    try:
        ta = time.mktime(time.strptime(a + " 12", "%Y-%m-%d %H"))
        tb = time.mktime(time.strptime(b + " 12", "%Y-%m-%d %H"))
    except ValueError:
        return None
    return int(round((tb - ta) / 86400))


def award_state(s0: dict, kind: str, today: str, now: float, label: Optional[str] = None) -> dict:
    """One completion of `kind` on `today` (YYYY-MM-DD): the same rules as coins.ts `award`. Pure.
    Returns {state, gained, bonuses, revealed}."""
    s = {**s0, "log": list(s0["log"])}
    if not s["enabled"] or s["paused"]:
        return {"state": s0, "gained": 0, "bonuses": [], "revealed": False}
    at = int(now * 1000)
    bonuses: list[str] = []
    # A late payout for an earlier day (yesterday's check-in seen this morning) never rewinds the streak.
    if s["day"] and today < s["day"]:
        today = s["day"]
    if s["day"] != today:
        gap = _day_gap(s["day"], today) if s["day"] else None
        s["streak"] = s["streak"] + 1 if gap == 1 else 1
        s["day"] = today
        s["today"] = 0
    s["today"] += 1
    s["bestStreak"] = max(s["bestStreak"], s["streak"])
    gained = s["rules"].get(kind, 0)
    s["log"].append({"at": at, "kind": kind, "coins": gained, "label": label or KIND_LABEL[kind]})
    power = DAILY_POWERUPS.get(s["today"])
    if power:
        gained += power
        bonuses.append(f"{s['today']} done today: +{power}")
        s["log"].append({"at": at, "kind": "powerup", "coins": power, "label": f"{s['today']} done today"})
    sb = STREAK_BONUS.get(s["streak"]) if s["today"] == 1 else None
    if sb:
        gained += sb
        bonuses.append(f"{s['streak']} days in a row: +{sb}")
        s["log"].append({"at": at, "kind": "streak", "coins": sb, "label": f"{s['streak']} days in a row"})
    s["balance"] += gained
    s["lifetime"] += gained
    revealed = not s["discovered"] and gained > 0
    if revealed:
        s["discovered"] = True
    s["log"] = s["log"][-LOG_MAX:]
    return {"state": s, "gained": gained, "bonuses": bonuses, "revealed": revealed}


def merge_client_put(stored: Any, incoming: Any) -> dict:
    """A client's PUT of the whole row: its settings, the stored ledger. Pure."""
    base = normalize(stored)
    inc = normalize(incoming)
    out = dict(base)
    raw = incoming if isinstance(incoming, dict) else {}
    for k in CLIENT_FIELDS:
        if k in raw:
            out[k] = inc[k]
    # Finding the coins only ever turns on.
    out["discovered"] = base["discovered"] or inc["discovered"]
    return out


# ── storage ─────────────────────────────────────────────────────────────────────────────────

def init_tables(c) -> None:
    c.executescript(
        """
        CREATE TABLE IF NOT EXISTS coin_awards(
          key TEXT PRIMARY KEY, kind TEXT NOT NULL, day TEXT NOT NULL, coins INTEGER NOT NULL,
          source TEXT NOT NULL, label TEXT, meta TEXT, at REAL NOT NULL);
        CREATE INDEX IF NOT EXISTS coin_awards_day ON coin_awards(day, kind);
        CREATE TABLE IF NOT EXISTS coin_claims(
          id TEXT PRIMARY KEY, kind TEXT NOT NULL, key TEXT NOT NULL, label TEXT, note TEXT,
          source TEXT NOT NULL, status TEXT NOT NULL, created REAL NOT NULL, answered REAL);
        """
    )


def local_day(now: Optional[float] = None) -> str:
    return time.strftime("%Y-%m-%d", time.localtime(time.time() if now is None else now))


def _read_state(c) -> dict:
    r = c.execute("SELECT value FROM kv WHERE key=?", (KV_KEY,)).fetchone()
    return normalize(json.loads(r["value"]) if r else None)


def _write_state(c, s: dict) -> None:
    c.execute(
        "INSERT INTO kv(key,value,updated) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated=excluded.updated",
        (KV_KEY, json.dumps(s), time.time()),
    )


def state() -> dict:
    with cc.db() as c:
        init_tables(c)
        return _read_state(c)


def put_settings(value: Any) -> dict:
    """The kv PUT for this row (Settings): settings only, the ledger stays."""
    with cc._db_lock, cc.db() as c:
        init_tables(c)
        s = merge_client_put(_read_state(c), value)
        _write_state(c, s)
    return s


def _pay(c, kind: str, key: str, source: str, label: Optional[str], meta: Optional[dict], now: float, today: str) -> dict:
    """Pay `kind` once for `key` (inside the caller's transaction). Statuses: paid, duplicate,
    capped, off."""
    s = _read_state(c)
    if not s["enabled"] or s["paused"]:
        return {"status": "off", "gained": 0}
    if c.execute("SELECT 1 FROM coin_awards WHERE key=?", (key,)).fetchone():
        return {"status": "duplicate", "gained": 0}
    cap = s["caps"].get(kind, 0)
    n = c.execute("SELECT COUNT(*) FROM coin_awards WHERE day=? AND kind=?", (today, kind)).fetchone()[0]
    if n >= cap:
        return {"status": "capped", "gained": 0, "cap": cap}
    if _claim_already_paid_it(c, kind, key, today):
        # "I sent the Smith invoice" (a card, Nic said yes), then the invoice marked sent: one event,
        # paid once. The record is noted at 0 coins so the next one that day pays as usual.
        c.execute(
            "INSERT INTO coin_awards(key,kind,day,coins,source,label,meta,at) VALUES(?,?,?,?,?,?,?,?)",
            (key, kind, today, 0, source, label or KIND_LABEL[kind], json.dumps({**(meta or {}), "linked": f"claim:{kind}:{today}"}), now),
        )
        return {"status": "duplicate", "gained": 0, "why": "already paid today from your yes on the card"}
    r = award_state(s, kind, today, now, label)
    _write_state(c, r["state"])
    c.execute(
        "INSERT INTO coin_awards(key,kind,day,coins,source,label,meta,at) VALUES(?,?,?,?,?,?,?,?)",
        (key, kind, today, r["gained"], source, label or KIND_LABEL[kind], json.dumps(meta) if meta else None, now),
    )
    return {"status": "paid", "gained": r["gained"], "bonuses": r["bonuses"], "revealed": r["revealed"], "balance": r["state"]["balance"], "lifetime": r["state"]["lifetime"], "kind": kind, "label": label or KIND_LABEL[kind]}


# A claim card for one of these names one specific record ("I sent the estimate"), so the record
# showing up later that day is the same event. Tasks are left out: a chat "I finished X" and the
# to-dos ticked that day are usually different things (and the cap bounds them).
CLAIM_LINKED = frozenset({"receipt", "estimate", "invoice"})


def _claim_already_paid_it(c, kind: str, key: str, today: str) -> bool:
    """A record payout that a paid claim card of the same kind today already covered."""
    if kind not in CLAIM_LINKED or key.startswith("claim:"):
        return False
    if not c.execute("SELECT 1 FROM coin_awards WHERE key=?", (f"claim:{kind}:{today}",)).fetchone():
        return False
    n = c.execute("SELECT COUNT(*) FROM coin_awards WHERE day=? AND kind=? AND key NOT LIKE 'claim:%'", (today, kind)).fetchone()[0]
    return n == 0


def pay(kind: str, key: str, source: str, label: Optional[str] = None, meta: Optional[dict] = None, now: Optional[float] = None) -> dict:
    now = time.time() if now is None else now
    with cc._db_lock, cc.db() as c:
        init_tables(c)
        return _pay(c, kind, key, source, label, meta, now, local_day(now))


# ── automatic payouts at the event sources ───────────────────────────────────────────────────

def _payouts_for(collection: str, item_id: str, before: Optional[dict], after: dict) -> list[tuple[str, str, str]]:
    """(kind, key, label) payouts one collection write earns. Pure."""
    if after.get("_deleted") or after.get("deleted") is True:
        return []
    out: list[tuple[str, str, str]] = []
    if collection == "receipts" and before is None and str(after.get("category") or "").strip() != JUST_FOR_ME:
        vendor = str(after.get("vendor") or "").strip()[:40]
        out.append(("receipt", f"receipt:{item_id}", f"Receipt logged{f': {vendor}' if vendor else ''}"))
    elif collection == "projects" and after.get("status") == "bid-sent" and (before or {}).get("status") != "bid-sent":
        name = str(after.get("name") or after.get("title") or after.get("client") or "").strip()[:40]
        out.append(("estimate", f"estimate:{item_id}", f"Estimate sent{f': {name}' if name else ''}"))
    elif collection == "invoices" and after.get("status") == "sent" and (before or {}).get("status") not in INVOICE_SENT:
        num = str(after.get("number") or "").strip()[:20]
        out.append(("invoice", f"invoice:{item_id}", f"Invoice sent{f' {num}' if num else ''}"))
    elif collection == "ideas" and before is not None:
        was = {str(t.get("id")): bool(t.get("done")) for t in (before.get("tasks") or []) if isinstance(t, dict)}
        for t in after.get("tasks") or []:
            if isinstance(t, dict) and t.get("done") is True and t.get("id") and not was.get(str(t["id"]), False):
                text = str(t.get("text") or "").strip()[:40]
                out.append(("task", f"task:{item_id}:{t['id']}", f"Done: {text}" if text else KIND_LABEL["task"]))
    return out


def on_write(collection: str, item_id: str, before: Optional[dict], after: dict) -> list[dict]:
    """After a collection write: pay what it earned (never raises; a write is never undone by coins)."""
    if collection not in ("receipts", "projects", "invoices", "ideas"):
        return []
    try:
        todo = _payouts_for(collection, item_id, before, after)
        if not todo:
            return []
        now = time.time()
        out = []
        with cc._db_lock, cc.db() as c:
            init_tables(c)
            if not _read_state(c)["auto"]:
                return []
            for kind, key, label in todo:
                out.append({**_pay(c, kind, key, "app", label, {"collection": collection, "id": item_id}, now, local_day(now)), "key": key})
        return out
    except Exception:  # noqa: BLE001 - coins must never break a save
        return []


# ── evidence, claims and Tony's tool ─────────────────────────────────────────────────────────

def _item(c, collection: str, item_id: str) -> Optional[dict]:
    r = c.execute("SELECT data, deleted FROM items WHERE id=? AND collection=?", (item_id, collection)).fetchone()
    if not r or r["deleted"]:
        return None
    try:
        d = json.loads(r["data"])
    except ValueError:
        return None
    return d if isinstance(d, dict) else None


def _evidence_key(c, kind: str, evidence: str) -> tuple[Optional[str], str]:
    """(dedupe key, why not) for `evidence` of `kind`: the record must exist and be in the right state."""
    ev = (evidence or "").strip()
    if not ev or len(ev) > 200:
        return None, "no evidence"
    if kind == "receipt":
        d = _item(c, "receipts", ev)
        if not d:
            return None, "no such receipt"
        if str(d.get("category") or "").strip() == JUST_FOR_ME:
            return None, "a just-for-me spend earns nothing"
        return f"receipt:{ev}", ""
    if kind == "estimate":
        d = _item(c, "projects", ev)
        if not d:
            return None, "no such project"
        if d.get("status") not in ESTIMATE_SENT:
            return None, "that estimate isn't marked sent"
        return f"estimate:{ev}", ""
    if kind == "invoice":
        d = _item(c, "invoices", ev)
        if not d:
            return None, "no such invoice"
        if d.get("status") not in INVOICE_SENT:
            return None, "that invoice isn't marked sent"
        return f"invoice:{ev}", ""
    if kind == "task":
        idea, _, task = ev.replace("/", ":").partition(":")
        d = _item(c, "ideas", idea)
        if not d or not task:
            return None, "no such task (evidence is <ideaId>:<taskId>)"
        t = next((t for t in d.get("tasks") or [] if isinstance(t, dict) and str(t.get("id")) == task), None)
        if not t or t.get("done") is not True:
            return None, "that task isn't ticked done"
        return f"task:{idea}:{task}", ""
    # The gym's evidence only comes from the phone's check-in (`gym_visit`), never from a claim.
    return None, "no record the app can check"


def _claim_row(r) -> dict:
    return {"id": r["id"], "kind": r["kind"], "label": r["label"], "note": r["note"], "source": r["source"], "status": r["status"], "created": r["created"]}


def award(action: str, evidence: str = "", note: str = "", source: str = "tony", now: Optional[float] = None) -> dict:
    """Tony's tool / Nic's line / the wrap-up: one action from the fixed table.
    paid (evidence checked) · duplicate (already paid) · needs_confirm (a claim card is up) ·
    capped · off. Never takes an amount."""
    kind = (action or "").strip().lower()
    if kind not in KINDS:
        raise ValueError(f"action must be one of: {', '.join(KINDS)}")
    if source not in SOURCES:
        source = "app"
    note = " ".join(str(note or "").split())[:200]
    now = time.time() if now is None else now
    today = local_day(now)
    with cc._db_lock, cc.db() as c:
        init_tables(c)
        s = _read_state(c)
        if not s["enabled"] or s["paused"]:
            return {"status": "off", "gained": 0, "kind": kind}
        why = ""
        if evidence and kind in VERIFIABLE:
            key, why = _evidence_key(c, kind, evidence)
            if key:
                return {**_pay(c, kind, key, source, None, {"evidence": evidence}, now, today), "kind": kind}
        # Already paid today from a record or the gym check-in: nothing to ask.
        if kind in VERIFIABLE and c.execute("SELECT 1 FROM coin_awards WHERE day=? AND kind=?", (today, kind)).fetchone():
            if kind == "gym" or not evidence:
                return {"status": "duplicate", "gained": 0, "kind": kind, "why": "already counted today"}
        key = f"gym:{today}" if kind == "gym" else f"claim:{kind}:{today}"
        if c.execute("SELECT 1 FROM coin_awards WHERE key=?", (key,)).fetchone():
            return {"status": "duplicate", "gained": 0, "kind": kind, "why": "already paid today"}
        open_ = c.execute("SELECT * FROM coin_claims WHERE key=? AND status='pending' AND created>?", (key, now - CLAIM_TTL)).fetchone()
        if open_:
            return {"status": "needs_confirm", "gained": 0, "kind": kind, "claim": _claim_row(open_), "why": why}
        cid = uuid.uuid4().hex
        c.execute(
            "INSERT INTO coin_claims(id,kind,key,label,note,source,status,created) VALUES(?,?,?,?,?,?, 'pending', ?)",
            (cid, kind, key, KIND_LABEL[kind], note, source, now),
        )
        row = c.execute("SELECT * FROM coin_claims WHERE id=?", (cid,)).fetchone()
        return {"status": "needs_confirm", "gained": 0, "kind": kind, "claim": _claim_row(row), "why": why, "coins": s["rules"][kind]}


def pending_claims(now: Optional[float] = None) -> list[dict]:
    now = time.time() if now is None else now
    with cc.db() as c:
        init_tables(c)
        rows = c.execute("SELECT * FROM coin_claims WHERE status='pending' AND created>? ORDER BY created", (now - CLAIM_TTL,)).fetchall()
    return [_claim_row(r) for r in rows]


def answer_claim(claim_id: str, yes: bool, now: Optional[float] = None) -> dict:
    """Nic's answer on the card: yes pays (once), no closes it. Either is final."""
    now = time.time() if now is None else now
    with cc._db_lock, cc.db() as c:
        init_tables(c)
        r = c.execute("SELECT * FROM coin_claims WHERE id=?", (claim_id,)).fetchone()
        if not r:
            raise KeyError(claim_id)
        if r["status"] != "pending" or r["created"] <= now - CLAIM_TTL:
            return {"status": "closed", "gained": 0, "claim": _claim_row(r)}
        if not yes:
            c.execute("UPDATE coin_claims SET status='declined', answered=? WHERE id=?", (now, claim_id))
            return {"status": "declined", "gained": 0, "claim": {**_claim_row(r), "status": "declined"}}
        res = _pay(c, r["kind"], r["key"], r["source"], r["label"], {"claim": claim_id, "note": r["note"]}, now, local_day(now))
        c.execute("UPDATE coin_claims SET status=?, answered=? WHERE id=?", ("paid" if res["status"] == "paid" else "closed", now, claim_id))
        return {**res, "claim": _claim_row(r)}


def gym_visit(source: str, minutes: float = 0, started_at: float = 0, now: Optional[float] = None) -> dict:
    """The phone's evidence of a gym visit: a geofence stay of the set minutes, or the check-in
    notification. Once per local day, shared by both (`gym:<day>`). Only the day, the start time and
    the minutes are kept: never a position."""
    if source not in ("geofence", "notification"):
        raise ValueError("source must be geofence or notification")
    now = time.time() if now is None else now
    s = state()
    if source == "geofence" and minutes < s["gym"]["minutes"]:
        return {"status": "too_short", "gained": 0, "kind": "gym", "need": s["gym"]["minutes"]}
    # `started_at` is ms epoch from the phone. A check-in seen late (the app opened the next
    # morning) counts for the day it happened, if that was within 48 h.
    started_s = float(started_at or 0) / 1000
    late_ok = source == "notification" and 0 < started_s <= now + 60 and now - started_s <= 48 * 3600
    today = local_day(started_s if late_ok else now)
    meta = {"source": source, "minutes": round(float(minutes or 0), 1), "startedAt": float(started_at or 0)}
    label = "Gym visit (check-in)" if source == "notification" else f"Gym visit ({int(minutes)} min)"
    with cc._db_lock, cc.db() as c:
        init_tables(c)
        res = _pay(c, "gym", f"gym:{today}", "app", label, meta, now, today)
        # A gym claim card waiting for today is answered by the real visit.
        if res["status"] in ("paid", "duplicate"):
            c.execute("UPDATE coin_claims SET status='closed', answered=? WHERE key=? AND status='pending'", (now, f"gym:{today}"))
        return {**res, "kind": "gym"}


def today_summary(now: Optional[float] = None) -> dict:
    """What was paid today (for the wrap-up and Tony's TURN CONTEXT): kinds, labels, coins."""
    now = time.time() if now is None else now
    today = local_day(now)
    with cc.db() as c:
        init_tables(c)
        rows = c.execute("SELECT kind, label, coins, source, at FROM coin_awards WHERE day=? ORDER BY at", (today,)).fetchall()
        s = _read_state(c)
    return {"day": today, "paid": [dict(r) for r in rows], "balance": s["balance"], "enabled": s["enabled"] and not s["paused"]}


def _income_total(c) -> float:
    total = 0.0
    for r in c.execute("SELECT data FROM items WHERE collection='income' AND deleted=0"):
        try:
            total += max(0.0, float(json.loads(r["data"]).get("amount") or 0))
        except (ValueError, TypeError, AttributeError):
            continue
    return total


def spend(amount: float, what: str, now: Optional[float] = None) -> dict:
    """Spend `amount` dollars of the just-for-me fund (coins.ts `spend`, server side). The app logs
    the matching Personal expense itself (a finance write, behind its own step-up)."""
    now = time.time() if now is None else now
    a = round(float(amount), 2)
    if not a > 0:
        raise ValueError("Enter an amount.")
    label = " ".join(str(what or "").split())[:80] or "Treat"
    with cc._db_lock, cc.db() as c:
        init_tables(c)
        s = _read_state(c)
        fund = max(0.0, round(_income_total(c) * s["fundPct"] / 100 - s["spent"], 2))
        if a > fund:
            raise ValueError(f"The fund has ${fund:.2f} in it.")
        coins = math.ceil(a / s["perCoin"] - 1e-9)
        if coins > s["balance"]:
            raise ValueError(f"That needs {coins} coins; you have {s['balance']}.")
        s = {**s, "balance": s["balance"] - coins, "spent": round(s["spent"] + a, 2), "log": (s["log"] + [{"at": int(now * 1000), "kind": "spend", "coins": -coins, "label": label}])[-LOG_MAX:]}
        _write_state(c, s)
    return {"ok": True, "coins": coins, "state": s}


def discover() -> dict:
    with cc._db_lock, cc.db() as c:
        init_tables(c)
        s = _read_state(c)
        if s["enabled"] and not s["discovered"]:
            s = {**s, "discovered": True}
            _write_state(c, s)
    return s


def actions_table() -> list[dict]:
    s = state()
    return [{"id": k, "label": KIND_LABEL[k], "coins": s["rules"][k], "cap": s["caps"][k], "verifiable": k in VERIFIABLE} for k in KINDS]
