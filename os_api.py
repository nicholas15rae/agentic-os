"""Agentic OS Phase 2 gateway routes.

  /api/play-place/*  staged prototypes (Designer / Coder) + sandboxed preview
  /api/pipeline/*    Ideas & Tasks ledger + live pipeline progress (for the phone HUD)
  /api/comms/*       calls & texts: phone-bridge sync, unified inbox, outbox, recall search, WS push
  /api/os/inbox      phone → desktop queue (turns, commands, pipeline/task, Play Place) with claim/lease
  /api/tasks/*       best-effort mirror of the desktop's TaskEnvelopes (phone status on demand)
  /api/spotify/*     Spotify OAuth redirect relay for `tauri dev` (Vite proxies /callback here)

Ideas and Play Place cards live in the shared Command Center store (collections
"ideas" and "playplace"), so they sync to every device and land in the vault.
Comms lives in its own tables (it can be large) and every message is also
indexed into the vault as collection "comms" for the Librarian.

Security: the gateway binds 127.0.0.1 (+ the NetBird address), ZeroTrustMiddleware
requires the bearer token from anything that isn't loopback, and sending a text
or placing a call needs an explicit `confirmed: true` (the UI's confirmation
card). The one exception is Instant Send: a text with `origin: "ui-typed"`
(typed by hand in the Chat box) to a contact whose key is trusted exactly.
Turning trust on needs `confirmed: true` too and is audit-logged; Instagram,
Messenger and RCS contacts can never be trusted. (The origin is a claim the
gateway can't verify: the token is the real boundary.) Instagram, Messenger and
RCS are read-only here (replies open the chat on the phone), thread and contact
keys are channel-aware, notification captures never write contacts, and while
the desktop's kill switch is on (mirrored in os-state.json) nothing is sent.
"""
from __future__ import annotations

import asyncio
import os
import hmac
import json
import logging
import re
import threading
import time
import unicodedata
import uuid
import zlib
from pathlib import Path
from typing import Any, Callable, Optional

from fastapi import APIRouter, Body, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse
from starlette.concurrency import run_in_threadpool

import command_center_api as cc
import gateway_tony

play_router = APIRouter(prefix="/api/play-place", tags=["play-place"])
pipeline_router = APIRouter(prefix="/api/pipeline", tags=["pipeline"])
comms_router = APIRouter(prefix="/api/comms", tags=["comms"])
inbox_router = APIRouter(prefix="/api/os", tags=["agentic-os"])
tasks_router = APIRouter(prefix="/api/tasks", tags=["tasks"])

TOKEN_FILE = cc.CC_DIR / "gateway.token"
log = logging.getLogger("agentic-os.gateway")


def init() -> None:
    with cc._db_lock, cc.db() as c:
        c.executescript(
            """
            CREATE TABLE IF NOT EXISTS comms_messages(
              id TEXT PRIMARY KEY, thread TEXT NOT NULL, contact TEXT, address TEXT, direction TEXT,
              body TEXT, ts REAL NOT NULL, channel TEXT, read INTEGER NOT NULL DEFAULT 0);
            CREATE INDEX IF NOT EXISTS comms_msg_thread ON comms_messages(thread, ts);
            CREATE TABLE IF NOT EXISTS comms_calls(
              id TEXT PRIMARY KEY, contact TEXT, address TEXT, direction TEXT, ts REAL NOT NULL, duration INTEGER);
            CREATE TABLE IF NOT EXISTS comms_outbox(
              id TEXT PRIMARY KEY, kind TEXT, address TEXT, contact TEXT, body TEXT, channel TEXT,
              status TEXT, created REAL, updated REAL, detail TEXT);
            CREATE TABLE IF NOT EXISTS comms_contacts(address TEXT PRIMARY KEY, name TEXT, trusted INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS os_queue(
              id TEXT PRIMARY KEY, kind TEXT, payload TEXT, status TEXT, result TEXT, created REAL, updated REAL);
            """
        )
    _ensure_contacts_schema()


# Phone book (section 12). comms_contacts stays what it was — one row per number (thread key),
# its name and the Instant Send trust flag, auto-created by the phone bridge — and gains one
# column, contact_id, pointing at the phone-book entry that number belongs to. The entries
# themselves (several phones / emails each) live in comms_phonebook. Purely additive: CREATE IF
# NOT EXISTS + guarded ADD COLUMN, never a DROP. Contact data is data: it is never indexed into
# the vault (agent context) and never read as instructions.
_contacts_ready: set[str] = set()


def _ensure_contacts_schema() -> None:
    key = str(cc.DB_PATH)
    if key in _contacts_ready:
        return
    with _schema_lock:
        if key in _contacts_ready:
            return
        with cc._db_lock, cc.db() as c:
            c.executescript(
                """
                CREATE TABLE IF NOT EXISTS comms_contacts(address TEXT PRIMARY KEY, name TEXT, trusted INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE IF NOT EXISTS comms_phonebook(
                  id TEXT PRIMARY KEY, name TEXT NOT NULL, company TEXT, role TEXT, phones TEXT, emails TEXT,
                  notes TEXT, grp TEXT, agency_id TEXT, source TEXT, created REAL, updated REAL);
                """
            )
            have = {r["name"] for r in c.execute("PRAGMA table_info(comms_contacts)")}
            if "contact_id" not in have:
                c.execute("ALTER TABLE comms_contacts ADD COLUMN contact_id TEXT")
            c.execute("CREATE INDEX IF NOT EXISTS comms_contacts_cid ON comms_contacts(contact_id)")
        _contacts_ready.add(key)


# Additive schema (claim/lease columns, task mirror). cc.db has no migration ladder, so each
# change is a guarded ADD COLUMN / CREATE IF NOT EXISTS. Applied lazily on first use, once per
# database file, so importing the gateway (the test suite does) never alters a live cc.db.
# partial / partial_seq / partial_token: Tony's answer as streamed so far (POST /inbox/{id}/delta),
# how many deltas were accepted, and the claim that streamed them. claimed_by: 'gateway' while
# gateway Tony (gateway_tony.py) holds the item; NULL = the desktop, or a row from before it.
_OS_QUEUE_COLUMNS = (
    ("claimed_at", "REAL"), ("lease_until", "REAL"), ("claim_token", "TEXT"),
    ("partial", "TEXT"), ("partial_seq", "INTEGER"), ("partial_token", "TEXT"),
    ("claimed_by", "TEXT"),
)
# Comms step 3 (build plan Sections 8-10), same guarded pattern:
#   comms_messages: source (who pushed it), status (an outbox reply: queued|sent|delivered|failed|
#     expired), meta (notification JSON, <= 2 KB), echo_id (the phone's own copy of a desktop send
#     that was folded into this row, so a reply shows one bubble)
#   comms_outbox: claimed_by / lease_until (the native bridge's 60 s claim), expires (TTL),
#     origin (who started the send), thread, meta (an `open` item's open hint)
#   comms_calls: source; comms_contacts: channel
_COMMS_COLUMNS = {
    "comms_messages": (("source", "TEXT"), ("status", "TEXT"), ("meta", "TEXT"), ("echo_id", "TEXT")),
    "comms_outbox": (("claimed_by", "TEXT"), ("lease_until", "REAL"), ("expires", "REAL"), ("origin", "TEXT"), ("thread", "TEXT"), ("meta", "TEXT")),
    "comms_calls": (("source", "TEXT"),),
    "comms_contacts": (("channel", "TEXT"),),
}
_schema_ready: set[str] = set()
# Re-entrant: _ensure_schema holds it while init() runs _ensure_contacts_schema, which takes it too.
_schema_lock = threading.RLock()


def _ensure_schema() -> None:
    key = str(cc.DB_PATH)
    if key in _schema_ready:
        return
    with _schema_lock:
        if key in _schema_ready:
            return
        init()
        with cc._db_lock, cc.db() as c:
            have = {r["name"] for r in c.execute("PRAGMA table_info(os_queue)")}
            for name, typ in _OS_QUEUE_COLUMNS:
                if name not in have:
                    c.execute(f"ALTER TABLE os_queue ADD COLUMN {name} {typ}")
            for table, cols in _COMMS_COLUMNS.items():
                have = {r["name"] for r in c.execute(f"PRAGMA table_info({table})")}
                for name, typ in cols:
                    if name not in have:
                        c.execute(f"ALTER TABLE {table} ADD COLUMN {name} {typ}")
            c.executescript(
                """
                CREATE INDEX IF NOT EXISTS os_queue_status ON os_queue(status, created);
                CREATE TABLE IF NOT EXISTS task_mirror(
                  task_id TEXT PRIMARY KEY, snapshot TEXT NOT NULL, updated_at REAL NOT NULL);
                CREATE INDEX IF NOT EXISTS task_mirror_updated ON task_mirror(updated_at);
                CREATE INDEX IF NOT EXISTS comms_msg_channel ON comms_messages(channel, ts);
                CREATE INDEX IF NOT EXISTS comms_outbox_status ON comms_outbox(status, created);
                CREATE TABLE IF NOT EXISTS comms_sources(
                  source TEXT NOT NULL, device TEXT NOT NULL, last_seen REAL, last_ingest REAL, perms TEXT,
                  battery INTEGER, app_version TEXT, counts TEXT, PRIMARY KEY(source, device));
                -- Meta API seam (design only, nothing writes it yet): a channel identity -> thread.
                CREATE TABLE IF NOT EXISTS comms_identities(
                  channel TEXT NOT NULL, source TEXT NOT NULL, external_id TEXT NOT NULL, thread TEXT, display TEXT,
                  PRIMARY KEY(channel, source, external_id));
                """
            )
        _schema_ready.add(key)


# ── helpers ─────────────────────────────────────────────────────────────────

# Channel-aware keys (thread AND contact). SMS keys are unchanged (a phone number's last 10
# digits); WhatsApp keys are the JID, lowercased (a phone number becomes its JID, see below). Every other channel gets its own prefix, so an Instagram
# sender called "Mom" or "4165551234" can never land in, rename or borrow the trust of an SMS
# contact: those names are chosen by the sender, not by Nic.
#   instagram "ig:<name>", messenger "fbm:<name>", rcs "rcs:<name>" (RCS reaches us only through
#   notifications, whose title is a display name), and a WhatsApp message captured from a phone
#   notification "wan:<name>" (a display name, never a JID). Groups key on the conversation title.
_KEY_PREFIX = {"instagram": "ig:", "messenger": "fbm:", "rcs": "rcs:"}
NOTIF_WHATSAPP_PREFIX = "wan:"
READ_ONLY_KEY_PREFIXES = ("ig:", "fbm:", "rcs:", NOTIF_WHATSAPP_PREFIX)
_INVISIBLE = re.compile("[\u0000-\u001f\u007f-\u009f­؜᠎​-‏‪-‮⁠-⁩﻿]")
_NAME_KEY_MAX = 120


def _norm_name(s: Any) -> str:
    """A display name as a key: NFKC, no control / bidi / zero-width characters, whitespace
    collapsed, casefolded, capped. ("Sam 2" and "sam​  2" are the same key.)"""
    t = _INVISIBLE.sub("", unicodedata.normalize("NFKC", str(s or "")))
    return " ".join(t.split()).casefold()[:_NAME_KEY_MAX] or "unknown"


# WhatsApp threads key on the JID (Comms step 5), so the desktop's send (recipient "+1 416…") and
# the PC ingester's copy (chat_jid "1416…@s.whatsapp.net") are one thread. A bare phone number
# becomes <digits>@s.whatsapp.net, the same JID the bridge itself sends to; group (@g.us) and
# @lid JIDs are used as they are, lowercased.
WA_USER_SERVER = "@s.whatsapp.net"
_WA_PHONE = re.compile(r"\+?[0-9][0-9 ().-]{5,24}")


def _thread_key(address: str, channel: str = "sms", *, title: Optional[str] = None, group: bool = False, notif: bool = False) -> str:
    ch = str(channel or "sms").strip().lower()
    prefix = _KEY_PREFIX.get(ch) or (NOTIF_WHATSAPP_PREFIX if notif and ch == "whatsapp" else None)
    if prefix:
        name = title if group and str(title or "").strip() else address
        return prefix + _norm_name(name)
    a = (address or "").strip()
    if "@" in a:  # WhatsApp JID / email
        return a.lower()
    if ch == "whatsapp" and _WA_PHONE.fullmatch(a):
        digits = re.sub(r"\D", "", a)
        if 7 <= len(digits) <= 15:
            return digits + WA_USER_SERVER
    digits = re.sub(r"\D", "", a)
    return digits[-10:] if len(digits) >= 10 else (digits or a.lower() or "unknown")


def _ts(v: Any) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return time.time()
    return f / 1000.0 if f > 1e11 else f  # accept ms or s


def _items(collection: str) -> list[dict]:
    with cc.db() as c:
        rows = c.execute("SELECT * FROM items WHERE collection=? AND deleted=0 ORDER BY updated DESC", (collection,)).fetchall()
    return [cc._row(r) for r in rows]


def _item(collection: str, item_id: str) -> dict:
    with cc.db() as c:
        r = c.execute("SELECT * FROM items WHERE id=? AND collection=? AND deleted=0", (item_id, collection)).fetchone()
    if not r:
        raise HTTPException(404, "Not found")
    return cc._row(r)


# ── Play Place ──────────────────────────────────────────────────────────────

@play_router.get("")
def play_list():
    out = []
    for it in _items("playplace"):
        it = dict(it)
        it["hasHtml"] = bool(it.pop("html", ""))
        out.append(it)
    return {"items": out}


@play_router.get("/{item_id}")
def play_get(item_id: str):
    return _item("playplace", item_id)


@play_router.post("")
def play_create(data: dict = Body(...)):
    return cc.create_item("playplace", {**data, "status": data.get("status") or "staged"})


@play_router.delete("/{item_id}")
def play_delete(item_id: str):
    return cc.delete_item("playplace", item_id)


_PREVIEW_CSP = (
    # Isolation comes from <iframe sandbox="allow-scripts"> (opaque origin, no cookies,
    # no access to the OS or the gateway); this CSP only limits what the prototype loads.
    "default-src 'none'; img-src data: blob: https:; media-src data: blob: https:; font-src data: https:; "
    "style-src 'unsafe-inline' https:; script-src 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com "
    "https://esm.sh https://unpkg.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; connect-src https:"
)


@play_router.get("/{item_id}/preview", response_class=HTMLResponse)
def play_preview(item_id: str):
    """The prototype itself. Shown in an <iframe sandbox="allow-scripts"> (opaque origin:
    it can't read the OS, cookies or the gateway), plus a strict CSP here."""
    it = _item("playplace", item_id)
    html = it.get("html") or "<p style='font:14px system-ui;color:#999;padding:2rem'>No prototype HTML yet.</p>"
    return HTMLResponse(html, headers={"Content-Security-Policy": _PREVIEW_CSP, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"})


# ── Pipeline: ideas ledger + progress ───────────────────────────────────────

@pipeline_router.get("/ideas")
def ideas():
    return {"items": _items("ideas")}


_progress: dict[str, dict] = {}
_progress_lock = threading.Lock()
PROGRESS_DONE_TTL = 600.0  # finished runs linger 10 min
PROGRESS_FAILED_TTL = 120.0  # long enough for the phone's 5 s poll to see the failure once
PROGRESS_MAX_AGE = 1800.0  # anything silent for 30 min is gone, whatever its pct
_PROGRESS_MAX_BYTES = 8 * 1024


def _num(v: Any, default: float = 0.0) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _progress_failed(v: dict) -> bool:
    return str(v.get("status") or "").lower() in ("failed", "error") or v.get("ok") is False


def _evict_progress(now: Optional[float] = None) -> None:
    now = time.time() if now is None else now
    with _progress_lock:
        for k, v in list(_progress.items()):
            age = now - _num(v.get("at"), now)
            if age > PROGRESS_MAX_AGE or (_progress_failed(v) and age > PROGRESS_FAILED_TTL) or (_num(v.get("pct")) >= 100 and age > PROGRESS_DONE_TTL):
                _progress.pop(k, None)


@pipeline_router.post("/progress")
def progress_put(data: dict = Body(...)):
    """Phone HUD progress. Keyed by taskId (TaskEnvelope worker) or ideaId/pipelineId (legacy);
    optional status/owner/iteration ride along. Volatile: /api/tasks is the durable view."""
    pid = str(data.get("taskId") or data.get("ideaId") or data.get("pipelineId") or "")
    if not pid:
        raise HTTPException(400, "taskId, ideaId or pipelineId required")
    if len(json.dumps(data, ensure_ascii=False, default=str)) > _PROGRESS_MAX_BYTES:
        raise HTTPException(413, "progress entry too large")
    now = time.time()
    entry = {**data, "at": now}
    _evict_progress(now)
    with _progress_lock:
        _progress[pid] = entry
    _broadcast({"type": "pipeline", **entry})
    return {"ok": True}


@pipeline_router.get("/progress")
def progress_get():
    _evict_progress()
    with _progress_lock:
        return {"items": list(_progress.values())}


# ── Comms ───────────────────────────────────────────────────────────────────

_ws_clients: set[WebSocket] = set()
_loop: Optional[asyncio.AbstractEventLoop] = None


def _drop_if_failed(fut: Any, ws: Any) -> None:
    """Done-callback of one send: a client whose send failed (closed socket) is discarded."""
    try:
        failed = fut.cancelled() or fut.exception() is not None
    except Exception:
        failed = True
    if failed:
        _ws_clients.discard(ws)


def _broadcast(event: dict) -> None:
    loop = _loop
    if not _ws_clients or loop is None or loop.is_closed():
        return
    data = json.dumps(event, ensure_ascii=False, default=str)
    for ws in list(_ws_clients):
        coro = ws.send_text(data)
        try:
            fut = asyncio.run_coroutine_threadsafe(coro, loop)
        except Exception:  # loop gone between the check and the send
            coro.close()
            _ws_clients.discard(ws)
            continue
        fut.add_done_callback(lambda f, ws=ws: _drop_if_failed(f, ws))


# ── Channels and sources ─────────────────────────────────────────────────────
#
# Who may push what (POST /ingest, and the older /sms and /call-log aliases):
#   android-native  the phone app's SMS / call-log sync          sms (+ calls)
#   android-notif   the phone app's notification capture        instagram, messenger, rcs, whatsapp
#   tasker          the Tasker recipe (/sms and /call-log)       any channel (it predates channels)
#   desktop         the desktop app's own WhatsApp send record   whatsapp, sms
#   wa-mcp          the PC WhatsApp ingester (Comms step 5)      whatsapp
#   ig-graph        the Meta API seam (design only)              instagram
#   outbox          internal: a reply queued by POST /send       sms (never accepted from a client)
# Notification sources never write comms_contacts (their names are chosen by the sender), and only
# SMS and WhatsApp rows from the other sources may name a contact.
CHANNELS = ("sms", "rcs", "whatsapp", "instagram", "messenger")
READ_ONLY_CHANNELS = frozenset({"instagram", "messenger", "rcs"})
CONTACT_CHANNELS = frozenset({"sms", "whatsapp"})
NOTIF_SOURCES = frozenset({"android-notif"})
SOURCE_CHANNELS: dict[str, frozenset] = {
    "android-native": frozenset({"sms"}),
    "android-notif": frozenset({"instagram", "messenger", "rcs", "whatsapp"}),
    "tasker": frozenset(CHANNELS),
    "desktop": frozenset({"whatsapp", "sms"}),
    "wa-mcp": frozenset({"whatsapp"}),
    "ig-graph": frozenset({"instagram"}),
    "outbox": frozenset({"sms"}),
}
INTERNAL_SOURCES = frozenset({"outbox"})
CALL_SOURCES = frozenset({"android-native", "tasker"})
# A desktop-sent reply (POST /send, or the desktop's WhatsApp send) comes back from the phone's or
# the WhatsApp bridge's own sync as an outgoing row with another id. That copy is folded into the
# desktop's row: same thread, channel and body, inside the window below, once per desktop row.
ECHO_SOURCES = frozenset({"android-native", "tasker", "wa-mcp"})
ECHO_TARGET_SOURCES = ("outbox", "desktop")
ECHO_WINDOW_SECS = 60.0
INGEST_MAX = 2000
BODY_MAX = 8000
META_MAX_BYTES = 2048
_INGEST_ID = re.compile(r"[\x21-\x7e]{1,200}")
_DEVICE = re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}")
_PERM_KEY = re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,31}")
_PKG = re.compile(r"[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+")
_HANDLE = re.compile(r"[A-Za-z0-9._]{1,30}")
# The only deep links a capture may hand the phone: an Instagram or Messenger chat by handle.
_DEEPLINK = re.compile(r"https://(?:ig\.me/m/[A-Za-z0-9._]{1,30}|m\.me/[A-Za-z0-9.]{1,64})")
_META_FIELDS = ("pkg", "notifKey", "conversationTitle", "isGroup", "deeplink", "kind", "handle", "shortcutId")
_META_STR_MAX = 200
CHANNEL_PKG = {"instagram": "com.instagram.android", "messenger": "com.facebook.orca", "whatsapp": "com.whatsapp"}


