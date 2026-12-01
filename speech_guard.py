"""Sensitive data rule (section pass, "The bottle"): secrets are shown on screen, never spoken.

The gateway's copy of the rule, applied by language_hub_api.py's POST /api/cc/lang/tts before any
engine (ElevenLabs in the cloud, Kokoro, XTTS) gets the text, whatever client sent it. The same
rules live in Rust (src-tauri/src/commands/speech_guard.rs) and the webview
(src/features/voice/speech-guard.ts); all three are tested against one case list,
"command center/src-tauri/tests/fixtures/speech_guard_cases.json".

Replaced: Luhn-valid card numbers ("the card ending in 1111"), the value after PIN / code / CVV /
password ("on your screen"), passport / licence / health card / SIN / SSN / ID numbers ("on your
screen", or "the number on your screen" for a bare SSN, a Luhn-valid 123 456 782 SIN or an Ontario
licence), and account numbers / IBANs ("the one ending in 6789"). Never replaced: phone numbers,
times, dates, prices, invoice / order / tracking / booking numbers, and dev talk. Markdown around a
trigger or value never hides it. No setting turns it off. Only the KINDS removed are ever logged.
"""
from __future__ import annotations

import re

__all__ = ["luhn", "speech_redact", "speech_safe"]

SCREEN = "on your screen"


def luhn(digits: str) -> bool:
    if not digits or not digits.isascii() or not digits.isdigit():
        return False
    total = 0
    for i, ch in enumerate(reversed(digits)):
        d = ord(ch) - 48
        if i % 2 == 1:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


def _last4(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "", s)[-4:]


def _digits(s: str) -> int:
    return sum(1 for c in s if "0" <= c <= "9")


def _alnum_at(s: str, i: int) -> bool:
    return i < len(s) and s[i].isalnum()


def _alnum_before(s: str, i: int) -> bool:
    return i > 0 and s[i - 1].isalnum()


def _splice(s: str, hits: list[tuple[int, int, str]]) -> str:
    out, at = [], 0
    for a, b, w in hits:
        out.append(s[at:a])
        out.append(w)
        at = b
    out.append(s[at:])
    return "".join(out)


def _strip_emphasis(s: str) -> str:
    """Emphasis and code markers out: *, `, ~ always, _ at a word's edge (snake_case stays)."""
    out = []
    for i, c in enumerate(s):
        if c in "*`~":
            continue
        if c == "_" and (not _alnum_before(s, i) or not _alnum_at(s, i + 1)):
            continue
        out.append(c)
    return "".join(out)


# ── Cards ────────────────────────────────────────────────────────────────────

_CARD_SHAPES = [[4, 4, 4, 4, 3], [4, 4, 4, 4], [4, 6, 5], [4, 6, 4]]
# An invoice / order / booking ... number: the keyword is attached to it. Never a keyword further back.
_NOT_A_CARD = re.compile(r"\b(?:invoice|order|tracking|reference|ref|confirmation|conf|receipt|ticket|booking|shipment|parcel|waybill|serial|isbn|upc|po)(?:\s+(?:number|num|no\.?)|\s*#)?\s*[:#]?\s*$", re.I)
_RUN = re.compile(r"[0-9]+(?:[ -][0-9]+)*")
_GROUP = re.compile(r"[0-9]+")


def _redact_cards(s: str, kinds: list[str]) -> str:
    hits = []
    for m in _RUN.finditer(s):
        start, end = m.start(), m.end()
        if _alnum_before(s, start) or _alnum_at(s, end):
            continue
        groups = [(start + g.start(), start + g.end()) for g in _GROUP.finditer(m.group())]
        ln = lambda k: groups[k][1] - groups[k][0]  # noqa: E731
        i = 0
        while i < len(groups):
            j = None
            if 13 <= ln(i) <= 19:
                j = i
            else:
                for shape in _CARD_SHAPES:
                    if i + len(shape) <= len(groups) and all(ln(i + k) == n for k, n in enumerate(shape)):
                        j = i + len(shape) - 1
                        break
            if j is not None:
                a, b = groups[i][0], groups[j][1]
                digits = re.sub(r"[^0-9]", "", s[a:b])
                if luhn(digits) and not _NOT_A_CARD.search(s[max(0, a - 40):a]):
                    hits.append((a, b, f"the card ending in {_last4(digits)}"))
                    kinds.append("card")
                    i = j + 1
                    continue
            i += 1
    return _splice(s, hits)


