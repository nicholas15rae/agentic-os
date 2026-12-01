//! Sensitive data rule (section pass, "The bottle"): secrets are shown on screen, never spoken.
//! Speaking one would send it to ElevenLabs (cloud) or Kokoro, so every line bound for a TTS engine
//! goes through `speech_safe` first (`elevenlabs::synthesize_as` and `voice::synth_local`, next to
//! `honesty::speech_clean`). The on-screen text is never touched.
//!
//! What is replaced, and with what:
//!   * card numbers: a Luhn-valid 13-19 digit run, contiguous or grouped like a card (4-4-4-4,
//!     4-4-4-4-3, 4-6-5, 4-6-4) -> "the card ending in 1111". Not after "invoice", "order",
//!     "tracking", "booking" and the like (those numbers are not secrets).
//!   * PINs / codes: the token after "PIN", "passcode", "CVV", "security code", "door code",
//!     "code" ... when it has a digit -> "on your screen" ("Your PIN is on your screen").
//!     "zip code", "promo code", "error code", "booking code" ... are left alone.
//!   * passwords: the token after "password" / "passphrase" -> "on your screen". After "is" / ":"
//!     any non-everyday word counts ("is swordfish"); without one it must look like a secret.
//!   * ID numbers: the token after "passport", "licence", "health card", "OHIP", "SIN", "SSN",
//!     "social insurance", "ID number" ... (4+ digits) -> "on your screen"; a bare SSN
//!     (123-45-6789), a Luhn-valid SIN written 123 456 782, or an Ontario licence
//!     (A1234-56789-01234) -> "the number on your screen".
//!   * account numbers: 5+ digits (or an IBAN) after "account", "acct", "chequing", "savings",
//!     "routing", "IBAN", "card number" -> "the one ending in 6789".
//!
//! Phone numbers (Nic says them aloud normally), times, dates, prices, invoice / order / booking
//! numbers are never redacted. This is a safety rule: no setting turns it off. Only the KINDS of
//! what was taken out are ever logged, never the values.

use regex::Regex;
use std::sync::OnceLock;

/// The text with every secret replaced, and the kinds taken out (for a debug line: never values).
pub fn speech_redact(text: &str) -> (String, Vec<&'static str>) {
    let mut kinds = Vec::new();
    let s = redact_cards(text, &mut kinds);
    let s = redact_keywords(&s, &mut kinds);
    let s = redact_bare_ids(&s, &mut kinds);
    (s, kinds)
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

// ── Cards ───────────────────────────────────────────────────────────────────

const CARD_SHAPES: [&[usize]; 4] = [&[4, 4, 4, 4, 3], &[4, 4, 4, 4], &[4, 6, 5], &[4, 6, 4]];

/// The number right before `at` belongs to an invoice / order / booking ... (not a card).
fn not_a_card(s: &str, at: usize) -> bool {
    static KW: OnceLock<Regex> = OnceLock::new();
    let kw = re(&KW, r"(?i)\b(invoice|order|tracking|reference|ref|confirmation|conf|receipt|ticket|booking|shipment|parcel|waybill|serial|isbn|upc|po|card|visa|mastercard|amex|credit|debit|account)\b");
    let window = tail(s, at, 48);
    let Some(m) = kw.find_iter(window).last() else { return false };
    let between = window[m.end()..].replace("no.", "no");
    let exempt = !matches!(m.as_str().to_ascii_lowercase().as_str(), "card" | "visa" | "mastercard" | "amex" | "credit" | "debit" | "account");
    exempt && !between.contains(['!', '?', '\n']) && !between.contains(". ")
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
    Account,
}

/// After the trigger word: "number", "for the alarm", "is" / "was" / ":" / "=" / "'s" ...
/// `ex` is set when the value is introduced explicitly ("is", ":", "=").
const FILLER: &str = r"(?:\s+(?:number|num|no\.?)|\s*#)?(?:\s+(?:for|to|on)\s+(?:the\s+|your\s+|my\s+|our\s+)?[A-Za-z][\w'’.-]*)?(?:\s*,)?(?P<ex>\s*(?:'s|’s)\b|\s+(?:is|was|will\s+be|would\s+be|should\s+be|reads)\b\s*:?|\s*[:=]|\s+-\s)?\s*(?:(?:still|now|just|currently)\s+)?(?:#\s*)?";

fn triggers() -> &'static [(Kw, Regex)] {
    static T: OnceLock<Vec<(Kw, Regex)>> = OnceLock::new();
    T.get_or_init(|| {
        [
            (Kw::Account, r"(?i)\b(?:bank\s+account|account|acct|chequing|checking|savings|routing|iban|card\s+number)\b"),
            (Kw::Id, r"(?i)\b(?:passport|driver'?s\s+licen[cs]e|licen[cs]e|health\s+card|health\s+number|ohip|social\s+insurance|social\s+security|ssn|(?-i:SIN)|(?:government|national|personal|member|student|employee|tax)\s+id|(?-i:ID))\b"),
            (Kw::Password, r"(?i)\b(?:wi-?fi\s+password|password|passphrase|passwd|pwd)\b"),
            (Kw::Secret, r"(?i)\b(?:pin|passcode|cvv|cvc|cvv2|otp|code)\b"),
        ]
        .into_iter()
        .map(|(k, p)| (k, Regex::new(&format!("{p}{FILLER}")).unwrap()))
        .collect()
    })
}

