"""Lock-screen quick launch (phone fixes): what a turn from the S22's lock screen may do.

The phone can open Tony, Language Hub live translate or Tony Vision over the lock screen without
unlocking. Those calls carry a lock-screen token (device_registry scope "lockscreen"), never the
phone's full gateway token, and the gateway holds them to:

  * `allowed(method, path)`: a short list of routes (send a Tony turn and wait for it, speech in and
    out, the Language Hub translator). Anything else answers 403 LOCKSCREEN.
  * Every inbox item they post is a plain turn marked `lockscreen: true`, so the desktop's Tony runs
    it with no tools, no delegation and no message recall, and gateway Tony checks `private_ask`.
  * `private_ask(text)`: messages, email, calendar, money, the vault, trading and contacts need the
    fingerprint first. The answer is UNLOCK_LINE with `needsUnlock`, and the phone asks for it.

Pure apart from the regexes; tests in tests/test_lockscreen.py.
"""
from __future__ import annotations

import re
from typing import Any

SCOPE = "lockscreen"

UNLOCK_LINE = "That one's private, Nic. Touch the fingerprint sensor and I'll pick it up from there."

_QID = r"[0-9a-f]{32}"
_ROUTES: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (m, re.compile(p))
    for m, p in (
        # Tony: send the turn, wait for it, cancel it.
        ("POST", r"/api/os/inbox"),
        ("GET", rf"/api/os/inbox/{_QID}"),
        ("POST", rf"/api/os/inbox/{_QID}/cancel"),
        # Speech in and out (the upload path; the live stream is a WebSocket with its own check).
        ("POST", r"/api/cc/lang/stt"),
        ("POST", r"/api/cc/lang/tts"),
        ("GET", r"/api/cc/lang/voice/engines"),
        # Language Hub live translate (reads only: the phrase library stays behind the unlock).
        ("POST", r"/api/cc/lang/llm"),
        ("GET", r"/api/cc/lang/status"),
        ("GET", r"/api/cc/lang/settings/[A-Za-z0-9_.-]{1,64}"),
    )
)


def allowed(method: str, path: str) -> bool:
    """A lock-screen token may call this route. Pure."""
    m = (method or "").upper()
    p = (path or "").rstrip("/") or "/"
    return any(m == rm and rx.fullmatch(p) for rm, rx in _ROUTES)


def _norm(text: Any) -> str:
    """Lower case, letters / digits / `$` kept, other punctuation dropped, spaces collapsed."""
    kept = "".join(ch.lower() if ch.isalnum() or ch == "$" else (" " if ch.isspace() else "") for ch in str(text or ""))
    return " ".join(kept.split())


# Same lists as the phone's `lockscreenPrivate` (features/quick/private.ts) and the desktop's
# `lockscreen_private` (agents.rs). Keep the three in step; each has the same test cases.
_PRIVATE: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (kind, re.compile(p))
    for kind, p in (
        ("messages", r"\b(?:messages?|texts?|texted|sms|whatsapp|dms?|voicemails?|missed calls?|call log|reply to|text (?:him|her|them|back)|message (?:him|her|them)|read (?:me )?(?:my|the) (?:latest|last|new))\b"),
        ("messages", r"\bwhat did \w+(?: \w+)? (?:say|send|text|write)\b"),
        ("email", r"\b(?:gmail|inbox|e ?mails?|my mail)\b"),
        ("calendar", r"\b(?:my (?:google )?calendar|google calendar|my agenda|my schedule|bookings?|auditions?)\b"),
        ("finance", r"\b(?:finances?|money|receipts?|invoices?|invoic(?:e|ed|ing)|cheques?|checks? (?:from|to)|hst|gst|income|salary|wages?|paycheck|paycheque|bank(?:ing)?|accounts? balance|balance|expenses?|bookkeeping|taxe?s|budget(?:s|ing)?|refunds?|reimburse\w*|owe[sd]?|debts?|loans?|mortgage|rent|credit card|debit card|spent|spend|paid|unpaid|commissions?|payments?)\b"),
        ("finance", r"\$\s?\d"),
        ("vault", r"\b(?:vault|passwords?|passport|sin number|social insurance|id documents?|licen[cs]e number)\b"),
        ("trading", r"\b(?:trades?|trading|stocks?|shares|portfolio|(?:my|open) positions?|(?:buy|sell|limit|stop|open|my) orders?|ibkr|interactive brokers|options? (?:chain|contract)|p ?and ?l|pnl|watchlist|kill switch|buy \d|sell \d)\b"),
        ("contacts", r"\b(?:contacts?|phone ?book|phone numbers?|(?:his|her|their) (?:number|address|email)|address (?:of|for)|call (?:him|her|them|mom|dad)|ring \w+)\b"),
    )
)


def private_ask(text: Any) -> str | None:
    """Why a lock-screen line needs the fingerprint first ("messages", "finance" ...), else None. Pure."""
    n = _norm(text)
    if not n:
        return None
    for kind, rx in _PRIVATE:
        if rx.search(n):
            return kind
    return None


def is_lockscreen(payload: Any) -> bool:
    return isinstance(payload, dict) and payload.get("lockscreen") is True
