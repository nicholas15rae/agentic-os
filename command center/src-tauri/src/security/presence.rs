//! Remote readiness: activity from a signed-in remote device counts as input for the desktop's
//! base session (`Sessions::touch_remote`).
//!
//! The gateway already records when each signed-in device was last seen (`device_registry.py`,
//! at most once a minute per device) in `<repo>/data/command-center/devices.json`. The security
//! watcher reads it every `EVERY_S` and passes the newest stamp on. What counts:
//!
//! - a per-device token that hasn't been signed out, and the old shared token (`kind: shared`);
//! - NOT the desktop app itself (`kind: local`, loopback) and NOT a lock-screen token
//!   (`scope: lockscreen`): a phone that is still locked must not keep the desktop signed in.
//!
//! Only the base session's idle window uses this; step-ups never do (see `touch_remote`).

use std::path::{Path, PathBuf};

/// How often the watcher looks at the devices file (seconds).
pub const EVERY_S: f64 = 15.0;

/// `<repo>/data/command-center/devices.json` for the security dir `<repo>/data/security`.
pub fn devices_file(security_dir: &Path) -> Option<PathBuf> {
    super::repo_of(security_dir).map(|r| r.join("data").join("command-center").join("devices.json"))
}

/// The newest `lastSeen` of a signed-in remote device in the gateway's devices file. Pure.
pub fn last_remote_activity(text: &str) -> Option<f64> {
    let v: serde_json::Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    v.get("devices")?
        .as_array()?
        .iter()
        .filter(|d| {
            let kind = d["kind"].as_str().unwrap_or("");
            let revoked = !d["revokedAt"].is_null();
            let scoped = d.get("scope").is_some_and(|s| !s.is_null());
            !revoked && !scoped && kind != "local"
        })
        .filter_map(|d| d["lastSeen"].as_f64())
        .filter(|t| t.is_finite())
        .fold(None, |m: Option<f64>, t| Some(m.map_or(t, |m| m.max(t))))
}

/// Read the devices file next to `security_dir` (None when there is none, or nothing counts).
pub fn read(security_dir: &Path) -> Option<f64> {
    let text = std::fs::read_to_string(devices_file(security_dir)?).ok()?;
    last_remote_activity(&text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_signed_in_remote_devices_count() {
        let text = r#"{"devices":[
            {"id":"local","kind":"local","lastSeen":9000,"revokedAt":null},
            {"id":"dev-a","kind":"phone","lastSeen":500,"revokedAt":null},
            {"id":"dev-b","kind":"phone","lastSeen":800,"revokedAt":null,"scope":"lockscreen","parent":"dev-a"},
            {"id":"dev-c","kind":"laptop","lastSeen":900,"revokedAt":950},
            {"id":"shared-100.84.0.9","kind":"shared","lastSeen":700,"revokedAt":null},
            {"id":"dev-d","kind":"phone","lastSeen":null,"revokedAt":null}
        ]}"#;
        assert_eq!(last_remote_activity(text), Some(700.0), "shared counts; local, lock-screen and signed-out don't");
        assert_eq!(last_remote_activity(r#"{"devices":[{"kind":"local","lastSeen":5}]}"#), None);
        assert_eq!(last_remote_activity("not json"), None);
        assert_eq!(last_remote_activity("{}"), None);
        assert_eq!(last_remote_activity("\u{feff}{\"devices\":[{\"kind\":\"phone\",\"lastSeen\":3}]}"), Some(3.0), "a BOM is fine");
    }

    #[test]
    fn the_devices_file_sits_beside_the_security_dir() {
        let d = PathBuf::from(r"G:\agentic os\data\security");
        assert_eq!(devices_file(&d).unwrap(), PathBuf::from(r"G:\agentic os\data\command-center\devices.json"));
        assert!(devices_file(Path::new(r"C:\x\security")).is_none(), "a phone (no repo) has none");
    }
}
