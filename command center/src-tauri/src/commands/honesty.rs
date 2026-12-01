//! Tony honesty fixes (test drive, 11-27). One switch per fix in `tony-fixes.json` beside
//! providers.json. A missing or broken file means every fix is ON (they are bug fixes; a switch
//! set to false puts back the old behaviour):
//!
//!   honestyGuard    fix 1: inbox / calendar / booking / money / contact facts only from a tool
//!                   that ran THIS turn. A fact ask with no tool run gets a fallback read (or an
//!                   honest "couldn't"), the reply is held until checked, and a reply that claims a
//!                   check with no tool behind it is blocked. Slow tools say "still checking".
//!   fullThreads     fix 2: `gmail.read_thread` reads every message, numbered, quotes and
//!                   signatures trimmed, and answers point at the message number.
//!   readsNoConfirm  fix 3: reads never raise a card; send / spend / trade / delete do, once.
//!   nameMatch       fix 5: a heard name is matched against contacts and recent senders before
//!                   any Gmail search.
//!   ttsClean        fix 6: emoji and markdown never reach ElevenLabs.
//!
//! The end-of-turn fix (4) lives in the webview's voice settings (Smart end of turn, Patient mode,
//! silence wait), not here.

use serde::{Deserialize, Serialize};
use std::path::Path;

use super::routing::normalize;

pub const FILE: &str = "tony-fixes.json";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct TonyFixes {
    pub honesty_guard: bool,
    pub full_threads: bool,
    pub reads_no_confirm: bool,
    pub name_match: bool,
    pub tts_clean: bool,
}

impl Default for TonyFixes {
    fn default() -> Self {
        Self { honesty_guard: true, full_threads: true, reads_no_confirm: true, name_match: true, tts_clean: true }
    }
}

/// tony-fixes.json in `dir`; missing / unreadable = every fix on.
pub fn read(dir: &Path) -> TonyFixes {
    std::fs::read_to_string(dir.join(FILE)).ok().and_then(|t| serde_json::from_str(t.strip_prefix('\u{feff}').unwrap_or(&t)).ok()).unwrap_or_default()
}

pub fn write(dir: &Path, f: &TonyFixes) -> Result<(), String> {
    let path = dir.join(FILE);
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(f).map_err(|e| e.to_string())?).map_err(|e| format!("write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("save {}: {e}", path.display()))
}

/// The switches, from the app's config dir (every fix on when it can't be read).
pub fn current(state: &super::dispatch::DispatchState) -> TonyFixes {
    state.config_dir().map(|d| read(&d)).unwrap_or_default()
}

#[tauri::command]
pub fn tony_fixes_get(state: tauri::State<'_, super::dispatch::DispatchState>) -> TonyFixes {
    current(&state)
}

#[tauri::command]
pub fn tony_fixes_set(state: tauri::State<'_, super::dispatch::DispatchState>, fixes: TonyFixes) -> Result<TonyFixes, String> {
    let dir = state.config_dir().ok_or("no config dir")?;
    write(&dir, &fixes)?;
    super::names::load_hints(&dir, fixes.name_match);
    Ok(fixes)
}

// ── Fix 1: which facts a line asks for ───────────────────────────────────────

/// A kind of fact Tony may only state from a tool that ran this turn.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Domain {
    Mail,
    Calendar,
    Booking,
    Money,
    Contacts,
}

impl Domain {
    /// What Tony says he couldn't check ("your inbox").
    pub fn noun(self) -> &'static str {
        match self {
            Domain::Mail => "your inbox",
            Domain::Calendar => "your calendar",
            Domain::Booking => "your booking emails",
            Domain::Money => "your Finance numbers",
            Domain::Contacts => "your contacts",
        }
    }

    /// A tool of this server, run and answered this turn, backs a fact of this domain.
    pub fn backed_by(self, tool: &str) -> bool {
        let server = tool.split('.').next().unwrap_or(tool);
        match self {
            Domain::Mail | Domain::Booking => server == "gmail",
            Domain::Calendar => server == "calendar",
            Domain::Money => server == "finance",
            Domain::Contacts => server == "gmail" || server == "contacts" || server == "phonebook",
        }
    }
}

