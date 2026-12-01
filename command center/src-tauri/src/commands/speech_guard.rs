//! Sensitive data rule (section pass, "The bottle"): secrets are shown on screen, never spoken.
//! Speaking one would send it to ElevenLabs (cloud) or Kokoro, so every line bound for a TTS engine
//! goes through `speech_safe` first (`elevenlabs::synthesize_as` and `voice::synth_local`, next to
//! `honesty::speech_clean`). The on-screen text is never touched. The webview's `speech-guard.ts`
//! and the gateway's `speech_guard.py` apply the same rules; all three are tested against one case
//! list, `tests/fixtures/speech_guard_cases.json`.
//!
//! What is replaced, and with what:
//!   * card numbers: a Luhn-valid 13-19 digit run, contiguous or grouped like a card (4-4-4-4,
//!     4-4-4-4-3, 4-6-5, 4-6-4) -> "the card ending in 1111". Not when "invoice", "order",
//!     "tracking", "booking" ... is attached to it ("Invoice 4111...", "order number 4111...").
//!   * PINs / codes: the token after "PIN", "passcode", "CVV", "security code", "door code",
//!     "code" ... when it has a digit -> "on your screen" ("Your PIN is on your screen"), also
//!     after up to six words and an "is" ("Your PIN for the front door is 4821").
//!     "zip code", "promo code", "error code", "the code on line 42", dates ... are left alone.
//!   * passwords: the token after "password" / "passphrase" / "pw" -> "on your screen". After
//!     "is" / ":" any non-everyday word counts ("is swordfish"); otherwise it must look like a secret.
//!   * ID numbers: the token after "passport", "licence", "health card", "OHIP", "SIN", "SSN",
//!     "social insurance", "employee ID" ... (4+ digits) -> "on your screen". A bare "ID" only
//!     with "is" / ":" / "number" ("Task ID 1234 is done" stays). A bare SSN (123-45-6789), a
//!     Luhn-valid SIN written 123 456 782, or an Ontario licence -> "the number on your screen".
//!   * account numbers: 5+ digits (or an IBAN) after "account", "acct", "chequing", "savings",
//!     "routing", "IBAN", "card number" -> "the one ending in 6789".
//!
//! Markdown around a trigger or value ("**PIN:** `4821`") never hides it: matching runs on a copy
//! without emphasis / code markers, whatever the honesty `tts_clean` switch says.
//! Phone numbers (Nic says them aloud normally), times, dates, prices, invoice / order / booking
//! numbers are never redacted. This is a safety rule: no setting turns it off. Only the KINDS of
//! what was taken out are ever logged, never the values.

use regex::Regex;
use std::sync::OnceLock;

/// The text with every secret replaced, and the kinds taken out (for a debug line: never values).
/// Nothing sensitive: the text comes back exactly as given. Something sensitive: it comes back
/// without emphasis / code markers, so markdown can never wrap a value past the rule.
pub fn speech_redact(text: &str) -> (String, Vec<&'static str>) {
    let mut kinds = Vec::new();
    let s = strip_emphasis(text);
    let s = redact_cards(&s, &mut kinds);
    let s = redact_keywords(&s, &mut kinds);
    let s = redact_bare_ids(&s, &mut kinds);
    if kinds.is_empty() {
        (text.to_string(), kinds)
    } else {
        (s, kinds)
    }
}

/// `speech_redact` for a TTS call: the safe text, with a kinds-only log line when anything went.
pub fn speech_safe(text: &str) -> String {
    let (s, kinds) = speech_redact(text);
    if !kinds.is_empty() {
        eprintln!("[tts] sensitive data kept off speech: {}", kinds.join(", "));
    }
    s
}

fn re(cell: &'static OnceLock<Regex>, pat: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pat).unwrap())
}

fn luhn(digits: &str) -> bool {
    let mut sum = 0u32;
    for (i, c) in digits.bytes().rev().enumerate() {
        let mut d = u32::from(c - b'0');
        if i % 2 == 1 {
            d *= 2;
            if d > 9 {
                d -= 9;
            }
        }
        sum += d;
    }
    !digits.is_empty() && sum % 10 == 0
}

fn last4(s: &str) -> String {
    let d: Vec<char> = s.chars().filter(char::is_ascii_alphanumeric).collect();
    d[d.len().saturating_sub(4)..].iter().collect()
}

