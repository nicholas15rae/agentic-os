//! Honesty fix 5: misheard names (switch `nameMatch` in tony-fixes.json). General, not one person.
//!
//!   * A local name book (`name-hints.json` beside providers.json, never synced): Nic's phone-book
//!     contacts, recent Gmail senders (names + addresses), his agents and his businesses. Refreshed
//!     once a day in the background (and on demand from Settings).
//!   * Whisper gets the names as hint words (appended to the vocabulary prompt).
//!   * Before any Gmail search on a heard name, the name is matched against the book: a close match
//!     is used (and said), an unsure one offers the top two, no match asks Nic instead of searching
//!     a guess. A matched contact is then searched by sender address.
//!   * "Names Tony gets wrong": "it's Stella, S-T-E-L-L-A" saves heard → right; Settings lists them.

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::RwLock;

pub const FILE: &str = "name-hints.json";
/// The book is refreshed when older than this.
pub const REFRESH_EVERY_SECS: u64 = 24 * 3600;
/// The hint words appended to Whisper's prompt stay under this many characters.
pub const HINT_MAX: usize = 360;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct NameEntry {
    pub name: String,
    pub emails: Vec<String>,
    /// contacts | gmail | agent | business
    pub source: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Correction {
    /// What Whisper wrote ("Stela").
    pub heard: String,
    /// What Nic spelled ("Stella").
    pub right: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct NameBook {
    /// Unix seconds of the last refresh (0 = never).
    pub refreshed_at: u64,
    pub names: Vec<NameEntry>,
    pub corrections: Vec<Correction>,
}

pub fn read(dir: &Path) -> NameBook {
    std::fs::read_to_string(dir.join(FILE)).ok().and_then(|t| serde_json::from_str(t.strip_prefix('\u{feff}').unwrap_or(&t)).ok()).unwrap_or_default()
}

pub fn write(dir: &Path, b: &NameBook) -> Result<(), String> {
    let path = dir.join(FILE);
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(b).map_err(|e| e.to_string())?).map_err(|e| format!("write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("save {}: {e}", path.display()))?;
    set_hint_cache(b);
    Ok(())
}

// ── Whisper hint words ─────────────────────────────────────────────────────────

fn hint_cache() -> &'static RwLock<String> {
    static C: std::sync::OnceLock<RwLock<String>> = std::sync::OnceLock::new();
    C.get_or_init(RwLock::default)
}

fn set_hint_cache(b: &NameBook) {
    if let Ok(mut g) = hint_cache().write() {
        *g = hint_words(b);
    }
}

/// The hint words for Whisper's prompt (cached; "" when the switch is off or the book is empty).
pub fn current_hints() -> String {
    hint_cache().read().map(|g| g.clone()).unwrap_or_default()
}

/// Load the cache from disk, or clear it when the switch is off.
pub fn load_hints(dir: &Path, on: bool) {
    if on {
        set_hint_cache(&read(dir));
    } else if let Ok(mut g) = hint_cache().write() {
        g.clear();
    }
}

/// "Names: Stella Marsh, Chris Doyle, …" (pure): corrected names first, then contacts that also
/// email Nic, then contacts, recent senders, businesses. Capped at `HINT_MAX` characters.
pub fn hint_words(b: &NameBook) -> String {
    let mut seen: Vec<String> = Vec::new();
    let push = |n: &str, seen: &mut Vec<String>| {
        let n = n.trim();
        if n.len() >= 2 && !seen.iter().any(|s| s.eq_ignore_ascii_case(n)) {
            seen.push(n.to_string());
        }
    };
    for c in &b.corrections {
        push(&c.right, &mut seen);
    }
    let rank = |e: &NameEntry| match e.source.as_str() {
        "contacts" if !e.emails.is_empty() => 0,
        "contacts" => 1,
        "gmail" => 2,
        "business" => 3,
        _ => 4,
    };
    let mut entries: Vec<&NameEntry> = b.names.iter().filter(|e| e.source != "agent").collect();
    entries.sort_by_key(|e| rank(e));
    for e in entries {
        push(&e.name, &mut seen);
    }
    let mut out = String::from("Names:");
    for n in seen {
        if out.len() + n.len() + 3 > HINT_MAX {
            break;
        }
        out.push_str(if out.ends_with(':') { " " } else { ", " });
        out.push_str(&n);
    }
    if out == "Names:" {
        String::new()
    } else {
        out.push('.');
        out
    }
}

// ── Matching ───────────────────────────────────────────────────────────────────

fn lower(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_alphanumeric() || *c == ' ').collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Jaro-Winkler similarity, 0..1 (pure).
pub fn jaro_winkler(a: &str, b: &str) -> f64 {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    if a.is_empty() || b.is_empty() {
        return if a == b { 1.0 } else { 0.0 };
    }
    let window = (a.len().max(b.len()) / 2).saturating_sub(1);
    let (mut am, mut bm) = (vec![false; a.len()], vec![false; b.len()]);
    let mut matches = 0.0;
    for i in 0..a.len() {
        let lo = i.saturating_sub(window);
        let hi = (i + window + 1).min(b.len());
        for j in lo..hi {
            if !bm[j] && a[i] == b[j] {
                am[i] = true;
                bm[j] = true;
                matches += 1.0;
                break;
            }
        }
    }
    if matches == 0.0 {
        return 0.0;
    }
    let (mut t, mut k) = (0.0, 0);
    for i in 0..a.len() {
        if am[i] {
            while !bm[k] {
                k += 1;
            }
            if a[i] != b[k] {
                t += 1.0;
            }
            k += 1;
        }
    }
    let jaro = (matches / a.len() as f64 + matches / b.len() as f64 + (matches - t / 2.0) / matches) / 3.0;
    let prefix = a.iter().zip(&b).take(4).take_while(|(x, y)| x == y).count() as f64;
    jaro + prefix * 0.1 * (1.0 - jaro)
}

/// A rough sound key: first letter, then consonants with look-alikes merged, doubles dropped
/// ("Stella" / "Stela" / "Stellah" → "stl"; "Katie" / "Caty" → "kt"). Pure.
pub fn sound_key(s: &str) -> String {
    let w = lower(s).replace("ph", "f").replace("ck", "k").replace("sch", "sk").replace("th", "t").replace("gh", "g");
    let mut out = String::new();
    for (i, c) in w.chars().filter(|c| c.is_alphabetic()).enumerate() {
        let c = match c {
            'c' | 'q' => 'k',
            'z' => 's',
            'y' if i > 0 => 'i',
            'w' if i > 0 => 'v',
            x => x,
        };
        let vowel = matches!(c, 'a' | 'e' | 'i' | 'o' | 'u');
        if i == 0 {
            out.push(if c == 'y' { 'i' } else { c });
            continue;
        }
        if vowel || c == 'h' {
            continue;
        }
        if !out.ends_with(c) {
            out.push(c);
        }
    }
    // A vowel-led first letter folds to one key ("Erin" / "Aaron").
    if out.starts_with(['a', 'e', 'i', 'o', 'u']) {
        out.replace_range(..1, "a");
    }
    out
}

/// How well `heard` names `e` (pure): the best of the whole name and each part (a first name
/// alone is how people are asked about).
fn score(heard: &str, e: &NameEntry) -> f64 {
    let h = lower(heard);
    let full = lower(&e.name);
    if h.is_empty() || full.is_empty() {
        return 0.0;
    }
    let mut best = jaro_winkler(&h, &full);
    let parts: Vec<&str> = full.split(' ').collect();
    let hparts: Vec<&str> = h.split(' ').collect();
    for p in &parts {
        for hp in &hparts {
            let mut s = jaro_winkler(hp, p);
            if hp.len() >= 3 && sound_key(hp) == sound_key(p) {
                s = s.max(0.93);
            }
            // A one-word ask scores on that word; a two-word ask needs both.
            if hparts.len() == 1 {
                best = best.max(s);
            }
        }
    }
    if hparts.len() > 1 && parts.len() > 1 {
        let s = hparts.iter().map(|hp| parts.iter().map(|p| jaro_winkler(hp, p)).fold(0.0, f64::max)).sum::<f64>() / hparts.len() as f64;
        best = best.max(s);
    }
    if h == full || parts.contains(&h.as_str()) {
        best = 1.0;
    }
    best
}

#[derive(Clone, Debug, PartialEq)]
pub enum NameMatch {
    /// Sure enough to use (and say).
    Use(NameEntry),
    /// Close but unsure: the top two.
    Two(NameEntry, NameEntry),
    /// Nobody close in contacts or recent mail.
    Unknown,
}

/// Close enough to use.
const USE_AT: f64 = 0.91;
/// Close enough to offer.
const OFFER_AT: f64 = 0.82;

/// Match a heard name against the book (pure). A correction for it wins. Agents never match (a
/// heard name in an email ask is a person).
pub fn match_name(heard: &str, b: &NameBook) -> NameMatch {
    let heard = b.corrections.iter().find(|c| lower(&c.heard) == lower(heard)).map(|c| c.right.clone()).unwrap_or_else(|| heard.to_string());
    let mut scored: Vec<(f64, &NameEntry)> = b.names.iter().filter(|e| e.source != "agent").map(|e| (score(&heard, e), e)).filter(|(s, _)| *s >= OFFER_AT).collect();
    // Same person twice (a contact and a sender): keep the one with an address, then the contact.
    scored.sort_by(|x, y| y.0.partial_cmp(&x.0).unwrap_or(std::cmp::Ordering::Equal).then((y.1.source == "contacts").cmp(&(x.1.source == "contacts"))).then(y.1.emails.len().cmp(&x.1.emails.len())));
    let mut uniq: Vec<(f64, NameEntry)> = Vec::new();
    for (s, e) in scored {
        if let Some(u) = uniq.iter_mut().find(|(_, u)| lower(&u.name) == lower(&e.name) || u.emails.iter().any(|m| e.emails.iter().any(|n| n.eq_ignore_ascii_case(m)))) {
            for m in &e.emails {
                if !u.1.emails.iter().any(|x| x.eq_ignore_ascii_case(m)) {
                    u.1.emails.push(m.clone());
                }
            }
            continue;
        }
        uniq.push((s, e.clone()));
    }
    match uniq.as_slice() {
        [] => NameMatch::Unknown,
        [(s, e)] if *s >= USE_AT => NameMatch::Use(e.clone()),
        [(s, e), (s2, _), ..] if *s >= USE_AT && (*s - *s2 >= 0.04 || *s >= 0.999) => NameMatch::Use(e.clone()),
        [(_, e), (_, e2), ..] => NameMatch::Two(e.clone(), e2.clone()),
        [(_, e)] => NameMatch::Two(e.clone(), e.clone()),
    }
}

/// The person names a mail ask names (pure): after "from / with / to / asked / tell / did / has…",
/// before "get back / reply / say / email…", or a possessive ("Chris's email"). Whisper capitalises
/// names; places and products in other positions ("the Toronto shoot") are left alone.
pub fn heard_names(text: &str, os_name: &str) -> Vec<String> {
    static AFTER: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static BEFORE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    const NOT_NAMES: &[&str] = &["I", "I'm", "Gmail", "Google", "WhatsApp", "Spotify", "Primary", "Promotions", "Social", "Updates", "Forums", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December", "Today", "Tomorrow", "Inbox", "Calendar", "Booking", "Desk", "Finance", "Coder", "Prompter", "Designer", "Librarian", "Director", "My", "The", "Him", "Her", "Them", "Me", "Anyone", "Everyone", "Nic", "Nicholas", "Did", "Does", "Do", "Has", "Have", "Had", "Can", "Could", "Would", "Will", "Is", "Was", "Were", "Are", "What", "When", "Where", "Who", "Why", "How", "Any", "Find", "Check", "Tell", "Ask", "Read", "Show", "Hey", "Ok", "Okay", "So", "And", "Also", "Please", "Yes", "No", "Then", "Email", "Emails", "Thread", "Message", "Reply"];
    let after = AFTER.get_or_init(|| regex::Regex::new(r"\b(?i:from|with|by|asked|ask|tell|told|emailed|email|did|has|had|cc|cc'd|hear from|heard from|reply from|thread with|message from|mail from|emails from)\s+([A-Z][\p{L}'\-]+(?:\s+[A-Z][\p{L}'\-]+)?)").unwrap());
    let before = BEFORE.get_or_init(|| regex::Regex::new(r"\b([A-Z][\p{L}'\-]+(?:\s+[A-Z][\p{L}'\-]+)?)(?:'s\s+(?i:email|emails|message|reply|thread|number|address)|\s+(?i:get back|got back|gotten back|reply|replied|respond|responded|say|said|write|wrote|email|emailed|send|sent|mention|mentioned|ask|asked|confirm|confirmed))\b").unwrap());
    let core = super::routing::strip_address(text, os_name);
    let mut out: Vec<String> = Vec::new();
    for re in [after, before] {
        for c in re.captures_iter(&core) {
            let mut name = c[1].trim_end_matches("'s").to_string();
            // Trailing words that aren't names ("Chris About"): keep only capitalised name parts.
            let parts: Vec<&str> = name.split_whitespace().filter(|p| !NOT_NAMES.contains(p)).collect();
            name = parts.join(" ");
            if name.len() >= 2 && !name.eq_ignore_ascii_case(os_name) && !NOT_NAMES.contains(&name.as_str()) && !out.iter().any(|o| o.eq_ignore_ascii_case(&name)) {
                out.push(name);
            }
        }
    }
    out
}

/// "it's Stella, S-T-E-L-L-A" / "no, Stella, S T E L L A" / "spell it S-T-E-L-L-A" → "Stella"
/// (pure): the spelled letters win, written as a name. None when no name is spelled out.
pub fn spelled_name(text: &str) -> Option<String> {
    static SPELL: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = SPELL.get_or_init(|| regex::Regex::new(r"(?i)\b((?:[a-z][\s.\-,]+){2,}[a-z])\b").unwrap());
    let m = re.find_iter(text).filter(|m| m.as_str().chars().filter(|c| c.is_alphabetic()).count() >= 3).last()?;
    let letters: String = m.as_str().chars().filter(|c| c.is_alphabetic()).collect();
    // Every letter on its own (not a word like "a la"): at most one char between separators.
    if !m.as_str().split(|c: char| !c.is_alphabetic()).filter(|p| !p.is_empty()).all(|p| p.chars().count() == 1) {
        return None;
    }
    let mut cs = letters.chars();
    let first = cs.next()?.to_uppercase().collect::<String>();
    Some(format!("{first}{}", cs.as_str().to_lowercase()))
}

/// Save "heard → right" (pure on the book): replaces a correction for the same heard name; a name
/// spelled the same as heard saves nothing.
pub fn add_correction(b: &mut NameBook, heard: &str, right: &str) -> bool {
    let (h, r) = (heard.trim(), right.trim());
    if h.is_empty() || r.is_empty() || h.eq_ignore_ascii_case(r) {
        return false;
    }
    b.corrections.retain(|c| !c.heard.eq_ignore_ascii_case(h));
    b.corrections.push(Correction { heard: h.to_string(), right: r.to_string() });
    if b.corrections.len() > 200 {
        b.corrections.remove(0);
    }
    true
}

/// The name Tony last couldn't place (or last used), so "it's Stella, S-T-E-L-L-A" knows what it
/// corrects. Kept in memory only.
static LAST_HEARD: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

pub fn note_heard(name: &str) {
    if let Ok(mut g) = LAST_HEARD.lock() {
        *g = Some(name.to_string());
    }
}

pub fn last_heard() -> Option<String> {
    LAST_HEARD.lock().ok().and_then(|g| g.clone())
}

// ── Lines Tony says ────────────────────────────────────────────────────────────

pub fn ask_two_line(heard: &str, a: &NameEntry, b: &NameEntry) -> String {
    if lower(&a.name) == lower(&b.name) {
        format!("Did you mean {}? I heard \"{heard}\". Say yes, or spell the name for me.", a.name)
    } else {
        format!("I heard \"{heard}\". Did you mean {} or {}?", a.name, b.name)
    }
}

pub fn ask_unknown_line(heard: &str) -> String {
    format!("I don't have a \"{heard}\" in your contacts or recent email, Nic, so I won't search a guess. Who do you mean? You can spell it for me.")
}

/// The turn-context note when a heard name was matched (Tony says which name he used).
pub fn used_note(heard: &str, e: &NameEntry) -> String {
    if lower(heard) == lower(&e.name) || e.name.to_lowercase().split(' ').any(|p| p == lower(heard)) {
        format!("NAME: \"{heard}\" is {} ({}).", e.name, e.emails.first().map(String::as_str).unwrap_or("no address on file"))
    } else {
        format!("NAME: Nic said \"{heard}\"; the closest in his contacts and recent mail is {} ({}). Say once, briefly, that you went with {}.", e.name, e.emails.first().map(String::as_str).unwrap_or("no address on file"), e.name)
    }
}

/// The Gmail search for a matched person: by sender address when known, else the full name,
/// plus the rest of the line's search words (pure).
pub fn sender_query(e: &NameEntry, rest: &str) -> String {
    let who = match e.emails.first() {
        Some(m) => format!("from:{m}"),
        None if e.name.contains(' ') => format!("from:\"{}\"", e.name),
        None => format!("from:{}", e.name),
    };
    let rest = rest.split_whitespace().filter(|w| !e.name.to_lowercase().split(' ').any(|p| p == w.to_lowercase())).collect::<Vec<_>>().join(" ");
    if rest.is_empty() {
        who
    } else {
        format!("{who} {rest}")
    }
}

// ── Refresh (daily) ────────────────────────────────────────────────────────────

/// "Chris Doyle <chris@doyle.ca>" → ("Chris Doyle", "chris@doyle.ca") (pure).
pub fn parse_sender(s: &str) -> Option<(String, String)> {
    let s = s.trim();
    let (name, mail) = match (s.rfind('<'), s.rfind('>')) {
        (Some(a), Some(b)) if b > a => (s[..a].trim().trim_matches('"').to_string(), s[a + 1..b].trim().to_string()),
        _ if s.contains('@') => (String::new(), s.to_string()),
        _ => return None,
    };
    if !mail.contains('@') {
        return None;
    }
    // A bare address names nobody: use its local part only if it reads like a name ("chris.doyle").
    let name = if name.is_empty() {
        let local = mail.split('@').next().unwrap_or("");
        if local.chars().any(|c| c.is_ascii_digit()) || ["noreply", "no-reply", "info", "support", "hello", "team", "notifications", "mailer"].iter().any(|n| local.contains(n)) {
            return None;
        }
        local.split(['.', '_', '-']).filter(|p| !p.is_empty()).map(|p| format!("{}{}", p[..1].to_uppercase(), &p[1..])).collect::<Vec<_>>().join(" ")
    } else {
        name
    };
    Some((name, mail.to_lowercase()))
}

/// Merge fresh sources into the book (pure): every source is replaced, corrections kept.
pub fn merged(old: &NameBook, fresh: Vec<NameEntry>, now: u64) -> NameBook {
    let mut names: Vec<NameEntry> = Vec::new();
    for e in fresh {
        let name = e.name.split_whitespace().collect::<Vec<_>>().join(" ");
        if name.len() < 2 || name.len() > 80 {
            continue;
        }
        if let Some(x) = names.iter_mut().find(|x| x.source == e.source && x.name.eq_ignore_ascii_case(&name)) {
            for m in e.emails {
                if !x.emails.contains(&m) {
                    x.emails.push(m);
                }
            }
            continue;
        }
        names.push(NameEntry { name, ..e });
        if names.len() >= 2000 {
            break;
        }
    }
    NameBook { refreshed_at: now, names, corrections: old.corrections.clone() }
}

/// Read every source and save the book. Each source that fails is skipped (the others still count).
pub async fn refresh(state: &super::dispatch::DispatchState, os: &super::os_core::OsState) -> Result<NameBook, String> {
    let dir = state.config_dir().ok_or("no config dir")?;
    let cfg = os.snapshot();
    let mut fresh: Vec<NameEntry> = Vec::new();
    // Phone book (the gateway's comms store; local).
    if let Ok(v) = super::pipeline::gw(state, &cfg, reqwest::Method::GET, "/api/comms/phonebook", None).await {
        for c in v["contacts"].as_array().into_iter().flatten() {
            let emails: Vec<String> = c["emails"].as_array().into_iter().flatten().filter_map(|m| m.as_str().or_else(|| m["address"].as_str()).or_else(|| m["value"].as_str())).map(|m| m.trim().to_lowercase()).filter(|m| m.contains('@')).collect();
            if let Some(n) = c["name"].as_str() {
                fresh.push(NameEntry { name: n.into(), emails, source: "contacts".into() });
            }
        }
    }
    // Recent Gmail senders (read-only).
    for (name, mail) in super::gmail::recent_senders(state, os).await.unwrap_or_default() {
        fresh.push(NameEntry { name, emails: vec![mail], source: "gmail".into() });
    }
    for a in super::agents::sub_agent_roster(&cfg) {
        fresh.push(NameEntry { name: a, emails: vec![], source: "agent".into() });
    }
    for b in super::business_registry::load_names(&dir) {
        fresh.push(NameEntry { name: b, emails: vec![], source: "business".into() });
    }
    let book = merged(&read(&dir), fresh, super::os_core::now_secs());
    write(&dir, &book)?;
    Ok(book)
}

/// Background: load the hints now, then refresh when the book is a day old (checked hourly).
pub fn spawn(app: tauri::AppHandle) {
    use tauri::Manager;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(90)).await;
        loop {
            let state = app.state::<super::dispatch::DispatchState>();
            let os = app.state::<super::os_core::OsState>();
            if let Some(dir) = state.config_dir() {
                let book = read(&dir);
                let on = super::honesty::current(&state).name_match;
                load_hints(&dir, on);
                let due = super::os_core::now_secs().saturating_sub(book.refreshed_at) >= REFRESH_EVERY_SECS;
                if due && on && !os.snapshot().privacy.kill_switch {
                    let _ = refresh(&state, &os).await;
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        }
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NamesView {
    refreshed_at: u64,
    count: usize,
    by_source: std::collections::BTreeMap<String, usize>,
    corrections: Vec<Correction>,
    hints: String,
}

fn view(b: &NameBook) -> NamesView {
    let mut by_source = std::collections::BTreeMap::new();
    for e in &b.names {
        *by_source.entry(e.source.clone()).or_insert(0) += 1;
    }
    NamesView { refreshed_at: b.refreshed_at, count: b.names.len(), by_source, corrections: b.corrections.clone(), hints: hint_words(b) }
}

#[tauri::command]
pub fn names_get(state: tauri::State<'_, super::dispatch::DispatchState>) -> Result<NamesView, String> {
    Ok(view(&read(&state.config_dir().ok_or("no config dir")?)))
}

#[tauri::command]
pub async fn names_refresh(state: tauri::State<'_, super::dispatch::DispatchState>, os: tauri::State<'_, super::os_core::OsState>) -> Result<NamesView, String> {
    refresh(&state, &os).await.map(|b| view(&b))
}

/// Settings: replace the "names Tony gets wrong" list (edit / delete rows).
#[tauri::command]
pub fn names_set_corrections(state: tauri::State<'_, super::dispatch::DispatchState>, corrections: Vec<Correction>) -> Result<NamesView, String> {
    let dir = state.config_dir().ok_or("no config dir")?;
    let mut b = read(&dir);
    b.corrections = corrections.into_iter().filter(|c| !c.heard.trim().is_empty() && !c.right.trim().is_empty()).take(200).collect();
    write(&dir, &b)?;
    Ok(view(&b))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book() -> NameBook {
        let e = |n: &str, m: &[&str], s: &str| NameEntry { name: n.into(), emails: m.iter().map(|x| x.to_string()).collect(), source: s.into() };
        NameBook {
            refreshed_at: 1,
            names: vec![
                e("Stella Marsh", &["stella@marshtalent.ca"], "contacts"),
                e("Chris Doyle", &["chris@doyle.ca"], "contacts"),
                e("Chris Doyle", &["chris@doyle.ca"], "gmail"),
                e("Katie Brennan", &[], "contacts"),
                e("Kate Brenner", &["kate@brenner.com"], "gmail"),
                e("Melissa Lee", &["melissa@mltalent.ca"], "contacts"),
                e("Booking Desk", &[], "agent"),
                e("BF Supplements", &[], "business"),
            ],
            corrections: vec![],
        }
    }

    #[test]
    fn a_close_match_is_used() {
        assert_eq!(match_name("Stella", &book()), NameMatch::Use(book().names[0].clone()));
        // Whisper's "Stela" for Stella.
        assert!(matches!(match_name("Stela", &book()), NameMatch::Use(e) if e.name == "Stella Marsh"));
        assert!(matches!(match_name("Chris", &book()), NameMatch::Use(e) if e.name == "Chris Doyle" && e.emails == ["chris@doyle.ca"]));
        assert!(matches!(match_name("Melisa Lee", &book()), NameMatch::Use(e) if e.name == "Melissa Lee"));
    }

    #[test]
    fn unsure_offers_two_and_nobody_close_is_unknown() {
        match match_name("Kat", &book()) {
            NameMatch::Two(a, b) => assert!([a.name.as_str(), b.name.as_str()].contains(&"Katie Brennan") && [a.name.as_str(), b.name.as_str()].contains(&"Kate Brenner")),
            m => panic!("{m:?}"),
        }
        assert_eq!(match_name("Rodrigo", &book()), NameMatch::Unknown);
        // Agents are never a person in an email ask.
        assert_eq!(match_name("Booking Desk", &book()), NameMatch::Unknown);
    }

    #[test]
    fn a_correction_wins() {
        let mut b = book();
        b.names.push(NameEntry { name: "Estela Ruiz".into(), emails: vec!["estela@x.ca".into()], source: "gmail".into() });
        assert!(add_correction(&mut b, "Estela", "Stella"));
        assert!(matches!(match_name("Estela", &b), NameMatch::Use(e) if e.name == "Stella Marsh"));
        assert!(!add_correction(&mut b, "Stella", "stella"));
        assert!(add_correction(&mut b, "Estela", "Stella M"));
        assert_eq!(b.corrections.len(), 1, "one correction per heard name");
    }

    #[test]
    fn heard_names_only_in_person_positions() {
        assert_eq!(heard_names("Did Chris get back to me about the Toronto shoot?", "Tony"), ["Chris"]);
        assert_eq!(heard_names("Tony, any emails from Stela Marsh", "Tony"), ["Stela Marsh"]);
        assert_eq!(heard_names("find the thread where I asked Chris about the rate", "Tony"), ["Chris"]);
        assert_eq!(heard_names("what's in Melissa's email", "Tony"), ["Melissa"]);
        assert!(heard_names("check my email for the Toronto shoot", "Tony").is_empty());
        assert!(heard_names("any emails from Gmail about my account", "Tony").is_empty());
        assert!(heard_names("emails from Monday", "Tony").is_empty());
    }

    #[test]
    fn spelled_names() {
        assert_eq!(spelled_name("it's Stella, S-T-E-L-L-A").as_deref(), Some("Stella"));
        assert_eq!(spelled_name("no, Stella, S T E L L A").as_deref(), Some("Stella"));
        assert_eq!(spelled_name("K.A.T.I.E").as_deref(), Some("Katie"));
        assert_eq!(spelled_name("it's Stella"), None);
        assert_eq!(spelled_name("a la carte"), None);
    }

    #[test]
    fn hints_put_corrections_and_contacts_first_and_fit() {
        let mut b = book();
        add_correction(&mut b, "Stela", "Stella");
        let h = hint_words(&b);
        assert!(h.starts_with("Names: Stella, Stella Marsh, Chris Doyle"), "{h}");
        assert!(!h.contains("Booking Desk"), "agents are already in the prompt");
        assert!(h.ends_with('.'));
        let mut big = book();
        for i in 0..200 {
            big.names.push(NameEntry { name: format!("Person Number{i}"), emails: vec![], source: "gmail".into() });
        }
        assert!(hint_words(&big).len() <= HINT_MAX + 1);
        assert_eq!(hint_words(&NameBook::default()), "");
    }

    #[test]
    fn sender_query_uses_the_address() {
        let e = &book().names[1];
        assert_eq!(sender_query(e, "Chris Toronto shoot"), "from:chris@doyle.ca Toronto shoot");
        assert_eq!(sender_query(&book().names[3], ""), "from:\"Katie Brennan\"");
    }

    #[test]
    fn senders_parse_and_merge() {
        assert_eq!(parse_sender("Chris Doyle <Chris@Doyle.ca>"), Some(("Chris Doyle".into(), "chris@doyle.ca".into())));
        assert_eq!(parse_sender("\"Sam Agent\" <sam@agency.ca>"), Some(("Sam Agent".into(), "sam@agency.ca".into())));
        assert_eq!(parse_sender("chris.doyle@doyle.ca"), Some(("Chris Doyle".into(), "chris.doyle@doyle.ca".into())));
        assert_eq!(parse_sender("noreply@google.com"), None);
        let old = NameBook { corrections: vec![Correction { heard: "Stela".into(), right: "Stella".into() }], ..Default::default() };
        let m = merged(&old, vec![NameEntry { name: "Chris  Doyle".into(), emails: vec!["a@b.c".into()], source: "gmail".into() }, NameEntry { name: "chris doyle".into(), emails: vec!["d@e.f".into()], source: "gmail".into() }], 99);
        assert_eq!((m.names.len(), m.names[0].emails.len(), m.refreshed_at, m.corrections.len()), (1, 2, 99, 1));
    }

    #[test]
    fn sound_keys_fold_spellings() {
        assert_eq!(sound_key("Stella"), sound_key("Stela"));
        assert_eq!(sound_key("Katie"), sound_key("Caty"));
        assert_ne!(sound_key("Stella"), sound_key("Chris"));
    }
}