# ── Keyword-led secrets: PINs / codes, passwords, IDs, accounts ──────────────

_WORD = r"[A-Za-z][A-Za-z0-9_'’-]*"
_NUM = r"(?P<num>\s+(?:number|num|no\.?|ending(?:\s+in)?)|\s*#)?"
_MANY = r"(?P<mw>(?:[\s,]+" + _WORD + r"){1,6}?(?:\s*,)?(?:\s+(?:is|was|will\s+be)\b\s*:?|\s*[:=]))"
_ONE = r"\s+(?:for|to|on)\s+(?:the\s+|your\s+|my\s+|our\s+)?(?P<fw>[A-Za-z][A-Za-z0-9_'’.-]*)"
_REST = r"(?:\s*,)?(?P<ex>\s*(?:'s|’s)\b|\s+(?:is|was|will\s+be|would\s+be|should\s+be|reads)\b\s*:?|\s*[:=]|\s*[-—–]\s|\s*[—–(])?-?\s*(?:(?:still|now|just|currently)\s+)?(?:#\s*)?"
_FILLER_MANY = _NUM + "(?:" + _MANY + "|" + _ONE + ")?" + _REST
_FILLER_ONE = _NUM + "(?:" + _ONE + ")?" + _REST

_TRIGGERS = [
    ("account", re.compile(r"\b(?:bank\s+account|account|acct|chequing|checking|savings|routing|iban|card\s+number)\b" + _FILLER_ONE, re.I)),
    ("id", re.compile(r"\b(?:passport|driver'?s\s+licen[cs]e|licen[cs]e|health\s+card|health\s+number|ohip|social\s+insurance|social\s+security|ssn|(?:government|national|personal|member|student|employee|tax)\s+id)\b" + _FILLER_ONE, re.I)),
    ("sin", re.compile(r"\bsin\b" + _FILLER_MANY, re.I)),
    # A bare "ID" (case-sensitive): only with "is" / ":" / "number" ("Task ID 1234 is done" stays).
    ("idBare", re.compile(r"\bID\b" + _FILLER_ONE)),
    ("password", re.compile(r"\b(?:wi-?fi\s+passwords?|passwords?|passphrases?|passwd|pwd|pw)\b" + _FILLER_MANY, re.I)),
    ("secret", re.compile(r"\b(?:pins?|passcodes?|cvv2|cvv|cvc|otp|codes?)\b" + _FILLER_MANY, re.I)),
]

_EXEMPT_BEFORE = re.compile(r"\b(?:postal|zip|caller|area|country|error|status|http|exit|return|source|promo|discount|coupon|dress|qr|bar|morse|colou?r|tax|product|course|class|airport|station|language|booking|confirmation|reference|ref|tracking|order|flight|fare|seat|invoice|ticket|reservation|record|locator|transaction|shipment|parcel|session|request|job|item|sku|model|style)[\s-]*$", re.I)
_EXEMPT_BEFORE_ID = re.compile(r"\b(?:task|process|issue|pr|pull\s+request|commit|build|run|thread|message|chat|kanban|card)[\s-]*$", re.I)
_NOT_A_PLACE = set("line lines branch file files commit page step task issue ticket pr row column port version chapter slide item level".split())
_DATE = re.compile(r"^(?:[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}|[0-9]{1,2}/[0-9]{1,2}/[0-9]{2,4}|[0-9]{1,2}:[0-9]{2})(?![0-9])")
_UNIT_AFTER = re.compile(r"^\s+(?:lines?|users?|items?|files?|times?|errors?|tests?|percent|ms|seconds?|minutes?|hours?|days?|weeks?|months?|years?|bytes?|kb|mb|gb|views?|people|dollars?|bucks)\b", re.I)
_LIST_NEXT = re.compile(r"^(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or|&)\s+)")
_SECRET_VAL = re.compile(r"^(?:[0-9]+(?:[ -][0-9]{1,6})*|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)")
_SIN_VAL = re.compile(r"^[0-9]{3}[ -]?[0-9]{3}[ -]?[0-9]{3}")
_ID_VAL = re.compile(r"^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?: [0-9]+)*(?: [A-Z]{1,2}\b)?")
_IBAN = re.compile(r"^[A-Z]{2}[0-9]{2}(?: ?[A-Z0-9]{1,4}){3,8}\b")
_ACCT_VAL = re.compile(r"^[0-9]+(?:[ -][0-9]+)*")
_QUOTED = re.compile(r"^[\"'“‘]([^\"'”’]{1,63})[\"'”’]")

