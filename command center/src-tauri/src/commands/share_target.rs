//! Section 27.1, Share to Tony: the Android share sheet hands files to `ShareTargetPlugin.kt`,
//! which copies them into this app's private cache (`<cache>/shared/`). The webview lists them with
//! `share_pending`, and reads one back with `share_read` only from that folder (never an arbitrary
//! path), then `share_discard`s it once sent or cancelled. Desktop: nothing is ever pending.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct SharedItem {
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub mime: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub text: Option<String>,
}

/// `path` resolved, when it is a file directly inside `base` (pure apart from canonicalising).
pub fn inside(base: &Path, path: &Path) -> Option<PathBuf> {
    let base = base.canonicalize().ok()?;
    let p = path.canonicalize().ok()?;
    (p.parent() == Some(base.as_path()) && p.is_file()).then_some(p)
}

#[cfg(target_os = "android")]
pub struct ShareTarget<R: tauri::Runtime>(tauri::plugin::PluginHandle<R>);

/// Registers the Kotlin share target (Android); a no-op plugin elsewhere on mobile.
#[cfg(mobile)]
pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("share-target")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("os.agentic.commandcenter", "ShareTargetPlugin")?;
                _app.manage(ShareTarget(handle));
            }
            Ok(())
        })
        .build()
}

#[allow(dead_code)]
fn shared_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path().app_cache_dir().map(|d| d.join("shared")).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct PendingResp {
    items: Vec<SharedItem>,
}

/// Items shared into the app since the last call (each is returned once).
#[tauri::command]
pub fn share_pending(app: tauri::AppHandle) -> Result<Vec<SharedItem>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let Some(p) = app.try_state::<ShareTarget<tauri::Wry>>() else { return Ok(vec![]) };
        let r: PendingResp = p.0.run_mobile_plugin("pending", ()).map_err(|e| e.to_string())?;
        Ok(r.items)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(vec![])
    }
}

/// The bytes of one shared file (only from `<cache>/shared/`).
#[tauri::command]
pub fn share_read(app: tauri::AppHandle, path: String) -> Result<tauri::ipc::Response, String> {
    let base = shared_dir(&app)?;
    let p = inside(&base, Path::new(&path)).ok_or("NOT_SHARED: not a shared file")?;
    std::fs::read(p).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// Forget a shared file (after it was sent, or the card was cancelled).
#[tauri::command]
pub fn share_discard(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let base = shared_dir(&app)?;
    if let Some(p) = inside(&base, Path::new(&path)) {
        std::fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_files_directly_in_the_shared_folder() {
        let root = std::env::temp_dir().join(format!("share-test-{}", std::process::id()));
        let shared = root.join("shared");
        std::fs::create_dir_all(shared.join("sub")).unwrap();
        std::fs::write(shared.join("a.jpg"), b"x").unwrap();
        std::fs::write(root.join("secret.txt"), b"x").unwrap();
        std::fs::write(shared.join("sub").join("b.jpg"), b"x").unwrap();
        assert!(inside(&shared, &shared.join("a.jpg")).is_some());
        assert!(inside(&shared, &shared.join("..").join("secret.txt")).is_none(), "no climbing out");
        assert!(inside(&shared, &root.join("secret.txt")).is_none());
        assert!(inside(&shared, &shared.join("sub").join("b.jpg")).is_none(), "direct children only");
        assert!(inside(&shared, &shared.join("missing.jpg")).is_none());
        assert!(inside(&shared, &shared).is_none(), "not the folder itself");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn plugin_items_parse_with_missing_fields() {
        let v: Vec<SharedItem> = serde_json::from_str(r#"[{"name":"a.jpg","mime":"image/jpeg","size":5,"path":"/x/a.jpg"},{"mime":"text/plain","text":"https://x.y"}]"#).unwrap();
        assert_eq!(v[0].path.as_deref(), Some("/x/a.jpg"));
        assert_eq!(v[1].text.as_deref(), Some("https://x.y"));
        assert_eq!(v[1].size, 0);
    }
}