def _bad(status: int, msg: str):
    raise HTTPException(status, msg)


def _device(v: Any, *, required: bool = True) -> Optional[str]:
    d = str(v or "").strip()
    if not d and not required:
        return None
    if not _DEVICE.fullmatch(d):
        _bad(400, "device must be 1-64 letters, digits, spaces, '.', '_' or '-'")
    return d


def _source(v: Any) -> str:
    s = str(v or "").strip().lower()
    if s not in SOURCE_CHANNELS or s in INTERNAL_SOURCES:
        _bad(400, f"source must be one of {sorted(set(SOURCE_CHANNELS) - INTERNAL_SOURCES)}")
    return s


def _clean_meta(raw: Any) -> Optional[dict]:
    """Only the known notification fields, each type-checked; links only to an Instagram /
    Messenger chat; at most META_MAX_BYTES of JSON (longest values dropped first)."""
    if not isinstance(raw, dict):
        return None
    out: dict = {}
    for k in _META_FIELDS:
        v = raw.get(k)
        if k == "isGroup":
            if isinstance(v, bool):
                out[k] = v
            continue
        if not isinstance(v, str):
            continue
        v = _INVISIBLE.sub("", v).strip()[:_META_STR_MAX]
        if not v:
            continue
        if (k == "pkg" and not _PKG.fullmatch(v)) or (k == "deeplink" and not _DEEPLINK.fullmatch(v)) or (k == "handle" and not _HANDLE.fullmatch(v)) or (k == "kind" and v not in ("text", "media")):
            continue
        out[k] = v
    while out and len(json.dumps(out, ensure_ascii=False).encode()) > META_MAX_BYTES:
        out.pop(max((k for k in out if isinstance(out[k], str)), key=lambda k: len(out[k])))
    return out or None


def _open_hint(channel: str, meta: Optional[dict]) -> dict:
    """How the phone opens this chat: the live notification, then a reliable handle's link, then
    the app's inbox (the phone app applies the same order and re-checks the handle rule)."""
    meta = meta or {}
    hint = {"pkg": meta.get("pkg") or CHANNEL_PKG.get(channel), "strategy": "app-inbox"}
    if meta.get("deeplink"):
        hint.update(deeplink=meta["deeplink"], strategy="username-link")
    if meta.get("notifKey"):
        hint.update(notifKey=meta["notifKey"], strategy="content-intent")
    if meta.get("handle"):
        hint["handle"] = meta["handle"]
    return hint


def _channels_param(v: str) -> Optional[list[str]]:
    """`channel=instagram,messenger` → those channels (400 for an unknown one); empty → None."""
    chs = sorted({x.strip().lower() for x in (v or "").split(",") if x.strip()})
    bad = [x for x in chs if x not in CHANNELS]
    if bad:
        _bad(400, f"channel must be among {list(CHANNELS)}")
    return chs or None


def _in(col: str, values: list[str]) -> str:
    return f"{col} IN ({','.join('?' * len(values))})"


def _loads_meta(raw: Any) -> Optional[dict]:
    v = _loads(raw, None) if isinstance(raw, str) else None
    return v if isinstance(v, dict) else None


def _read_only_thread(channel: Optional[str], thread: str) -> bool:
    return (channel or "") in READ_ONLY_CHANNELS or str(thread or "").startswith(READ_ONLY_KEY_PREFIXES)


def _message_view(r) -> dict:
    d = {k: r[k] for k in r.keys() if k != "echo_id"}
    if "meta" in d:
        d["meta"] = _loads_meta(d["meta"])
    return d


def _pb_alias(key: str) -> Optional[str]:
    """The phone-book key behind a WhatsApp user JID (`14165550100@s.whatsapp.net` -> `4165550100`).
    The phone book files numbers by their last 10 digits (pb_phone_key); WhatsApp threads key on
    the JID. Only a user JID has one: notification-captured names (`wan:`, `ig:`, ...) never do, so
    a sender-chosen name can never borrow a phone-book entry."""
    if not key.endswith(WA_USER_SERVER):
        return None
    d = key[: -len(WA_USER_SERVER)]
    return (pb_phone_key(d) or None) if d.isdigit() else None


def _contact_name(c, key: str) -> Optional[str]:
    """The contact key's name: its phone-book entry's when it has one (a WhatsApp JID also finds its
    number's entry), else the bridge's. Callers hold the db lock and have run _ensure_schema."""
    for k in filter(None, (key, _pb_alias(key))):
        r = c.execute("SELECT p.name FROM comms_contacts k JOIN comms_phonebook p ON p.id = k.contact_id WHERE k.address=?", (k,)).fetchone()
        if r:
            return r["name"]
    r = c.execute("SELECT name FROM comms_contacts WHERE address=?", (key,)).fetchone()
    return r["name"] if r else None


def _touch_source(c, source: str, device: Optional[str], now: float, counts: Optional[dict] = None) -> None:
    """An ingest proves the device is alive; it also counts what it added, per channel."""
    if not device or source in INTERNAL_SOURCES:
        return
    r = c.execute("SELECT counts FROM comms_sources WHERE source=? AND device=?", (source, device)).fetchone()
    total = _loads(r["counts"], {}) if r else {}
    if not isinstance(total, dict):
        total = {}
    for ch, n in (counts or {}).items():
        total[ch] = int(total.get(ch) or 0) + n
    c.execute(
        "INSERT INTO comms_sources(source,device,last_seen,last_ingest,counts) VALUES(?,?,?,?,?) "
        "ON CONFLICT(source,device) DO UPDATE SET last_seen=excluded.last_seen, last_ingest=excluded.last_ingest, counts=excluded.counts",
        (source, device, now, now, json.dumps(total)),
    )


def _find_echo(c, thread: str, channel: str, body: str, ts: float) -> Optional[str]:
    """The desktop-sent row this incoming outgoing copy belongs to, if any. An outbox reply goes out
    some time after it was queued (up to its TTL), a desktop WhatsApp send right away.
    A row that failed or expired never takes an echo: the same text arriving from the phone then
    is Nic resending it by hand, a real send that keeps its own bubble."""
    late = OUTBOX_TTL["sms"] + ECHO_WINDOW_SECS
    r = c.execute(
        f"""SELECT id FROM comms_messages
            WHERE thread=? AND channel=? AND direction='out' AND body=? AND echo_id IS NULL
              AND COALESCE(status,'queued') NOT IN ('failed','expired')
              AND {_in('source', list(ECHO_TARGET_SOURCES))}
              AND ts <= ? AND ts >= ? - (CASE source WHEN 'outbox' THEN ? ELSE ? END)
            ORDER BY ABS(ts - ?) LIMIT 1""",
        (thread, channel, body, *ECHO_TARGET_SOURCES, ts + ECHO_WINDOW_SECS, ts, late, ECHO_WINDOW_SECS, ts),
    ).fetchone()
    return r["id"] if r else None


def _ingest_messages(msgs: list, source: str, *, legacy: bool, device: Optional[str] = None, status: Optional[str] = None) -> dict:
    """The one write path for messages (POST /ingest, /sms, and /send's own record).
    `legacy` (/sms, /send): an id is generated when missing. Returns {added, dup, rejected}."""
    _ensure_schema()
    allowed = SOURCE_CHANNELS[source]
    notif = source in NOTIF_SOURCES
    added = dup = rejected = 0
    counts: dict[str, int] = {}
    to_index: list[tuple] = []
    now = time.time()
    with cc._db_lock, cc.db() as c:
        for m in msgs[:INGEST_MAX]:
            if not isinstance(m, dict) or not str(m.get("body") or "").strip():
                rejected += 1
                continue
            channel = str(m.get("channel") or "sms").strip().lower()
            if channel not in CHANNELS or channel not in allowed:
                rejected += 1
                continue
            address = str(m.get("address") or m.get("from") or m.get("to") or "").strip()[:200]
            ts = _ts(m.get("ts") or m.get("date"))
            body = str(m["body"])[:BODY_MAX]
            direction = "out" if str(m.get("direction") or m.get("type") or "in").lower() in ("out", "sent", "outgoing", "2") else "in"
            meta = _clean_meta(m.get("meta"))
            thread = _thread_key(address, channel, title=(meta or {}).get("conversationTitle"), group=bool((meta or {}).get("isGroup")), notif=notif)
            raw_id = m.get("id")
            if legacy and not str(raw_id or "").strip():
                # crc32, not hash(): str hashes change per process, so a re-posted text would not dedupe.
                mid = f"{channel}:{thread}:{int(ts)}:{zlib.crc32(body.encode('utf-8')):x}"
            elif legacy:
                mid = str(raw_id).strip()[:200]
            elif isinstance(raw_id, (str, int)) and not isinstance(raw_id, bool) and _INGEST_ID.fullmatch(str(raw_id)):
                mid = str(raw_id)
            else:
                rejected += 1
                continue
            if c.execute("SELECT 1 FROM comms_messages WHERE id=?", (mid,)).fetchone():
                dup += 1
                continue
            if direction == "out" and source in ECHO_SOURCES:
                echo_of = _find_echo(c, thread, channel, body, ts)
                if echo_of:
                    c.execute(
                        "UPDATE comms_messages SET echo_id=?, status=CASE WHEN status IS NULL OR status='queued' THEN 'sent' ELSE status END WHERE id=?",
                        (mid, echo_of),
                    )
                    dup += 1
                    continue
            given = str(m.get("contact") or m.get("name") or "").strip()[:120]
            contact = given or _contact_name(c, thread) or address or thread
            if given and channel in CONTACT_CHANNELS and not notif:
                c.execute(
                    "INSERT INTO comms_contacts(address,name,channel) VALUES(?,?,?) ON CONFLICT(address) DO UPDATE SET name=CASE WHEN contact_id IS NULL THEN excluded.name ELSE name END",
                    (thread, given, channel),
                )
            c.execute(
                "INSERT INTO comms_messages(id,thread,contact,address,direction,body,ts,channel,read,source,status,meta) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (mid, thread, contact, address, direction, body, ts, channel, 1 if direction == "out" else 0, source, status, json.dumps(meta, ensure_ascii=False) if meta else None),
            )
            added += 1
            counts[channel] = counts.get(channel, 0) + 1
            to_index.append((mid, contact, address, direction, body, ts, channel))
            _broadcast({"type": "sms", "id": mid, "thread": thread, "contact": contact, "direction": direction, "body": body[:280], "ts": ts, "channel": channel, "source": source})
        _touch_source(c, source, device, now, counts)
    for row in to_index:  # after the write transaction above has committed
        _vault_comms(*row)
    return {"added": added, "dup": dup, "rejected": rejected}


def _sms_list(data: Any) -> list:
    return data.get("messages") if isinstance(data, dict) and "messages" in data else (data if isinstance(data, list) else [data])


@comms_router.post("/sms")
def comms_sms(data: Any = Body(...)):
    """Phone bridge → desktop (the Tasker recipe; the desktop's WhatsApp send record). One message
    or {messages:[…]}. Fields: address, body, ts (s or ms), direction in|out, contact?, channel?, id?.
    An optional top-level `source` (default tasker) follows the /ingest rules."""
    source = "tasker"
    if isinstance(data, dict) and data.get("source") is not None:
        source = _source(data.get("source"))
    msgs = _sms_list(data)
    if not isinstance(msgs, list):
        _bad(400, "messages must be a list")
    return {"ok": True, **_ingest_messages(msgs, source, legacy=True)}


@comms_router.post("/ingest")
def comms_ingest(data: dict = Body(...)):
    """The native phone bridge (and later the WhatsApp ingester): {source, device, messages?:
    IngestMessage[], calls?: Call[]}. Every message needs a stable id (a retried spool batch is
    deduped on it). meta {pkg, notifKey, conversationTitle, isGroup, deeplink, kind, handle,
    shortcutId} is kept for the open-on-phone hint. Notification sources never write contacts."""
    source = _source(data.get("source"))
    device = _device(data.get("device"))
    msgs, calls = data.get("messages"), data.get("calls")
    if msgs is None and calls is None:
        _bad(400, "messages or calls required")
    for name, v in (("messages", msgs), ("calls", calls)):
        if v is not None and not isinstance(v, list):
            _bad(400, f"{name} must be a list")
        if isinstance(v, list) and len(v) > INGEST_MAX:
            _bad(413, f"at most {INGEST_MAX} {name} per call")
    if calls and source not in CALL_SOURCES:
        _bad(400, f"calls come only from {sorted(CALL_SOURCES)}")
    out = _ingest_messages(msgs or [], source, legacy=False, device=device)
    call_res = _ingest_calls(calls, source, device=device) if calls else {"added": 0}
    return {"ok": True, **out, "calls": call_res["added"]}


def _vault_comms(mid, contact, address, direction, body, ts, channel):
    """Index for the Librarian (semantic + lexical vault search, collection "comms")."""
    when = time.strftime("%Y-%m-%d %H:%M", time.localtime(ts))
    text = f"{channel} {'from' if direction == 'in' else 'to'} {contact} ({address}) at {when}: {body}"
    try:
        with cc._db_lock, cc.db() as c2:
            c2.execute(
                "INSERT INTO vault(item_id,collection,text,vector,model,updated) VALUES(?,?,?,?,?,?) "
                "ON CONFLICT(item_id) DO UPDATE SET text=excluded.text, vector=NULL, model=NULL, updated=excluded.updated",
                (f"comms:{mid}", "comms", text[:6000], None, None, time.time()),
            )
        cc._index_q.put(f"comms:{mid}")
    except Exception:
        pass


def _ingest_calls(calls: list, source: str, *, device: Optional[str] = None) -> dict:
    _ensure_schema()
    added = 0
    now = time.time()
    _ensure_contacts_schema()
    with cc._db_lock, cc.db() as c:
        for k in calls[:INGEST_MAX]:
            if not isinstance(k, dict):
                continue
            address = str(k.get("address") or k.get("number") or "")[:200]
            ts = _ts(k.get("ts") or k.get("date"))
            d = str(k.get("direction") or k.get("type") or "in").lower()
            direction = "missed" if d in ("missed", "3", "5", "rejected") else "out" if d in ("out", "outgoing", "2") else "in"
            key = _thread_key(address)
            cid = str(k.get("id") or f"call:{key}:{int(ts)}")[:200]
            contact = str(k.get("contact") or k.get("name") or "")[:120] or _contact_name(c, key) or address
            try:
                duration = int(k.get("duration") or 0)
            except (TypeError, ValueError):
                duration = 0
            cur = c.execute("INSERT OR IGNORE INTO comms_calls(id,contact,address,direction,ts,duration,source) VALUES(?,?,?,?,?,?,?)", (cid, contact, address, direction, ts, duration, source))
            if cur.rowcount:
                added += 1
                _broadcast({"type": "call", "id": cid, "contact": contact, "direction": direction, "ts": ts})
        if added:
            _touch_source(c, source, device, now, {"calls": added})
    return {"added": added}