_STOP = set((
    "on in the a an your my his her our their it this that not none no yes also too very still now wrong correct right weak strong set reset saved stored required "
    "needed missing invalid valid ok okay fine good bad new old same different ready safe secure hidden shown visible below above here there long short easy hard due "
    "blank empty case sensitive about for and or but if when so manager protected expires changes works is was").split())

_KIND_OF = {"secret": "pin/code", "password": "password", "id": "id", "sin": "id", "idBare": "id", "account": "account"}


def _common_word(tok: str) -> bool:
    low = tok.lower()
    return bool(re.fullmatch(r"[A-Za-z]+", tok)) and (low in _STOP or (len(low) > 4 and any(low.endswith(e) for e in ("ed", "ing", "ly", "able"))))


def _looks_secret(tok: str) -> bool:
    return any(c.isdigit() or not (c.isalnum() or c in "'-") for c in tok) or any(c.isupper() for c in tok[1:])


def _quoted(rest: str) -> int | None:
    m = _QUOTED.match(rest)
    return len(m.group()) if m else None


def _token(kind: str, rest: str, explicit: bool, introduced: bool, upper: bool):
    """One value after a trigger: (length, replacement), or None (nothing secret there)."""
    counted = lambda n: bool(_UNIT_AFTER.match(rest[n:]))  # noqa: E731
    if kind == "secret":
        q = _quoted(rest)
        if q and _digits(rest[:q]) > 0:
            return q, SCREEN
        if _DATE.match(rest):
            return None
        m = _SECRET_VAL.match(rest)
        if not m:
            return None
        t = m.group()
        alnum = len(re.sub(r"[^A-Za-z0-9]", "", t))
        return (len(t), SCREEN) if alnum >= 3 and _digits(t) > 0 and not _alnum_at(rest, len(t)) and not counted(len(t)) else None
    if kind == "password":
        q = _quoted(rest)
        if q:
            return q, SCREEN
        parts = re.split(r"\s", rest, maxsplit=1)
        tok = re.sub(r"[.,!?;:)\]]+$", "", parts[0] if parts else "")
        if not tok or not any(c.isalnum() for c in tok):
            return None
        secret = (not _common_word(tok)) if explicit else (_looks_secret(tok) and not _common_word(tok))
        return (len(tok), SCREEN) if secret else None
    if kind == "sin":
        if not introduced and not upper:
            return None
        m = _SIN_VAL.match(rest)
        if not m:
            return None
        n = len(m.group())
        joined = re.match(r"^[ -][0-9]", rest[n:]) is not None
        return (n, SCREEN) if not _alnum_at(rest, n) and not joined else None
    if kind in ("id", "idBare"):
        if (kind == "idBare" and not introduced) or _DATE.match(rest):
            return None
        m = _ID_VAL.match(rest)
        if not m:
            return None
        t = m.group()
        # A trailing letter code only rides along after digits ("1234 567 890 AB").
        sp = t.rfind(" ")
        if sp > 0 and re.fullmatch(r"[A-Z]+", t[sp + 1:]) and not re.search(r"[0-9]$", t[:sp]):
            t = t[:sp]
        first = re.split(r"[ -]", t)[0]
        return (len(t), SCREEN) if _digits(t) >= 4 and _digits(first) > 0 and not counted(len(t)) else None
    # account
    m = _IBAN.match(rest)
    if m:
        return len(m.group()), f"the one ending in {_last4(m.group())}"
    m = _ACCT_VAL.match(rest)
    if not m:
        return None
    n = len(m.group())
    if _digits(m.group()) < 5 or _alnum_at(rest, n) or counted(n):
        return None
    # "account 12345 users": without "is" / ":" / "number", a word straight after means a count.
    if not introduced and re.match(r"^\s+[a-z]", rest[n:]):
        return None
    return n, f"the one ending in {_last4(m.group())}"


