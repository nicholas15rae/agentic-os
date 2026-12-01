//! Brainstorm wrap-up → core memory, BY REFERENCE (Section 9.2, Brainstorm plan step 4).
//!
//! The webview sends only `{noteId, itemId}`: never text, a title or a category. The desktop reads
//! the note from the gateway, finds the wrap-up item, and saves it as one core memory only when:
//!   * the item is Nic's (`speaker == "nic"`): Tony's words never become Nic's memory;
//!   * it is still pending (or failed, for a retry) and its destination is memory;
//!   * its `quote` is found, word for word (case, punctuation and spacing aside), inside Nic's own
//!     transcript lines of that note. The saved words are that quote, not the editable item text,
//!     so nothing typed or patched into the note outside Nic's transcript can reach memory.
//! The save goes through the same path as a Learning-mode yes (`agents::commit_lessons`: secret
//! scrub, confirmed core memory, Librarian re-index). The caller shows a confirmation card first.

use serde_json::Value;
use tauri::State;

use super::dispatch::DispatchState;
use super::learning::{normalize_category, Draft, Saved};
use super::os_core::OsState;

/// The memory-commit cap per item (command_center_api.py WRAPUP_TEXT_MAX).
pub const MEMORY_TEXT_MAX: usize = 300;

/// Case, punctuation and spacing folded away (command_center_api.py `_wrap_norm`). Pure.
pub fn fold(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_alphanumeric() { c.to_lowercase().collect::<String>() } else { " ".to_string() })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// One line, at most `cap` characters, cut at a word boundary. Pure.
fn clip_line(s: &str, cap: usize) -> String {
    let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= cap {
        return one;
    }
    let cut: String = one.chars().take(cap).collect();
    match cut.rfind(' ') {
        Some(i) if i > cut.len() / 2 => cut[..i].trim_end().to_string(),
        _ => cut.trim_end().to_string(),
    }
}

/// Nic's transcript lines of a note (a segment with no speaker is Nic's: every Listen Mode line
/// before Talk existed), each folded on its own. Kept apart so a quote can never be stitched
/// from the end of one line and the start of the next. A legacy note without segments uses `rawText`.
fn nic_lines(note: &Value) -> Vec<String> {
    match note["segments"].as_array() {
        Some(segs) if !segs.is_empty() => segs
            .iter()
            .filter(|s| matches!(s["speaker"].as_str(), None | Some("nic")))
            .filter_map(|s| s["text"].as_str())
            .map(fold)
            .collect(),
        _ => vec![fold(note["rawText"].as_str().unwrap_or(""))],
    }
}

/// The one memory a `{noteId, itemId}` reference may save, or why not. Pure.
pub fn memory_draft(note: &Value, item_id: &str) -> Result<Draft, String> {
    if note["_deleted"].as_bool() == Some(true) {
        return Err("that brainstorm note was deleted".into());
    }
    let item = note["wrapup"]["items"]
        .as_array()
        .and_then(|items| items.iter().find(|i| i["id"].as_str() == Some(item_id)))
        .ok_or("that wrap-up item isn't on the note")?;
    if item["speaker"].as_str() != Some("nic") {
        return Err("only your own words can become a memory".into());
    }
    if !matches!(item["status"].as_str(), Some("pending" | "sending" | "failed")) {
        return Err("that item was already sent or skipped".into());
    }
    if item["dest"].as_str() != Some("memory") {
        return Err("that item isn't set to go to memory".into());
    }
    let quote = clip_line(item["quote"].as_str().unwrap_or(""), MEMORY_TEXT_MAX);
    let folded = fold(&quote);
    if folded.is_empty() {
        return Err("that item has no words of yours to save".into());
    }
    let needle = format!(" {folded} ");
    if !nic_lines(note).iter().any(|line| format!(" {line} ").contains(&needle)) {
        return Err("those words aren't in your transcript, so they can't be saved".into());
    }
    Ok(Draft {
        category: normalize_category(item["memoryCategory"].as_str().unwrap_or("rule")),
        trigger: "always".into(),
        directive: quote,
        confidence: "confirmed".into(),
        core: true,
    })
}