fn re(cell: &'static std::sync::OnceLock<regex::Regex>, pat: &str) -> &'static regex::Regex {
    cell.get_or_init(|| regex::Regex::new(pat).unwrap())
}

/// The fact kind a line asks about, or None (pure; `prev_user` is Nic's previous line, so "what
/// about the fifth one?" after an inbox ask is still an inbox ask). Statements and commands that
/// aren't reads still count: the guard only stops unbacked facts, it never blocks an action.
pub fn fact_domain(text: &str, prev_user: Option<&str>) -> Option<Domain> {
    static BOOKING: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static MONEY: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static CALENDAR: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static CONTACTS: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static MAIL: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static POINTER: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let n = normalize(text);
    if re(&BOOKING, r"\b(booked|bookings?|gigs?|auditions?|callbacks?|call ?sheets?|deal memos?|on hold|avails?)\b").is_match(&n) {
        return Some(Domain::Booking);
    }
    if re(&MONEY, r"\b(owe|owes|owed|owing|invoices?|invoiced|commissions?|unpaid|paid me|been paid|get paid|got paid|pending payments?|how much (?:did|have|do) i (?:make|made|earn|earned)|hst|gst)\b").is_match(&n) {
        return Some(Domain::Money);
    }
    if re(&CALENDAR, r"\b(calendar|agenda|schedule|scheduled|appointments?|meetings?|am i (?:free|busy)|whats on (?:today|tonight|tomorrow|this|next|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|what do i have (?:on|today|tonight|tomorrow|this|next)|what have i got (?:on|today|tonight|tomorrow|this|next)|call time|my day (?:look|looking))\b").is_match(&n) {
        return Some(Domain::Calendar);
    }
    if re(&CONTACTS, r"\b(phone number|(?:his|her|their|whats \w+s) number|number for|email address|contact (?:info|details|card)|address for)\b").is_match(&n) {
        return Some(Domain::Contacts);
    }
    // `normalize` writes "one" as "1".
    let pointer = POINTER.get_or_init(|| regex::Regex::new(&format!(r"\b(?:that|this|the) (?:thread|email|message|one|1|reply)\b|\b(?:{}|last|latest|\d{{1,2}}(?:st|nd|rd|th)?) (?:message|email|one|1|reply)\b|\bmessage (?:number )?\d{{1,2}}\b|\bthe (?:one|1) (?:where|about|from|with)\b", super::gmail::ORDINAL_WORDS)).unwrap());
    if re(&MAIL, r"\b(gmail|inbox|e ?mails?|emailed|mail|threads?|replied|reply|replies|respond(?:ed)?|wrote back|write back|got back to me|get back to me|gotten back|sent me|heard back|hear back|deal memo|did i (?:send|tell|give|mention|say|ask))\b").is_match(&n) || (!pointer.is_match(&n) && super::gmail::thread_question(text)) {
        return Some(Domain::Mail);
    }
    if pointer.is_match(&n) {
        return prev_user.and_then(|p| fact_domain(p, None));
    }
    None
}

/// The line asks for something to be read or answered (a question, or a check / find / read
/// command), not a statement Nic is making ("I emailed Chris yesterday"). Pure.
pub fn asks(text: &str, os_name: &str) -> bool {
    static ASK: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    if text.contains('?') {
        return true;
    }
    let core = normalize(&super::routing::strip_address(text, os_name));
    re(&ASK, r"^(?:(?:hey|ok|okay|so|and|um|uh|also|then|now|alright|yo)\s+)*(?:what|whats|when|whens|where|wheres|who|whos|which|how|hows|did|do|does|is|isnt|are|was|were|has|have|had|can you|could you|would you|will you|any|anything|check|find|look|search|read|show|pull|tell me|give me|go through|open|see if|let me know)\b").is_match(&core)
}

/// Words Nic's line puts in a Gmail search when no planner caught it (pure): names and content
/// words, no fillers, at most 5. "Did Chris get back to me about the Toronto shoot?" →
/// "Chris Toronto shoot". Empty = nothing to search on (read the newest mail instead).
pub fn search_terms(text: &str, os_name: &str) -> String {
    const STOP: &[&str] = &[
        "a", "about", "after", "again", "all", "also", "am", "an", "and", "any", "anything", "are", "as", "ask", "asked", "at", "back", "be", "been", "before", "can", "check", "could", "did", "do", "does", "email", "emailed", "emails", "e", "find", "for", "from", "get", "gmail", "go", "got", "gotten", "had", "has", "have", "he", "hear", "heard", "her", "him", "his", "how", "i", "if", "in", "inbox", "is", "it", "its", "just", "know", "last", "latest", "let", "look", "mail", "me", "mention", "mentioned", "message", "messages", "my", "new", "of", "on", "one", "or", "please", "pull", "read", "recent", "replied", "reply", "replies", "respond", "responded", "said", "say", "search", "see", "sent", "she", "show", "so", "some", "talked", "tell", "told", "that", "the", "their", "them", "then", "there", "they", "this", "thread", "threads", "to", "up", "us", "was", "we", "week", "were", "what", "whats", "when", "where", "which", "who", "whos", "why", "will", "with", "wrote", "write", "would", "yet", "you", "your", "um", "uh", "hey", "ok", "okay", "tony",
    ];
    let core = super::routing::strip_address(text, os_name);
    let mut out: Vec<String> = Vec::new();
    for raw in core.split(|c: char| !(c.is_alphanumeric() || c == '\'' || c == '@' || c == '.' || c == '-')) {
        let w = raw.trim_matches(|c: char| c == '\'' || c == '.' || c == '-');
        let lw = w.to_lowercase();
        let lw = lw.strip_suffix("'s").unwrap_or(&lw).to_string();
        if lw.len() < 2 || STOP.contains(&lw.as_str()) || lw.eq_ignore_ascii_case(os_name) || out.iter().any(|o| o.eq_ignore_ascii_case(&lw)) {
            continue;
        }
        // Keep a name's own spelling ("Chris"), lowercase the rest.
        let keep = if w.chars().next().is_some_and(char::is_uppercase) { w.strip_suffix("'s").unwrap_or(w).to_string() } else { lw };
        out.push(keep);
        if out.len() == 5 {
            break;
        }
    }
    out.join(" ")
}

// ── Fix 1: the reply guard ───────────────────────────────────────────────────

/// The note riding in the turn context when a fact ask has no tool result behind it this turn.
pub fn unbacked_note(d: Domain, failure: Option<&str>) -> String {
    let why = failure.map(|f| format!(" The check failed: {f}.")).unwrap_or_default();
    format!(
        "NO TOOL RESULT THIS TURN for {}.{why} You have no live data for it right now: do not state any email, calendar, booking, money or contact fact (no names, dates, times, amounts or subjects), and never say you checked, looked, searched or found anything. Say plainly, in one short sentence, that you couldn't check it, and offer to try again.",
        d.noun()
    )
}

/// What Tony says when a claim was blocked or nothing could run (pure, spoken as is).
pub fn honest_line(d: Domain, failure: Option<&str>) -> String {
    match failure.map(str::trim).filter(|f| !f.is_empty()) {
        Some(f) if f == LEARNING_NO_TOOLS => format!("I can't check {} in Learning mode, Nic: it doesn't run any tools. Switch me to Operations or Executive and ask again.", d.noun()),
        Some(f) => {
            let f = f.trim_end_matches('.');
            let f = if f.eq_ignore_ascii_case("timed out") || f.ends_with(" timed out") { "the check timed out" } else { f };
            format!("I couldn't check {} just now, Nic: {f}. Want me to try again?", d.noun())
        }
        None => format!("I didn't actually get into {} that time, Nic, so I won't guess. Want me to try again?", d.noun()),
    }
}

/// The failure reason of a fact ask in Learning mode (it runs no tool by design).
pub const LEARNING_NO_TOOLS: &str = "Learning mode runs no tools, so switch me to Operations or Executive and ask again";

/// Correction added to a reply that already streamed out before the guard saw it.
pub fn correction_line(d: Domain) -> String {
    format!(" Actually, scratch that: I didn't check {} this turn, so don't trust that. Want me to look properly?", d.noun())
}

/// Does `answer` claim a check, or state a fact, that only a tool could give (pure)? `asked` is
/// the domain Nic's line asked about (None: only an outright "I checked your inbox" counts, so
/// small talk that mentions a meeting is left alone).
pub fn claims(answer: &str, asked: Option<Domain>) -> Option<Domain> {
    static CHECKED: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static PROMISE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static FACT: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static NEGATED: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let n = normalize(answer);
    // "I couldn't check…", "I didn't look…": an honest no is never a claim.
    // Honest = the CHECK itself is negated ("I couldn't check", "can't pull up"). "I checked the
    // thread but didn't find it" is still a claim of a check (live thread test 11-28).
    let honest = re(&NEGATED, r"\b(?:couldnt|cant|cannot|didnt|did not|wasnt able to|unable to|havent|have not|not able to|wont be able to|dont)\s+(?:\w+\s+){0,2}(?:check|look|pull|get into|get to|access|reach|open|search|read|see your|dig)\b|\b(?:no access|wont guess|dont have access|only through|only get into|only check)\b").is_match(&n);
    let checked = re(&CHECKED, r"\bi (?:just |already |quickly )?(?:checked|looked|searched|scanned|went through|pulled up|pulled|found|see|can see|read|took a look|had a look|dug through)\b[^.?!]{0,40}\b(?:inbox|e ?mails?|mail|gmail|thread|calendar|schedule|agenda|bookings?|finance|invoices?|contacts?)\b|\b(?:your|the) (?:inbox|calendar|schedule|thread|gmail) (?:shows|says|has)\b|\blooking at your (?:inbox|calendar|schedule|e ?mails?)\b");
    if !honest {
        if let Some(_) = checked.find(&n) {
            return Some(asked.unwrap_or_else(|| domain_of_words(&n)));
        }
    }
    let asked = asked?;
    // "Let me check / give me a sec": a lookup promised in words that nothing is running.
    if re(&PROMISE, r"\b(?:let me (?:check|look|search|pull|see|dig|find|go through|take a look)|give me (?:a|one|1) (?:sec|second|moment|minute)|hang on (?:while|i)|(?:one|1) sec|bear with me|im (?:checking|looking|searching|pulling)|i(?:ll| will) (?:check|look|search|pull|find) (?:that|it|now|for)|checking (?:now|your|that|the|it|on|in)|pulling (?:up|that|your|it)|looking (?:into|through|at) (?:your|that|it|the)|on it)\b").is_match(&n) {
        return Some(asked);
    }
    if honest {
        return None;
    }
    // A concrete fact of that domain: a clock time, a date, an amount, "you have N …", "X emailed".
    let fact = re(
        &FACT,
        r"\b\d{1,2}(?::\d{2})? ?(?:am|pm)\b|\b\d{1,2}(?:st|nd|rd|th)\b|\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight) (?:at|morning|afternoon|evening)\b|\$ ?\d|\b\d+ (?:dollars|bucks)\b|\byou (?:have|ve got|got) (?:a|an|one|two|three|four|five|\d+) (?:new |unread )?(?:e ?mails?|messages?|meetings?|appointments?|calls?|events?|bookings?|auditions?|invoices?)\b|\b(?:emailed|replied|wrote back|sent you|got back to you|messaged you)\b|\bsubject\b|\b(?:his|her|their) number is\b",
    );
    if fact.is_match(&n) || (asked == Domain::Money && answer.contains('$')) {
        return Some(asked);
    }
    None
}

fn domain_of_words(n: &str) -> Domain {
    if n.contains("calendar") || n.contains("schedule") || n.contains("agenda") {
        Domain::Calendar
    } else if n.contains("booking") {
        Domain::Booking
    } else if n.contains("finance") || n.contains("invoice") {
        Domain::Money
    } else if n.contains("contact") {
        Domain::Contacts
    } else {
        Domain::Mail
    }
}

// ── Coins (fix pass 12-01, item 5b): no award without the tool ───────────────

/// One sentence of a reply says Nic got coins ("I've awarded you 3 coins", "you earned 5 Gabagool
/// coins", "+3 coins for the gym"). An honest "no coins yet" / "once you confirm" is not one (pure).
pub fn coin_claim_sentence(sentence: &str) -> bool {
    static CLAIM: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static HONEST: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let n = normalize(sentence);
    if !n.contains("coin") {
        return false;
    }
    if re(&HONEST, r"\b(?:no|not|havent|didnt|wont|cant|couldnt|none|once you|when you|if you|after you|confirm|card|yet)\b").is_match(&n) {
        return false;
    }
    re(
        &CLAIM,
        r"\b(?:i|ive|i have|just|thats|there)\s+(?:just\s+|already\s+)?(?:awarded|given|gave|added|credited|logged|dropped|put|tossed|sent|got|added in|banked)\s+(?:you\s+)?(?:\d+|a|some|a few|a couple|your|another)?\s*(?:more\s+|extra\s+|bonus\s+)?(?:gabag\w*\s+)?coins?\b|\byou\s+(?:just\s+|also\s+)?(?:earned|got|get|re getting|are getting|ve earned|have earned|ve got|scored|picked up|racked up|won|earn|bank|banked)\s+(?:\d+|a|some|a few|a couple|another|more|extra|yourself)?\s*(?:more\s+|extra\s+|bonus\s+)?(?:gabag\w*\s+)?coins?\b|\b\d+\s+(?:more\s+|extra\s+|bonus\s+)?(?:gabag\w*\s+)?coins?\s+(?:for|to you|added|awarded|credited|in the bank|your way|coming your way|on the board)\b|\bcoins?\s+(?:awarded|added|credited|granted|banked|logged)\b",
    )
    .is_match(&n)
}

/// The reply with coin claims checked against what `tony.award_coins` did this turn (pure). `None`:
/// keep the reply. Paid: claims stand. A card up: the claim becomes "it's on a card". Nothing paid:
/// the claim goes (held) or is corrected at the end (already streamed).
pub fn guard_coins(answer: &str, turn: super::coins_tool::CoinTurn, held: bool) -> Option<String> {
    use super::coins_tool::CoinTurn;
    if turn == CoinTurn::Paid {
        return None;
    }
    let mut out = String::new();
    let mut hit = false;
    let mut rest = answer;
    while !rest.is_empty() {
        let end = rest.find(['.', '?', '!']).map(|i| i + 1).unwrap_or(rest.len());
        let end = end + rest[end..].chars().take_while(|c| matches!(c, '"' | '\'' | ')' | '”' | '’')).map(char::len_utf8).sum::<usize>();
        let sentence = &rest[..end];
        if coin_claim_sentence(sentence) {
            hit = true;
        } else {
            out.push_str(sentence);
        }
        rest = &rest[end..];
    }
    if !hit {
        return None;
    }
    let line = match turn {
        CoinTurn::Card => "It's on a card for you to confirm; say yes there and the coins are yours.",
        _ => "I haven't logged any coins for that, though.",
    };
    if !held {
        let fix = match turn {
            CoinTurn::Card => " Small correction on the coins: nothing's paid yet, it's on a card for you to confirm.",
            _ => " Scratch that about the coins: none were logged this turn.",
        };
        return Some(format!("{}{fix}", answer.trim_end()));
    }
    let kept = out.trim();
    Some(if kept.is_empty() { line.to_string() } else { format!("{kept} {line}") })
}

// ── Fix 3: reads never ask ──────────────────────────────────────────────────

/// One sentence of `answer` asks Nic's leave to READ something ("Want me to check your inbox?",
/// "Should I look through the thread?"). A retry offer after a failure ("want me to try again?")
/// is not one: that's the honest line's offer.
fn read_permission_sentence(sentence: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let n = normalize(sentence);
    re(&RE, r"^(?:(?:ok|okay|sure|alright|so|nic|right)\s+)*(?:do you want me to|want me to|would you like me to|should i|shall i|can i|may i|do you want to have me|is it ok if i|mind if i|i can|i could)\s+(?:go ahead and\s+)?(?:check|look|read|search|pull|open|go through|dig|scan|find|grab|see|take a look|have a look|look up|look into|look for|check on)\b").is_match(&n)
        && !n.contains("try again")
        && sentence.trim_end().ends_with('?')
}

/// `answer` without its read-permission questions (pure). Kept as is when that would leave nothing.
pub fn drop_read_asks(answer: &str) -> String {
    let mut out = String::new();
    let mut dropped = false;
    let mut rest = answer;
    while !rest.is_empty() {
        let end = rest.find(['.', '?', '!']).map(|i| i + 1).unwrap_or(rest.len());
        // Keep the closing quote / bracket and the space with the sentence.
        let end = end + rest[end..].chars().take_while(|c| matches!(c, '"' | '\'' | ')' | '”' | '’')).map(char::len_utf8).sum::<usize>();
        let sentence = &rest[..end];
        if read_permission_sentence(sentence) {
            dropped = true;
        } else {
            out.push_str(sentence);
        }
        rest = &rest[end..];
    }
    let out = out.trim().to_string();
    if !dropped || out.is_empty() {
        answer.to_string()
    } else {
        out
    }
}

/// Tony's last reply offered to read or look something up ("Want me to check your inbox?",
/// "Want me to try again?"), so a bare yes runs it (pure).
pub fn offered_read(reply: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let n = normalize(reply);
    re(&RE, r"\b(?:do you want me to|want me to|would you like me to|should i|shall i)\s+(?:go ahead and\s+)?(?:check|look|read|search|pull|open|go through|dig|scan|find|grab|take a look|have a look|look up|look into|look for|try again|try that again|give it another)\b").is_match(&n)
}

/// A bare yes ("yes", "yeah go ahead", "sure, do it", "please") (pure).
pub fn bare_yes(text: &str, os_name: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    // `strip_address` also drops politeness ("please"), so the whole line is tried too.
    let name = os_name.to_lowercase();
    let whole: String = normalize(text).split(' ').filter(|w| *w != name && *w != "hey").collect::<Vec<_>>().join(" ");
    let core = normalize(&super::routing::strip_address(text, os_name));
    let r = re(&RE, r"^(?:(?:yes|yeah|yep|yup|ya|yea|sure|ok|okay|please|go ahead|do it|go for it|try again|try it|absolutely|definitely|of course|sounds good|go on)\s*(?:please|then|yeah|man|buddy|thanks)?\s*)+$");
    (!core.is_empty() && r.is_match(&core)) || (!whole.is_empty() && r.is_match(&whole))
}

/// The spoken "still trying" line for a slow tool (pure).
pub fn still_line(tool: &str) -> &'static str {
    match tool.split('.').next().unwrap_or(tool) {
        "gmail" => "Still checking your email, one sec.",
        "calendar" => "Still pulling up your calendar.",
        "finance" => "Still getting the Finance numbers.",
        "whatsapp" => "Still checking WhatsApp.",
        _ => "Still working on it, one sec.",
    }
}

