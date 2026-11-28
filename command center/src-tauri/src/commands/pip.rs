//! Floating map (Android picture-in-picture) through `PipPlugin.kt`. `pip_set(true)` arms
//! auto-enter when Nic leaves the app (route showing + Settings switch on); `pip_state` tells the
//! webview whether it is in the floating window now. Elsewhere: no-ops.

use serde::{Deserialize, Serialize};

#[cfg(target_os = "android")]
pub struct Pip<R: tauri::Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(mobile)]
pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("pip")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("os.agentic.commandcenter", "PipPlugin")?;
                _app.manage(Pip(handle));
            }
            Ok(())
        })
        .build()
}

#[derive(Serialize)]
#[allow(dead_code)]
struct SetArgs {
    enabled: bool,
}

#[derive(Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PipView {
    pub in_pip: bool,
}

/// Arm (or disarm) the floating map for when the app is left. False where there's no PiP.
#[tauri::command]
pub fn pip_set(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let Some(p) = app.try_state::<Pip<tauri::Wry>>() else { return Ok(false) };
        p.0.run_mobile_plugin::<()>("set", SetArgs { enabled }).map_err(|e| e.to_string())?;
        Ok(true)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, enabled);
        Ok(false)
    }
}

/// Whether the app is showing in the floating window right now.
#[tauri::command]
pub fn pip_state(app: tauri::AppHandle) -> Result<PipView, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let Some(p) = app.try_state::<Pip<tauri::Wry>>() else { return Ok(PipView::default()) };
        p.0.run_mobile_plugin("state", ()).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(PipView::default())
    }
}
