//! Is Nic's phone connected right now? (Remote readiness, item 4.)
//!
//! The gateway (`remote_presence.py`) marks the phone present on every remote `/api` request its
//! network lock lets through, and writes the last time to
//! `<gateway.workdir>/data/command-center/remote-presence.json` at most every 15 s. Loopback (this
//! app) never counts. The idle-time GPU borrowers read it here: a ComfyUI batch (which unloads
//! Tony's model) doesn't start while the phone was seen inside its window, and a phone request
//! after a batch started preempts it, so Tony is put back (comfy.rs `admit` / `preempt_reason`).
//!
//! A missing or unreadable file reads as "not seen" (the gateway may be an older build).

use std::path::{Path, PathBuf};

/// The file the gateway writes, under its workdir.
pub fn presence_file(workdir: &Path) -> PathBuf {
    workdir.join("data").join("command-center").join("remote-presence.json")
}

/// The phone's last request as Unix ms, from the file's text (pure).
pub fn parse_last_seen_ms(text: &str) -> Option<u64> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    v["lastSeenMs"].as_u64().or_else(|| v["lastSeen"].as_f64().filter(|s| *s > 0.0).map(|s| (s * 1000.0) as u64)).filter(|ms| *ms > 0)
}

/// The phone's last request as Unix ms (None: never seen, or no file).
pub fn last_seen_ms(workdir: &Path) -> Option<u64> {
    std::fs::read_to_string(presence_file(workdir)).ok().as_deref().and_then(parse_last_seen_ms)
}

/// ms since the phone was last seen, capped at 0 for a clock that ran backwards (pure).
pub fn seen_ago_ms(last_seen_ms: Option<u64>, now_ms: u64) -> Option<u64> {
    last_seen_ms.map(|t| now_ms.saturating_sub(t))
}

/// The live gateway workdir's last-seen (the app's providers.json `gateway.workdir`).
pub fn live_last_seen_ms(app: &tauri::AppHandle) -> Option<u64> {
    use tauri::Manager;
    let wd = app.state::<super::dispatch::DispatchState>().snapshot().gateway.workdir;
    if wd.trim().is_empty() {
        return None;
    }
    last_seen_ms(Path::new(&wd))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_what_the_gateway_writes() {
        assert_eq!(parse_last_seen_ms(r#"{"lastSeen": 1000.5, "lastSeenMs": 1000500, "device": "dev-1", "kind": "phone"}"#), Some(1_000_500));
        assert_eq!(parse_last_seen_ms(r#"{"lastSeen": 2.0}"#), Some(2_000), "seconds only");
        assert_eq!(parse_last_seen_ms(r#"{"lastSeen": 0}"#), None);
        assert_eq!(parse_last_seen_ms("not json"), None);
        assert_eq!(parse_last_seen_ms("{}"), None);
    }

    #[test]
    fn a_missing_file_is_never_seen() {
        let d = std::env::temp_dir().join(format!("cc-presence-{}-{}", std::process::id(), super::super::arbiter::now_ms()));
        assert_eq!(last_seen_ms(&d), None);
        std::fs::create_dir_all(presence_file(&d).parent().unwrap()).unwrap();
        std::fs::write(presence_file(&d), r#"{"lastSeenMs": 42}"#).unwrap();
        assert_eq!(last_seen_ms(&d), Some(42));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn ago_never_underflows() {
        assert_eq!(seen_ago_ms(Some(1_000), 5_000), Some(4_000));
        assert_eq!(seen_ago_ms(Some(9_000), 5_000), Some(0));
        assert_eq!(seen_ago_ms(None, 5_000), None);
    }
}