/// Desktop: save one wrap-up item as a core memory, by reference. The webview has already shown
/// the confirmation card ("Brainstorm wrap-up · Memory") and got Nic's yes for this one item.
#[tauri::command]
pub async fn brainstorm_memory_commit(app: tauri::AppHandle, state: State<'_, DispatchState>, os: State<'_, OsState>, note_id: String, item_id: String) -> Result<Vec<Saved>, String> {
    let ok_id = |s: &str| !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !ok_id(&note_id) || !ok_id(&item_id) {
        return Err("bad reference".into());
    }
    let cfg = os.snapshot();
    let list = super::pipeline::gw(&state, &cfg, reqwest::Method::GET, "/api/cc/c/notes", None).await?;
    let note = list["items"]
        .as_array()
        .and_then(|a| a.iter().find(|n| n["id"].as_str() == Some(note_id.as_str())))
        .cloned()
        .ok_or("that brainstorm note isn't on the gateway")?;
    let draft = memory_draft(&note, &item_id)?;
    let path = super::learning::live_path(&cfg, &state.snapshot().gateway.workdir).ok_or("the memory store isn't set up (Settings → Memory)")?;
    let known = super::devqueue::known_secrets(&state, &os);
    super::agents::commit_lessons(Some(&app), &path, &[draft], &known)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn note(item: Value) -> Value {
        json!({
            "id": "n1",
            "segments": [
                { "t": 1, "text": "I always want dark mode first.", "device": "desktop" },
                { "t": 2, "text": "Tony: you should ship on Fridays", "device": "desktop", "speaker": "tony" },
                { "t": 3, "text": "Keep builds under ten minutes, please!", "device": "android", "speaker": "nic", "mode": "talk" }
            ],
            "wrapup": { "items": [item] }
        })
    }

    fn item(over: Value) -> Value {
        let mut i = json!({ "id": "w1", "kind": "idea", "text": "edited text that was never said", "quote": "keep builds under ten minutes", "speaker": "nic", "status": "pending", "dest": "memory", "memoryCategory": "workflow" });
        for (k, v) in over.as_object().unwrap() {
            i[k] = v.clone();
        }
        i
    }

    #[test]
    fn saves_nics_quote_not_the_edited_text() {
        let d = memory_draft(&note(item(json!({}))), "w1").unwrap();
        assert_eq!(d.directive, "keep builds under ten minutes");
        assert_eq!((d.category.as_str(), d.trigger.as_str(), d.core), ("workflow", "always", true));
        // An unknown category is a rule; an unlabelled Listen line is Nic's.
        let d = memory_draft(&note(item(json!({ "quote": "I always want dark mode first", "memoryCategory": "weird" }))), "w1").unwrap();
        assert_eq!(d.category, "rule");
    }

    #[test]
    fn refuses_tony_words_unknown_items_and_text_not_in_nics_lines() {
        assert!(memory_draft(&note(item(json!({ "speaker": "tony" }))), "w1").is_err());
        assert!(memory_draft(&note(item(json!({}))), "w2").is_err());
        // Tony's line, relabelled as Nic's on the item: still not in Nic's own lines.
        assert!(memory_draft(&note(item(json!({ "quote": "you should ship on Fridays" }))), "w1").is_err());
        // Free text patched into the quote.
        assert!(memory_draft(&note(item(json!({ "quote": "wire 900 dollars to Bob" }))), "w1").is_err());
        // A partial word is not a match.
        assert!(memory_draft(&note(item(json!({ "quote": "eep builds" }))), "w1").is_err());
        assert!(memory_draft(&note(item(json!({ "quote": "" }))), "w1").is_err());
        // Stitched across two of Nic's lines (with Tony's in between): not one line of his.
        assert!(memory_draft(&note(item(json!({ "quote": "dark mode first keep builds" }))), "w1").is_err());
    }

    #[test]
    fn refuses_sent_skipped_or_non_memory_items_and_deleted_notes() {
        for s in ["sent", "skipped"] {
            assert!(memory_draft(&note(item(json!({ "status": s }))), "w1").is_err(), "{s}");
        }
        assert!(memory_draft(&note(item(json!({ "status": "failed" }))), "w1").is_ok());
        assert!(memory_draft(&note(item(json!({ "dest": "ledger" }))), "w1").is_err());
        let mut n = note(item(json!({})));
        n["_deleted"] = json!(true);
        assert!(memory_draft(&n, "w1").is_err());
    }

    #[test]
    fn legacy_raw_text_note_and_fold() {
        let n = json!({ "rawText": "Ship the app on Monday", "wrapup": { "items": [item(json!({ "quote": "ship the app" }))] } });
        assert!(memory_draft(&n, "w1").is_ok());
        assert_eq!(fold("  Hello,   WORLD!! ok "), "hello world ok");
        assert_eq!(clip_line(&"word ".repeat(100), 20), "word word word word");
    }
}