fn digit_count(s: &str) -> usize {
    s.bytes().filter(u8::is_ascii_digit).count()
}

/// Replace byte ranges (sorted, non-overlapping) in `s`.
fn splice(s: &str, hits: Vec<(usize, usize, String)>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut at = 0;
    for (a, b, with) in hits {
        out.push_str(&s[at..a]);
        out.push_str(&with);
        at = b;
    }
    out.push_str(&s[at..]);
    out
}

/// The last `n` bytes of `s[..end]`, cut on a char boundary.
fn tail(s: &str, end: usize, n: usize) -> &str {
    let mut a = end.saturating_sub(n);
    while !s.is_char_boundary(a) {
        a += 1;
    }
    &s[a..end]
}

fn alnum_at(s: &str, i: usize) -> bool {
    s[i..].chars().next().is_some_and(char::is_alphanumeric)
}

fn alnum_before(s: &str, i: usize) -> bool {
    s[..i].chars().next_back().is_some_and(char::is_alphanumeric)
}

/// Emphasis and code markers out: `*`, `` ` ``, `~` always, `_` at a word's edge (snake_case stays).
fn strip_emphasis(s: &str) -> String {
    let cs: Vec<char> = s.chars().collect();
    let alnum = |i: Option<usize>| i.and_then(|i| cs.get(i)).is_some_and(|c| c.is_alphanumeric());
    cs.iter()
        .enumerate()
        .filter(|&(i, &c)| !(matches!(c, '*' | '`' | '~') || (c == '_' && (!alnum(i.checked_sub(1)) || !alnum(Some(i + 1))))))
        .map(|(_, c)| *c)
        .collect()
}

// ── Cards ───────────────────────────────────────────────────────────────────

const CARD_SHAPES: [&[usize]; 4] = [&[4, 4, 4, 4, 3], &[4, 4, 4, 4], &[4, 6, 5], &[4, 6, 4]];

/// An invoice / order / booking ... number: the keyword is attached to it ("Invoice 4111...",
/// "order number 4111...", "Order #4111...", "ref: 4111..."). A keyword further back never counts.
fn not_a_card(s: &str, at: usize) -> bool {
    static KW: OnceLock<Regex> = OnceLock::new();
    re(&KW, r"(?i)\b(?:invoice|order|tracking|reference|ref|confirmation|conf|receipt|ticket|booking|shipment|parcel|waybill|serial|isbn|upc|po)(?:\s+(?:number|num|no\.?)|\s*#)?\s*[:#]?\s*$").is_match(tail(s, at, 40))
}

fn redact_cards(s: &str, kinds: &mut Vec<&'static str>) -> String {
    static RUN: OnceLock<Regex> = OnceLock::new();
    static GROUP: OnceLock<Regex> = OnceLock::new();
    let run = re(&RUN, r"[0-9]+(?:[ -][0-9]+)*");
    let group = re(&GROUP, r"[0-9]+");
    let mut hits = Vec::new();
    for m in run.find_iter(s) {
        if alnum_before(s, m.start()) || alnum_at(s, m.end()) {
            continue;
        }
        let groups: Vec<(usize, usize)> = group.find_iter(m.as_str()).map(|g| (m.start() + g.start(), m.start() + g.end())).collect();
        let mut i = 0;
        while i < groups.len() {
            let len = |k: usize| groups[k].1 - groups[k].0;
            let mut found = None;
            if (13..=19).contains(&len(i)) {
                found = Some(i);
            } else {
                for shape in CARD_SHAPES {
                    if i + shape.len() <= groups.len() && shape.iter().enumerate().all(|(k, n)| len(i + k) == *n) {
                        found = Some(i + shape.len() - 1);
                        break;
                    }
                }
            }
            if let Some(j) = found {
                let (a, b) = (groups[i].0, groups[j].1);
                let digits: String = s[a..b].chars().filter(char::is_ascii_digit).collect();
                if luhn(&digits) && !not_a_card(s, a) {
                    hits.push((a, b, format!("the card ending in {}", last4(&digits))));
                    kinds.push("card");
                    i = j + 1;
                    continue;
                }
            }
            i += 1;
        }
    }
    splice(s, hits)
}

// ── Keyword-led secrets: PINs / codes, passwords, IDs, accounts ─────────────