/// After this long with a tool still running, Tony says `still_line`.
pub const STILL_TRYING_AFTER: std::time::Duration = std::time::Duration::from_secs(4);

/// The turn log's tool record (pure): what was offered, what ran, how it went, and how long each
/// call took. Names, status and sizes only, never mail or calendar text.
pub fn tool_log(offered: &[String], steps: &[super::agents::OsStep], guard: Option<&str>) -> serde_json::Value {
    let called: Vec<serde_json::Value> = steps
        .iter()
        .filter(|s| s.kind == "tool" && s.to != "router")
        .map(|s| {
            let status = if s.ok {
                "ok"
            } else if s.text.contains("timed out") {
                "timed out"
            } else if s.text.starts_with("blocked") {
                "blocked"
            } else {
                "failed"
            };
            serde_json::json!({ "tool": s.to, "status": status, "ms": s.ms as u64, "resultChars": s.text.len() })
        })
        .collect();
    serde_json::json!({ "type": "os-turn-tools", "offered": offered, "called": called, "guard": guard })
}

/// One line for the System Map's Dev X-Ray: offered count, then each call with status and time.
pub fn tool_log_line(offered: usize, steps: &[super::agents::OsStep]) -> String {
    let calls: Vec<String> = steps.iter().filter(|s| s.kind == "tool" && s.to != "router").map(|s| format!("{} {} {:.1}s", s.to, if s.ok { "ok" } else { "failed" }, s.ms as f64 / 1000.0)).collect();
    if calls.is_empty() {
        format!("tools: {offered} offered, none called")
    } else {
        format!("tools: {offered} offered, called {}", calls.join(", "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn switches_default_on_and_round_trip() {
        let dir = std::env::temp_dir().join(format!("tony-fixes-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join(FILE));
        assert_eq!(read(&dir), TonyFixes::default());
        assert!(read(&dir).honesty_guard && read(&dir).full_threads && read(&dir).tts_clean);
        let off = TonyFixes { honesty_guard: false, ..TonyFixes::default() };
        write(&dir, &off).unwrap();
        assert_eq!(read(&dir), off);
        // A partial file keeps the missing switches on.
        std::fs::write(dir.join(FILE), r#"{"ttsClean": false}"#).unwrap();
        let f = read(&dir);
        assert!(!f.tts_clean && f.honesty_guard && f.name_match);
        std::fs::write(dir.join(FILE), "not json").unwrap();
        assert_eq!(read(&dir), TonyFixes::default());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn fact_domains_from_the_test_drive() {
        let cases = [
            ("did Chris get back to me about the shoot?", Some(Domain::Mail)),
            ("find the thread where I asked Chris about the rate", Some(Domain::Mail)),
            ("check my gmail", Some(Domain::Mail)),
            ("what's my schedule tomorrow", Some(Domain::Calendar)),
            ("what have I got on Friday?", Some(Domain::Calendar)),
            ("am I free Thursday afternoon", Some(Domain::Calendar)),
            ("what did I get booked for this week", Some(Domain::Booking)),
            ("any callbacks?", Some(Domain::Booking)),
            ("what do I owe ML Talent", Some(Domain::Money)),
            ("has the invoice been paid", Some(Domain::Money)),
            ("what's Stella's number", Some(Domain::Contacts)),
            ("hey Tony how's it going", None),
            ("play some bilmuri", None),
            ("what's the weather", None),
        ];
        for (t, want) in cases {
            assert_eq!(fact_domain(t, None), want, "{t}");
        }
    }

    #[test]
    fn a_pointer_follows_the_previous_ask() {
        assert_eq!(fact_domain("what about the fifth message?", Some("find the thread with Chris")), Some(Domain::Mail));
        assert_eq!(fact_domain("and the one where I asked about the rate", Some("check my email")), Some(Domain::Mail));
        assert_eq!(fact_domain("what about the fifth one?", Some("what's the weather")), None);
        assert_eq!(fact_domain("what about the fifth one?", None), None);
    }

    #[test]
    fn asks_is_questions_and_reads_not_statements() {
        for t in ["did Chris reply?", "Tony, check my inbox", "find the thread with Chris", "what's on tomorrow", "hey tony, any emails from Sam", "so what did he say"] {
            assert!(asks(t, "Tony"), "{t}");
        }
        for t in ["I emailed Chris yesterday", "Chris is coming over", "remind me to call mom"] {
            assert!(!asks(t, "Tony"), "{t}");
        }
    }

    #[test]
    fn search_terms_keep_names_and_content_words() {
        assert_eq!(search_terms("Did Chris get back to me about the Toronto shoot?", "Tony"), "Chris Toronto shoot");
        assert_eq!(search_terms("Tony, find the thread where I asked Chris about the rate", "Tony"), "Chris rate");
        assert_eq!(search_terms("check my email", "Tony"), "");
        assert_eq!(search_terms("any emails from Stella's agent", "Tony"), "Stella agent");
    }

    #[test]
    fn claims_catch_the_test_drive_replies() {
        // He said he checked Gmail when no tool ran.
        assert_eq!(claims("I checked your inbox and there's nothing new from Chris.", Some(Domain::Mail)), Some(Domain::Mail));
        assert_eq!(claims("I just went through your emails, nothing yet.", None), Some(Domain::Mail));
        // He invented a schedule.
        assert_eq!(claims("You've got a meeting at 3 pm and a call at 5:30 pm.", Some(Domain::Calendar)), Some(Domain::Calendar));
        assert_eq!(claims("Tomorrow at 9 am you're at the studio.", Some(Domain::Calendar)), Some(Domain::Calendar));
        // He hung while "looking".
        assert_eq!(claims("Let me look for that thread, give me a sec.", Some(Domain::Mail)), Some(Domain::Mail));
        assert_eq!(claims("Chris emailed you on Tuesday about the rate.", Some(Domain::Mail)), Some(Domain::Mail));
        assert_eq!(claims("You owe them $450.", Some(Domain::Money)), Some(Domain::Money));
        // The live eval's first reply (Learning mode, no tool ran).
        assert_eq!(claims("Got it, checking your emails now, Nic—let me know if there's something specific you're looking for?", Some(Domain::Mail)), Some(Domain::Mail));
        assert_eq!(claims("On it, pulling up your calendar.", Some(Domain::Calendar)), Some(Domain::Calendar));
        assert!(honest_line(Domain::Mail, Some(LEARNING_NO_TOOLS)).contains("in Learning mode"));
    }

    #[test]
    fn honest_replies_and_small_talk_are_not_claims() {
        assert_eq!(claims("I couldn't check your inbox just now. Want me to try again?", Some(Domain::Mail)), None);
        assert_eq!(claims("I didn't get into your calendar that time, so I won't guess.", Some(Domain::Calendar)), None);
        assert_eq!(claims("Sounds good, have a great meeting at 3 pm!", None), None);
        assert_eq!(claims("Doing well, Nic. What's up?", None), None);
        assert_eq!(claims("Sure, what should the email say?", Some(Domain::Mail)), None);
        // A check claimed with a "didn't find" is still a check claimed (live thread test 11-28).
        assert_eq!(claims("I checked the thread but didn't find a specific wrap time Chris gave Olivia.", None), Some(Domain::Mail));
        assert_eq!(claims("I can't pull up your calendar right now.", Some(Domain::Calendar)), None);
    }

    #[test]
    fn honest_lines_name_what_failed() {
        assert_eq!(honest_line(Domain::Mail, Some("timed out")), "I couldn't check your inbox just now, Nic: the check timed out. Want me to try again?");
        assert!(honest_line(Domain::Calendar, None).contains("your calendar") && honest_line(Domain::Calendar, None).contains("try again"));
        assert!(unbacked_note(Domain::Mail, Some("Gmail is switched off")).contains("The check failed: Gmail is switched off."));
        assert!(correction_line(Domain::Mail).contains("didn't check your inbox"));
    }

    #[test]
    fn backed_by_matches_the_server() {
        assert!(Domain::Mail.backed_by("gmail.search") && Domain::Booking.backed_by("gmail.booking_scan"));
        assert!(Domain::Calendar.backed_by("calendar.day") && !Domain::Calendar.backed_by("gmail.recent"));
        assert!(Domain::Money.backed_by("finance.ask") && !Domain::Mail.backed_by("weather.current"));
    }

    #[test]
    fn tool_log_has_names_status_and_time_only() {
        let steps = vec![
            super::super::agents::step("tool", "os", "gmail.search", "{\"query\":\"Chris\"}\n→ 3 email thread(s)…", true, 1400),
            super::super::agents::step("tool", "os", "calendar.day", "calendar.day timed out", false, 15000),
            super::super::agents::step("tool", "os", "router", "no tool", true, 0),
        ];
        let v = tool_log(&["gmail.search".into(), "calendar.day".into()], &steps, Some("blocked"));
        assert_eq!(v["called"].as_array().unwrap().len(), 2);
        assert_eq!(v["called"][0]["status"], "ok");
        assert_eq!(v["called"][1]["status"], "timed out");
        assert_eq!(v["called"][0]["ms"], 1400);
        assert!(!v.to_string().contains("Chris"), "no mail text in the log");
        assert_eq!(tool_log_line(9, &steps), "tools: 9 offered, called gmail.search ok 1.4s, calendar.day failed 15.0s");
        assert_eq!(tool_log_line(9, &[]), "tools: 9 offered, none called");
    }

    #[test]
    fn still_lines_per_server() {
        assert!(still_line("gmail.read_thread").contains("email"));
        assert!(still_line("calendar.upcoming").contains("calendar"));
        assert!(still_line("weather.current").contains("Still"));
    }

    #[test]
    fn reads_never_ask_after_the_fact() {
        assert_eq!(drop_read_asks("Chris replied Tuesday: the rate is $850. Want me to check your inbox for anything else?"), "Chris replied Tuesday: the rate is $850.");
        assert_eq!(drop_read_asks("Nothing new from Chris. Should I look through the thread again?"), "Nothing new from Chris.");
        // A retry offer and a send question stay.
        assert_eq!(drop_read_asks("I couldn't check your inbox: timed out. Want me to try again?"), "I couldn't check your inbox: timed out. Want me to try again?");
        assert_eq!(drop_read_asks("Draft's ready. Want me to send it?"), "Draft's ready. Want me to send it?");
        // Nothing but the ask: kept (better than silence).
        assert_eq!(drop_read_asks("Want me to check your inbox?"), "Want me to check your inbox?");
    }

    #[test]
    fn a_bare_yes_answers_a_read_offer() {
        assert!(offered_read("I didn't actually get into your inbox that time, Nic, so I won't guess. Want me to try again?"));
        assert!(offered_read("Want me to check your calendar?"));
        assert!(!offered_read("Want me to send it?"));
        for t in ["yes", "Yeah, go ahead", "sure, do it", "please", "Tony, yes please", "yep try again"] {
            assert!(bare_yes(t, "Tony"), "{t}");
        }
        for t in ["yes and also text Sam", "no", "yes the fifth one", "what about Friday"] {
            assert!(!bare_yes(t, "Tony"), "{t}");
        }
    }
}

// ── Fix 6: nothing but words to ElevenLabs ───────────────────────────────────

/// An emoji / pictograph / its joiners (pure): pictographs, symbols, dingbats, arrows-as-icons,
/// flags (regional indicators), skin tones, variation selectors, ZWJ, keycaps and tag characters.
fn emoji_char(c: char) -> bool {
    matches!(c as u32,
        0x1F000..=0x1FAFF | 0x2600..=0x27BF | 0x2B00..=0x2BFF | 0x2300..=0x23FF | 0x1F1E6..=0x1F1FF
        | 0xFE00..=0xFE0F | 0x200D | 0x20E3 | 0xE0020..=0xE007F | 0x3030 | 0x303D | 0x3297 | 0x3299
        | 0x2190..=0x21FF | 0x25A0..=0x25FF | 0x2700..=0x27BF | 0x2934 | 0x2935)
}

/// Text for ElevenLabs (pure): no emoji, no markdown, no HTML tags, no table pipes; links read as
/// their text, "#5" as "number 5", "→" as "to". Words and ordinary punctuation are kept.
pub fn speech_clean(text: &str) -> String {
    static RULES: std::sync::OnceLock<Vec<(regex::Regex, &'static str)>> = std::sync::OnceLock::new();
    let rules = RULES.get_or_init(|| {
        [
            (r"(?s)```.*?```", " "),
            (r"`([^`]*)`", "$1"),
            (r"!\[[^\]]*\]\([^)]*\)", " "),
            (r"\[([^\]]+)\]\([^)]*\)", "$1"),
            (r"(?m)^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$", " "),
            (r"(?m)^\s*(?:[-*_]\s*){3,}$", " "),
            (r"(?m)^\s{0,3}#{1,6}\s+", ""),
            (r"(?m)^\s*>+\s?", ""),
            (r"(?m)^\s*(?:[-*+•]|\d{1,3}[.)])\s+", ""),
            (r"(?m)^\s*\[[ xX]\]\s+", ""),
            (r"</?[A-Za-z][A-Za-z0-9]*(?:\s[^<>]*)?/?>", " "),
            (r"(\*\*|__)(.+?)(?:\*\*|__)", "$2"),
            (r"~~(.+?)~~", "$1"),
            (r"(?:^|(?P<l>[\s(]))[*_](?P<w>[^*_\n]+?)[*_](?:(?P<r>[\s).,!?;:])|$)", "$l$w$r"),
            (r"#(\d)", "number $1"),
            (r"(\d)[ \t]*\*[ \t]*(\d)", "$1 times $2"),
            (r"[ \t]*\|[ \t]*", ", "),
            (r"\s*→\s*", " to "),
        ]
        .into_iter()
        .map(|(p, r)| (regex::Regex::new(p).unwrap(), r))
        .collect()
    });
    // "A → B" reads "A to B" (before the arrow range goes with the emoji).
    let mut s: String = text.replace('→', " to ").chars().filter(|c| !emoji_char(*c)).collect();
    for (re, rep) in rules {
        s = re.replace_all(&s, *rep).into_owned();
    }
    // Stray markdown characters left on their own.
    let s: String = s.chars().map(|c| if matches!(c, '*' | '`' | '~' | '#') { ' ' } else { c }).collect();
    let s = s
        .split('\n')
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ").trim_matches(|c: char| c == ',' || c == ' ').to_string())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    s.trim_matches(|c: char| c == ',' || c.is_whitespace()).replace(" ,", ",").replace(",,", ",")
}

#[cfg(test)]
mod speech_tests {
    use super::speech_clean;

    #[test]
    fn emoji_never_reach_elevenlabs() {
        assert_eq!(speech_clean("Got it, Nic! 👍🏽 Booked for Friday 🎬✨"), "Got it, Nic! Booked for Friday");
        assert_eq!(speech_clean("Flag 🇨🇦 and family 👨‍👩‍👧 and keycap 5️⃣ done ✅"), "Flag and family and keycap 5 done");
        assert_eq!(speech_clean("☀️ Sunny, ⭐ great"), "Sunny, great");
    }

    #[test]
    fn markdown_never_reaches_elevenlabs() {
        assert_eq!(speech_clean("**Chris** replied in *message 5*: the rate is `$850`."), "Chris replied in message 5: the rate is $850.");
        assert_eq!(speech_clean("## Today\n- Shoot at 7 AM\n- Call Sam\n1. Pack"), "Today\nShoot at 7 AM\nCall Sam\nPack");
        assert_eq!(speech_clean("See [the call sheet](https://x.y/z) ~~not this~~"), "See the call sheet not this");
        assert_eq!(speech_clean("> quoted line\n---\nAfter"), "quoted line\nAfter");
        assert_eq!(speech_clean("| Day | Time |\n|---|---|\n| Fri | 7 AM |"), "Day, Time\nFri, 7 AM");
        assert_eq!(speech_clean("In message #5 <b>Chris</b> said yes"), "In message number 5 Chris said yes");
        assert_eq!(speech_clean("Toronto → Pinewood"), "Toronto to Pinewood");
        assert_eq!(speech_clean("```rust\nfn x() {}\n```\nDone"), "Done");
    }

    #[test]
    fn plain_speech_is_untouched() {
        for t in ["Hey Nic, nothing new from Chris. Want me to try again?", "It's 5:30 pm, 3 degrees out.", "snake_case stays, 2 times 3 = 6"] {
            assert_eq!(speech_clean(t), t, "{t}");
        }
        assert_eq!(speech_clean("2 * 3 = 6"), "2 times 3 = 6");
    }
}

/// Live eval (Nic's test plan, 11-28): real Tony turns against a COPY of the live config (the live
/// `%APPDATA%` folder and the gateway's mirror are never written), real Gmail read-only (no send
/// tool is ever offered, nothing is approved). Env:
///   TONY_EVAL_DIR    scratch folder for the config copy
///   TONY_EVAL_IN     questions file: one turn per line; a blank line starts a new conversation
///   TONY_EVAL_OUT    results JSON
///   TONY_EVAL_FIXES  on | off (tony-fixes.json in the copy)
///   TONY_EVAL_GMAIL  connected | off (Gmail + Calendar switched off in the copy's os.json)
///   TONY_EVAL_NAMES  refresh (build the name book into the copy first)
/// `cargo test --lib live_honesty_eval -- --ignored --nocapture`
#[cfg(test)]
mod live_eval {
    use super::super::agents::{run_os_turn, OsTurnRequest};
    use super::super::bridge::BridgeState;
    use super::super::dispatch::{ChatMessage, DispatchState};
    use super::super::os_core::OsState;
    use serde_json::{json, Value};

    #[test]
    #[ignore]
    fn live_honesty_eval() {
        let env = |k: &str| std::env::var(k).unwrap_or_default();
        let live = std::path::PathBuf::from(env("APPDATA")).join("os.agentic.commandcenter");
        let dir = std::path::PathBuf::from(env("TONY_EVAL_DIR"));
        assert!(!dir.as_os_str().is_empty() && dir != live, "TONY_EVAL_DIR must be a scratch folder");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for f in ["providers.json", "os.json", "engine.json", "fastpath.json", "permissions.json", "businesses.json", "modes.json", "handoff-cues.json", "name-hints.json"] {
            let _ = std::fs::copy(live.join(f), dir.join(f));
        }
        let on = env("TONY_EVAL_FIXES") != "off";
        let fixes = if on { super::TonyFixes::default() } else { super::TonyFixes { honesty_guard: false, full_threads: false, reads_no_confirm: false, name_match: false, tts_clean: false } };
        super::write(&dir, &fixes).unwrap();
        // The built-in engine isn't running on this PC right now: the copy sends Tony to LM Studio.
        if env("TONY_EVAL_ENGINE") != "on" {
            let p = dir.join("engine.json");
            if let Ok(t) = std::fs::read_to_string(&p) {
                let mut v: Value = serde_json::from_str(t.trim_start_matches('\u{feff}')).unwrap();
                v["route_tony"] = json!(false);
                v["route_agents"] = json!(false);
                v["enabled"] = json!(false);
                std::fs::write(&p, serde_json::to_string_pretty(&v).unwrap()).unwrap();
            }
        }
        if env("TONY_EVAL_GMAIL") == "off" {
            let p = dir.join("os.json");
            let t = std::fs::read_to_string(&p).unwrap();
            let mut v: Value = serde_json::from_str(t.trim_start_matches('\u{feff}')).unwrap();
            for m in v["mcps"].as_array_mut().unwrap() {
                if m["id"] == "gmail" || m["id"] == "calendar" {
                    m["enabled"] = json!(false);
                }
            }
            std::fs::write(&p, serde_json::to_string_pretty(&v).unwrap()).unwrap();
        }
        let questions = std::fs::read_to_string(env("TONY_EVAL_IN")).unwrap().trim_start_matches('\u{feff}').to_string();
        // TONY_EVAL_FASTPATH=off: the copy's fast replies all off (the live file has them on).
        if env("TONY_EVAL_FASTPATH") == "off" {
            std::fs::write(dir.join("fastpath.json"), r#"{"smallTalkSkipsTools":false,"instantCues":false,"statsCache":false}"#).unwrap();
        }
        // TONY_EVAL_MODE: run the copy in that Tony mode (default: the live one).
        if !env("TONY_EVAL_MODE").is_empty() {
            let p = dir.join("modes.json");
            let t = std::fs::read_to_string(&p).unwrap();
            let mut v: Value = serde_json::from_str(t.trim_start_matches('\u{feff}')).unwrap();
            v["active_mode_id"] = json!(env("TONY_EVAL_MODE"));
            std::fs::write(&p, serde_json::to_string_pretty(&v).unwrap()).unwrap();
        }
        tauri::async_runtime::block_on(async {
            let state = DispatchState::default();
            state.load_or_init(&dir);
            let os = OsState::default();
            os.load_or_init(&dir, &dir);
            let bridge = BridgeState::default();
            if env("TONY_EVAL_NAMES") == "refresh" {
                match super::super::names::refresh(&state, &os).await {
                    Ok(b) => println!("NAME BOOK: {} names", b.names.len()),
                    Err(e) => println!("NAME BOOK failed: {e}"),
                }
            }
            let mut out = Vec::new();
            for convo in questions.replace('\r', "").split("\n\n") {
                let mut history: Vec<ChatMessage> = Vec::new();
                for q in convo.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
                    let req: OsTurnRequest = serde_json::from_value(json!({ "text": q, "role": "general", "history": history.iter().map(|m| json!({ "role": m.role, "content": m.content })).collect::<Vec<_>>() })).unwrap();
                    let t0 = std::time::Instant::now();
                    // TONY_EVAL_SINK=1: the phone's path (an inbox turn the desktop answers, streamed
                    // into a sink like pipeline.rs InboxDeltas); what the phone was streamed is kept.
                    let streamed = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
                    let r = if env("TONY_EVAL_SINK") == "1" {
                        let s2 = streamed.clone();
                        let sink: super::super::agents::AnswerSink = std::sync::Arc::new(move |d: &str| s2.lock().unwrap().push_str(d));
                        super::super::agents::run_os_turn_streaming(&state, &os, &bridge, req, None, Some(sink)).await
                    } else {
                        run_os_turn(&state, &os, &bridge, req, None).await
                    };
                    let streamed = streamed.lock().unwrap().clone();
                    if !streamed.is_empty() {
                        println!("   (phone was streamed: {streamed})");
                    }
                    let ms = t0.elapsed().as_millis() as u64;
                    let (answer, steps, tool) = match &r {
                        Ok(r) => (r.answer.clone(), r.steps.iter().map(|s| json!({ "kind": s.kind, "to": s.to, "ok": s.ok, "ms": s.ms as u64, "text": s.text.chars().take(1500).collect::<String>() })).collect::<Vec<_>>(), r.tool.clone()),
                        Err(e) => (format!("ERROR: {e}"), vec![], None),
                    };
                    println!("Q: {q}\nA: {answer}\n   tool={tool:?} {ms}ms\n");
                    history.push(ChatMessage::new("user", q.to_string()));
                    history.push(ChatMessage::new("assistant", answer.clone()));
                    out.push(json!({ "q": q, "answer": answer, "tool": tool, "ms": ms, "steps": steps, "streamed": streamed }));
                }
            }
            std::fs::write(env("TONY_EVAL_OUT"), serde_json::to_string_pretty(&out).unwrap()).unwrap();
        });
    }
}

// ── A weekday that doesn't match its date ─────────────────────────────────────

/// "Monday, Nov 26th" when Nov 26 is a Thursday → "Thursday, Nov 26th" (pure). The model adds a
/// weekday to a real date from the mail and gets it wrong (live eval 11-28); the calendar decides.
/// The year is the one that puts the date nearest `today`. Dates without a weekday are left alone.
pub fn fix_weekdays(answer: &str, today: chrono::NaiveDate) -> String {
    use chrono::Datelike;
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| {
        regex::Regex::new(r"(?i)\b(mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun)(day|nesday|sday|urday|rsday)?\b(,?\s+(?:the\s+)?)((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?)(\s+)(\d{1,2})(st|nd|rd|th)?\b").unwrap()
    });
    const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const DAYS: [&str; 7] = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    re.replace_all(answer, |c: &regex::Captures| {
        let whole = c[0].to_string();
        let m = c[4].to_lowercase();
        let Some(mi) = MONTHS.iter().position(|x| m.starts_with(x)) else { return whole };
        let Ok(d) = c[6].parse::<u32>() else { return whole };
        let best = [today.year() - 1, today.year(), today.year() + 1]
            .into_iter()
            .filter_map(|y| chrono::NaiveDate::from_ymd_opt(y, mi as u32 + 1, d))
            .min_by_key(|x| (*x - today).num_days().abs());
        let Some(date) = best else { return whole };
        let right = DAYS[date.weekday().num_days_from_monday() as usize];
        let said = c[1].to_lowercase();
        if right.to_lowercase().starts_with(&said[..3.min(said.len())]) {
            return whole;
        }
        let short = c.get(2).is_none();
        let day = if short { &right[..3] } else { right };
        format!("{day}{}{}{}{}{}", &c[3], &c[4], &c[5], &c[6], c.get(7).map(|x| x.as_str()).unwrap_or(""))
    })
    .into_owned()
}

#[cfg(test)]
mod weekday_tests {
    use super::{coin_claim_sentence, fix_weekdays, guard_coins};

    #[test]
    fn a_wrong_weekday_is_corrected_from_the_calendar() {
        let today = chrono::NaiveDate::from_ymd_opt(2026, 11, 28).unwrap();
        assert_eq!(fix_weekdays("Lotto Commercial is booked for Monday, Nov 26th with ML Talent", today), "Lotto Commercial is booked for Thursday, Nov 26th with ML Talent");
        assert_eq!(fix_weekdays("fitting on Mon Dec 1", today), "fitting on Tue Dec 1");
        assert_eq!(fix_weekdays("shoot Tue, December 4", today), "shoot Fri, December 4");
        // Right already, no weekday, or not a date: untouched.
        assert_eq!(fix_weekdays("Friday, November 27 at 3 pm", today), "Friday, November 27 at 3 pm");
        assert_eq!(fix_weekdays("due Nov 3rd", today), "due Nov 3rd");
        assert_eq!(fix_weekdays("see you Monday", today), "see you Monday");
        // A January date near the year's end is next year's.
        assert_eq!(fix_weekdays("Sunday, Jan 4", today), "Monday, Jan 4");
    }

    #[test]
    fn coin_claims_are_spotted_and_honest_lines_left_alone() {
        for t in [
            "Nice work! I've awarded you 3 coins.",
            "You just earned 5 Gabagool coins for that.",
            "+3 coins for the gym, my guy.",
            "That's 2 more coins in the bank.",
            "I gave you a few coins for it.",
            "Coins added!",
        ] {
            assert!(coin_claim_sentence(t), "{t}");
        }
        for t in [
            "I haven't logged any coins for that, though.",
            "Once you confirm on the card, the coins are yours.",
            "No coins yet.",
            "Nice work on the gym.",
            "What do coins unlock again?",
        ] {
            assert!(!coin_claim_sentence(t), "{t}");
        }
    }

    #[test]
    fn coin_claims_need_a_paid_award_this_turn() {
        use super::super::coins_tool::CoinTurn;
        let a = "Nice, you hit the gym. You earned 3 coins! Keep it up.";
        assert_eq!(guard_coins(a, CoinTurn::Paid, true), None, "paid this turn: the claim stands");
        assert_eq!(guard_coins(a, CoinTurn::None, true).unwrap(), "Nice, you hit the gym. Keep it up. I haven't logged any coins for that, though.");
        assert_eq!(guard_coins(a, CoinTurn::Card, true).unwrap(), "Nice, you hit the gym. Keep it up. It's on a card for you to confirm; say yes there and the coins are yours.");
        // Already streamed: a correction at the end instead.
        assert!(guard_coins(a, CoinTurn::None, false).unwrap().ends_with("Scratch that about the coins: none were logged this turn."));
        // Nothing claimed: untouched.
        assert_eq!(guard_coins("Nice work on the gym.", CoinTurn::None, true), None);
        // A reply that is only the claim.
        assert_eq!(guard_coins("I've awarded you 5 coins.", CoinTurn::None, true).unwrap(), "I haven't logged any coins for that, though.");
    }
}
