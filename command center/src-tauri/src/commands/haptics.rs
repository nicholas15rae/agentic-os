//! Hold-to-switch haptics on Android through `HapticsPlugin.kt` (Android's own haptic feedback, so
//! the phone's touch-feedback setting applies). Elsewhere a no-op: the webview falls back to
//! `navigator.vibrate` where that exists.

use serde::Serialize;

#[cfg(target_os = "android")]
pub struct Haptics<R: tauri::Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(mobile)]
pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("haptics")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("os.agentic.commandcenter", "HapticsPlugin")?;
                _app.manage(Haptics(handle));
            }
            Ok(())
        })
        .build()
}

#[derive(Serialize)]
#[allow(dead_code)]
struct Args<'a> {
    kind: &'a str,
}

/// The feedback kinds the webview may ask for (pure).
pub fn kind_ok(kind: &str) -> bool {
    matches!(kind, "tick" | "land" | "open")
}

/// One haptic: "tick" (an item passed), "land" (released on an item) or "open" (list opened).
/// Returns false where there's no native haptics (the webview then vibrates itself).
#[tauri::command]
pub fn haptic(app: tauri::AppHandle, kind: String) -> Result<bool, String> {
    if !kind_ok(&kind) {
        return Err("unknown haptic".into());
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let Some(h) = app.try_state::<Haptics<tauri::Wry>>() else { return Ok(false) };
        h.0.run_mobile_plugin::<()>("perform", Args { kind: &kind }).map_err(|e| e.to_string())?;
        Ok(true)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_known_kinds() {
        assert!(super::kind_ok("tick") && super::kind_ok("land") && super::kind_ok("open"));
        assert!(!super::kind_ok("buzz"));
    }
}