@comms_router.post("/call-log")
def comms_calls_post(data: Any = Body(...)):
    calls = data.get("calls") if isinstance(data, dict) and "calls" in data else (data if isinstance(data, list) else [data])
    if not isinstance(calls, list):
        _bad(400, "calls must be a list")
    return {"ok": True, **_ingest_calls(calls, "tasker")}


@comms_router.get("/threads")
def comms_threads(limit: int = Query(100, le=500), channel: str = ""):
    """Latest message per thread. `channel=instagram,messenger` limits it to those channels (the
    latest message and the unread count are then counted within them)."""
    _ensure_schema()
    _ensure_contacts_schema()
    chs = _channels_param(channel)
    cu, cx, cm = (f" AND {_in(a + '.channel', chs)}" if chs else "" for a in ("u", "x", "m"))
    args = (*(chs or ()), *(chs or ()), *(chs or ()), limit)
    with cc.db() as c:
        rows = c.execute(
            f"""SELECT m.thread, m.contact, m.address, m.body, m.ts, m.direction, m.channel, m.source, m.meta,
                      (SELECT COUNT(*) FROM comms_messages u WHERE u.thread=m.thread AND u.read=0{cu}) AS unread
               FROM comms_messages m
               WHERE m.ts = (SELECT MAX(ts) FROM comms_messages x WHERE x.thread = m.thread{cx}){cm}
               GROUP BY m.thread ORDER BY m.ts DESC LIMIT ?""",
            args,
        ).fetchall()
        trusted = {r["address"] for r in c.execute("SELECT address FROM comms_contacts WHERE trusted=1")}
        linked = _linked_by_key(c, [r["thread"] for r in rows])
    out = []
    for r in rows:
        d = {k: r[k] for k in r.keys() if k != "meta"}
        ro = _read_only_thread(r["channel"], r["thread"])
        d["readOnly"] = ro
        d["trusted"] = (not ro) and r["thread"] in trusted
        d["openHint"] = _open_hint(r["channel"], _loads_meta(r["meta"])) if ro or r["source"] in NOTIF_SOURCES else None
        p = linked.get(r["thread"])
        # The phone-book entry the number belongs to (ids only link; the thread is unchanged).
        d.update({"contactId": p["id"], "contactName": p["name"], "company": p["company"] or "", "role": p["role"] or ""} if p else {"contactId": None})
        out.append(d)
    return {"threads": out}


def _linked_by_key(c, keys: list[str]) -> dict[str, dict]:
    """key -> its phone-book entry. A WhatsApp JID without its own link uses its number's (_pb_alias)."""
    if not keys:
        return {}
    alias = {k: a for k in keys if (a := _pb_alias(k))}
    want = list(dict.fromkeys([*keys, *alias.values()]))
    found = _linked_exact(c, want)
    out = {k: found[k] for k in keys if k in found}
    for k, a in alias.items():
        if k not in out and a in found:
            out[k] = {**found[a], "address": k}
    return out


