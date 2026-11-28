//! Lock-screen quick launch (phone fixes). `QuickLaunch.kt` runs the two launcher entries and the
//! native picker; this is the webview's way in.
//!
//! - `security_quick_state`: is a quick launch live, which action, is the phone still locked, and
//!   (only then) the lock-screen gateway token. It's a `security_*` command, so it answers while
//!   the app's own lock is on: Tony from the lock screen must not need the app PIN.
//! - `security_quick_unlock`: the phone's own unlock (fingerprint first), for a private ask.
//! - `security_quick_exit`: quick mode ends; back to the lock screen.
//! - `quick_config_set`: Settings saving what each gesture does (an ordinary, gated command).
//!
//! While a quick launch is live over the lock screen, the IPC gate refuses every other command
//! (`quick_refusal`, called from security::gate::decide): the quick screen has Tony, speech and the
//! translator through the gateway, never the app's own commands.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};

/// The gestures' actions (QuickPrefs.ACTIONS in Kotlin).
pub const ACTIONS: [&str; 5] = ["tony", "vision", "translate", "picker", "off"];
/// What the picker may show.
pub const PICKABLE: [&str; 3] = ["tony", "vision", "translate"];
/// Commands the quick screen may still run while the phone is locked.
const QUICK_OK: [&str; 1] = ["haptic"];

/// Set from the last `security_quick_state`: a quick launch is live and the phone is locked.
static OVER_LOCK: AtomicBool = AtomicBool::new(false);

pub fn over_lock_screen() -> bool {
    OVER_LOCK.load(Ordering::Relaxed)
}

/// Why the gate refuses `cmd` while quick mode is live over the lock screen, else None. Pure.
pub fn quick_refusal(over_lock: bool, cmd: &str) -> Option<String> {
    (over_lock && !cmd.starts_with("security_") && !QUICK_OK.contains(&cmd)).then(|| "QUICK_LOCKED: the phone is locked; unlock it for that".to_string())
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuickConfig {
    pub single: String,
    pub double: String,
    pub picker: Vec<String>,
    #[serde(default)]
    pub accent: Option<String>,
}

/// A config the phone may store: known actions, the picker a non-empty ordered subset with no
/// repeats, the accent a `#rrggbb` colour or nothing. Pure.
pub fn clean_config(c: &QuickConfig) -> Result<QuickConfig, String> {
    for a in [&c.single, &c.double] {
        if !ACTIONS.contains(&a.as_str()) {
            return Err(format!("unknown quick action '{a}'"));
        }
    }
    let mut picker: Vec<String> = Vec::new();
    for p in &c.picker {
        if !PICKABLE.contains(&p.as_str()) {
            return Err(format!("the picker can't show '{p}'"));
        }
        if !picker.contains(p) {
            picker.push(p.clone());
        }
    }
    if picker.is_empty() {
        return Err("the picker needs at least one option".into());
    }
    let accent = c.accent.as_ref().filter(|a| a.len() == 7 && a.starts_with('#') && a[1..].chars().all(|ch| ch.is_ascii_hexdigit())).cloned();
    Ok(QuickConfig { single: c.single.clone(), double: c.double.clone(), picker, accent })
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuickView {
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub action: String,
    #[serde(default)]
    pub keyguard_locked: bool,
    /// The lock-screen gateway token: only while a quick launch is live over the lock screen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
}

#[cfg(target_os = "android")]
pub struct QuickLaunch<R: tauri::Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(mobile)]
pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("quick-launch")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("os.agentic.commandcenter", "QuickLaunchPlugin")?;
                _app.manage(QuickLaunch(handle));
            }
            Ok(())
        })
        .build()
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct UnlockResp {
    ok: bool,
}