#[derive(Clone, Copy, PartialEq)]
enum Kw {
    Secret,
    Password,
    Id,
    Sin,
    IdBare,
    Account,
}

const WORD: &str = r"[A-Za-z][A-Za-z0-9_'’-]*";
/// "number" / "no." / "#" / "ending in" right after the trigger (`num` set).
const NUM: &str = r"(?P<num>\s+(?:number|num|no\.?|ending(?:\s+in)?)|\s*#)?";
/// "for the alarm", "to the gate": one word, the value may follow straight on.
const ONE: &str = r"\s+(?:for|to|on)\s+(?:the\s+|your\s+|my\s+|our\s+)?(?P<fw>[A-Za-z][A-Za-z0-9_'’.-]*)";
const REST: &str = r"(?:\s*,)?(?P<ex>\s*(?:'s|’s)\b|\s+(?:is|was|will\s+be|would\s+be|should\s+be|reads)\b\s*:?|\s*[:=]|\s*[-—–]\s|\s*[—–(])?-?\s*(?:(?:still|now|just|currently)\s+)?(?:#\s*)?";

/// After the trigger word. `many`: also up to six words, then an explicit "is" / ":" ("PIN for
/// the front door is", "PIN, which you set last week, is"): PINs / codes, passwords and SINs only.
fn filler(many: bool) -> String {
    if many {
        format!(r"{NUM}(?:(?P<mw>(?:[\s,]+{WORD}){{1,6}}?(?:\s*,)?(?:\s+(?:is|was|will\s+be)\b\s*:?|\s*[:=]))|{ONE})?{REST}")
    } else {
        format!("{NUM}(?:{ONE})?{REST}")
    }
}

fn triggers() -> &'static [(Kw, Regex)] {
    static T: OnceLock<Vec<(Kw, Regex)>> = OnceLock::new();
    T.get_or_init(|| {
        [
            (Kw::Account, r"(?i)\b(?:bank\s+account|account|acct|chequing|checking|savings|routing|iban|card\s+number)\b", false),
            (Kw::Id, r"(?i)\b(?:passport|driver'?s\s+licen[cs]e|licen[cs]e|health\s+card|health\s+number|ohip|social\s+insurance|social\s+security|ssn|(?:government|national|personal|member|student|employee|tax)\s+id)\b", false),
            (Kw::Sin, r"(?i)\bsin\b", true),
            // A bare "ID" (case-sensitive): only with "is" / ":" / "number" ("Task ID 1234 is done" stays).
            (Kw::IdBare, r"\bID\b", false),
            (Kw::Password, r"(?i)\b(?:wi-?fi\s+passwords?|passwords?|passphrases?|passwd|pwd|pw)\b", true),
            (Kw::Secret, r"(?i)\b(?:pins?|passcodes?|cvv2|cvv|cvc|otp|codes?)\b", true),
        ]
        .into_iter()
        .map(|(k, p, many)| (k, Regex::new(&format!("{p}{}", filler(many))).unwrap()))
        .collect()
    })
}

/// "zip code", "promo code", "error 404 code", "booking ID" ...: not secrets. For IDs also dev
/// and agent talk ("Task ID 1234", "Process ID 12345"); a card PIN is still a PIN.
fn exempt_before(kind: Kw, s: &str, at: usize) -> bool {
    static CODE: OnceLock<Regex> = OnceLock::new();
    static ID: OnceLock<Regex> = OnceLock::new();
    let before = tail(s, at, 24);
    let code = re(&CODE, r"(?i)\b(?:postal|zip|caller|area|country|error|status|http|exit|return|source|promo|discount|coupon|dress|qr|bar|morse|colou?r|tax|product|course|class|airport|station|language|booking|confirmation|reference|ref|tracking|order|flight|fare|seat|invoice|ticket|reservation|record|locator|transaction|shipment|parcel|session|request|job|item|sku|model|style)[\s-]*$");
    let id = re(&ID, r"(?i)\b(?:task|process|issue|pr|pull\s+request|commit|build|run|thread|message|chat|kanban|card)[\s-]*$");
    (!matches!(kind, Kw::Password | Kw::Account) && code.is_match(before)) || (matches!(kind, Kw::Id | Kw::IdBare) && id.is_match(before))
}

