//! The phone's Director Suite, run on the desktop (inbox kind `director`).
//!
//! The Android app's Rust side runs on the phone: there is no `G:\ai-hub\media` there and no local
//! model, so `media_project_create` on the phone failed ("create G:\ai-hub\media\projects\…:
//! Read-only file system") and the Self-tape Start never got past the first screen. The phone's
//! Director page now queues each JSON command as `{cmd, args}` (features/director/remote.ts); the
//! gateway checks the same allowlist (os_api.py `DIRECTOR_PHONE_CMDS`) and this runs it with the
//! desktop's own command functions, so the project, shot list and Director turn are the desktop's.
//!
//! Only planning and bookkeeping commands, plus staging a file the phone already uploaded to the
//! gateway (`media_ingest_upload`: an upload id, never a path). Rendering, Approve final, PC path
//! ingest, file reveal, version restore and ComfyUI never run from the phone: those stay clicks on
//! the PC.

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use super::dispatch::DispatchState;
use super::os_core::OsState;
use super::{director, director_brief, director_style, media, scene_reader};

/// Keep in step with os_api.py `DIRECTOR_PHONE_CMDS` and remote.ts (a Python test compares all three).
pub(crate) const PHONE_DIRECTOR_CMDS: [&str; 23] = [
    "media_projects",
    "media_project_create",
    "media_project_get",
    "media_project_update",
    "media_manifest_save",
    "media_chat_log",
    "director_turn",
    "media_review_get",
    "media_review_write",
    "media_deliverables_get",
    "media_transcript_lines",
    "media_plan_check",
    "media_intake_status",
    "media_sides_list",
    "media_style_get",
    "media_readiness",
    "media_render_plan",
    "media_note_add",
    "media_note_resolve",
    "media_asset_update",
    "director_brief_turn",
    // Staging Bin "Add" on the phone: a finished gateway upload, named by its id only.
    "media_ingest_upload",
    // Staging Bin thumbnails on the phone: read-only, the project's own working/thumbs/<id> only.
    "media_thumb_data",
];

/// The refusal for anything outside the allowlist (the phone shows it as is).
pub(crate) const DESKTOP_ONLY: &str = "That Director step needs the desktop app on the PC.";

/// The phone's payload `{cmd, args}` → (command, args object) (pure).
pub(crate) fn parse(p: &Value) -> Result<(&str, Value), String> {
    let cmd = p["cmd"].as_str().ok_or("director call needs a cmd")?;
    if !PHONE_DIRECTOR_CMDS.contains(&cmd) {
        return Err(DESKTOP_ONLY.into());
    }
    let args = match p.get("args") {
        None | Some(Value::Null) => json!({}),
        Some(a @ Value::Object(_)) => a.clone(),
        Some(_) => return Err("director args must be an object".into()),
    };
    Ok((cmd, args))
}

/// One named argument, as Tauri would read it (camelCase key; a missing one is `null`, so an
/// `Option` reads as None).
pub(crate) fn arg<T: DeserializeOwned>(a: &Value, key: &str) -> Result<T, String> {
    serde_json::from_value(a.get(key).cloned().unwrap_or(Value::Null)).map_err(|e| format!("{key}: {e}"))
}

/// The answer the phone gets: always an object, so an empty list or a unit still reads as done.
fn wrap<T: Serialize>(r: Result<T, String>) -> Result<Value, String> {
    let v = serde_json::to_value(r?).map_err(|e| e.to_string())?;
    Ok(json!({ "value": v }))
}

/// The IPC gate's hard-lock rule for the phone's Director calls (`security::gate::decide_with`
/// refuses every desktop `media_*` / `director_turn` invoke while the remote failsafe holds the
/// app): nothing the phone sends runs either. An idle / manual LOCK of the desktop screen doesn't
/// refuse it (the gateway token is the phone's key, as for every other inbox item). Pure.
pub(crate) fn hard_lock_refusal(hard_locked: bool) -> Result<(), String> {
    if hard_locked {
        return Err("HARD_LOCKED: the remote failsafe locked the app on the PC; nothing was done.".into());
    }
    Ok(())
}