def _redact_keywords(text: str, kinds: list[str]) -> str:
    s = text
    for kind, trig in _TRIGGERS:
        hits = []
        last_end = 0
        for c in trig.finditer(s):
            start, end = c.start(), c.end()
            if start < last_end:
                continue
            before = s[max(0, start - 24):start]
            if kind not in ("password", "account") and _EXEMPT_BEFORE.search(before):
                continue
            if kind in ("id", "idBare") and _EXEMPT_BEFORE_ID.search(before):
                continue
            g = c.groupdict()
            if g.get("fw") is not None and g["fw"].lower() in _NOT_A_PLACE:
                continue
            explicit = g.get("ex") is not None
            introduced = explicit or g.get("mw") is not None or g.get("num") is not None
            upper = c.group().startswith("SIN")
            t = _token(kind, s[end:], explicit, introduced, upper)
            while t:
                hits.append((end, end + t[0], t[1]))
                last_end = end + t[0]
                kinds.append(_KIND_OF[kind])
                sep = _LIST_NEXT.match(s[last_end:]) if kind != "password" else None
                if not sep:
                    break
                end = last_end + len(sep.group())
                t = _token(kind, s[end:], explicit, introduced, upper)
        s = _splice(s, hits)
    return s


# ── Bare ID shapes ───────────────────────────────────────────────────────────

_BARE = [
    (re.compile(r"[0-9]{3}-[0-9]{2}-[0-9]{4}"), False),
    (re.compile(r"[0-9]{3}[ -][0-9]{3}[ -][0-9]{3}"), True),
    (re.compile(r"[A-Z][0-9]{4}[ -]?[0-9]{5}[ -]?[0-9]{5}"), False),
]


def _isolated(s: str, a: int, b: int) -> bool:
    joined_before = a >= 2 and s[a - 1] in " -" and s[a - 2].isdigit() and s[a - 2].isascii()
    joined_after = re.match(r"^[ -][0-9]", s[b:b + 2]) is not None
    return not _alnum_before(s, a) and not _alnum_at(s, b) and not joined_before and not joined_after


def _redact_bare_ids(text: str, kinds: list[str]) -> str:
    s = text
    for rx, needs_luhn in _BARE:
        hits = []
        for m in rx.finditer(s):
            a, b = m.start(), m.end()
            if not _isolated(s, a, b) or (needs_luhn and not luhn(re.sub(r"[ -]", "", m.group()))):
                continue
            hits.append((a, b, "the number on your screen"))
            kinds.append("id")
        s = _splice(s, hits)
    return s


def speech_redact(text: str) -> tuple[str, list[str]]:
    """The text with every secret replaced, and the kinds taken out (never values). Nothing
    sensitive: the text comes back exactly as given; otherwise without emphasis / code markers."""
    kinds: list[str] = []
    s = _redact_bare_ids(_redact_keywords(_redact_cards(_strip_emphasis(text), kinds), kinds), kinds)
    return (s if kinds else text), kinds


def speech_safe(text: str) -> str:
    """What a TTS engine may hear. Logs the kinds removed (never the values)."""
    s, kinds = speech_redact(text)
    if kinds:
        print(f"[tts] sensitive data kept off speech: {', '.join(kinds)}", flush=True)
    return s
