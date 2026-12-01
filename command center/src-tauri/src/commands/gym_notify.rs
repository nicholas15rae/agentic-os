//! Fix pass 12-01 (item 5c): the gym check-in backup on Android through `GymNotifyPlugin.kt`. Once
//! Nic grants Notification access, its listener keeps only the TIME of a notification from the one
//! package set in Settings (LA Fitness by default) whose text matches the set pattern. The webview
//! reads the times (`gym_notify_pending`) and sends a once-a-day "gym visit" to the gateway.
//! Elsewhere (desktop) every command is a harmless no-op: nothing is ever available.

use serde::{Deserialize, Serialize};

#[cfg(target_os = "android")]
pub struct GymNotify<R: tauri::Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(mobile)]
pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("gym-notify")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("os.agentic.commandcenter", "GymNotifyPlugin")?;
                _app.manage(GymNotify(handle));
            }
            Ok(())
        })
        .build()
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct GymNotifyStatus {
    /// The listener exists here (Android).
    pub available: bool,
    /// Nic granted Notification access.
    pub granted: bool,
}

#[derive(Serialize)]
#[allow(dead_code)]
struct ConfigureArgs<'a> {
    on: bool,
    pkg: &'a str,
    pattern: &'a str,
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct GrantedResp {
    granted: bool,
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct PendingResp {
    times: Vec<i64>,
}

/// A package name Android could have (pure): `com.lafitness.lafitness`, letters / digits / `_` / `.`.
pub fn package_ok(pkg: &str) -> bool {
    let p = pkg.trim();
    !p.is_empty() && p.len() <= 120 && p.contains('.') && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.') && !p.starts_with('.') && !p.ends_with('.')
}

/// Check-in times worth sending (pure): positive, not in the future (a minute of clock slack), at
/// most 48 h old, sorted, at most one per day is decided by the gateway.
pub fn fresh_times(times: &[i64], now_ms: i64) -> Vec<i64> {
    let mut v: Vec<i64> = times.iter().copied().filter(|t| *t > 0 && *t <= now_ms + 60_000 && now_ms - *t <= 48 * 3600 * 1000).collect();
    v.sort_unstable();
    v.dedup();
    v
}

#[tauri::command]
pub fn gym_notify_status(app: tauri::AppHandle) -> Result<GymNotifyStatus, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let Some(p) = app.try_state::<GymNotify<tauri::Wry>>() else { return Ok(GymNotifyStatus::default()) };
        let r: GrantedResp = p.0.run_mobile_plugin("status", ()).map_err(|e| e.to_string())?;
        Ok(GymNotifyStatus { available: true, granted: r.granted })
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(GymNotifyStatus::default())
    }
}

/// What the listener watches: on / off, the package, and the text pattern.
#[tauri::command]
pub fn gym_notify_configure(app: tauri::AppHandle, on: bool, package: String, pattern: String) -> Result<(), String> {
    if on && !package_ok(&package) {
        return Err("not an Android package name".into());
    }
    let pattern: String = pattern.chars().take(120).collect();
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let Some(p) = app.try_state::<GymNotify<tauri::Wry>>() else { return Ok(()) };
        p.0.run_mobile_plugin::<()>("configure", ConfigureArgs { on, pkg: package.trim(), pattern: &pattern }).map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, on, pattern);
        Ok(())
    }
}

/// Opens Android's Notification access screen (Nic grants it there; the app never can).
#[tauri::command]
pub fn gym_notify_open_settings(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let Some(p) = app.try_state::<GymNotify<tauri::Wry>>() else { return Ok(false) };
        p.0.run_mobile_plugin::<()>("openSettings", ()).map_err(|e| e.to_string())?;
        Ok(true)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(false)
    }
}

/// Check-in times (ms epoch) the listener saw since the last call, each returned once.
#[tauri::command]
pub fn gym_notify_pending(app: tauri::AppHandle) -> Result<Vec<i64>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let Some(p) = app.try_state::<GymNotify<tauri::Wry>>() else { return Ok(vec![]) };
        let r: PendingResp = p.0.run_mobile_plugin("pending", ()).map_err(|e| e.to_string())?;
        Ok(fresh_times(&r.times, chrono::Utc::now().timestamp_millis()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(vec![])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn package_names() {
        assert!(package_ok("com.lafitness.lafitness"));
        assert!(package_ok(" com.example_app.v2 "));
        for bad in ["", "lafitness", "com.la fitness", "com/lafitness", ".com.x", "com.x.", "com.x;rm"] {
            assert!(!package_ok(bad), "{bad}");
        }
    }

    #[test]
    fn only_recent_real_times() {
        let now = 1_764_600_000_000_i64;
        let v = fresh_times(&[now - 1000, 0, -5, now + 3_600_000, now - 49 * 3600 * 1000, now - 1000, now - 5000], now);
        assert_eq!(v, vec![now - 5000, now - 1000]);
    }

    #[test]
    fn desktop_status_is_unavailable() {
        assert_eq!(GymNotifyStatus::default(), GymNotifyStatus { available: false, granted: false });
    }
}