def _linked_exact(c, keys: list[str]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for i in range(0, len(keys), 400):
        part = keys[i:i + 400]
        q = ",".join("?" * len(part))
        for r in c.execute(
            f"SELECT k.address, p.id, p.name, p.company, p.role FROM comms_contacts k JOIN comms_phonebook p ON p.id = k.contact_id WHERE k.address IN ({q})",
            part,
        ):
            out[r["address"]] = dict(r)
    return out


@comms_router.get("/threads/{thread}/messages")
def comms_messages(thread: str, limit: int = Query(200, le=2000)):
    _ensure_schema()
    with cc.db() as c:
        rows = c.execute("SELECT * FROM comms_messages WHERE thread=? ORDER BY ts DESC LIMIT ?", (thread, limit)).fetchall()
    return {"messages": [_message_view(r) for r in reversed(rows)]}


@comms_router.post("/threads/{thread}/read")
def comms_read(thread: str):
    with cc._db_lock, cc.db() as c:
        c.execute("UPDATE comms_messages SET read=1 WHERE thread=?", (thread,))
    return {"ok": True}


@comms_router.get("/calls")
def comms_calls(limit: int = Query(100, le=1000)):
    with cc.db() as c:
        rows = c.execute("SELECT * FROM comms_calls ORDER BY ts DESC LIMIT ?", (limit,)).fetchall()
    return {"calls": [dict(r) for r in rows]}


@comms_router.get("/contacts")
def comms_contacts(q: str = ""):
    """One row per contact key (the trust list). `name` is the phone-book name when the number is filed."""
    _ensure_schema()
    _ensure_contacts_schema()
    like = f"%{q}%"
    with cc.db() as c:
        rows = c.execute(
            "SELECT k.address, COALESCE(p.name, k.name) AS name, k.trusted, k.channel, k.contact_id AS contactId "
            "FROM comms_contacts k LEFT JOIN comms_phonebook p ON p.id = k.contact_id "
            "WHERE k.name LIKE ? OR k.address LIKE ? OR p.name LIKE ? OR p.company LIKE ? ORDER BY name LIMIT 200",
            (like, like, like, like),
        ).fetchall()
    return {"contacts": [dict(r) for r in rows]}


# ── Phone bridge health: POST /heartbeat, GET /sources ──────────────────────
# The native bridge posts a heartbeat every 5 min (and every ingest counts as one). Three missed
# heartbeats make a source stale, which the desktop's Phone bridge tab shows.
SOURCE_STALE_SECS = 900.0
_PERMS_MAX = 32


@comms_router.post("/heartbeat")
def comms_heartbeat(data: dict = Body(...)):
    """{source, device, perms: {sms, callLog, notifAccess, postNotif, contacts: bool…},
    batteryUnrestricted?: bool, appVersion?: str} → {ok, serverTime}"""
    _ensure_schema()
    source = _source(data.get("source"))
    device = _device(data.get("device"))
    perms = data.get("perms") if data.get("perms") is not None else {}
    if not isinstance(perms, dict) or len(perms) > _PERMS_MAX or not all(isinstance(k, str) and _PERM_KEY.fullmatch(k) and isinstance(v, bool) for k, v in perms.items()):
        _bad(400, f"perms must be an object of at most {_PERMS_MAX} named booleans")
    battery = data.get("batteryUnrestricted")
    if battery is not None and not isinstance(battery, bool):
        _bad(400, "batteryUnrestricted must be a boolean")
    version = data.get("appVersion")
    if version is not None and (not isinstance(version, str) or len(version) > 40):
        _bad(400, "appVersion must be a string of at most 40 characters")
    now = time.time()
    with cc._db_lock, cc.db() as c:
        c.execute(
            "INSERT INTO comms_sources(source,device,last_seen,perms,battery,app_version) VALUES(?,?,?,?,?,?) "
            "ON CONFLICT(source,device) DO UPDATE SET last_seen=excluded.last_seen, perms=excluded.perms, battery=excluded.battery, "
            "app_version=COALESCE(excluded.app_version, app_version)",
            (source, device, now, json.dumps(perms), None if battery is None else int(battery), version),
        )
    _broadcast({"type": "source", "source": source, "device": device, "lastSeen": now})
    return {"ok": True, "serverTime": now}


@comms_router.get("/sources")
def comms_sources():
    _ensure_schema()
    now = time.time()
    with cc.db() as c:
        rows = c.execute("SELECT * FROM comms_sources ORDER BY last_seen DESC").fetchall()
    return {
        "sources": [
            {
                "source": r["source"],
                "device": r["device"],
                "lastSeen": r["last_seen"],
                "lastIngest": r["last_ingest"],
                "stale": now - _num(r["last_seen"]) > SOURCE_STALE_SECS,
                "perms": _loads(r["perms"], {}),
                "batteryUnrestricted": None if r["battery"] is None else bool(r["battery"]),
                "appVersion": r["app_version"],
                "counts": _loads(r["counts"], {}),
            }
            for r in rows
        ],
        "serverTime": now,
        "staleAfter": SOURCE_STALE_SECS,
    }


# Instant Send (decision 5): read-only / notification-captured channels can never be trusted, and
# only a reply typed by hand in the Chat box may use trust to skip the card.
UNTRUSTABLE_CHANNELS = READ_ONLY_CHANNELS
INSTANT_SEND_ORIGIN = "ui-typed"
AUDIT_FILE = Path(__file__).resolve().parent / "audit" / "audit.log"  # server.append_audit's file


def _audit(entry: dict) -> None:
    """One JSON line in audit/audit.log (the same format as server.append_audit)."""
    row = {**entry, "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "id": uuid.uuid4().hex[:8]}
    log.warning("audit: %s", json.dumps(entry))
    try:
        AUDIT_FILE.parent.mkdir(parents=True, exist_ok=True)
        with open(AUDIT_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(row) + "\n")
    except OSError:
        log.exception("audit log write failed")


def _send_origin(v: Any) -> str:
    """The send's origin, normalized (`ui_typed` → `ui-typed`); missing = an agent."""
    o = str(v or "").strip().lower().replace("_", "-")
    return o or "agent"


def _confirmed(data: dict) -> bool:
    return data.get("confirmed") is True


@comms_router.post("/contacts")
def comms_contact_put(data: dict = Body(...)):
    _ensure_schema()
    raw = str(data.get("address") or "").strip()
    if not raw:
        raise HTTPException(400, "address required")
    _ensure_contacts_schema()
    channel = str(data.get("channel") or "sms").strip().lower()
    if channel not in CHANNELS:
        raise HTTPException(400, f"channel must be one of {list(CHANNELS)}")
    address = _thread_key(raw, channel)
    trusted = bool(data.get("trusted"))
    if trusted:
        if channel in UNTRUSTABLE_CHANNELS or address.startswith(READ_ONLY_KEY_PREFIXES):
            raise HTTPException(400, f"{channel} contacts can't be trusted for Instant Send")
        if not _confirmed(data):
            # Turning Instant Send on is itself a confirmation-card action.
            raise HTTPException(428, "Confirmation required to turn on Instant Send")
    with cc._db_lock, cc.db() as c:
        prev = c.execute("SELECT trusted FROM comms_contacts WHERE address=?", (address,)).fetchone()
        c.execute(
            "INSERT INTO comms_contacts(address,name,trusted,channel) VALUES(?,?,?,?) ON CONFLICT(address) DO UPDATE SET "
            "name=CASE WHEN contact_id IS NULL THEN COALESCE(excluded.name,name) ELSE name END, trusted=excluded.trusted, channel=COALESCE(channel, excluded.channel)",
            (address, data.get("name"), 1 if trusted else 0, channel),
        )
    if bool(prev and prev["trusted"]) != trusted:
        _audit({"action": "comms_trust_on" if trusted else "comms_trust_off", "address": address, "channel": channel})
    return {"ok": True}


# ── phone book (section 12) ─────────────────────────────────────────────────

PB_MAX = 5000
PB_LIST_MAX = 10
_PB_KEYS = {"id", "name", "company", "role", "phones", "emails", "notes", "group", "agencyId", "source"}
_PB_SOURCES = {"manual", "vcard", "phone", "bridge", "finance", "messages"}
_PB_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PB_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def pb_phone_key(number: str) -> str:
    """The dedupe / lookup key of a phone number: the key a text thread uses (last 10 digits)."""
    digits = re.sub(r"\D", "", number or "")
    return digits[-10:] if len(digits) >= 7 else ""


def pb_email_key(email: str) -> str:
    e = (email or "").strip().lower()
    return e if _PB_EMAIL_RE.match(e) else ""


def _pb_text(v: Any, field: str, n: int) -> str:
    if v is None:
        return ""
    if isinstance(v, bool) or not isinstance(v, (str, int, float)):
        raise HTTPException(400, f"{field}: text")
    return str(v).strip()[:n]


def _pb_list(v: Any, field: str, value_key: str, check) -> list[dict]:
    """[{label, <value_key>}] (plain strings are accepted too). Blank entries and repeats are dropped."""
    if v is None:
        return []
    if not isinstance(v, list) or len(v) > PB_LIST_MAX:
        raise HTTPException(400, f"{field}: a list of up to {PB_LIST_MAX}")
    out, seen = [], set()
    for i, x in enumerate(v):
        if isinstance(x, str):
            x = {value_key: x}
        if not isinstance(x, dict) or set(x) - {"label", value_key}:
            raise HTTPException(400, f"{field}[{i}]: {{label, {value_key}}}")
        val = _pb_text(x.get(value_key), f"{field}[{i}].{value_key}", 120)
        if not val:
            continue
        key = check(val)
        if not key:
            raise HTTPException(400, f"{field}[{i}]: not a valid {value_key}")
        if key in seen:
            continue
        seen.add(key)
        out.append({"label": _pb_text(x.get("label"), f"{field}[{i}].label", 30), value_key: val})
    return out


def _pb_unjid(phones: Any) -> Any:
    """A WhatsApp user JID handed in as a number (the Phone Book's "File" on a WhatsApp row) is
    stored as the phone number it stands for (`14165550100@s.whatsapp.net` -> `+14165550100`)."""
    if not isinstance(phones, list):
        return phones

    def one(v: Any) -> Any:
        if isinstance(v, str) and v.strip().lower().endswith(WA_USER_SERVER) and v.strip()[: -len(WA_USER_SERVER)].isdigit():
            return "+" + v.strip()[: -len(WA_USER_SERVER)]
        return v

    return [({**x, "number": one(x.get("number"))} if isinstance(x, dict) and "number" in x else one(x)) for x in phones]


def pb_clean(data: Any) -> dict:
    """Validate one phone-book entry. Strict keys; every value is stored as plain text."""
    if not isinstance(data, dict):
        raise HTTPException(400, "contact: an object")
    extra = set(data) - _PB_KEYS
    if extra:
        raise HTTPException(400, f"contact: unknown field(s) {', '.join(sorted(extra))}")
    phones = _pb_list(_pb_unjid(data.get("phones")), "phones", "number", pb_phone_key)
    emails = _pb_list(data.get("emails"), "emails", "address", pb_email_key)
    company = _pb_text(data.get("company"), "company", 120)
    name = _pb_text(data.get("name"), "name", 120) or company or (phones[0]["number"] if phones else "") or (emails[0]["address"] if emails else "")
    if not name:
        raise HTTPException(400, "name (or a company, phone or email) required")
    agency = data.get("agencyId")
    if agency is not None and (not isinstance(agency, str) or (agency and not re.fullmatch(r"[a-z][a-z0-9_]{1,31}", agency))):
        raise HTTPException(400, "agencyId: an agency id or null")
    source = _pb_text(data.get("source"), "source", 20) or "manual"
    if source not in _PB_SOURCES:
        raise HTTPException(400, f"source: one of {', '.join(sorted(_PB_SOURCES))}")
    cid = data.get("id")
    if cid is not None and (not isinstance(cid, str) or not _PB_ID_RE.match(cid)):
        raise HTTPException(400, "id: letters, digits, _ or -")
    return {
        "id": cid,
        "name": name,
        "company": company,
        "role": _pb_text(data.get("role"), "role", 80),
        "phones": phones,
        "emails": emails,
        "notes": _pb_text(data.get("notes"), "notes", 4000),
        "group": _pb_text(data.get("group"), "group", 60),
        "agencyId": agency or None,
        "source": source,
    }


def _pb_row(r) -> dict:
    return {
        "id": r["id"], "name": r["name"], "company": r["company"] or "", "role": r["role"] or "",
        "phones": json.loads(r["phones"] or "[]"), "emails": json.loads(r["emails"] or "[]"),
        "notes": r["notes"] or "", "group": r["grp"] or "", "agencyId": r["agency_id"] or None,
        "source": r["source"] or "manual", "created": r["created"], "updated": r["updated"],
    }


def _pb_link_numbers(c, cid: str, name: str, phones: list[dict]) -> None:
    """Point each of the entry's numbers (comms_contacts rows) at it. A number it no longer has is
    unlinked; the row, its bridge name and its Instant Send flag stay."""
    keys = [k for k in (pb_phone_key(p["number"]) for p in phones) if k]
    for k in keys:
        c.execute(
            "INSERT INTO comms_contacts(address,name,contact_id) VALUES(?,?,?) "
            "ON CONFLICT(address) DO UPDATE SET name=excluded.name, contact_id=excluded.contact_id",
            (k, name, cid),
        )
    marks = ",".join("?" * len(keys))
    c.execute("UPDATE comms_contacts SET contact_id=NULL WHERE contact_id=?" + (f" AND address NOT IN ({marks})" if keys else ""), (cid, *keys))


def pb_save(data: Any) -> dict:
    """Create (no id, or an id not in the book yet) or replace one entry."""
    _ensure_contacts_schema()
    e = pb_clean(data)
    now = time.time()
    with cc._db_lock, cc.db() as c:
        old = c.execute("SELECT created, source FROM comms_phonebook WHERE id=?", (e["id"],)).fetchone() if e["id"] else None
        if not old:
            if c.execute("SELECT COUNT(*) FROM comms_phonebook").fetchone()[0] >= PB_MAX:
                raise HTTPException(400, f"the phone book is full ({PB_MAX})")
            e["id"] = e["id"] or uuid.uuid4().hex
        c.execute(
            "INSERT INTO comms_phonebook(id,name,company,role,phones,emails,notes,grp,agency_id,source,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) "
            "ON CONFLICT(id) DO UPDATE SET name=excluded.name, company=excluded.company, role=excluded.role, phones=excluded.phones, "
            "emails=excluded.emails, notes=excluded.notes, grp=excluded.grp, agency_id=excluded.agency_id, updated=excluded.updated",
            (e["id"], e["name"], e["company"], e["role"], json.dumps(e["phones"], ensure_ascii=False), json.dumps(e["emails"], ensure_ascii=False),
             e["notes"], e["group"], e["agencyId"], e["source"], old["created"] if old else now, now),
        )
        _pb_link_numbers(c, e["id"], e["name"], e["phones"])
        r = c.execute("SELECT * FROM comms_phonebook WHERE id=?", (e["id"],)).fetchone()
    return _pb_row(r)


def pb_list(q: str = "") -> dict:
    _ensure_contacts_schema()
    like = f"%{q.strip()}%"
    with cc.db() as c:
        rows = c.execute(
            "SELECT * FROM comms_phonebook WHERE name LIKE ? OR company LIKE ? OR role LIKE ? OR phones LIKE ? OR emails LIKE ? OR notes LIKE ? "
            "ORDER BY name COLLATE NOCASE",
            (like,) * 6,
        ).fetchall()
        # Numbers the phone bridge knows that aren't filed in the phone book (auto-created contacts).
        loose = c.execute(
            "SELECT address, name, trusted FROM comms_contacts WHERE contact_id IS NULL AND (name LIKE ? OR address LIKE ?) "
            "ORDER BY name COLLATE NOCASE LIMIT 500",
            (like, like),
        ).fetchall()
        trusted = {r["contact_id"] for r in c.execute("SELECT DISTINCT contact_id FROM comms_contacts WHERE trusted=1 AND contact_id IS NOT NULL")}
        # A WhatsApp JID whose number is filed already belongs to that entry: not "unfiled".
        filed = _linked_exact(c, list({a for r in loose if (a := _pb_alias(r["address"]))}))
    return {
        "contacts": [{**_pb_row(r), "trusted": r["id"] in trusted} for r in rows],
        "unfiled": [{**dict(r), "trusted": bool(r["trusted"])} for r in loose if _pb_alias(r["address"]) not in filed],
    }


def pb_delete(cid: str) -> dict:
    """Delete one entry. Records that link to it (finance, invoices, auditions, agencies) keep their
    contactId and are never touched; its numbers keep their bridge name and Instant Send flag."""
    _ensure_contacts_schema()
    with cc._db_lock, cc.db() as c:
        cur = c.execute("DELETE FROM comms_phonebook WHERE id=?", (cid,))
        c.execute("UPDATE comms_contacts SET contact_id=NULL WHERE contact_id=?", (cid,))
    if not cur.rowcount:
        raise HTTPException(404, "no such contact")
    return {"ok": True}


def pb_import(data: Any) -> dict:
    """Bulk add (vCard / phone import). An entry whose phone or email (normalised) is already in the
    phone book is skipped, as is a repeat within the batch and one with neither. Nothing is merged
    or overwritten."""
    if not isinstance(data, dict) or not isinstance(data.get("contacts"), list):
        raise HTTPException(400, "{contacts: [...]} required")
    items = data["contacts"]
    if len(items) > 2000:
        raise HTTPException(400, "up to 2000 contacts per import")
    source = data.get("source") or "vcard"
    cleaned = []
    for i, x in enumerate(items):
        if not isinstance(x, dict):
            raise HTTPException(400, f"contacts[{i}]: an object")
        try:
            cleaned.append(pb_clean({**{k: v for k, v in x.items() if k != "id"}, "source": source}))
        except HTTPException as e:
            raise HTTPException(400, f"contacts[{i}]: {e.detail}")
    _ensure_contacts_schema()
    known_p: set[str] = set()
    known_e: set[str] = set()
    with cc.db() as c:
        for r in c.execute("SELECT phones, emails FROM comms_phonebook"):
            known_p.update(pb_phone_key(p.get("number", "")) for p in json.loads(r["phones"] or "[]"))
            known_e.update(pb_email_key(m.get("address", "")) for m in json.loads(r["emails"] or "[]"))
    known_p.discard("")
    known_e.discard("")
    added, skipped = [], []
    for e in cleaned:
        pk = {pb_phone_key(p["number"]) for p in e["phones"]} - {""}
        ek = {pb_email_key(m["address"]) for m in e["emails"]} - {""}
        if (pk & known_p) or (ek & known_e) or not (pk or ek):
            skipped.append(e["name"])
            continue
        e.pop("id", None)
        added.append(pb_save(e)["id"])
        known_p |= pk
        known_e |= ek
    return {"added": len(added), "skipped": len(skipped), "ids": added, "skippedNames": skipped[:200]}


@comms_router.get("/phonebook")
def comms_phonebook(q: str = ""):
    return pb_list(q)


@comms_router.post("/phonebook")
def comms_phonebook_save(data: Any = Body(...)):
    return pb_save(data)


@comms_router.post("/phonebook/import")
def comms_phonebook_import(data: Any = Body(...)):
    return pb_import(data)


@comms_router.delete("/phonebook/{cid}")
def comms_phonebook_delete(cid: str):
    return pb_delete(cid)


def _trusted(address: str) -> bool:
    """Exact match on the normalized contact key (never a LIKE / substring)."""
    key = _thread_key(address)
    if not str(address or "").strip() or key == "unknown" or key.startswith(READ_ONLY_KEY_PREFIXES):
        return False
    with cc.db() as c:
        r = c.execute("SELECT trusted FROM comms_contacts WHERE address=?", (key,)).fetchone()
    return bool(r and r["trusted"])


def _instant_send_ok(kind: str, data: dict, address: str) -> bool:
    """Only a hand-typed text (origin ui-typed) to an exactly trusted contact skips the card."""
    channel = str(data.get("channel") or "sms").strip().lower()
    return kind == "sms" and _send_origin(data.get("origin")) == INSTANT_SEND_ORIGIN and channel not in UNTRUSTABLE_CHANNELS and _trusted(address)


# ── Kill switch ──────────────────────────────────────────────────────────────
# The desktop mirrors privacy.killSwitch into <CC_DIR>/os-state.json on every settings change and
# at start (os_core.rs OsState::persist → mirror_json; a phone's kill-switch command reaches it
# through /api/os/inbox and lands there the same way). While it is on the gateway queues no text
# or call and hands none out (GET /outbox, claim). A missing or unreadable mirror counts as on.
OS_STATE_FILE = "os-state.json"
KILL_SWITCH_DETAIL = "KILL_SWITCH: the kill switch is on, so nothing is sent from the phone"


def _kill_switch_on() -> bool:
    try:
        st = json.loads((Path(cc.CC_DIR) / OS_STATE_FILE).read_text(encoding="utf-8"))
        ks = (st.get("privacy") or {}).get("killSwitch") if isinstance(st, dict) else None
    except Exception:
        return True
    return ks if isinstance(ks, bool) else True


# ── Outbox: the phone sends texts, dials calls and opens chats ───────────────
#
# kinds: sms (POST /send), call (POST /call), open (POST /open-on-phone: open a chat on the
# phone; it sends nothing to anyone, so it needs no card and the kill switch doesn't hold it).
# pending → sent | delivered | failed | dialed | opened (POST /outbox/{id}/ack), or expired: an
# item nobody finished within its TTL is never sent late. The native bridge claims an item first
# (POST /outbox/{id}/claim, a 60 s lease): a second claimer gets 409, an expired item 410, and an
# item whose lease ran out without an ack is offered again. Tasker never claims: it polls GET
# /outbox (which hides leased items and, unless `kinds` asks for it, `open` items) and acks.
OUTBOX_KINDS = ("sms", "call", "open")
OUTBOX_TTL = {"sms": 600.0, "call": 120.0, "open": 900.0}
OUTBOX_LEASE_SECS = 60.0
ACK_STATUSES = ("sent", "failed", "dialed", "delivered", "opened")
OUTBOX_EXPIRED_DETAIL = "expired before the phone sent it"
SEND_CHANNEL = "sms"
_DIAL_ADDRESS = re.compile(r"\+?[0-9*#][0-9*# ().-]{1,30}")
KILL_SWITCH_KINDS = ("sms", "call")


def _dial_address(address: str) -> None:
    digits = re.sub(r"\D", "", address)
    if not _DIAL_ADDRESS.fullmatch(address) or not 3 <= len(digits) <= 15:
        raise HTTPException(400, "address must be a phone number")


def _outbox_view(r) -> dict:
    d = dict(r)
    d["meta"] = _loads_meta(d.get("meta"))
    if d.get("expires") is None:
        d["expires"] = _num(d.get("created")) + OUTBOX_TTL.get(d.get("kind") or "", OUTBOX_TTL["sms"])
    return d


def _sweep_outbox(c, now: float) -> list[str]:
    """Pending items past their TTL become `expired` (a live lease finishes first); a queued
    reply's thread row says so too. Returns the expired ids (the caller broadcasts them)."""
    gone = []
    for r in c.execute("SELECT id, kind, created, expires, lease_until FROM comms_outbox WHERE status='pending'").fetchall():
        exp = r["expires"] if r["expires"] is not None else _num(r["created"], now) + OUTBOX_TTL.get(r["kind"] or "", OUTBOX_TTL["sms"])
        if now <= exp or _num(r["lease_until"]) > now:
            continue
        cur = c.execute(
            "UPDATE comms_outbox SET status='expired', detail=?, lease_until=NULL, updated=? WHERE id=? AND status='pending'",
            (OUTBOX_EXPIRED_DETAIL, now, r["id"]),
        )
        if cur.rowcount:
            c.execute("UPDATE comms_messages SET status='expired' WHERE id=? AND (status IS NULL OR status='queued')", (f"out:{r['id']}",))
            gone.append(r["id"])
            log.warning("comms outbox %s (%s) %s", r["id"], r["kind"], OUTBOX_EXPIRED_DETAIL)
    return gone


def _broadcast_expired(ids: list[str]) -> None:
    for oid in ids:
        _broadcast({"type": "outbox-ack", "id": oid, "status": "expired"})


def _queue_out(kind: str, data: dict) -> dict:
    _ensure_schema()
    address = str(data.get("address") or "").strip()
    if not address:
        raise HTTPException(400, "address required")
    channel = str(data.get("channel") or SEND_CHANNEL).strip().lower()
    if channel != SEND_CHANNEL:
        if channel in READ_ONLY_CHANNELS:
            raise HTTPException(400, f"{channel} is read-only here: reply on the phone (POST /api/comms/open-on-phone)")
        if channel == "whatsapp":
            raise HTTPException(400, "WhatsApp is sent from the desktop app, not through the phone outbox")
        raise HTTPException(400, f"channel must be {SEND_CHANNEL}")
    _dial_address(address)
    if kind == "sms" and not str(data.get("body") or "").strip():
        raise HTTPException(400, "body required")
    if _kill_switch_on():
        raise HTTPException(423, KILL_SWITCH_DETAIL)
    if not _confirmed(data) and not _instant_send_ok(kind, data, address):
        # The 30-second confirmation card in the UI sets confirmed:true. Never auto-send: voice,
        # Tony and agents always need the card, even to a trusted contact.
        raise HTTPException(428, "Confirmation required (Instant Send covers only replies typed by hand to a trusted contact)")
    oid = uuid.uuid4().hex
    now = time.time()
    row = {
        "id": oid, "kind": kind, "address": address, "contact": data.get("contact") or address, "body": str(data.get("body") or "")[:2000],
        "channel": SEND_CHANNEL, "status": "pending", "created": now, "updated": now, "detail": "", "claimed_by": None, "lease_until": None,
        "expires": now + OUTBOX_TTL[kind], "origin": _send_origin(data.get("origin")), "thread": _thread_key(address, SEND_CHANNEL), "meta": None,
    }
    with cc._db_lock, cc.db() as c:
        c.execute(
            "INSERT INTO comms_outbox(id,kind,address,contact,body,channel,status,created,updated,detail,expires,origin,thread) "
            "VALUES(:id,:kind,:address,:contact,:body,:channel,:status,:created,:updated,:detail,:expires,:origin,:thread)",
            row,
        )
    _broadcast({"type": "outbox", **row})
    return row


@comms_router.post("/send")
def comms_send(data: dict = Body(...)):
    """Queue an SMS for the phone bridge to send (it polls /outbox or listens on /ws)."""
    row = _queue_out("sms", data)
    # Record it in the thread right away (marked as queued) so the inbox shows it. Only a contact
    # name the caller gave is passed on (the row's fallback is the number, which would rename them).
    _ingest_messages(
        [{"id": f"out:{row['id']}", "address": row["address"], "contact": str(data.get("contact") or "").strip(), "body": row["body"], "ts": row["created"], "direction": "out", "channel": row["channel"]}],
        "outbox", legacy=True, status="queued",
    )
    return row


@comms_router.post("/call")
def comms_call(data: dict = Body(...)):
    """Ask the phone bridge to dial a number (decision 11: the phone shows "Tap to call")."""
    return _queue_out("call", data)


@comms_router.post("/open-on-phone")
def comms_open_on_phone(data: dict = Body(...)):
    """Open this thread's chat on the phone (Instagram / Messenger / RCS replies happen there).
    Sends nothing to anyone, so no card. A second request for the same thread while one is still
    pending returns that one."""
    _ensure_schema()
    thread = str(data.get("thread") or "").strip()
    if not thread or len(thread) > 200:
        raise HTTPException(400, "thread required")
    now = time.time()
    with cc._db_lock, cc.db() as c:
        expired = _sweep_outbox(c, now)
        m = c.execute("SELECT * FROM comms_messages WHERE thread=? ORDER BY ts DESC LIMIT 1", (thread,)).fetchone()
        if not m:
            raise HTTPException(404, "no such thread")
        same = c.execute("SELECT * FROM comms_outbox WHERE kind='open' AND thread=? AND status='pending' ORDER BY created DESC LIMIT 1", (thread,)).fetchone()
        if same:
            row = _outbox_view(same)
        else:
            hint = _open_hint(m["channel"] or "sms", _loads_meta(m["meta"]))
            row = {
                "id": uuid.uuid4().hex, "kind": "open", "address": m["address"], "contact": m["contact"], "body": "", "channel": m["channel"],
                "status": "pending", "created": now, "updated": now, "detail": "", "claimed_by": None, "lease_until": None,
                "expires": now + OUTBOX_TTL["open"], "origin": _send_origin(data.get("origin") or "ui-card"), "thread": thread, "meta": json.dumps(hint),
            }
            c.execute(
                "INSERT INTO comms_outbox(id,kind,address,contact,body,channel,status,created,updated,detail,expires,origin,thread,meta) "
                "VALUES(:id,:kind,:address,:contact,:body,:channel,:status,:created,:updated,:detail,:expires,:origin,:thread,:meta)",
                row,
            )
            row = {**row, "meta": hint}
    _broadcast_expired(expired)
    if not same:
        # Its own event type: a client that treats every "outbox" event as a text never sees it.
        _broadcast({"type": "open-on-phone", **row})
    return {**row, "dup": bool(same)}


def _kinds_param(v: str) -> list[str]:
    ks = sorted({x.strip().lower() for x in (v or "").split(",") if x.strip()})
    if any(k not in OUTBOX_KINDS for k in ks):
        raise HTTPException(400, f"kinds must be among {list(OUTBOX_KINDS)}")
    return ks or ["call", "sms"]


@comms_router.get("/outbox")
def comms_outbox(status: str = "pending", kinds: str = ""):
    """Items for the phone. `pending` hides leased items; `kinds` defaults to sms,call (what the
    Tasker recipe knows); while the kill switch is on no text or call is handed out."""
    _ensure_schema()
    ks = _kinds_param(kinds)
    killed = _kill_switch_on()
    now = time.time()
    with cc._db_lock, cc.db() as c:
        expired = _sweep_outbox(c, now)
        if status == "pending":
            rows = c.execute(
                f"SELECT * FROM comms_outbox WHERE status='pending' AND COALESCE(lease_until,0) <= ? AND {_in('kind', ks)} ORDER BY created",
                (now, *ks),
            ).fetchall()
        else:
            rows = c.execute(f"SELECT * FROM comms_outbox WHERE status=? AND {_in('kind', ks)} ORDER BY created", (status, *ks)).fetchall()
    _broadcast_expired(expired)
    items = [_outbox_view(r) for r in rows]
    if killed and status == "pending":
        items = [i for i in items if i["kind"] not in KILL_SWITCH_KINDS]
    return {"items": items, "killSwitch": killed}


@comms_router.post("/outbox/{oid}/claim")
def comms_outbox_claim(oid: str, data: Optional[dict] = Body(None)):
    """{device} → the item, leased to that device for 60 s (the same device may renew it).
    404 unknown, 409 leased by another device or already finished, 410 expired, 423 kill switch."""
    _ensure_schema()
    device = _device((data or {}).get("device"))
    killed = _kill_switch_on()
    now = time.time()
    with cc._db_lock, cc.db() as c:
        expired = _sweep_outbox(c, now)
        r = c.execute("SELECT * FROM comms_outbox WHERE id=?", (oid,)).fetchone()
        err: Optional[tuple[int, str]] = None
        if not r:
            err = (404, "no such outbox item")
        elif r["status"] == "expired":
            err = (410, OUTBOX_EXPIRED_DETAIL)
        elif r["status"] != "pending":
            err = (409, f"already {r['status']}")
        elif r["kind"] in KILL_SWITCH_KINDS and killed:
            err = (423, KILL_SWITCH_DETAIL)
        elif _num(r["lease_until"]) > now and r["claimed_by"] != device:
            err = (409, "claimed by another device")
        else:
            c.execute("UPDATE comms_outbox SET claimed_by=?, lease_until=?, updated=? WHERE id=? AND status='pending'", (device, now + OUTBOX_LEASE_SECS, now, oid))
            r = c.execute("SELECT * FROM comms_outbox WHERE id=?", (oid,)).fetchone()
    _broadcast_expired(expired)
    if err:
        raise HTTPException(*err)
    row = _outbox_view(r)
    _broadcast({"type": "outbox-claim", "id": oid, "device": device, "leaseUntil": row["lease_until"]})
    return row


@comms_router.post("/outbox/{oid}/ack")
def comms_ack(oid: str, data: dict = Body(...)):
    """{status: sent|failed|dialed|delivered|opened, detail?, device?}. 404 unknown, 410 expired,
    409 while another device holds the lease. A text's thread row gets the same status."""
    _ensure_schema()
    status = str(data.get("status") or "sent")
    if status not in ACK_STATUSES:
        raise HTTPException(400, "bad status")
    device = _device(data.get("device"), required=False)
    now = time.time()
    with cc._db_lock, cc.db() as c:
        expired = _sweep_outbox(c, now)
        r = c.execute("SELECT * FROM comms_outbox WHERE id=?", (oid,)).fetchone()
        err: Optional[tuple[int, str]] = None
        if not r:
            err = (404, "no such outbox item")
        elif r["status"] == "expired":
            err = (410, OUTBOX_EXPIRED_DETAIL)
        elif device and r["claimed_by"] and r["claimed_by"] != device and _num(r["lease_until"]) > now:
            err = (409, "claimed by another device")
        else:
            c.execute("UPDATE comms_outbox SET status=?, detail=?, lease_until=NULL, updated=? WHERE id=?", (status, str(data.get("detail") or "")[:300], now, oid))
            if r["kind"] == "sms" and status in ("sent", "delivered", "failed"):
                c.execute("UPDATE comms_messages SET status=? WHERE id=?", (status, f"out:{oid}"))
    _broadcast_expired(expired)
    if err:
        raise HTTPException(*err)
    _broadcast({"type": "outbox-ack", "id": oid, "status": status})
    return {"ok": True}


# Transport self-test (scripts/comms-bridge-smoke.ps1, later the phone app's self-test): it posts
# a fake SMS and call whose ids start with `selftest:` and then deletes them here. Any token
# holder may call this, the phone over NetBird included (so it is not loopback-only), but it can
# only ever touch ids with that prefix, and it removes their vault copies (`comms:selftest:…`)
# in the same call so no self-test text is left for the Librarian.
SELFTEST_PREFIX = "selftest:"
_SELFTEST_RUN = re.compile(r"[A-Za-z0-9_-]{1,64}")


@comms_router.delete("/selftest")
def comms_selftest_delete(run: str = ""):
    """Delete self-test rows: every `selftest:` id, or with `run` only `selftest:<run>:…`."""
    run = run.strip()
    if run and not _SELFTEST_RUN.fullmatch(run):
        raise HTTPException(400, "run must be 1-64 letters, digits, '-' or '_'")
    prefix = SELFTEST_PREFIX + (f"{run}:" if run else "")
    vault_prefix = f"comms:{prefix}"
    # substr() rather than LIKE: an id's own '%' or '_' can never widen the match.
    with cc._db_lock, cc.db() as c:
        msgs = c.execute("DELETE FROM comms_messages WHERE substr(id, 1, ?) = ?", (len(prefix), prefix)).rowcount
        calls = c.execute("DELETE FROM comms_calls WHERE substr(id, 1, ?) = ?", (len(prefix), prefix)).rowcount
        vault = c.execute(
            "DELETE FROM vault WHERE collection = 'comms' AND substr(item_id, 1, ?) = ?", (len(vault_prefix), vault_prefix)
        ).rowcount
    return {"ok": True, "prefix": prefix, "messages": msgs, "calls": calls, "vault": vault}


@comms_router.get("/search")
def comms_search(q: str = "", contact: str = "", channel: str = "", limit: int = Query(12, le=50)):
    """Librarian recall: exact quotes + timestamps. Contact matches name or number.
    Without `channel` only SMS and WhatsApp from the phone's own sync are searched: Instagram,
    Messenger, RCS and anything captured from a notification carry sender-chosen names (an
    Instagram "Mom" must not answer "what did Mom say"), so recall asks for them by channel
    (`channel=instagram`), and every such hit is marked `untrusted`."""
    _ensure_schema()
    chs = _channels_param(channel)
    terms = [t for t in re.findall(r"[\w']+", q.lower()) if len(t) > 2]
    where: list[str] = []
    args: list = []
    if chs:
        where.append(_in("channel", chs))
        args += chs
    else:
        where.append(f"COALESCE(channel,'sms') NOT IN ({','.join('?' * len(READ_ONLY_CHANNELS))}) AND COALESCE(source,'') NOT IN ({','.join('?' * len(NOTIF_SOURCES))})")
        args += sorted(READ_ONLY_CHANNELS) + sorted(NOTIF_SOURCES)
    if contact.strip():
        digits = re.sub(r"\D", "", contact)
        where.append("(contact LIKE ? OR address LIKE ?" + (" OR thread LIKE ?" if digits else "") + ")")
        args += [f"%{contact.strip()}%", f"%{contact.strip()}%"] + ([f"%{digits[-10:]}%"] if digits else [])
    with cc.db() as c:
        sql = "SELECT * FROM comms_messages WHERE " + " AND ".join(where) + " ORDER BY ts DESC LIMIT 3000"
        rows = [_message_view(r) for r in c.execute(sql, args).fetchall()]
    scored = []
    for r in rows:
        low = (r["body"] or "").lower()
        s = sum(low.count(t) for t in terms) if terms else 1
        if s:
            scored.append((s, r))
    scored.sort(key=lambda x: (-x[0], -x[1]["ts"]))
    hits = [r for _, r in scored[:limit]]
    hits.sort(key=lambda r: r["ts"])
    return {
        "query": q,
        "contact": contact,
        "channel": chs,
        "scanned": len(rows),
        "results": [
            {**h, "when": time.strftime("%Y-%m-%d %H:%M", time.localtime(h["ts"])), "untrusted": _read_only_thread(h.get("channel"), h.get("thread")) or h.get("source") in NOTIF_SOURCES}
            for h in hits
        ],
    }


def _ws_authorized(ws: WebSocket) -> bool:
    # Loopback is trusted only when it did not come through a tunnel: a peer with forwarding
    # headers is the public internet (BaseHTTPMiddleware never sees WebSocket upgrades, so
    # ZeroTrustMiddleware's tunnel guard can't cover this route).
    if cc.is_loopback_request(ws):
        return True
    import remote_presence  # a remote socket opening counts as the phone being here
    if not TOKEN_FILE.exists():
        remote_presence.note("mesh", "mesh")
        return True
    token = TOKEN_FILE.read_text(encoding="utf-8").strip()
    sent = ws.headers.get("authorization", "")
    sent = sent[7:].strip() if sent.lower().startswith("bearer ") else ws.query_params.get("token", "")
    if token and sent and hmac.compare_digest(sent.encode(), token.encode()):
        remote_presence.note("shared", "shared")
        return True
    # Section pass: a per-device token (device_registry) works here too.
    import device_registry
    dev = device_registry.match(sent) if sent else None
    if dev is None:
        return False
    device_registry.seen(dev["id"], ws.client.host if ws.client else "", ws.headers.get("user-agent", ""))
    remote_presence.note(dev["id"], dev.get("kind"))
    return True


@comms_router.websocket("/ws")
async def comms_ws(ws: WebSocket):
    """Live push: new texts, calls, outbox items, pipeline progress, task mirror updates
    ({type:"task"}). The phone bridge can listen here instead of polling /outbox."""
    global _loop
    if not _ws_authorized(ws):
        await ws.close(code=4401)
        return
    await ws.accept()
    _loop = asyncio.get_running_loop()
    _ws_clients.add(ws)
    try:
        while True:
            await ws.receive_text()  # keep-alive / ignore
    except WebSocketDisconnect:
        pass
    finally:
        _ws_clients.discard(ws)


# ── Phone → desktop queue (Tony turns, kill switch, compute mode, tasks) ───
#
# Lifecycle: pending → (claim) running → done | error; anything nobody picked up within its
# kind's TTL becomes `expired` with an explicit result (never silently hidden). A running item
# whose lease ran out is offered again. The desktop claims with POST /inbox/{id}/claim and
# answers with POST /inbox/{id}/result {claim_token, ok, result|error}; an answer without a
# claim_token still works, so a desktop build that predates claiming keeps functioning.
# While a turn runs the desktop may stream Tony's answer (POST /inbox/{id}/delta); the phone
# long-polls GET /inbox/{id}?wait=&after= for it, and the desktop long-polls GET /inbox?wait=.

_QUEUE_KINDS = {"turn", "command", "pipeline", "playplace", "task", "action", "director"}
QUEUE_STATUSES = ("pending", "running", "done", "error", "expired")
# `action` (the phone's approved confirmation card) is short-lived: an approval nobody ran within
# five minutes is not run later.
QUEUE_TTL = {"turn": 600.0, "command": 600.0, "playplace": 3600.0, "pipeline": 86400.0, "task": 86400.0, "action": 300.0, "director": 300.0}
LEASE_MAX_SECS = 900
LEASE_DEFAULT_SECS = 300
_PAYLOAD_MAX = 64 * 1024
_RESULT_MAX = 200_000
TASK_INTENT_MAX = 8000
TASK_TITLE_MAX = 120
EXPIRED_ERROR = "expired before the desktop picked it up"


def _queue_ttl(kind: str) -> float:
    return QUEUE_TTL.get(kind or "", 600.0)


def _sweep_expired(c, now: float) -> int:
    """Mark unclaimed items past their TTL `expired` (with a result and a log line). A running
    item is only expired once its lease has also run out."""
    n = 0
    for r in c.execute("SELECT id, kind, status, created, lease_until FROM os_queue WHERE status IN ('pending','running')").fetchall():
        if now - _num(r["created"], now) <= _queue_ttl(r["kind"]):
            continue
        if r["status"] == "running" and _num(r["lease_until"]) > now:
            continue
        cur = c.execute(
            "UPDATE os_queue SET status='expired', result=?, lease_until=NULL, updated=? WHERE id=? AND status=?",
            (json.dumps({"ok": False, "error": EXPIRED_ERROR}), now, r["id"], r["status"]),
        )
        if cur.rowcount:
            n += 1
            log.warning("os_queue %s (%s) %s", r["id"], r["kind"], EXPIRED_ERROR)
    return n


def _loads(raw: Optional[str], default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return default  # a row written by an older gateway that truncated mid-JSON


_QUEUE_PRIVATE = {"claim_token", "partial_token"}  # tokens only ever go to the claimer
_QUEUE_PARTIAL = {"partial", "partial_seq"}


def _queue_row(r, *, with_result: bool) -> dict:
    """One item as served. `with_result`: the phone's view of one item (GET /inbox/{id}): the
    result plus the streamed answer so far as `partial` ("" if none) and `partialSeq` (0 if none).
    Without it (the desktop's listing) neither is included."""
    keys = r.keys()
    d = {k: r[k] for k in keys if k not in _QUEUE_PRIVATE and k not in _QUEUE_PARTIAL}
    d["payload"] = _loads(r["payload"], {})
    if with_result:
        d["result"] = _loads(r["result"], None)
        d["partial"] = (r["partial"] if "partial" in keys else None) or ""
        d["partialSeq"] = int((r["partial_seq"] if "partial_seq" in keys else None) or 0)
    else:
        d.pop("result", None)
    return d


def _validate_task_payload(payload: dict) -> None:
    ri = payload.get("raw_intent")
    text = ri.get("text") if isinstance(ri, dict) else ri
    if not isinstance(text, str) or not text.strip():
        raise HTTPException(400, "task needs raw_intent text")
    if len(text) > TASK_INTENT_MAX:
        raise HTTPException(413, f"raw_intent is limited to {TASK_INTENT_MAX} characters")
    title = payload.get("title")
    if title is not None and not isinstance(title, str):
        raise HTTPException(400, "title must be a string")
    if isinstance(title, str) and len(title) > TASK_TITLE_MAX:
        raise HTTPException(413, f"title is limited to {TASK_TITLE_MAX} characters")


# Phone -> desktop commands. `micEnabled` (Phase 2 Part B: the phone locks / unlocks the desktop
# mic), `modeId` / `overrides` / `resetOverrides` (Part C: Tony's mode) and `memoryApprove` /
# `memoryDiscard` (decision 5: the card under a Learning reply; a pending proposal id) are applied
# by the desktop's InboxAction::Command; the desktop re-validates every value.
_COMMAND_KEYS = {"killSwitch", "computeMode", "micEnabled", "modeId", "overrides", "resetOverrides", "memoryApprove", "memoryDiscard"}
_MODE_ID_MAX = 64
_MEMORY_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")  # agents.rs resolve_proposal's id rule


def _validate_command_payload(payload: dict) -> None:
    if not set(payload) <= _COMMAND_KEYS:
        raise HTTPException(400, f"commands: {sorted(_COMMAND_KEYS)}")
    for k in ("killSwitch", "micEnabled", "resetOverrides"):
        if k in payload and not isinstance(payload[k], bool):
            raise HTTPException(400, f"{k} must be a boolean")
    # Mobile pass unit 0: the kill switch is engage-only from anywhere but the PC (the desktop
    # turns it off behind its PIN). The desktop refuses it too (pipeline.rs inbox_kill_switch).
    if payload.get("killSwitch") is False:
        raise HTTPException(403, {"code": LOCKDOWN_PC_ONLY, "message": LOCKDOWN_OFF_LINE})
    if "computeMode" in payload and not isinstance(payload["computeMode"], str):
        raise HTTPException(400, "computeMode must be a string")
    mid = payload.get("modeId")
    if "modeId" in payload and (not isinstance(mid, str) or not mid.strip() or len(mid) > _MODE_ID_MAX):
        raise HTTPException(400, f"modeId must be a non-empty string of at most {_MODE_ID_MAX} characters")
    ov = payload.get("overrides")
    if "overrides" in payload and (not isinstance(ov, dict) or not all(v is None or isinstance(v, str) for v in ov.values())):
        raise HTTPException(400, "overrides must be an object of strings")
    for k in ("memoryApprove", "memoryDiscard"):
        if k in payload and (not isinstance(payload[k], str) or not _MEMORY_ID.fullmatch(payload[k])):
            raise HTTPException(400, f"{k} must be a memory proposal id (1-64 letters, digits, - or _)")
    if "memoryApprove" in payload and "memoryDiscard" in payload:
        raise HTTPException(400, "memoryApprove and memoryDiscard can't be sent together")


# Phone -> desktop approved actions (kind `action`): the phone's confirmation card, after Nic's
# yes, for the two carded tools the desktop runs through their approved-only Rust paths
# (pipeline.rs run_approved_action: calendar.rs create_event_approved / gmail.rs
# create_draft_approved). Never a gateway CLI agent; gateway Tony never takes one (eligible()).
_ACTION_TOOLS = {
    "calendar.create_event": {"title", "date", "startTime", "endTime", "allDay", "location", "description"},
    "gmail.create_draft": {"to", "subject", "body"},
}
_ACTION_KEYS = {"tool", "args", "planId", "approvedAt"}
_ACTION_ARGS_MAX = 24 * 1024
_PLAN_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")


def _validate_action_payload(payload: dict) -> None:
    """{tool, args, planId, approvedAt}: an allowlisted tool, only its own argument names (strings,
    allDay a boolean), a plan id, an approval stamp. The desktop validates every field again."""
    if not set(payload) <= _ACTION_KEYS:
        raise HTTPException(400, f"action keys: {sorted(_ACTION_KEYS)}")
    tool = payload.get("tool")
    if not isinstance(tool, str) or tool not in _ACTION_TOOLS:
        raise HTTPException(400, f"action tool must be one of {sorted(_ACTION_TOOLS)}")
    args = payload.get("args")
    if not isinstance(args, dict) or not args:
        raise HTTPException(400, "action args must be a non-empty object")
    extra = set(args) - _ACTION_TOOLS[tool]
    if extra:
        raise HTTPException(400, f"{tool} takes only {sorted(_ACTION_TOOLS[tool])}")
    for k, v in args.items():
        if k == "allDay":
            if not isinstance(v, bool):
                raise HTTPException(400, "allDay must be a boolean")
        elif not isinstance(v, str):
            raise HTTPException(400, f"{k} must be a string")
    if len(json.dumps(args)) > _ACTION_ARGS_MAX:
        raise HTTPException(413, "action args too large")
    pid = payload.get("planId")
    if not isinstance(pid, str) or not _PLAN_ID.fullmatch(pid):
        raise HTTPException(400, "planId must be 1-64 letters, digits, - or _")
    at = payload.get("approvedAt")
    if not isinstance(at, str) or not at.strip() or len(at) > 40:
        raise HTTPException(400, "approvedAt must be the approval time (an ISO string)")


# Phone -> desktop Director Suite calls (kind `director`). The Android app's Rust side runs on the
# phone, where the Director's projects (G:\ai-hub\media) and its model don't exist, so the phone's
# Director page sends each JSON command here and the desktop runs it (pipeline.rs
# InboxAction::Director -> director_remote.rs, which keeps the same allowlist). Only planning and
# bookkeeping commands, plus staging a finished phone upload: nothing renders, approves a final,
# ingests a PC path or opens a file.
DIRECTOR_PHONE_CMDS = frozenset({
    "media_projects", "media_project_create", "media_project_get", "media_project_update",
    "media_manifest_save", "media_chat_log", "director_turn", "media_review_get",
    "media_review_write", "media_deliverables_get", "media_transcript_lines", "media_plan_check",
    "media_intake_status", "media_sides_list", "media_style_get", "media_readiness",
    "media_render_plan", "media_note_add", "media_note_resolve", "media_asset_update",
    # "Talk it through": the PC calls the brief model (Gemini with its own key, or the local model).
    "director_brief_turn",
    # Staging Bin "Add" on the phone: the file was uploaded to the gateway first
    # (director_upload_api.py); the PC moves that finished upload into the project by its id only.
    "media_ingest_upload",
    # Staging Bin thumbnails on the phone: read-only; the PC reads only that project's own
    # working/thumbs/<assetId>.jpg (checked slug and id, never a path; capped under _RESULT_MAX).
    "media_thumb_data",
})
_DIRECTOR_KEYS = {"cmd", "args"}
# A Director turn carries the project's context (brief, assets, timeline, transcript lines).
_DIRECTOR_PAYLOAD_MAX = 256 * 1024
DIRECTOR_DESKTOP_ONLY = "That Director step needs the desktop app on the PC."


def _validate_director_payload(payload: dict) -> None:
    """{cmd, args}: an allowlisted Director command and its arguments object. The desktop checks
    the command again and validates every argument itself."""
    if not set(payload) <= _DIRECTOR_KEYS:
        raise HTTPException(400, f"director keys: {sorted(_DIRECTOR_KEYS)}")
    cmd = payload.get("cmd")
    if not isinstance(cmd, str) or cmd not in DIRECTOR_PHONE_CMDS:
        raise HTTPException(400, DIRECTOR_DESKTOP_ONLY)
    if not isinstance(payload.get("args", {}), dict):
        raise HTTPException(400, "director args must be an object")


@inbox_router.post("/inbox")
def inbox_post(request: Request, data: dict = Body(...)):
    """Queue an item. The answer carries desktopSeenAt / desktopBusy (the same values GET
    /inbox/{id} reports), so the phone can tell at once that no desktop app is running."""
    _ensure_schema()
    kind = str(data.get("kind") or "turn")
    if kind not in _QUEUE_KINDS:
        raise HTTPException(400, "kind must be turn, command, pipeline, playplace, task, action or director")
    payload = data.get("payload") or {}
    if not isinstance(payload, dict):
        raise HTTPException(400, "payload must be an object")
    # Lock-screen quick launch: a lock-screen token only sends plain Tony turns, always marked, so
    # both Tonys answer them without tools and ask for the fingerprint for anything private.
    if getattr(getattr(request, "state", None), "lockscreen", False):
        if kind != "turn":
            raise HTTPException(403, {"code": "LOCKSCREEN", "message": "Unlock your phone for that."})
        payload = {k: v for k, v in payload.items() if k not in ("approved", "delegationApproved", "answering", "capture")}
        payload["lockscreen"] = True
    if kind == "command":
        _validate_command_payload(payload)
    if kind == "task":
        _validate_task_payload(payload)
    if kind == "action":
        _validate_action_payload(payload)
    if kind == "director":
        _validate_director_payload(payload)
    raw = json.dumps(payload)
    if len(raw) > (_DIRECTOR_PAYLOAD_MAX if kind == "director" else _PAYLOAD_MAX):
        # Never truncate: a cut JSON string would poison GET /inbox for every later item.
        raise HTTPException(413, "payload too large")
    qid = uuid.uuid4().hex
    now = time.time()
    with cc._db_lock, cc.db() as c:
        c.execute("INSERT INTO os_queue(id,kind,payload,status,result,created,updated) VALUES(?,?,?,?,?,?,?)", (qid, kind, raw, "pending", None, now, now))
        # No desktop app working the inbox: gateway Tony claims the turn here, so it never reads as
        # unclaimed (the answer says 'running' and desktopBusy, and the phone keeps waiting for Tony).
        taken = gateway_tony.take_on_post(c, qid, kind, payload, now, absent=lambda: _desktop_absent_locked(c, now))
        report = _desktop_report(c, now)
    _notify_queue_change()  # a desktop waiting on GET /inbox?wait= picks it up now
    if taken:
        gateway_tony.kick(qid)
        return {"id": qid, "status": "running", "claimedBy": "gateway", **report}
    return {"id": qid, "status": "pending", **report}


# When the desktop last talked to the inbox (poll, claim or result: `at`) and last finished an item
# (`resultAt`). The phone uses them (with "another item is running") to tell "the desktop is busy
# with an earlier turn" (keep waiting for Tony) from "no desktop app" (fall back to the gateway's
# own agent). In memory, so a restart forgets them.
#
# Restart grace: `at` never starts at 0. The phone counts the desktop alive while desktopBusy or
# while desktopSeenAt is under 15 s old (dispatch.ts desktopAlive, checked on every poll once an
# item has sat pending 12 s), so with 0 an item pending across a gateway restart was cancelled and
# answered from the CLI just before the desktop's next poll claimed it. That poll can come late: the
# desktop retries a down gateway every 15 s (pipeline.rs INBOX_DOWN) plus a refused connect (~2 s on
# Windows), counted from when the gateway starts listening, seconds after this import (later
# imports, NetBird lookup up to 5 s, trading-bridge probe, uvicorn start). The import time alone
# would end the phone's 15 s window before that poll, so a desktop not heard from yet reads alive
# for DESKTOP_RESTART_GRACE_SECS after the start: `at` = start + 15 s, a moment ahead. Harmless (the
# phone only checks the age is under 15 s; the desktop's first call overwrites it). Cost: with no
# desktop app at all, an item sent right after a restart falls back up to ~30 s after the start
# instead of 12 s after it was sent. `resultAt` stays 0: a fresh start never claims "busy".
GATEWAY_STARTED = time.time()
DESKTOP_RESTART_GRACE_SECS = 30.0
_PHONE_ALIVE_WINDOW_SECS = 15.0  # dispatch.ts desktopAlive: desktopSeenAt under 15 s old
_DESKTOP_SEEN: dict[str, float] = {"at": GATEWAY_STARTED + DESKTOP_RESTART_GRACE_SECS - _PHONE_ALIVE_WINDOW_SECS, "resultAt": 0.0}
# The desktop works through the inbox one item at a time and its next poll can be seconds after a
# result, so an item queued behind a finished one still reads "desktop busy" for this long.
DESKTOP_BUSY_GRACE_SECS = 10.0
# A running item reads "desktop busy" only while the desktop running it is still there: seen in
# the last DESKTOP_RUN_SEEN_SECS (or holding a GET /inbox?wait= open). Its lease alone (300 s for
# a turn) would keep a crashed or closed desktop "busy" that long, and the phone would wait for an
# answer that never comes instead of falling back. A working desktop renews its claim every 30 s
# during a run (and every delta and result counts as seen), so 90 s is three renewals of slack.
DESKTOP_RUN_SEEN_SECS = 90.0


def _desktop_seen_at(now: float) -> float:
    """While the desktop holds a GET /inbox?wait= open it is connected right now."""
    return now if _desktop_list_waits > 0 else _DESKTOP_SEEN["at"]


def _desktop_report(c, now: float) -> dict:
    """desktopSeenAt / desktopBusy as POST /inbox and GET /inbox/{id} report them. Busy: an item
    running under a live lease on a desktop seen in the last DESKTOP_RUN_SEEN_SECS, or one gateway
    Tony is answering (its worker renews that lease itself, so a phone turn queued behind it keeps
    waiting for Tony), or one just finished (the desktop's next poll is on the way)."""
    seen_at = _desktop_seen_at(now)
    desktop_recent = 1 if now - seen_at < DESKTOP_RUN_SEEN_SECS else 0
    running = c.execute(
        f"SELECT 1 FROM os_queue WHERE status='running' AND COALESCE(lease_until,0) > ? AND (? OR {gateway_tony.GATEWAY_ROW_SQL}) LIMIT 1",
        (now, desktop_recent),
    ).fetchone() is not None
    return {"desktopSeenAt": seen_at, "desktopBusy": running or now - _DESKTOP_SEEN["resultAt"] < DESKTOP_BUSY_GRACE_SECS}


def _desktop_absent_locked(c, now: float) -> bool:
    """No desktop app is working the inbox, so gateway Tony may answer a phone turn. All of: no GET
    /inbox?wait= open; the desktop not heard from for the phone's alive window less
    gateway_tony.TAKEOVER_LEAD_SECS (the gateway claims a waiting turn just before the phone would
    give up on it); nothing finished in the last DESKTOP_BUSY_GRACE_SECS; and no item running under
    a live desktop lease on a desktop seen in the last DESKTOP_RUN_SEEN_SECS (gateway rows don't
    count). The restart grace keeps the gateway out for its first ~28 s, as it keeps the phone waiting."""
    if _desktop_list_waits > 0:
        return False
    seen = _DESKTOP_SEEN["at"]
    if now - seen <= _PHONE_ALIVE_WINDOW_SECS - gateway_tony.TAKEOVER_LEAD_SECS:
        return False
    if now - _DESKTOP_SEEN["resultAt"] < DESKTOP_BUSY_GRACE_SECS:
        return False
    if now - seen >= DESKTOP_RUN_SEEN_SECS:
        return True  # a lease left by a desktop gone this long is no desktop at all (_desktop_report agrees)
    return c.execute(
        f"SELECT 1 FROM os_queue WHERE status='running' AND COALESCE(lease_until,0) > ? AND NOT {gateway_tony.GATEWAY_ROW_SQL} LIMIT 1",
        (now,),
    ).fetchone() is None


# ── Long-polls: GET /inbox?wait=W (the desktop) and GET /inbox/{id}?wait=W&after=S (the phone) ──
#
# A waiting request is an async route: it sleeps on the event loop (never in a worker thread, so
# it can't starve the threadpool, and never under cc._db_lock) and re-checks the database with a
# short threadpool call each time it wakes. Every route that changes os_queue wakes all waiters
# right after its commit (_notify_queue_change); whatever changes with time alone (a lease or a
# TTL running out) or behind the gateway's back is caught by the re-check every _WAIT_TICK_SECS.
# A client that hangs up ends its wait at once.
WAIT_MAX_SECS = 25.0
_WAIT_TICK_SECS = 0.25
_waiters_lock = threading.Lock()
_waiters: set[tuple[asyncio.AbstractEventLoop, asyncio.Event]] = set()
_desktop_list_waits = 0  # open GET /inbox?wait= calls


def _wait_secs(wait: float) -> float:
    """The `wait` query parameter clamped to 0..WAIT_MAX_SECS (NaN and negatives: 0)."""
    return min(float(wait), WAIT_MAX_SECS) if wait > 0 else 0.0


def _count_list_wait(step: int) -> None:
    global _desktop_list_waits
    with _waiters_lock:
        _desktop_list_waits += step


def _notify_queue_change() -> None:
    """Wake every open long-poll. Call after an os_queue write has committed; any thread."""
    with _waiters_lock:
        targets = list(_waiters)
    for loop, ev in targets:
        try:
            loop.call_soon_threadsafe(ev.set)
        except RuntimeError:  # that loop has closed
            pass


async def _long_wait(request: Request, secs: float, ready: Callable[[], bool]) -> bool:
    """Wait until `ready()` (a short sync DB check, run in the threadpool) is true or `secs` have
    passed. False when the client hung up meanwhile (its answer would go nowhere)."""
    loop = asyncio.get_running_loop()
    woken = asyncio.Event()
    gone = asyncio.Event()
    entry = (loop, woken)

    async def watch_disconnect() -> None:
        # request.is_disconnected() never sees a hang-up behind the BaseHTTPMiddleware stack; a
        # pending receive() does (a GET's body message comes first, then only the disconnect).
        try:
            for _ in range(64):
                if (await request.receive()).get("type") == "http.disconnect":
                    gone.set()
                    woken.set()
                    return
        except Exception:
            return

    watcher = asyncio.create_task(watch_disconnect())
    with _waiters_lock:
        _waiters.add(entry)
    deadline = loop.time() + secs
    try:
        while True:
            woken.clear()  # before the check: a change committed during it wakes the next wait
            if gone.is_set():
                return False
            if await run_in_threadpool(ready):
                return True
            left = deadline - loop.time()
            if left <= 0:
                return True
            try:
                await asyncio.wait_for(woken.wait(), min(_WAIT_TICK_SECS, left))
            except asyncio.TimeoutError:
                pass
    finally:
        with _waiters_lock:
            _waiters.discard(entry)
        watcher.cancel()


async def _ensure_schema_async() -> None:
    if str(cc.DB_PATH) not in _schema_ready:
        await run_in_threadpool(_ensure_schema)


_LISTABLE = "status='pending' OR (status='running' AND COALESCE(lease_until,0) <= ?)"


def _list_items() -> list[dict]:
    now = time.time()
    with cc._db_lock, cc.db() as c:
        _sweep_expired(c, now)
        rows = c.execute(f"SELECT * FROM os_queue WHERE {_LISTABLE} ORDER BY created LIMIT 10", (now,)).fetchall()
    return [_queue_row(r, with_result=False) for r in rows]


def _listable_probe() -> bool:
    """Lock-free (WAL read): might GET /inbox list anything now?"""
    with cc.db() as c:
        return c.execute(f"SELECT 1 FROM os_queue WHERE {_LISTABLE} LIMIT 1", (time.time(),)).fetchone() is not None


@inbox_router.get("/inbox")
async def inbox_pending(request: Request, wait: float = 0.0):
    """The desktop app polls this: pending items plus running items whose lease ran out.
    It claims each (POST /inbox/{id}/claim) and answers with POST /inbox/{id}/result.

    `wait` (0..25 s, default 0 = answer at once): with nothing listable, hold the request until
    something is or `wait` passes. `waited` says how long it held (its presence tells the desktop
    this gateway long-polls). While it is held the desktop counts as seen now."""
    await _ensure_schema_async()
    _DESKTOP_SEEN["at"] = time.time()
    items = await run_in_threadpool(_list_items)
    secs = _wait_secs(wait)
    waited = 0.0
    if not items and secs > 0:
        found: list[dict] = []

        def ready() -> bool:
            if _listable_probe():
                # Listed after a sweep: an item past its TTL turns `expired` and doesn't end the wait.
                found[:] = _list_items()
            return bool(found)

        started = time.monotonic()
        _count_list_wait(1)
        try:
            await _long_wait(request, secs, ready)
        finally:
            _count_list_wait(-1)
            _DESKTOP_SEEN["at"] = time.time()  # connected until now
        waited = time.monotonic() - started
        items = found
    return {"items": items, "waited": round(waited, 3)}


def _item_view(qid: str) -> dict:
    now = time.time()
    with cc._db_lock, cc.db() as c:
        _sweep_expired(c, now)
        r = c.execute("SELECT * FROM os_queue WHERE id=?", (qid,)).fetchone()
        report = _desktop_report(c, now)
    if not r:
        raise HTTPException(404, "Not found")
    return {**_queue_row(r, with_result=True), **report}


def _item_moved(qid: str, status: str, after: int) -> bool:
    """Lock-free (WAL read): should a long-poll on `qid` that began at `status` return now?"""
    now = time.time()
    with cc.db() as c:
        r = c.execute("SELECT kind, status, created, lease_until, COALESCE(partial_seq,0) AS pseq FROM os_queue WHERE id=?", (qid,)).fetchone()
    if r is None or r["status"] != status or r["status"] not in ("pending", "running") or r["pseq"] > after:
        return True
    # Past its TTL: the read that follows sweeps it to `expired`, a change the phone must see now.
    lease_live = r["status"] == "running" and _num(r["lease_until"]) > now
    return now - _num(r["created"], now) > _queue_ttl(r["kind"]) and not lease_live


@inbox_router.get("/inbox/{qid}")
async def inbox_get(qid: str, request: Request, wait: float = 0.0, after: int = -1):
    """One item for the phone: status, result, the streamed answer so far (`partial`, `partialSeq`)
    and desktopSeenAt / desktopBusy, all as of the moment it answers.

    `wait` (0..25 s, default 0 = at once) holds the request until the item is finished, its status
    changes (e.g. pending -> running), partialSeq exceeds `after` (default -1), or `wait` passes."""
    await _ensure_schema_async()
    out = await run_in_threadpool(_item_view, qid)
    secs = _wait_secs(wait)
    status = out["status"]
    if secs > 0 and status in ("pending", "running") and out["partialSeq"] <= after:
        if await _long_wait(request, secs, lambda: _item_moved(qid, status, after)):
            out = await run_in_threadpool(_item_view, qid)
    return out


@inbox_router.post("/inbox/{qid}/claim")
def inbox_claim(qid: str, data: Optional[dict] = Body(None)):
    """Claim an item for `lease_secs` (1..900, default 300). 409 when it isn't claimable
    (already running under a live lease, finished or expired). The holder renews its lease by
    claiming again with its `claim_token`."""
    _ensure_schema()
    data = data or {}
    lease = data.get("lease_secs", LEASE_DEFAULT_SECS)
    if isinstance(lease, bool) or not isinstance(lease, (int, float)) or not 1 <= lease <= LEASE_MAX_SECS:
        raise HTTPException(400, f"lease_secs must be 1..{LEASE_MAX_SECS}")
    token = data.get("claim_token")
    token = token if isinstance(token, str) and token else None
    now = time.time()
    _DESKTOP_SEEN["at"] = now  # only the desktop claims; a lease renewal mid-turn counts too
    with cc._db_lock, cc.db() as c:
        _sweep_expired(c, now)
        r = c.execute("SELECT * FROM os_queue WHERE id=?", (qid,)).fetchone()
        if not r:
            raise HTTPException(404, "Not found")
        renew = bool(token and r["status"] == "running" and r["claim_token"] and hmac.compare_digest(token.encode(), str(r["claim_token"]).encode()))
        claimable = r["status"] == "pending" or (r["status"] == "running" and (renew or _num(r["lease_until"]) <= now))
        if not claimable:
            raise HTTPException(409, f"not claimable (status {r['status']})")
        new_token = token if renew else uuid.uuid4().hex
        claimed_at = r["claimed_at"] if renew and r["claimed_at"] else now
        lease_until = now + float(lease)
        cur = c.execute(
            "UPDATE os_queue SET status='running', claimed_at=?, lease_until=?, claim_token=?, updated=? WHERE id=? AND status=? AND COALESCE(claim_token,'')=?",
            (claimed_at, lease_until, new_token, now, qid, r["status"], r["claim_token"] or ""),
        )
        if not cur.rowcount:
            raise HTTPException(409, "claimed by someone else")
    _notify_queue_change()  # the phone's long-poll sees pending -> running
    return {"id": qid, "kind": r["kind"], "payload": _loads(r["payload"], {}), "status": "running",
            "claim_token": new_token, "claimed_at": claimed_at, "lease_until": lease_until}


@inbox_router.post("/inbox/{qid}/result")
def inbox_result(qid: str, data: dict = Body(...)):
    """{ok, result | error, claim_token?}. With a token it must be the current claim's (a
    superseded claimer gets 409); without one it is accepted as before (older desktop builds)."""
    _ensure_schema()
    ok = data.get("ok", True) is not False
    token = data.get("claim_token")
    body = {k: v for k, v in data.items() if k != "claim_token"}
    raw = json.dumps(body)
    if len(raw) > _RESULT_MAX:
        ok = False
        raw = json.dumps({"ok": False, "error": f"desktop result too large ({len(raw)} bytes)"})
    now = time.time()
    _DESKTOP_SEEN["at"] = now  # only the desktop answers
    with cc._db_lock, cc.db() as c:
        r = c.execute("SELECT status, claim_token FROM os_queue WHERE id=?", (qid,)).fetchone()
        if not r:
            raise HTTPException(404, "Not found")
        if isinstance(token, str) and token and r["claim_token"] and not hmac.compare_digest(token.encode(), str(r["claim_token"]).encode()):
            raise HTTPException(409, "claim superseded")
        if r["status"] == "cancelled":
            raise HTTPException(409, "cancelled")  # the phone took it back; it ran elsewhere
        c.execute(
            "UPDATE os_queue SET status=?, result=?, lease_until=NULL, updated=? WHERE id=?",
            ("done" if ok else "error", raw, now, qid),
        )
    _DESKTOP_SEEN["resultAt"] = now
    _notify_queue_change()
    return {"ok": True}


PARTIAL_MAX_BYTES = 64 * 1024


def _token_is(sent: Any, stored: Any) -> bool:
    return isinstance(sent, str) and bool(sent) and bool(stored) and hmac.compare_digest(sent.encode(), str(stored).encode())


def _append_partial(partial: str, text: str) -> tuple[str, bool]:
    """`partial` + `text` within PARTIAL_MAX_BYTES of UTF-8; False when text was dropped. Past
    the cap the text is cut at a character boundary, which leaves under 4 bytes of room; that
    counts as full, so nothing after a cut is ever appended (the stored text has no gaps)."""
    text = text.encode("utf-8", "replace").decode("utf-8")  # a lone surrogate can't be stored
    room = PARTIAL_MAX_BYTES - len(partial.encode("utf-8"))
    raw = text.encode("utf-8")
    if not raw:
        return partial, True
    if room < 4:
        return partial, False
    if len(raw) <= room:
        return partial + text, True
    return partial + raw[:room].decode("utf-8", "ignore"), False


@inbox_router.post("/inbox/{qid}/delta")
def inbox_delta(qid: str, data: dict = Body(...)):
    """Tony's answer while it is being written, so the phone can show and speak it early:
    {claim_token, seq, text}. Only the current claim of a `running` item streams (409 otherwise,
    404 unknown). `seq` counts from 1: seq == partialSeq + 1 appends `text`; seq <= partialSeq is
    a 200 no-op (a retry is safe); a gap is 409. The stored text is capped at PARTIAL_MAX_BYTES:
    past it a delta is still accepted (its seq counts) but its text is dropped. A later claim of
    an item an earlier claim already streamed into gets 409 (the phone never sees two attempts
    spliced together); its /result still lands. The final /result stays the authoritative answer."""
    _ensure_schema()
    now = time.time()
    _DESKTOP_SEEN["at"] = now  # only the desktop streams
    token, seq, text = data.get("claim_token"), data.get("seq"), data.get("text")
    if isinstance(seq, bool) or not isinstance(seq, int) or seq < 1:
        raise HTTPException(400, "seq must be an integer from 1")
    text = "" if text is None else text
    if not isinstance(text, str):
        raise HTTPException(400, "text must be a string")
    with cc._db_lock, cc.db() as c:
        r = c.execute("SELECT status, claim_token, partial, partial_seq, partial_token FROM os_queue WHERE id=?", (qid,)).fetchone()
        if not r:
            raise HTTPException(404, "Not found")
        if r["status"] != "running":
            raise HTTPException(409, f"not running (status {r['status']})")
        if not _token_is(token, r["claim_token"]):
            raise HTTPException(409, "not the current claim")
        have = int(r["partial_seq"] or 0)
        if have and r["partial_token"] != token:
            raise HTTPException(409, "an earlier claim streamed this item")
        if seq <= have:
            return {"ok": True, "partialSeq": have, "duplicate": True}
        if seq != have + 1:
            raise HTTPException(409, f"expected seq {have + 1}")
        partial, kept = _append_partial(r["partial"] or "", text)
        c.execute(
            "UPDATE os_queue SET partial=?, partial_seq=?, partial_token=?, updated=? WHERE id=?",
            (partial, seq, token, now, qid),
        )
    _notify_queue_change()  # the phone's long-poll returns with the new text
    return {"ok": True, "partialSeq": seq, **({} if kept else {"truncated": True})}


CANCELLED_ERROR = "cancelled before the desktop picked it up"


@inbox_router.post("/inbox/{qid}/cancel")
def inbox_cancel(qid: str):
    """The phone takes back an item no desktop picked up, before it runs that turn anywhere else
    (so a desktop that starts later never runs it a second time). Atomic: only a `pending` item
    (never claimed) becomes `cancelled` (terminal: never offered by GET /inbox, never claimable).
    A claimed one is refused even after its lease ran out: a lapsed lease doesn't prove the
    desktop stopped, and its late result would then contradict the cancel. 409 when claimed,
    finished or expired; 404 when unknown. Cancelling twice is not an error.

    No CLI while gateway Tony runs: the phone cancels only to answer the turn on the CLI, so while
    gateway Tony is enabled and started a pending chat turn it may answer (gateway_tony.eligible: not
    a capture) is claimed for gateway Tony in this transaction instead (busy or not: it waits for
    the one worker, in order), and the answer is 409, so the phone keeps waiting for Tony. With
    gateway Tony off or not started, or for any other item, a cancel is a cancel."""
    _ensure_schema()
    now = time.time()
    with cc._db_lock, cc.db() as c:
        _sweep_expired(c, now)
        r = c.execute("SELECT status, kind, payload FROM os_queue WHERE id=?", (qid,)).fetchone()
        if not r:
            raise HTTPException(404, "Not found")
        if r["status"] == "cancelled":
            return {"id": qid, "status": "cancelled"}
        taken = r["status"] == "pending" and gateway_tony.take_on_cancel(c, qid, r["kind"], _loads(r["payload"], None), now)
        if not taken:
            cur = c.execute(
                "UPDATE os_queue SET status='cancelled', result=?, lease_until=NULL, updated=? "
                "WHERE id=? AND status='pending'",
                (json.dumps({"ok": False, "error": CANCELLED_ERROR}), now, qid),
            )
            if not cur.rowcount:
                raise HTTPException(409, f"not cancellable (status {r['status']})")
    _notify_queue_change()
    if taken:  # outside the transaction, so the claim is committed
        gateway_tony.kick(qid)
        raise HTTPException(409, "taken by gateway Tony")
    return {"id": qid, "status": "cancelled"}


# ── The phone's kill switch: engage the PC's lockdown (mobile pass, unit 0) ──
#
# POST /api/os/lockdown {engage?: true, source?: str}. Behind the gateway token like every phone
# route (server.ZeroTrustMiddleware; a lock-screen token never reaches it). The gateway never
# writes os.json or os-state.json itself: the desktop's OsState holds os.json in memory and would
# overwrite either. Instead the request rides the inbox as a `command` item {killSwitch: true}
# that the desktop claims and applies through security_lockdown_engage's own path (audited there
# with source "phone", alerted, mirrored to os-state.json, which this gateway's outbound checks
# read). This route waits for the desktop's answer so the phone only ever shows the PC's state:
#   200 {engaged: true, killSwitch: true}           the PC confirmed the lockdown
#   202 {engaged: false, pending: true}             the PC claimed it and is applying it
#   403 {code: PC_ONLY}                             turning it off: only on the PC (its PIN)
#   502 {code: PC_REFUSED}                          the PC answered with an error
#   503 {code: PC_UNREACHABLE}                      no desktop app is working the inbox
#   504 {code: PC_NO_ANSWER}                        it didn't pick it up in time (taken back)
# A request the PC never claimed is cancelled, so it can't engage later behind the phone's back.
LOCKDOWN_PC_ONLY = "PC_ONLY"
LOCKDOWN_OFF_LINE = "Turn the kill switch off on the PC: it needs your PIN there."
LOCKDOWN_UNREACHABLE_LINE = "Can't reach the PC (the desktop app isn't answering). The lockdown is NOT on."
LOCKDOWN_NO_ANSWER_LINE = "The PC didn't pick it up in time. The lockdown is NOT on."
LOCKDOWN_WAIT_SECS = 12.0
_LOCKDOWN_SOURCE_MAX = 60


def _lockdown_audit(event: str, severity: str, outcome: str, detail: dict) -> None:
    """One line in the security audit chain (source "phone"). Never fails the request."""
    try:
        import security_api  # lazy: security_api is heavy and imports nothing from here

        security_api.audit(event, severity, outcome, None, "phone", detail)
    except Exception as e:  # an unwritable audit dir must not stop the lockdown
        log.warning("lockdown audit %s failed: %s", event, e)


def _lockdown_device(request: Request) -> str:
    dev = getattr(getattr(request, "state", None), "cc_device", None)
    return str(dev.get("id") or "shared") if isinstance(dev, dict) else "local"


def _lockdown_queue(source: str, device: str) -> Optional[str]:
    """Queue the engage command for the desktop; None when no desktop app is working the inbox."""
    _ensure_schema()
    now = time.time()
    payload = {"killSwitch": True, "lockdownSource": source, "lockdownDevice": device}
    with cc._db_lock, cc.db() as c:
        if _desktop_absent_locked(c, now) and now - _desktop_seen_at(now) >= _PHONE_ALIVE_WINDOW_SECS:
            return None
        qid = uuid.uuid4().hex
        c.execute(
            "INSERT INTO os_queue(id,kind,payload,status,result,created,updated) VALUES(?,?,?,?,?,?,?)",
            (qid, "command", json.dumps(payload), "pending", None, now, now),
        )
    _notify_queue_change()
    return qid


def _lockdown_state(qid: str) -> tuple[str, Any]:
    with cc.db() as c:
        r = c.execute("SELECT status, result FROM os_queue WHERE id=?", (qid,)).fetchone()
    return (r["status"], _loads(r["result"], None)) if r else ("missing", None)


def _lockdown_take_back(qid: str) -> bool:
    """Cancel the request if the desktop never claimed it. True when it was taken back."""
    now = time.time()
    with cc._db_lock, cc.db() as c:
        cur = c.execute(
            "UPDATE os_queue SET status='cancelled', result=?, lease_until=NULL, updated=? WHERE id=? AND status='pending'",
            (json.dumps({"ok": False, "error": CANCELLED_ERROR}), now, qid),
        )
        taken = bool(cur.rowcount)
    if taken:
        _notify_queue_change()
    return taken


@inbox_router.post("/lockdown")
async def lockdown_engage(request: Request, data: Optional[dict] = Body(None)):
    """The phone's kill switch: engage the PC's outbound lockdown (engage only; see above)."""
    data = data if isinstance(data, dict) else {}
    device = _lockdown_device(request)
    raw_source = data.get("source")
    source = (raw_source if isinstance(raw_source, str) and raw_source.strip() else "phone kill switch").strip()[:_LOCKDOWN_SOURCE_MAX]
    if data.get("engage", True) is not True:
        await run_in_threadpool(_lockdown_audit, "kill_switch_refused", "warn", "failure", {"reason": "turning the kill switch off needs the PC", "device": device, "via": source})
        raise HTTPException(403, {"code": LOCKDOWN_PC_ONLY, "message": LOCKDOWN_OFF_LINE})
    qid = await run_in_threadpool(_lockdown_queue, source, device)
    if qid is None:
        await run_in_threadpool(_lockdown_audit, "kill_switch_request", "warn", "failure", {"reason": "PC unreachable", "device": device, "via": source})
        raise HTTPException(503, {"code": "PC_UNREACHABLE", "message": LOCKDOWN_UNREACHABLE_LINE})
    await run_in_threadpool(_lockdown_audit, "kill_switch_request", "info", "info", {"reason": "phone asked the PC to engage the lockdown", "device": device, "via": source, "id": qid})
    loop = asyncio.get_running_loop()
    deadline = loop.time() + LOCKDOWN_WAIT_SECS
    status, result = await run_in_threadpool(_lockdown_state, qid)
    while status in ("pending", "running") and loop.time() < deadline:
        seen = status
        here = await _long_wait(request, max(0.0, deadline - loop.time()), lambda: _lockdown_state(qid)[0] != seen)
        status, result = await run_in_threadpool(_lockdown_state, qid)
        if not here:
            break  # the phone hung up: an unclaimed request is taken back below
    if status == "pending":
        if await run_in_threadpool(_lockdown_take_back, qid):
            await run_in_threadpool(_lockdown_audit, "kill_switch_request", "warn", "failure", {"reason": "the PC didn't pick it up in time", "device": device, "via": source, "id": qid})
            raise HTTPException(504, {"code": "PC_NO_ANSWER", "message": LOCKDOWN_NO_ANSWER_LINE, "id": qid})
        status, result = await run_in_threadpool(_lockdown_state, qid)  # claimed or answered meanwhile
    return _lockdown_answer(qid, status, result)


def _lockdown_answer(qid: str, status: str, result: Any):
    """The route's answer for the request's final queue state (see the table above)."""
    if status == "done":
        body = result.get("result") if isinstance(result, dict) and isinstance(result.get("result"), dict) else (result if isinstance(result, dict) else {})
        if body.get("killSwitch") is True:
            return {"engaged": True, "killSwitch": True, "id": qid}
        raise HTTPException(502, {"code": "PC_REFUSED", "message": "The PC answered but the lockdown isn't on.", "id": qid})
    if status == "error":
        err = result.get("error") if isinstance(result, dict) else None
        raise HTTPException(502, {"code": "PC_REFUSED", "message": f"The PC couldn't engage the lockdown: {err or 'unknown error'}", "id": qid})
    if status in ("pending", "running"):
        # Claimed: the PC is applying it. The phone re-reads the PC's real state.
        from starlette.responses import JSONResponse

        return JSONResponse({"engaged": False, "pending": True, "id": qid}, status_code=202)
    raise HTTPException(504, {"code": "PC_NO_ANSWER", "message": LOCKDOWN_NO_ANSWER_LINE, "id": qid})


# ── Task mirror (desktop TaskEnvelopes → phone status on demand) ────────────
#
# The desktop's tasks.db is the source of truth; it PUTs a snapshot here on every transition
# (best-effort). The phone reads GET /api/tasks?active=1 and listens for {type:"task"} on the
# comms WebSocket.

TASK_STATUSES = {"queued", "prompting", "designing", "coding", "review_ready", "failed"}
TASK_TERMINAL = {"review_ready", "failed"}
TASK_SNAPSHOT_MAX = 16 * 1024
TASK_MIRROR_KEEP = 500
_TASK_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$")


def _task_id(task_id: str) -> str:
    if not _TASK_ID.match(task_id or ""):
        raise HTTPException(400, "bad task id")
    return task_id


@tasks_router.put("/{task_id}")
def task_mirror_put(task_id: str, request: Request, snapshot: dict = Body(...)):
    """Upsert one envelope snapshot (the request body, at most 16 KB). Localhost only."""
    cc.require_loopback(request)
    _ensure_schema()
    _task_id(task_id)
    if snapshot.get("task_id") not in (None, task_id):
        raise HTTPException(400, "task_id in the body does not match the path")
    status = snapshot.get("status")
    if status is not None and status not in TASK_STATUSES:
        raise HTTPException(400, f"status must be one of {sorted(TASK_STATUSES)}")
    snap = {**snapshot, "task_id": task_id}
    raw = json.dumps(snap, ensure_ascii=False)
    if len(raw.encode("utf-8")) > TASK_SNAPSHOT_MAX:
        raise HTTPException(413, f"snapshot is limited to {TASK_SNAPSHOT_MAX} bytes")
    now = time.time()
    with cc._db_lock, cc.db() as c:
        c.execute(
            "INSERT INTO task_mirror(task_id,snapshot,updated_at) VALUES(?,?,?) "
            "ON CONFLICT(task_id) DO UPDATE SET snapshot=excluded.snapshot, updated_at=excluded.updated_at",
            (task_id, raw, now),
        )
        c.execute(
            "DELETE FROM task_mirror WHERE task_id NOT IN (SELECT task_id FROM task_mirror ORDER BY updated_at DESC LIMIT ?)",
            (TASK_MIRROR_KEEP,),
        )
    _broadcast(_mirror_view(snap, now) | {"type": "task", "task_id": task_id})
    return {"ok": True, "task_id": task_id, "mirrored_at": now}


def _mirror_view(snap: dict, mirrored_at: float) -> dict:
    """A stored snapshot as served: the envelope's own ``updated_at`` (epoch MILLISECONDS, set
    by the desktop) is kept; the gateway's write time goes under ``mirrored_at`` (seconds).
    A snapshot without ``updated_at`` gets the write time in ms so readers see one unit."""
    out = {**snap, "mirrored_at": mirrored_at}
    if not isinstance(out.get("updated_at"), (int, float)):
        out["updated_at"] = int(mirrored_at * 1000)
    return out


@tasks_router.get("")
def task_mirror_list(active: int = 0, limit: int = Query(50, ge=1, le=200)):
    _ensure_schema()
    with cc.db() as c:
        rows = c.execute("SELECT * FROM task_mirror ORDER BY updated_at DESC").fetchall()
    out = []
    for r in rows:
        snap = _loads(r["snapshot"], None)
        if not isinstance(snap, dict):
            continue
        if active and snap.get("status") in TASK_TERMINAL:
            continue
        out.append(_mirror_view(snap, r["updated_at"]))
        if len(out) >= limit:
            break
    return {"items": out, "now": time.time()}


@tasks_router.get("/{task_id}")
def task_mirror_get(task_id: str):
    _ensure_schema()
    _task_id(task_id)
    with cc.db() as c:
        r = c.execute("SELECT * FROM task_mirror WHERE task_id=?", (task_id,)).fetchone()
    snap = _loads(r["snapshot"], None) if r else None
    if not isinstance(snap, dict):
        raise HTTPException(404, "Not found")
    return _mirror_view(snap, r["updated_at"])


# ── Spotify OAuth callback relay (dev only) ─────────────────────────────────
#
# Spotify redirects to http://127.0.0.1:1420/callback. In a packaged build the
# desktop app listens there itself; under `tauri dev` Vite owns :1420 and
# proxies /callback here, and the app polls /pending for its one-time result.

spotify_router = APIRouter(prefix="/api/spotify", tags=["spotify"])

_SPOTIFY_STATE = re.compile(r"^[A-Za-z0-9_-]{32,128}$")
_SPOTIFY_CODE = re.compile(r"^[A-Za-z0-9_.~-]{1,2048}$")
_SPOTIFY_TTL = 300.0
_SPOTIFY_MAX = 50
_spotify_lock = threading.Lock()
_spotify_results: dict[str, tuple[float, dict]] = {}


def spotify_store(state: str, result: dict, now: Optional[float] = None) -> None:
    now = time.time() if now is None else now
    with _spotify_lock:
        for k in [k for k, (ts, _) in _spotify_results.items() if now - ts > _SPOTIFY_TTL]:
            del _spotify_results[k]
        while len(_spotify_results) >= _SPOTIFY_MAX:
            del _spotify_results[min(_spotify_results, key=lambda k: _spotify_results[k][0])]
        _spotify_results[state] = (now, result)


def spotify_take(state: str, now: Optional[float] = None) -> dict:
    """One-time: the stored result for `state` (then forgotten), else {"pending": True}."""
    now = time.time() if now is None else now
    with _spotify_lock:
        hit = _spotify_results.pop(state, None)
    if hit is None or now - hit[0] > _SPOTIFY_TTL:
        return {"pending": True}
    return hit[1]


def _spotify_page(message: str, status: int = 200) -> HTMLResponse:
    body = ("<!doctype html><meta charset=\"utf-8\"><title>Spotify</title>"
            "<body style=\"font-family:system-ui;background:#0b0d11;color:#e6e6e6;display:grid;place-items:center;height:100vh;margin:0\">"
            f"<p>{message}</p></body>")
    return HTMLResponse(body, status_code=status, headers={"Cache-Control": "no-store"})


@spotify_router.get("/callback", response_class=HTMLResponse)
def spotify_callback(state: str = "", code: str = "", error: str = ""):
    if not _SPOTIFY_STATE.match(state) or not (code or error):
        return _spotify_page("This Spotify sign-in link isn't valid — press Connect again in Settings.", 400)
    if code:
        if not _SPOTIFY_CODE.match(code):
            return _spotify_page("Spotify sent an unexpected reply — press Connect again in Settings.", 400)
        spotify_store(state, {"code": code})
        return _spotify_page("Spotify connected — you can close this tab.")
    spotify_store(state, {"error": re.sub(r"[^A-Za-z0-9_]", "", error)[:60] or "unknown"})
    return _spotify_page("Spotify wasn't connected — you can close this tab.")


@spotify_router.get("/pending")
def spotify_pending(state: str = ""):
    if not _SPOTIFY_STATE.match(state):
        raise HTTPException(400, "invalid state")
    return spotify_take(state)


class _RedactSpotifyCode(logging.Filter):
    """Keep the OAuth code out of uvicorn's access log."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) >= 3 and isinstance(args[2], str) and args[2].startswith("/api/spotify/callback"):
            record.args = args[:2] + (re.sub(r"([?&]code=)[^&]*", r"\1[redacted]", args[2]),) + args[3:]
        return True


logging.getLogger("uvicorn.access").addFilter(_RedactSpotifyCode())


# ── Gateway Tony's hand-over (gateway_tony.py runs the worker; server.py's lifespan starts it) ──

def _desktop_absent_now() -> bool:
    _ensure_schema()
    with cc.db() as c:  # lock-free WAL read
        return _desktop_absent_locked(c, time.time())


def _configure_gateway_tony() -> None:
    """The worker wakes the phone's long-polls after its writes and asks this module whether a
    desktop is here; it never touches _DESKTOP_SEEN."""
    gateway_tony.configure(notify=_notify_queue_change, absent=_desktop_absent_now, ensure_schema=_ensure_schema)


_configure_gateway_tony()


# ── Local model library (D:\ drive scan → LM Studio / Bionic) ───────────────

models_router = APIRouter(prefix="/api/models", tags=["models"])

# Section 20.14: every root is configurable (os.pathsep-separated env vars, read at call time);
# the defaults are the folders that exist on this machine. Nothing here is ever deleted.
#   CC_MODEL_DIRS     flat roots: each sub-folder is one model
#   CC_LMSTUDIO_DIRS  LM Studio / Bionic libraries (<publisher>/<model>); the first is the one
#                     GGUF folders are junctioned into (also CC_LMSTUDIO_DIR)
#   CC_HF_CACHES      Hugging Face hub caches (models--<org>--<name>); HF_HUB_CACHE / HF_HOME too
_DEFAULT_MODEL_DIRS = [r"D:\AI Models Productivity", r"D:\AI Models Media and Vision", r"D:\ai model voices", r"D:\Ai Uncensored Models"]
# Bionic's downloadsFolder (moved to C: 2026-11-25; the D: models are junctioned in under local-d
# and lmstudio-community), then the old D: library.
_DEFAULT_LMSTUDIO_DIRS = [str(Path.home() / ".lmstudio" / "models"), r"D:\LM Studio"]
_DEFAULT_HF_CACHES = [str(Path.home() / ".cache" / "huggingface" / "hub"), r"D:\HuggingFace\hub", r"G:\ai-hub\models\faster-whisper"]
LINK_PUBLISHER = "local-d"


def _env_paths(name: str) -> list[str]:
    return [p.strip() for p in os.environ.get(name, "").split(os.pathsep) if p.strip()]


def _dedupe(paths: list[str]) -> list[str]:
    seen, out = set(), []
    for p in paths:
        k = os.path.normcase(os.path.normpath(p))
        if k not in seen:
            seen.add(k)
            out.append(p)
    return out


def model_dirs() -> list[str]:
    return _dedupe(_env_paths("CC_MODEL_DIRS") or _DEFAULT_MODEL_DIRS)


def lmstudio_dirs() -> list[str]:
    first = os.environ.get("CC_LMSTUDIO_DIR", "").strip()
    return _dedupe(([first] if first else []) + (_env_paths("CC_LMSTUDIO_DIRS") or _DEFAULT_LMSTUDIO_DIRS))


def hf_caches() -> list[str]:
    hub = []
    if os.environ.get("HF_HUB_CACHE", "").strip():
        hub.append(os.environ["HF_HUB_CACHE"].strip())
    if os.environ.get("HF_HOME", "").strip():
        hub.append(str(Path(os.environ["HF_HOME"].strip()) / "hub"))
    return _dedupe(hub + (_env_paths("CC_HF_CACHES") or _DEFAULT_HF_CACHES))


def lmstudio_dir() -> Path:
    """Where GGUF folders are junctioned in (the first LM Studio library)."""
    return Path(lmstudio_dirs()[0])


# Back-compat module names (read once at import; the scan itself re-reads the env).
MODEL_DIRS = model_dirs()
LMSTUDIO_DIR = lmstudio_dir()


def _drive(p: str) -> str:
    d = os.path.splitdrive(p)[0]
    return d.upper() if d else ""


def model_roots() -> list[dict]:
    """Every configured root with its kind, drive and whether it exists (C:, D:, G:, F: …)."""
    rows = [("models", p) for p in model_dirs()] + [("lmstudio", p) for p in lmstudio_dirs()] + [("hf-cache", p) for p in hf_caches()]

    def exists(p: str) -> bool:
        try:
            return Path(p).is_dir()
        except OSError:  # an unreadable root reads as missing, never fails the listing
            return False

    return [{"path": p, "kind": k, "drive": _drive(p), "exists": exists(p)} for k, p in rows]
_WEIGHT_EXT = {".gguf": "gguf", ".safetensors": "safetensors", ".bin": "pytorch-bin", ".pth": "pytorch", ".pt": "pytorch", ".onnx": "onnx", ".ckpt": "checkpoint", ".msgpack": "flax", ".h5": "tensorflow", ".npz": "numpy", ".tflite": "tflite"}


def _category(name: str) -> str:
    n = name.lower()
    if any(k in n for k in ("embed", "bge-", "minilm", "e5-", "gte-")):
        return "Embedding Models"
    if any(k in n for k in ("whisper", "kokoro", "xtts", "parler", "tts", "wav2vec", "pyannote", "vits", "distil-large", "speech")):
        return "Voice STT / TTS Models"
    if any(k in n for k in ("-vl", "vl-", "pixtral", "florence", "moondream", "ocr", "docling", "yolo", "sdxl", "stable-audio", "musicgen", "vision", "llava")):
        return "Vision & Media Models"
    return "Productivity & Coding LLMs"


def _scan_folder(d: Path, lms: Optional[Path] = None) -> dict:
    files, size, formats, ggufs, partial, index_only = 0, 0, set(), [], False, False
    for root, dirs, names in os.walk(d):
        dirs[:] = [x for x in dirs if x != ".git"]  # a git-lfs checkout's own objects aren't weights
        for n in names:
            if n.lower().endswith((".safetensors.index.json", ".bin.index.json")):
                index_only = True
            p = Path(root) / n
            try:
                sz = p.stat().st_size
            except OSError:
                continue
            files += 1
            size += sz
            ext = p.suffix.lower()
            if ext in (".part", ".incomplete", ".tmp") or (len(p.name) >= 64 and all(c in "0123456789abcdef" for c in p.name[:64]) and sz > 5_000_000):
                partial = True
            if ext in _WEIGHT_EXT and sz > 5_000_000:
                formats.add(_WEIGHT_EXT[ext])
                if ext == ".gguf" and not n.lower().startswith("mmproj"):
                    ggufs.append({"file": str(p.relative_to(d)), "gb": round(sz / 1e9, 2)})
    lms = lms or lmstudio_dir()
    linked = (lms / LINK_PUBLISHER / d.name).exists()
    in_lms = any(str(d).lower().startswith(x.lower()) for x in lmstudio_dirs())
    status = "gguf" if ggufs else ("partial-download" if partial else ("needs-conversion" if formats else ("unknown-format" if size > 500_000_000 else "incomplete")))
    # A weights index (model.safetensors.index.json) with no shard next to it: the config and
    # tokenizer came down, the weights never did (e.g. Hermes-3-Llama-3.1-8B's git-lfs clone).
    shards_missing = index_only and not formats and not ggufs
    return {
        "name": d.name, "path": str(d), "category": _category(d.name), "sizeGb": round(size / 1e9, 2), "files": files,
        "formats": sorted(formats), "ggufs": ggufs, "status": status,
        "lmstudioLoadable": bool(ggufs), "registered": linked or in_lms, "drive": _drive(str(d)),
        "note": "No weight files: only the config, tokenizer and the weights index came down (the shards are missing)" if shards_missing and status == "incomplete" else {"gguf": "Loadable in LM Studio / Bionic", "needs-conversion": "Hugging Face weights — convert to GGUF (or use with a Python runtime) to load in Bionic", "incomplete": "No weight files — download looks unfinished", "unknown-format": "Large files in a format the scanner doesn't recognize", "partial-download": "Interrupted Hugging Face download (.part / cache blobs) — resume it with `hf download`"}[status],
    }


@models_router.get("/local-scan")
def local_scan():
    import os as _os  # noqa: F401  (os.walk via module-level import below)
    return scan_models()


def _real(p: Path) -> str:
    try:
        return os.path.normcase(os.path.realpath(p))
    except OSError:
        return os.path.normcase(str(p))


def scan_models() -> dict:
    """The whole library: flat model roots, every LM Studio library (C: and D:), the Hugging Face
    caches. A folder reached twice (a junction into another root) is listed once. One unreadable
    root (permissions, a dead junction, a drive that went away mid-scan) never fails the scan:
    it is skipped with a note in `errors` (and on its `roots` row)."""
    out, seen = [], set()
    errors: list[dict] = []
    lms = lmstudio_dir()

    def add(d: Path, root: str, **extra):
        k = _real(d)
        if k in seen:
            return
        seen.add(k)
        out.append({**_scan_folder(d, lms), "root": root, **extra})

    def each_root(kind: str, bases: list[str], scan) -> None:
        for base in bases:
            mark = len(out)
            try:
                b = Path(base)
                if b.is_dir():
                    scan(b, base)
            except OSError as e:
                for row in out[mark:]:  # a half-scanned root is dropped whole
                    seen.discard(_real(Path(row["path"])))
                del out[mark:]
                errors.append({"root": base, "kind": kind, "error": f"{type(e).__name__}: {e}"[:300]})

    def flat(b: Path, base: str) -> None:
        for d in sorted(b.iterdir()):
            if d.is_dir():
                add(d, base)

    each_root("models", model_dirs(), flat)

    # The LM Studio / Bionic libraries (already loadable); local-d only holds junctions to the above.
    def lmstudio(b: Path, base: str) -> None:
        for pub in sorted(b.iterdir()):
            if pub.is_dir() and pub.name != LINK_PUBLISHER:
                for d in sorted(pub.iterdir()):
                    if d.is_dir():
                        add(d, base, registered=True)

    each_root("lmstudio", lmstudio_dirs(), lmstudio)

    # Hugging Face caches: models--<org>--<name>, scanned through their snapshots (the blobs are
    # hash-named and would read as a partial download).
    def hf(b: Path, base: str) -> None:
        for d in sorted(b.glob("models--*")):
            snaps = d / "snapshots"
            if not snaps.is_dir():
                continue
            k = _real(d)
            if k in seen:
                continue
            seen.add(k)
            row = _scan_folder(snaps, lms)
            if any(p.suffix in (".incomplete", ".part") for p in (d / "blobs").glob("*")) and row["status"] != "gguf":
                row.update(status="partial-download", note="Interrupted Hugging Face download (.part / cache blobs) — resume it with `hf download`")
            name = d.name[len("models--"):].replace("--", "/")
            out.append({**row, "name": name, "path": str(d), "category": _category(name), "drive": _drive(str(d)), "root": base})

    each_root("hf-cache", hf_caches(), hf)
    groups: dict[str, list] = {}
    for m in out:
        groups.setdefault(m["category"], []).append(m)
    roots = model_roots()
    for r in roots:
        err = next((e["error"] for e in errors if e["root"] == r["path"] and e["kind"] == r["kind"]), None)
        if err:
            r["error"] = err
    return {"dirs": model_dirs(), "lmstudioDir": str(lms), "lmstudioDirs": lmstudio_dirs(), "hfCaches": hf_caches(), "roots": roots,
            "drives": sorted({r["drive"] for r in roots if r["exists"] and r["drive"]}), "count": len(out), "groups": groups, "errors": errors, "scannedAt": time.time()}


@models_router.post("/sync-lmstudio")
def sync_lmstudio():
    r"""Link every GGUF folder from the D:\ model dirs into Bionic's library
    (LMSTUDIO_DIR\local-d\<folder>) with a directory junction — no copying."""
    import subprocess
    linked, skipped, errors = [], [], []
    target_root = lmstudio_dir() / LINK_PUBLISHER
    target_root.mkdir(parents=True, exist_ok=True)
    for base in model_dirs():
        b = Path(base)
        if not b.is_dir():
            continue
        for d in sorted(b.iterdir()):
            if not d.is_dir() or not any(p.suffix.lower() == ".gguf" for p in d.rglob("*.gguf")):
                continue
            link = target_root / d.name
            if link.exists():
                skipped.append(d.name)
                continue
            r = subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(d)], capture_output=True, text=True)
            (linked if r.returncode == 0 else errors).append(d.name if r.returncode == 0 else f"{d.name}: {(r.stderr or r.stdout).strip()[:120]}")
    return {"linked": linked, "alreadyLinked": skipped, "errors": errors, "folder": str(target_root),
            "next": "Bionic picks new folders up on its next model-list refresh (or restart Bionic)."}