#[tauri::command]
pub fn security_quick_state(app: tauri::AppHandle) -> Result<QuickView, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let Some(q) = app.try_state::<QuickLaunch<tauri::Wry>>() else { return Ok(QuickView::default()) };
        let mut v: QuickView = q.0.run_mobile_plugin("state", ()).map_err(|e| e.to_string())?;
        let over = v.active && v.keyguard_locked;
        OVER_LOCK.store(over, Ordering::Relaxed);
        v.token = if over { super::phone_secrets::read(&app, "lockscreen-token")? } else { None };
        Ok(v)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        OVER_LOCK.store(false, Ordering::Relaxed);
        Ok(QuickView::default())
    }
}

/// The phone's own unlock for a private ask; true once it's unlocked. Only from a live quick launch.
#[tauri::command]
pub fn security_quick_unlock(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let q = app.try_state::<QuickLaunch<tauri::Wry>>().ok_or("quick launch not ready")?;
        let r: UnlockResp = q.0.run_mobile_plugin("unlock", ()).map_err(|e| e.to_string())?;
        if r.ok {
            OVER_LOCK.store(false, Ordering::Relaxed);
        }
        Ok(r.ok)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(true)
    }
}

#[tauri::command]
pub fn security_quick_exit(app: tauri::AppHandle) -> Result<(), String> {
    OVER_LOCK.store(false, Ordering::Relaxed);
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        if let Some(q) = app.try_state::<QuickLaunch<tauri::Wry>>() {
            q.0.run_mobile_plugin::<()>("exit", ()).map_err(|e| e.to_string())?;
        }
    }
    let _ = app;
    Ok(())
}

/// Settings → Appearance → Lock-screen quick launch: what each gesture does and the picker.
#[tauri::command]
pub fn quick_config_set(app: tauri::AppHandle, config: QuickConfig) -> Result<QuickConfig, String> {
    let c = clean_config(&config)?;
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        if let Some(q) = app.try_state::<QuickLaunch<tauri::Wry>>() {
            q.0.run_mobile_plugin::<()>("setConfig", &c).map_err(|e| e.to_string())?;
        }
    }
    let _ = app;
    Ok(c)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(single: &str, double: &str, picker: &[&str], accent: Option<&str>) -> QuickConfig {
        QuickConfig { single: single.into(), double: double.into(), picker: picker.iter().map(|s| s.to_string()).collect(), accent: accent.map(Into::into) }
    }

    #[test]
    fn configs_are_cleaned() {
        let c = clean_config(&cfg("tony", "picker", &["translate", "tony", "translate"], Some("#2DD4bf"))).unwrap();
        assert_eq!(c.picker, vec!["translate", "tony"]);
        assert_eq!(c.accent.as_deref(), Some("#2DD4bf"));
        assert_eq!(clean_config(&cfg("off", "vision", &["vision"], Some("red"))).unwrap().accent, None);
        assert!(clean_config(&cfg("trading", "picker", &["tony"], None)).is_err());
        assert!(clean_config(&cfg("tony", "picker", &["picker"], None)).is_err(), "the picker can't open itself");
        assert!(clean_config(&cfg("tony", "picker", &[], None)).is_err());
    }

    #[test]
    fn over_the_lock_screen_only_security_and_haptics_pass() {
        assert!(quick_refusal(true, "os_turn").unwrap().starts_with("QUICK_LOCKED"));
        assert!(quick_refusal(true, "phone_secret_get").is_some());
        assert!(quick_refusal(true, "finance_summary").is_some());
        assert!(quick_refusal(true, "security_quick_unlock").is_none());
        assert!(quick_refusal(true, "haptic").is_none());
        assert!(quick_refusal(false, "os_turn").is_none(), "unlocked: nothing changes");
    }

    #[test]
    fn the_view_never_serialises_an_absent_token() {
        let v = serde_json::to_value(QuickView { active: true, action: "tony".into(), keyguard_locked: false, token: None }).unwrap();
        assert_eq!(v, serde_json::json!({ "active": true, "action": "tony", "keyguardLocked": false }));
    }
}