/// "zip code", "promo code", "error 404 code", "booking ID" ...: not secrets.
fn exempt_before(kind: Kw, s: &str, at: usize) -> bool {
    static CODE: OnceLock<Regex> = OnceLock::new();
    let r = re(&CODE, r"(?i)\b(postal|zip|caller|area|country|error|status|http|exit|return|source|promo|discount|coupon|dress|qr|bar|morse|colou?r|tax|product|course|class|airport|station|language|booking|confirmation|reference|ref|tracking|order|flight|fare|seat|invoice|ticket|reservation|record|locator|transaction|shipment|parcel|session|request|job|item|sku|model|style)[\s-]*$");
    matches!(kind, Kw::Secret | Kw::Id) && r.is_match(tail(s, at, 24))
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

/// One value after a trigger: (byte length, replacement), or None (nothing secret there).
fn token(kind: Kw, rest: &str, explicit: bool) -> Option<(usize, String)> {
    static SECRET: OnceLock<Regex> = OnceLock::new();
    static ID: OnceLock<Regex> = OnceLock::new();
    static ACCT: OnceLock<Regex> = OnceLock::new();
    static IBAN: OnceLock<Regex> = OnceLock::new();
    let screen = || "on your screen".to_string();
    match kind {
        Kw::Secret => {
            if let Some(n) = quoted(rest).filter(|n| digit_count(&rest[..*n]) > 0) {
                return Some((n, screen()));
            }
            let m = re(&SECRET, r"^(?:[0-9]+(?:[ -][0-9]{1,6})*|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)").find(rest)?;
            let t = m.as_str();
            let alnum = t.chars().filter(char::is_ascii_alphanumeric).count();
            (alnum >= 3 && digit_count(t) > 0 && !alnum_at(rest, m.end())).then(|| (m.end(), screen()))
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
            let secret = if explicit { !common_word(tok) } else { looks_secret(tok) && !common_word(tok) };
            secret.then(|| (tok.len(), screen()))
        }
        Kw::Id => {
            let m = re(&ID, r"^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?: [0-9]+)*(?: [A-Z]{1,2}\b)?").find(rest)?;
            let mut t = m.as_str();
            // A trailing letter code only rides along after digits ("1234 567 890 AB").
            if t.rsplit_once(' ').is_some_and(|(head, last)| last.chars().all(|c| c.is_ascii_uppercase()) && !head.ends_with(|c: char| c.is_ascii_digit())) {
                t = t.rsplit_once(' ').unwrap().0;
            }
            let first = t.split([' ', '-']).next().unwrap_or("");
            (digit_count(t) >= 4 && digit_count(first) > 0).then(|| (t.len(), screen()))
        }
        Kw::Account => {
            if let Some(m) = re(&IBAN, r"^[A-Z]{2}[0-9]{2}(?: ?[A-Z0-9]{1,4}){3,8}\b").find(rest) {
                return Some((m.end(), format!("the one ending in {}", last4(m.as_str()))));
            }
            let m = re(&ACCT, r"^[0-9]+(?:[ -][0-9]+)*").find(rest)?;
            (digit_count(m.as_str()) >= 5 && !alnum_at(rest, m.end())).then(|| (m.end(), format!("the one ending in {}", last4(m.as_str()))))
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
            let explicit = c.name("ex").is_some();
            if let Some((len, with)) = token(*kind, &s[m.end()..], explicit) {
                let (a, b) = (m.end(), m.end() + len);
                hits.push((a, b, with));
                last_end = b;
                kinds.push(match kind {
                    Kw::Secret => "pin/code",
                    Kw::Password => "password",
                    Kw::Id => "id",
                    Kw::Account => "account",
                });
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

    fn safe(s: &str) -> String {
        speech_safe(s)
    }

    #[test]
    fn luhn_checks() {
        assert!(luhn("4111111111111111"));
        assert!(luhn("378282246310005"));
        assert!(luhn("046454286"));
        assert!(!luhn("4111111111111112"));
    }

    #[test]
    fn card_numbers_become_the_last_four() {
        assert_eq!(safe("Your Visa is 4111 1111 1111 1111."), "Your Visa is the card ending in 1111.");
        assert_eq!(safe("Card: 4111-1111-1111-1111, exp 12/27"), "Card: the card ending in 1111, exp 12/27");
        assert_eq!(safe("number 4111111111111111 on file"), "number the card ending in 1111 on file");
        assert_eq!(safe("Amex 3782 822463 10005 works"), "Amex the card ending in 0005 works");
        assert_eq!(safe("**5555 5555 5555 4444**"), "**the card ending in 4444**");
        // Card with the expiry run straight on: the card-shaped part still goes.
        assert_eq!(safe("4111 1111 1111 1111 12 27"), "the card ending in 1111 12 27");
    }

    #[test]
    fn not_luhn_or_not_a_card_stays() {
        // Fails Luhn.
        assert_eq!(safe("ref 4111 1111 1111 1112 ok"), "ref 4111 1111 1111 1112 ok");
        // Luhn-valid but an invoice / order / tracking number.
        for t in ["Invoice 4111111111111111 is paid", "order number 4111 1111 1111 1111 shipped", "tracking no. 4111111111111111"] {
            assert_eq!(safe(t), t, "{t}");
        }
        // "card" after "order" wins back.
        assert_eq!(safe("order paid with card 4111111111111111"), "order paid with card the card ending in 1111");
    }

    #[test]
    fn pins_and_codes() {
        assert_eq!(safe("Your PIN is 4821."), "Your PIN is on your screen.");
        assert_eq!(safe("PIN: 4821"), "PIN: on your screen");
        assert_eq!(safe("the pin's 0000 for now"), "the pin's on your screen for now");
        assert_eq!(safe("The door code is 1234#"), "The door code is on your screen#");
        assert_eq!(safe("alarm code for the studio is 7788"), "alarm code for the studio is on your screen");
        assert_eq!(safe("Your verification code is 123 456."), "Your verification code is on your screen.");
        assert_eq!(safe("CVV 123"), "CVV on your screen");
        assert_eq!(safe("security code: \"A7X9\""), "security code: on your screen");
        assert_eq!(safe("gate code is AB12CD, thanks"), "gate code is on your screen, thanks");
    }

    #[test]
    fn codes_that_are_not_secrets_stay() {
        for t in [
            "Your postal code is M5V 2T6.",
            "zip code 90210",
            "Use promo code SAVE20 at checkout.",
            "error code 404",
            "Booking code AC1234 is confirmed",
            "The code is ready for review.",
            "I'll pin it to the top.",
            "pin 3 notes",
            "the code at line 42 is wrong",
            "a 6-digit code was sent",
            "Your PIN is on your screen.",
        ] {
            assert_eq!(safe(t), t, "{t}");
        }
    }

    #[test]
    fn passwords() {
        assert_eq!(safe("The Wi-Fi password is hunter22."), "The Wi-Fi password is on your screen.");
        assert_eq!(safe("password: swordfish"), "password: on your screen");
        assert_eq!(safe("Your Netflix password is Tr0ub4dor&3"), "Your Netflix password is on your screen");
        assert_eq!(safe("password for Netflix is 'correct horse'"), "password for Netflix is on your screen");
        assert_eq!(safe("the password is swordfish"), "the password is on your screen");
        assert_eq!(safe("password Xy9!pass"), "password on your screen");
        for t in [
            "Your password expires soon.",
            "The password is wrong.",
            "your password is expired",
            "Use the password manager.",
            "password reset sent",
            "a password expires soon",
            "Your password is on your screen.",
        ] {
            assert_eq!(safe(t), t, "{t}");
        }
    }

    #[test]
    fn ids() {
        assert_eq!(safe("Your passport number is AB1234567."), "Your passport number is on your screen.");
        assert_eq!(safe("licence: A1234-56789-01234"), "licence: on your screen");
        assert_eq!(safe("Health card 1234 567 890 AB, version ok"), "Health card on your screen, version ok");
        assert_eq!(safe("My SIN is 046 454 286"), "My SIN is on your screen");
        assert_eq!(safe("SSN: 123-45-6789"), "SSN: on your screen");
        // Bare shapes, no keyword.
        assert_eq!(safe("It's 123-45-6789."), "It's the number on your screen.");
        assert_eq!(safe("use 046 454 286 there"), "use the number on your screen there");
        assert_eq!(safe("the licence A1234 56789 01234"), "the licence on your screen");
        assert_eq!(safe("number A1234-56789-01234 ok"), "number the number on your screen ok");
        // Not ID numbers.
        for t in ["Your passport expires in 2027.", "licence class G2", "a sin to waste it", "Booking ID 55821 is set", "123 456 789 is not valid Luhn"] {
            assert_eq!(safe(t), t, "{t}");
        }
    }

    #[test]
    fn accounts() {
        assert_eq!(safe("Your chequing account number is 1234567."), "Your chequing account number is the one ending in 4567.");
        assert_eq!(safe("acct #00123-456789"), "acct #the one ending in 6789");
        assert_eq!(safe("IBAN GB82 WEST 1234 5698 7654 32"), "IBAN the one ending in 5432");
        assert_eq!(safe("account 3 of 5 is done"), "account 3 of 5 is done");
        assert_eq!(safe("Your savings are $12,345.67."), "Your savings are $12,345.67.");
        assert_eq!(safe("account balance is 12345"), "account balance is 12345");
    }

    #[test]
    fn everyday_numbers_are_spoken_as_is() {
        for t in [
            "Call me at 416-555-1234 or (647) 555-9876.",
            "My number is +1 416 555 1234.",
            "Toll free 1-800-555-0199.",
            "Two numbers: 416 555 1234 416 555 9876",
            "The shoot is at 10:30 AM on 2026-11-30.",
            "Friday, November 27 at 3 pm",
            "It costs $1,299.99, or 1299 dollars.",
            "Invoice INV-2026-00042 for $850 is due 12/15/2026.",
            "Invoice 2026000123 was sent.",
            "Flight AC 123 leaves from gate C32.",
            "Order #1234567890123 shipped.",
            "We have 1234 5678 views.",
        ] {
            assert_eq!(safe(t), t, "{t}");
        }
    }

    #[test]
    fn idempotent_and_kinds_only() {
        let once = safe("PIN 4821, card 4111 1111 1111 1111, SSN 123-45-6789, password: hunter2, account 9876543");
        assert_eq!(safe(&once), once);
        let (_, kinds) = speech_redact("PIN 4821 and 4111111111111111");
        assert_eq!(kinds, vec!["card", "pin/code"]);
        assert!(speech_redact("hello Nic").1.is_empty());
    }
}