/// "the code on line 420", "the code to branch 1234": not a value for the code.
const NOT_A_PLACE: &[&str] = &["line", "lines", "branch", "file", "files", "commit", "page", "step", "task", "issue", "ticket", "pr", "row", "column", "port", "version", "chapter", "slide", "item", "level"];

/// A date or time is never a PIN or an ID ("The code is 2026-11-30").
fn date_at(rest: &str) -> bool {
    static D: OnceLock<Regex> = OnceLock::new();
    re(&D, r"^(?:[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}|[0-9]{1,2}/[0-9]{1,2}/[0-9]{2,4}|[0-9]{1,2}:[0-9]{2})")
        .find(rest)
        .is_some_and(|m| !rest[m.end()..].starts_with(|c: char| c.is_ascii_digit()))
}

/// A count, not a secret ("code 1000 lines", "account 12345 users").
fn unit_after(after: &str) -> bool {
    static U: OnceLock<Regex> = OnceLock::new();
    re(&U, r"(?i)^\s+(?:lines?|users?|items?|files?|times?|errors?|tests?|percent|ms|seconds?|minutes?|hours?|days?|weeks?|months?|years?|bytes?|kb|mb|gb|views?|people|dollars?|bucks)\b").is_match(after)
}

/// "PINs: 4821 and 1234", "codes 1111, 2222": the separator's byte length.
fn list_next(after: &str) -> Option<usize> {
    static L: OnceLock<Regex> = OnceLock::new();
    re(&L, r"^(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or|&)\s+)").find(after).map(|m| m.end())
}

const STOP: &[&str] = &[
    "on", "in", "the", "a", "an", "your", "my", "his", "her", "our", "their", "it", "this", "that", "not", "none", "no", "yes", "also", "too", "very", "still", "now",
    "wrong", "correct", "right", "weak", "strong", "set", "reset", "saved", "stored", "required", "needed", "missing", "invalid", "valid", "ok", "okay", "fine", "good", "bad",
    "new", "old", "same", "different", "ready", "safe", "secure", "hidden", "shown", "visible", "below", "above", "here", "there", "long", "short", "easy", "hard", "due",
    "blank", "empty", "case", "sensitive", "about", "for", "and", "or", "but", "if", "when", "so", "manager", "protected", "expires", "changes", "works", "is", "was",
];

fn common_word(tok: &str) -> bool {
    let l = tok.to_ascii_lowercase();
    tok.chars().all(|c| c.is_ascii_alphabetic()) && (STOP.contains(&l.as_str()) || ["ed", "ing", "ly", "able"].iter().any(|e| l.len() > 4 && l.ends_with(e)))
}

fn looks_secret(tok: &str) -> bool {
    tok.chars().any(|c| c.is_ascii_digit() || !(c.is_alphanumeric() || c == '\'' || c == '-'))
        || tok.chars().skip(1).any(|c| c.is_uppercase())
}

const QUOTES: [char; 4] = ['"', '\'', '“', '‘'];
const CLOSE: [char; 4] = ['"', '\'', '”', '’'];

/// A quoted value: its byte length including the quotes.
fn quoted(rest: &str) -> Option<usize> {
    let q = rest.chars().next().filter(|c| QUOTES.contains(c))?;
    let body = &rest[q.len_utf8()..];
    let end = body.char_indices().take(64).find(|(_, c)| CLOSE.contains(c))?.0;
    (end > 0).then(|| q.len_utf8() + end + body[end..].chars().next().unwrap().len_utf8())
}

/// How the value was introduced: "is" / ":" (`explicit`), any of those or "number" / "#" / a
/// multi-word "... is" (`introduced`), and a literal upper-case "SIN" trigger (`upper`).
#[derive(Clone, Copy)]
struct How {
    explicit: bool,
    introduced: bool,
    upper: bool,
}