/// Run one phone Director call on this desktop.
pub(crate) async fn run(app: &AppHandle, p: &Value) -> Result<Value, String> {
    let (cmd, a) = parse(p)?;
    hard_lock_refusal(crate::security::commands::hard_locked())?;
    let app = app.clone();
    match cmd {
        "media_projects" => wrap(media::media_projects(app).await),
        "media_project_create" => wrap(media::media_project_create(app, arg(&a, "title")?, arg(&a, "source")?).await),
        "media_project_get" => wrap(media::media_project_get(app, arg(&a, "slug")?).await),
        "media_project_update" => wrap(media::media_project_update(app, arg(&a, "slug")?, arg(&a, "title")?, arg(&a, "brief")?, arg(&a, "status")?, arg(&a, "speed")?).await),
        "media_manifest_save" => wrap(media::media_manifest_save(app, arg(&a, "slug")?, arg(&a, "manifest")?).await),
        "media_chat_log" => wrap(media::media_chat_log(app, arg(&a, "slug")?, arg(&a, "append")?).await),
        "director_turn" => {
            let req: director::DirectorTurnRequest = arg(&a, "req")?;
            let h = app.clone();
            wrap(director::director_turn(app, h.state::<DispatchState>(), h.state::<OsState>(), req).await)
        }
        // "Talk it through" from the phone: the PC calls Gemini with its own key (never the phone).
        "director_brief_turn" => {
            let req: director_brief::BriefTurnRequest = arg(&a, "req")?;
            let h = app.clone();
            wrap(director_brief::director_brief_turn(h.state::<DispatchState>(), h.state::<OsState>(), req).await)
        }
        "media_review_get" => wrap(media::media_review_get(app, arg(&a, "slug")?).await),
        "media_review_write" => wrap(media::media_review_write(app, arg(&a, "slug")?, arg(&a, "round")?, arg(&a, "summary")?, arg(&a, "openDecisions")?).await),
        "media_deliverables_get" => wrap(media::media_deliverables_get(app, arg(&a, "slug")?).await),
        "media_transcript_lines" => wrap(media::media_transcript_lines(app, arg(&a, "slug")?, arg(&a, "maxChars")?).await),
        "media_plan_check" => wrap(media::media_plan_check(app, arg(&a, "slug")?, arg(&a, "clips")?, arg(&a, "plan")?).await),
        "media_intake_status" => wrap(media::media_intake_status(app, arg(&a, "slug")?).await),
        "media_sides_list" => wrap(scene_reader::media_sides_list(app, arg(&a, "slug")?).await),
        "media_style_get" => wrap(director_style::media_style_get(app).await),
        "media_readiness" => {
            let h = app.clone();
            wrap(media::media_readiness(app, h.state::<OsState>(), h.state::<DispatchState>()).await)
        }
        "media_render_plan" => wrap(media::media_render_plan(app, arg(&a, "slug")?, arg(&a, "proposedBy")?).await),
        "media_note_add" => wrap(media::media_note_add(app, arg(&a, "slug")?, arg(&a, "note")?).await),
        "media_note_resolve" => wrap(media::media_note_resolve(app, arg(&a, "slug")?, arg(&a, "noteId")?, arg(&a, "manual")?).await),
        "media_ingest_upload" => wrap(media::media_ingest_upload(app, arg(&a, "slug")?, arg(&a, "uploadId")?, arg(&a, "role")?).await),
        "media_thumb_data" => wrap(media::media_thumb_data(app, arg(&a, "slug")?, arg(&a, "assetId")?).await),
        "media_asset_update" => wrap(media::media_asset_update(app, arg(&a, "slug")?, arg(&a, "assetId")?, arg(&a, "tags")?, arg(&a, "moments")?, arg(&a, "slotId")?).await),
        _ => Err(DESKTOP_ONLY.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_allowlisted_commands_with_an_object_parse() {
        let p = json!({ "cmd": "media_project_create", "args": { "title": "Self-tape" } });
        let (cmd, args) = parse(&p).unwrap();
        assert_eq!((cmd, args["title"].as_str()), ("media_project_create", Some("Self-tape")));
        assert_eq!(parse(&json!({ "cmd": "media_projects" })).unwrap().1, json!({}));
        for bad in ["media_render_execute", "media_approve_final", "media_ingest_paths", "media_ingest_begin", "media_ingest_chunk", "media_ingest_finish", "media_reveal", "media_manifest_restore", "comfy_enqueue", "security_lock"] {
            assert_eq!(parse(&json!({ "cmd": bad, "args": {} })).unwrap_err(), DESKTOP_ONLY, "{bad}");
        }
        assert!(parse(&json!({ "args": {} })).is_err());
        assert!(parse(&json!({ "cmd": "media_projects", "args": "x" })).is_err());
    }

    #[test]
    fn args_read_like_tauri_camel_case_and_missing_is_none() {
        let a = json!({ "slug": "s", "maxChars": 400, "slotId": "" });
        assert_eq!(arg::<String>(&a, "slug").unwrap(), "s");
        assert_eq!(arg::<Option<usize>>(&a, "maxChars").unwrap(), Some(400));
        assert_eq!(arg::<Option<String>>(&a, "slotId").unwrap(), Some(String::new()));
        assert_eq!(arg::<Option<String>>(&a, "title").unwrap(), None);
        assert!(arg::<String>(&a, "title").unwrap_err().starts_with("title:"));
        let req: director::DirectorTurnRequest = arg(&json!({ "req": { "text": "Draft a shot list", "history": [], "context": "", "streamId": "x" } }), "req").unwrap();
        assert_eq!(req.text, "Draft a shot list");
        let b: director_brief::BriefTurnRequest = arg(&json!({ "req": { "provider": "gemini", "system": "s", "messages": [{ "role": "user", "text": "a TikTok" }], "schema": {}, "attachment": null } }), "req").unwrap();
        assert_eq!((b.provider.as_str(), b.attachment.is_none()), ("gemini", true));
        assert!(parse(&json!({ "cmd": "director_brief_turn", "args": { "req": {} } })).is_ok());
    }

    #[test]
    fn a_finished_phone_upload_stages_by_id() {
        let p = json!({ "cmd": "media_ingest_upload", "args": { "slug": "s", "uploadId": "0123456789abcdef0123456789abcdef", "role": "clip" } });
        let (cmd, a) = parse(&p).unwrap();
        assert_eq!(cmd, "media_ingest_upload");
        assert_eq!(arg::<String>(&a, "uploadId").unwrap(), "0123456789abcdef0123456789abcdef");
        assert_eq!(arg::<String>(&a, "role").unwrap(), "clip");
    }

    #[test]
    fn a_thumbnail_is_asked_for_by_slug_and_asset_id_only() {
        let p = json!({ "cmd": "media_thumb_data", "args": { "slug": "s", "assetId": "a-k3x9" } });
        let (cmd, a) = parse(&p).unwrap();
        assert_eq!(cmd, "media_thumb_data");
        assert_eq!((arg::<String>(&a, "slug").unwrap(), arg::<String>(&a, "assetId").unwrap()), ("s".to_string(), "a-k3x9".to_string()));
        assert!(arg::<String>(&json!({ "slug": "s" }), "assetId").is_err());
    }

    #[test]
    fn the_remote_failsafe_stops_phone_director_calls() {
        let e = hard_lock_refusal(true).unwrap_err();
        assert!(e.starts_with("HARD_LOCKED") && e.contains("nothing was done"), "{e}");
        assert!(hard_lock_refusal(false).is_ok());
    }

    #[test]
    fn answers_are_always_an_object() {
        assert_eq!(wrap::<Vec<u8>>(Ok(vec![])).unwrap(), json!({ "value": [] }));
        assert_eq!(wrap::<()>(Ok(())).unwrap(), json!({ "value": null }));
        assert_eq!(wrap::<()>(Err("nope".into())).unwrap_err(), "nope");
    }
}