/// One value after a trigger: (byte length, replacement), or None (nothing secret there).
fn token(kind: Kw, rest: &str, how: How) -> Option<(usize, String)> {
    static SECRET: OnceLock<Regex> = OnceLock::new();
    static ID: OnceLock<Regex> = OnceLock::new();
    static SIN: OnceLock<Regex> = OnceLock::new();
    static ACCT: OnceLock<Regex> = OnceLock::new();
    static IBAN: OnceLock<Regex> = OnceLock::new();
    static LOWER_WORD: OnceLock<Regex> = OnceLock::new();
    let screen = || "on your screen".to_string();
    let counted = |n: usize| unit_after(&rest[n..]);
    match kind {
        Kw::Secret => {
            if let Some(n) = quoted(rest).filter(|n| digit_count(&rest[..*n]) > 0) {
                return Some((n, screen()));
            }
            if date_at(rest) {
                return None;
            }
            let m = re(&SECRET, r"^(?:[0-9]+(?:[ -][0-9]{1,6})*|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)").find(rest)?;
            let t = m.as_str();
            let alnum = t.chars().filter(char::is_ascii_alphanumeric).count();
            (alnum >= 3 && digit_count(t) > 0 && !alnum_at(rest, m.end()) && !counted(m.end())).then(|| (m.end(), screen()))
        }
        Kw::Password => {
            if let Some(n) = quoted(rest) {
                return Some((n, screen()));
            }
            let raw = rest.split(char::is_whitespace).next().unwrap_or("");
            let tok = raw.trim_end_matches(['.', ',', '!', '?', ';', ':', ')', ']']);
            if tok.is_empty() || tok.chars().all(|c| !c.is_alphanumeric()) {
                return None;
            }
            let secret = if how.explicit { !common_word(tok) } else { looks_secret(tok) && !common_word(tok) };
            secret.then(|| (tok.len(), screen()))
        }
        Kw::Sin => {
            if !how.introduced && !how.upper {
                return None;
            }
            let m = re(&SIN, r"^[0-9]{3}[ -]?[0-9]{3}[ -]?[0-9]{3}").find(rest)?;
            let after = &rest[m.end()..];
            let joined = after.starts_with([' ', '-']) && after[1..].starts_with(|c: char| c.is_ascii_digit());
            (!alnum_at(rest, m.end()) && !joined).then(|| (m.end(), screen()))
        }
        Kw::Id | Kw::IdBare => {
            if (kind == Kw::IdBare && !how.introduced) || date_at(rest) {
                return None;
            }
            let m = re(&ID, r"^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?: [0-9]+)*(?: [A-Z]{1,2}\b)?").find(rest)?;
            let mut t = m.as_str();
            // A trailing letter code only rides along after digits ("1234 567 890 AB").
            if t.rsplit_once(' ').is_some_and(|(head, last)| last.chars().all(|c| c.is_ascii_uppercase()) && !head.ends_with(|c: char| c.is_ascii_digit())) {
                t = t.rsplit_once(' ').unwrap().0;
            }
            let first = t.split([' ', '-']).next().unwrap_or("");
            (digit_count(t) >= 4 && digit_count(first) > 0 && !counted(t.len())).then(|| (t.len(), screen()))
        }
        Kw::Account => {
            if let Some(m) = re(&IBAN, r"^[A-Z]{2}[0-9]{2}(?: ?[A-Z0-9]{1,4}){3,8}\b").find(rest) {
                return Some((m.end(), format!("the one ending in {}", last4(m.as_str()))));
            }
            let m = re(&ACCT, r"^[0-9]+(?:[ -][0-9]+)*").find(rest)?;
            if digit_count(m.as_str()) < 5 || alnum_at(rest, m.end()) || counted(m.end()) {
                return None;
            }
            // "account 12345 users": without "is" / ":" / "number", a word straight after means a count.
            if !how.introduced && re(&LOWER_WORD, r"^\s+[a-z]").is_match(&rest[m.end()..]) {
                return None;
            }
            Some((m.end(), format!("the one ending in {}", last4(m.as_str()))))
        }
    }
}

fn redact_keywords(s: &str, kinds: &mut Vec<&'static str>) -> String {
    let mut s = s.to_string();
    for (kind, trig) in triggers() {
        let mut hits = Vec::new();
        let mut last_end = 0;
        for c in trig.captures_iter(&s) {
            let m = c.get(0).unwrap();
            if m.start() < last_end || exempt_before(*kind, &s, m.start()) {
                continue;
            }
            if c.name("fw").is_some_and(|w| NOT_A_PLACE.contains(&w.as_str().to_ascii_lowercase().as_str())) {
                continue;
            }
            let explicit = c.name("ex").is_some();
            let how = How { explicit, introduced: explicit || c.name("mw").is_some() || c.name("num").is_some(), upper: m.as_str().starts_with("SIN") };
            let mut end = m.end();
            while let Some((len, with)) = token(*kind, &s[end..], how) {
                hits.push((end, end + len, with));
                last_end = end + len;
                kinds.push(match kind {
                    Kw::Secret => "pin/code",
                    Kw::Password => "password",
                    Kw::Id | Kw::Sin | Kw::IdBare => "id",
                    Kw::Account => "account",
                });
                // "PINs: 4821 and 1234": the next value in a list goes too (not for passwords).
                let Some(sep) = (*kind != Kw::Password).then(|| list_next(&s[last_end..])).flatten() else { break };
                end = last_end + sep;
            }
        }
        s = splice(&s, hits);
    }
    s
}

// ── Bare ID shapes ──────────────────────────────────────────────────────────

/// Not part of a longer number ("123 456 789 012") or a word.
fn isolated(s: &str, a: usize, b: usize) -> bool {
    let before = s[..a].chars().rev().take(2).collect::<Vec<_>>();
    let after = s[b..].chars().take(2).collect::<Vec<_>>();
    let joined = |v: &[char]| v.len() == 2 && matches!(v[0], ' ' | '-') && v[1].is_ascii_digit();
    !alnum_before(s, a) && !alnum_at(s, b) && !joined(&before) && !joined(&after)
}

fn redact_bare_ids(s: &str, kinds: &mut Vec<&'static str>) -> String {
    static SSN: OnceLock<Regex> = OnceLock::new();
    static SIN: OnceLock<Regex> = OnceLock::new();
    static DL: OnceLock<Regex> = OnceLock::new();
    let shapes: [(&Regex, bool); 3] = [
        (re(&SSN, r"[0-9]{3}-[0-9]{2}-[0-9]{4}"), false),
        (re(&SIN, r"[0-9]{3}[ -][0-9]{3}[ -][0-9]{3}"), true),
        (re(&DL, r"[A-Z][0-9]{4}[ -]?[0-9]{5}[ -]?[0-9]{5}"), false),
    ];
    let mut s = s.to_string();
    for (r, needs_luhn) in shapes {
        let hits: Vec<_> = r
            .find_iter(&s)
            .filter(|m| isolated(&s, m.start(), m.end()))
            .filter(|m| !needs_luhn || luhn(&m.as_str().replace([' ', '-'], "")))
            .map(|m| (m.start(), m.end(), "the number on your screen".to_string()))
            .collect();
        kinds.extend(hits.iter().map(|_| "id"));
        s = splice(&s, hits);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::{luhn, speech_redact, speech_safe};

    /// The case list shared with the webview (vitest) and the gateway (pytest).
    fn cases() -> serde_json::Value {
        serde_json::from_str(include_str!("../../tests/fixtures/speech_guard_cases.json")).unwrap()
    }

    #[test]
    fn luhn_checks() {
        assert!(luhn("4111111111111111"));
        assert!(luhn("378282246310005"));
        assert!(luhn("046454286"));
        assert!(!luhn("4111111111111112"));
    }

    #[test]
    fn every_shared_must_redact_case() {
        let c = cases();
        let list = c["redact"].as_array().unwrap();
        assert!(list.len() > 40);
        for pair in list {
            let (input, out) = (pair[0].as_str().unwrap(), pair[1].as_str().unwrap());
            assert_eq!(speech_safe(input), out, "{input}");
            assert_eq!(speech_safe(out), out, "idempotent: {out}");
        }
    }

    #[test]
    fn every_shared_must_keep_case() {
        let c = cases();
        let list = c["keep"].as_array().unwrap();
        assert!(list.len() > 40);
        for t in list {
            let t = t.as_str().unwrap();
            assert_eq!(speech_safe(t), t, "{t}");
        }
    }

    #[test]
    fn idempotent_and_kinds_only() {
        let once = speech_safe("PIN 4821, card 4111 1111 1111 1111, SSN 123-45-6789, password: hunter2, account 9876543");
        assert_eq!(speech_safe(&once), once);
        for secret in ["4821", "4111 1111", "6789", "hunter2", "9876543"] {
            assert!(!once.contains(secret), "{secret} in {once}");
        }
        let (_, kinds) = speech_redact("PIN 4821 and 4111111111111111");
        assert_eq!(kinds, vec!["card", "pin/code"]);
        assert!(speech_redact("hello Nic").1.is_empty());
    }
}
