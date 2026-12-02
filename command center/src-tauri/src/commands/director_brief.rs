//! The Director's "Talk it through" brief assistant (docs/director-talk-it-through.md).
//!
//! One brief-model turn: the page (features/director/brief-contract.ts) sends the instructions, the
//! chat (Nic's words and the assistant's own questions only), the JSON response schema and, only
//! when Nic attached one on purpose, one photo or PDF. This sends it to the provider Nic picked in
//! Settings ("Brief assistant: Gemini / Local") and returns the raw text; the page validates it
//! against the same contract either way, so the screen doesn't change with the provider.
//!
//! - Gemini: a hard-coded Google host, the key from env / repo-root `.env` / keychain (`gemini`,
//!   the same entry the Overseer uses). The key goes only in the `x-goog-api-key` header and is
//!   never logged, returned or put in an error. Unit tests never reach Google (`live_cloud`).
//! - Local: a model on this PC only (`dispatch::run_chat_pc_only`: Local providers on loopback,
//!   e.g. LM Studio or the built-in llama.cpp engine). Never the droplet or a cloud model, even
//!   when the PC's model fails (Nic 12-02); then it says "The PC's model isn't available right
//!   now." and the panel offers the typed start. Never Tony's turn path.
//!
//! Errors start with a code the page turns into plain words: `NO_KEY:`, `OFFLINE:`.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::State;

use super::dispatch::{pc_only_plan, run_chat_pc_only, ChatMessage, DispatchState};
use super::os_core::OsState;

pub(crate) const GEMINI_BASE: &str = "https://generativelanguage.googleapis.com";
/// Fast and cheap: a brief is a few hundred tokens.
pub(crate) const GEMINI_BRIEF_MODEL: &str = "gemini-2.5-flash";
pub(crate) const GEMINI_SECS: u64 = 30;
pub(crate) const LOCAL_SECS: u64 = 120;
pub(crate) const MAX_SYSTEM_CHARS: usize = 8_000;
pub(crate) const MAX_SCHEMA_BYTES: usize = 8_000;
pub(crate) const MAX_MESSAGES: usize = 12;
pub(crate) const MAX_TEXT_CHARS: usize = 2_000;
/// An attachment's base64 (≈ 4 MB of file).
pub(crate) const MAX_ATTACH_B64: usize = 5_600_000;
pub(crate) const ATTACH_MIMES: [&str; 4] = ["image/png", "image/jpeg", "image/webp", "application/pdf"];

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BriefMsg {
    pub role: String,
    pub text: String,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BriefAttachment {
    /// Shown on the page only; Gemini's inline data takes no file name.
    #[allow(dead_code)]
    pub name: String,
    pub mime: String,
    pub data_base64: String,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BriefTurnRequest {
    pub provider: String,
    pub system: String,
    pub messages: Vec<BriefMsg>,
    pub schema: Value,
    #[serde(default)]
    pub attachment: Option<BriefAttachment>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BriefTurnResult {
    pub raw: String,
    pub provider: String,
    pub provider_id: String,
    pub latency_ms: u128,
}

/// The request, checked (pure): a known provider, bounded sizes, user/model roles only, an
/// attachment only of an allowed type and size, and none for the local model.
pub(crate) fn validate(req: &BriefTurnRequest) -> Result<(), String> {
    if req.provider != "gemini" && req.provider != "local" {
        return Err("brief provider must be gemini or local".into());
    }
    if req.system.trim().is_empty() || req.system.chars().count() > MAX_SYSTEM_CHARS {
        return Err("brief instructions are empty or too long".into());
    }
    if req.messages.is_empty() || req.messages.len() > MAX_MESSAGES {
        return Err(format!("1–{MAX_MESSAGES} brief messages required"));
    }
    if req.messages.last().map(|m| m.role.as_str()) != Some("user") {
        return Err("the last brief message must be Nic's".into());
    }
    for m in &req.messages {
        if m.role != "user" && m.role != "model" {
            return Err("brief message roles are user or model".into());
        }
        if m.text.trim().is_empty() || m.text.chars().count() > MAX_TEXT_CHARS {
            return Err("a brief message is empty or too long".into());
        }
    }
    if !req.schema.is_object() || serde_json::to_string(&req.schema).map(|s| s.len()).unwrap_or(usize::MAX) > MAX_SCHEMA_BYTES {
        return Err("brief schema must be a small JSON object".into());
    }
    if let Some(a) = &req.attachment {
        if req.provider != "gemini" {
            return Err("the local brief model can't read attachments".into());
        }
        if !ATTACH_MIMES.contains(&a.mime.as_str()) {
            return Err("only a photo (PNG, JPEG, WebP) or a PDF can be attached".into());
        }
        if a.data_base64.is_empty() || a.data_base64.len() > MAX_ATTACH_B64 || !a.data_base64.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=') {
            return Err("the attachment is empty, too big or not base64".into());
        }
    }
    Ok(())
}

/// The Gemini request body (pure): instructions, the chat, a file only when attached (inline, on
/// the last user message), JSON output under the page's schema.
pub(crate) fn gemini_body(req: &BriefTurnRequest) -> Value {
    let n = req.messages.len();
    let contents: Vec<Value> = req
        .messages
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let mut parts = vec![json!({ "text": m.text })];
            if i + 1 == n {
                if let Some(a) = &req.attachment {
                    parts.push(json!({ "inline_data": { "mime_type": a.mime, "data": a.data_base64 } }));
                }
            }
            json!({ "role": m.role, "parts": parts })
        })
        .collect();
    json!({
        "systemInstruction": { "parts": [{ "text": req.system }] },
        "contents": contents,
        "generationConfig": { "responseMimeType": "application/json", "responseSchema": req.schema, "temperature": 0.4 },
    })
}

/// The local model's messages (pure): the instructions (which carry the schema), then the chat.
pub(crate) fn local_messages(req: &BriefTurnRequest) -> Vec<ChatMessage> {
    let mut msgs = vec![ChatMessage::new("system", req.system.clone())];
    for m in &req.messages {
        msgs.push(ChatMessage::new(if m.role == "model" { "assistant" } else { "user" }, m.text.clone()));
    }
    msgs
}

/// An error with the key taken out, wherever it appears (pure).
pub(crate) fn scrub(msg: &str, key: &str) -> String {
    let k = key.trim();
    if k.len() < 4 {
        return msg.to_string();
    }
    msg.replace(k, "[key]")
}

/// The text of a Gemini answer (pure). Err for a refusal / empty answer.
pub(crate) fn gemini_text(v: &Value) -> Result<String, String> {
    if let Some(reason) = v["promptFeedback"]["blockReason"].as_str() {
        return Err(format!("Gemini declined ({reason})"));
    }
    let text: Vec<&str> = v["candidates"][0]["content"]["parts"].as_array().into_iter().flatten().filter_map(|p| p["text"].as_str()).collect();
    if text.is_empty() {
        return Err("Gemini returned no text".into());
    }
    Ok(text.join(""))
}

/// One Gemini call to `base` (Google in the app, a local mock in tests). The key is sent only as
/// a header; every error is scrubbed of it.
pub(crate) async fn gemini_call(http: &reqwest::Client, base: &str, key: &str, req: &BriefTurnRequest, secs: u64) -> Result<String, String> {
    let url = format!("{base}/v1beta/models/{GEMINI_BRIEF_MODEL}:generateContent");
    let r = http
        .post(url)
        .header("x-goog-api-key", key)
        .json(&gemini_body(req))
        .timeout(Duration::from_secs(secs))
        .send()
        .await
        .map_err(|e| scrub(&format!("OFFLINE: {}", if e.is_timeout() { "Gemini timed out".to_string() } else { e.without_url().to_string() }), key))?;
    let status = r.status();
    let v: Value = r.json().await.map_err(|e| scrub(&format!("Gemini answer unreadable: {}", e.without_url()), key))?;
    if !status.is_success() {
        let m = v["error"]["message"].as_str().unwrap_or("error");
        let code = if status.as_u16() == 400 && m.to_ascii_lowercase().contains("api key") { "NO_KEY: " } else { "" };
        return Err(scrub(&format!("{code}Gemini {}: {}", status.as_u16(), m.chars().take(200).collect::<String>()), key));
    }
    gemini_text(&v).map_err(|e| scrub(&e, key))
}

/// One brief-model turn (Settings → Director → Brief assistant picks `req.provider`).
#[tauri::command]
pub async fn director_brief_turn(state: State<'_, DispatchState>, os: State<'_, OsState>, req: BriefTurnRequest) -> Result<BriefTurnResult, String> {
    validate(&req)?;
    let started = Instant::now();
    if req.provider == "gemini" {
        // env / repo .env / keychain; never in a unit test (nothing reaches Google from a test).
        let key = super::envfile::live_cloud().then(|| super::envfile::os_key(&state, "gemini")).flatten().ok_or("NO_KEY: add a Gemini API key in Settings → Integrations → AI & models → Director")?;
        let raw = gemini_call(&state.http, GEMINI_BASE, &key, &req, GEMINI_SECS).await?;
        return Ok(BriefTurnResult { raw, provider: "gemini".into(), provider_id: format!("gemini:{GEMINI_BRIEF_MODEL}"), latency_ms: started.elapsed().as_millis() });
    }
    local_turn(&state, &os, &req, started).await
}

/// The Local path: a model on this PC only (`run_chat_pc_only`), never the droplet or cloud.
pub(crate) async fn local_turn(state: &DispatchState, os: &OsState, req: &BriefTurnRequest, started: Instant) -> Result<BriefTurnResult, String> {
    let cfg = os.snapshot();
    let mut msgs = local_messages(req);
    // Same thinking rule as the Director's own turns: `/no_think` on a thinking model.
    let model = pc_only_plan(&state.chat_snapshot(), &cfg).first().map(|p| p.model.clone());
    if let Some(first) = msgs.first_mut() {
        first.content = super::agents::tony_system(std::mem::take(&mut first.content), model.as_deref(), cfg.compute.deep_thinking);
    }
    super::arbiter::get().touch_foreground();
    let r = run_chat_pc_only(state, os, msgs, Some(LOCAL_SECS)).await?;
    Ok(BriefTurnResult { raw: r.content, provider: "local".into(), provider_id: r.provider_id, latency_ms: started.elapsed().as_millis() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    const KEY: &str = "AIzaTESTKEY-never-real-123456";

    fn req(provider: &str, attachment: Option<BriefAttachment>) -> BriefTurnRequest {
        BriefTurnRequest {
            provider: provider.into(),
            system: "You help Nic. Reply with JSON.".into(),
            messages: vec![BriefMsg { role: "user".into(), text: "a 30-second TikTok about my new pendant, moody, close-ups".into() }],
            schema: json!({ "type": "OBJECT", "properties": { "questions": { "type": "ARRAY", "items": { "type": "STRING" } } } }),
            attachment,
        }
    }

    /// A one-shot mock Gemini: records the request head + body, answers `status` / `body`.
    async fn mock(status: u16, body: Value) -> (String, Arc<Mutex<Option<(String, Value)>>>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen: Arc<Mutex<Option<(String, Value)>>> = Arc::default();
        let seen2 = seen.clone();
        tauri::async_runtime::spawn(async move {
            let Ok((mut sock, _)) = listener.accept().await else { return };
            let mut buf = Vec::new();
            let mut tmp = [0u8; 8192];
            let head_end = loop {
                let n = sock.read(&mut tmp).await.unwrap_or(0);
                if n == 0 {
                    return;
                }
                buf.extend_from_slice(&tmp[..n]);
                if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    break i;
                }
            };
            let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
            let len = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
            while buf.len() < head_end + 4 + len {
                let n = sock.read(&mut tmp).await.unwrap_or(0);
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&tmp[..n]);
            }
            let v: Value = serde_json::from_slice(&buf[head_end + 4..]).unwrap_or(Value::Null);
            *seen2.lock().unwrap() = Some((head, v));
            let out = body.to_string();
            let resp = format!("HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{out}", out.len());
            let _ = sock.write_all(resp.as_bytes()).await;
        });
        (base, seen)
    }

    fn answer(text: &str) -> Value {
        json!({ "candidates": [{ "content": { "parts": [{ "text": text }] } }] })
    }

    #[test]
    fn validation_bounds_the_request() {
        assert!(validate(&req("gemini", None)).is_ok());
        assert!(validate(&req("local", None)).is_ok());
        assert!(validate(&req("openai", None)).is_err());
        let mut r = req("gemini", None);
        r.messages.push(BriefMsg { role: "model".into(), text: "What platform?".into() });
        assert!(validate(&r).unwrap_err().contains("last brief message"));
        let mut r = req("gemini", None);
        r.messages[0].role = "system".into();
        assert!(validate(&r).is_err());
        let mut r = req("gemini", None);
        r.messages[0].text = "x".repeat(MAX_TEXT_CHARS + 1);
        assert!(validate(&r).is_err());
        let mut r = req("gemini", None);
        r.schema = json!("not an object");
        assert!(validate(&r).is_err());
    }

    #[test]
    fn attachments_only_on_purpose_only_photos_or_pdfs_and_never_to_the_local_model() {
        let photo = BriefAttachment { name: "pendant.jpg".into(), mime: "image/jpeg".into(), data_base64: "aGVsbG8=".into() };
        assert!(validate(&req("gemini", Some(photo.clone()))).is_ok());
        assert!(validate(&req("local", Some(photo.clone()))).unwrap_err().contains("local"));
        let video = BriefAttachment { mime: "video/mp4".into(), ..photo.clone() };
        assert!(validate(&req("gemini", Some(video))).is_err());
        let bad = BriefAttachment { data_base64: "not base64!".into(), ..photo.clone() };
        assert!(validate(&req("gemini", Some(bad))).is_err());
        // No attachment: no inline_data at all in the body.
        let b = gemini_body(&req("gemini", None));
        assert!(!b.to_string().contains("inline_data"));
        let b = gemini_body(&req("gemini", Some(photo)));
        assert_eq!(b["contents"][0]["parts"][1]["inline_data"]["mime_type"], "image/jpeg");
    }

    #[test]
    fn the_body_asks_for_json_under_the_pages_schema() {
        let r = req("gemini", None);
        let b = gemini_body(&r);
        assert_eq!(b["generationConfig"]["responseMimeType"], "application/json");
        assert_eq!(b["generationConfig"]["responseSchema"], r.schema);
        assert_eq!(b["systemInstruction"]["parts"][0]["text"], r.system);
        assert_eq!(b["contents"][0]["role"], "user");
        let m = local_messages(&r);
        assert_eq!((m[0].role.as_str(), m[1].role.as_str()), ("system", "user"));
    }

    #[test]
    fn errors_never_carry_the_key() {
        assert_eq!(scrub(&format!("bad key {KEY} here"), KEY), "bad key [key] here");
        assert_eq!(scrub("nothing", ""), "nothing");
    }

    #[test]
    fn a_mocked_gemini_gets_the_key_as_a_header_only_and_its_json_comes_back() {
        tauri::async_runtime::block_on(async {
        let (base, seen) = mock(200, answer(r#"{"questions":["Any music in mind?"],"brief":null}"#)).await;
        let http = reqwest::Client::new();
        let raw = gemini_call(&http, &base, KEY, &req("gemini", None), 5).await.unwrap();
        assert!(raw.contains("Any music in mind?"));
        let (head, body) = seen.lock().unwrap().clone().unwrap();
        assert!(head.starts_with(&format!("POST /v1beta/models/{GEMINI_BRIEF_MODEL}:generateContent ")), "{head}");
        assert!(head.to_ascii_lowercase().contains(&format!("x-goog-api-key: {}", KEY.to_ascii_lowercase())));
        assert!(!head.lines().next().unwrap().contains(KEY), "the key is never in the URL");
        assert!(!body.to_string().contains(KEY), "the key is never in the body");
        assert_eq!(body["contents"][0]["parts"][0]["text"], "a 30-second TikTok about my new pendant, moody, close-ups");
        });
    }

    #[test]
    fn a_failing_gemini_says_why_without_the_key() {
        tauri::async_runtime::block_on(async {
        let (base, _) = mock(400, json!({ "error": { "message": format!("API key not valid: {KEY}") } })).await;
        let e = gemini_call(&reqwest::Client::new(), &base, KEY, &req("gemini", None), 5).await.unwrap_err();
        assert!(e.starts_with("NO_KEY: Gemini 400"), "{e}");
        assert!(!e.contains(KEY), "{e}");
        let (base, _) = mock(200, json!({ "promptFeedback": { "blockReason": "SAFETY" } })).await;
        let e = gemini_call(&reqwest::Client::new(), &base, KEY, &req("gemini", None), 5).await.unwrap_err();
        assert!(e.contains("declined"), "{e}");
        });
    }

    #[test]
    fn an_unreachable_gemini_is_offline() {
        tauri::async_runtime::block_on(async {
        // A port nothing listens on.
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        drop(l);
        let e = gemini_call(&reqwest::Client::new(), &base, KEY, &req("gemini", None), 2).await.unwrap_err();
        assert!(e.starts_with("OFFLINE:"), "{e}");
        assert!(!e.contains(KEY));
        });
    }

    // ── Local = this PC only (Nic 12-02) ────────────────────────────────────

    use super::super::allm::mock::{start, Resp};
    use super::super::dispatch::{is_pc_model, run_chat, Kind, Priority, Provider, PC_MODEL_UNAVAILABLE};
    use super::super::os_core;

    fn ok_reply(text: &str) -> Resp {
        Resp::json(json!({ "choices": [{ "message": { "role": "assistant", "content": text }, "finish_reason": "stop" }] }))
    }

    /// A config where the normal chain WOULD leave the PC: Cloud priority, cloud allowed, droplet on,
    /// a hosted provider first in the chain, and the droplet / gateway / AnythingLLM all answering
    /// from `off_pc`. The PC's model (LM Studio) is at `pc`.
    fn leaky(pc: &str, off_pc: &str) -> (DispatchState, OsState) {
        let state = DispatchState::default();
        state
            .update(|c| {
                let set = |c: &mut super::super::dispatch::Config, id: &str, url: String| {
                    let p = c.providers.iter_mut().find(|p| p.id == id).unwrap();
                    p.base_url = url;
                    p.needs_key = false;
                };
                set(c, "lmstudio", format!("{pc}/v1"));
                set(c, "droplet", format!("{off_pc}/v1"));
                set(c, "agentic-os", off_pc.to_string());
                set(c, "anythingllm", format!("{off_pc}/api/v1/openai"));
                let mut hosted: Provider = c.providers.iter().find(|p| p.id == "droplet").unwrap().clone();
                hosted.id = "hosted".into();
                hosted.label = "Hosted API".into();
                c.providers.push(hosted);
                c.policy.chain = vec!["hosted".into(), "lmstudio".into(), "anythingllm".into(), "agentic-os".into(), "droplet".into()];
                Ok(())
            })
            .unwrap();
        let os = OsState::default();
        os.update(|c| {
            c.compute.mode = os_core::ComputeMode::Cloud;
            c.permissions.cloud = super::super::bridge::Tier::Allow;
            c.droplet.enabled = true;
            c.privacy.kill_switch = false;
            Ok(())
        })
        .unwrap();
        (state, os)
    }

    #[test]
    fn local_never_reaches_the_droplet_or_cloud_even_when_the_pcs_model_fails() {
        tauri::async_runtime::block_on(async {
            let off_pc = start(|_| ok_reply("{\"questions\":[\"from the cloud\"]}")).await;
            let pc = start(|_| Resp::status(500, json!({ "error": "model crashed" }))).await;
            let (state, os) = leaky(&pc.base, &off_pc.base);
            // The setup really leaks: the ordinary chain answers from off the PC.
            let normal = run_chat(&state, &os, local_messages(&req("local", None)), Priority::Interactive, None, Some(10)).await.unwrap();
            assert_ne!(normal.provider_id, "lmstudio");
            let before = off_pc.reqs().len();
            assert!(before > 0);

            // Local: the PC's model fails, and nothing else is tried.
            let e = local_turn(&state, &os, &req("local", None), Instant::now()).await.unwrap_err();
            assert_eq!(e, PC_MODEL_UNAVAILABLE);
            assert_eq!(e, "The PC's model isn't available right now.");
            assert_eq!(off_pc.reqs().len(), before, "Local sent something off the PC");
            assert!(pc.count("POST", "/chat/completions") >= 1, "the PC's model was asked");
        });
    }

    #[test]
    fn local_with_the_pcs_model_off_says_so_plainly_and_tries_nothing_else() {
        tauri::async_runtime::block_on(async {
            let off_pc = start(|_| ok_reply("{\"questions\":[\"from the cloud\"]}")).await;
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let off = format!("http://{}", l.local_addr().unwrap());
            drop(l);
            let (state, os) = leaky(&off, &off_pc.base);
            let e = local_turn(&state, &os, &req("local", None), Instant::now()).await.unwrap_err();
            assert_eq!(e, PC_MODEL_UNAVAILABLE);
            assert!(off_pc.reqs().is_empty(), "Local sent something off the PC");
            // No PC model in the chain at all: the same plain message, still nothing sent.
            state
                .update(|c| {
                    c.policy.chain = vec!["hosted".into(), "droplet".into(), "agentic-os".into(), "anythingllm".into()];
                    c.policy.primary_local = "droplet".into();
                    Ok(())
                })
                .unwrap();
            let e = local_turn(&state, &os, &req("local", None), Instant::now()).await.unwrap_err();
            assert_eq!(e, PC_MODEL_UNAVAILABLE);
            assert!(off_pc.reqs().is_empty());
        });
    }

    #[test]
    fn local_answers_from_the_pcs_model() {
        tauri::async_runtime::block_on(async {
            let off_pc = start(|_| ok_reply("{\"questions\":[\"from the cloud\"]}")).await;
            let pc = start(|r| if r.path.ends_with("/chat/completions") { ok_reply("{\"questions\":[\"Who is it for?\"]}") } else { Resp::status(404, json!({})) }).await;
            let (state, os) = leaky(&pc.base, &off_pc.base);
            let r = local_turn(&state, &os, &req("local", None), Instant::now()).await.unwrap();
            assert_eq!((r.provider.as_str(), r.provider_id.as_str()), ("local", "lmstudio"));
            assert!(r.raw.contains("Who is it for?"));
            assert!(off_pc.reqs().is_empty());
        });
    }

    #[test]
    fn only_local_providers_on_loopback_count_as_the_pc() {
        let os = os_core::OsConfig::default();
        let cfg = super::super::dispatch::Config::default();
        let by = |id: &str| cfg.providers.iter().find(|p| p.id == id).unwrap().clone();
        assert!(is_pc_model(&by("lmstudio"), &os));
        assert!(is_pc_model(&by("llamacpp"), &os), "Tony's built-in llama.cpp engine");
        assert!(!is_pc_model(&by("droplet"), &os));
        assert!(!is_pc_model(&by("agentic-os"), &os), "the gateway's CLIs reach cloud models");
        assert!(!is_pc_model(&by("anythingllm"), &os), "its workspace model can be anywhere");
        // A Local-kind box on the LAN or the mesh is not this PC.
        let mut lan = by("lmstudio");
        lan.base_url = "http://192.168.1.20:1234/v1".into();
        assert!(!is_pc_model(&lan, &os));
        // Host NAMES that only look local are resolved by DNS and can point anywhere.
        for url in ["http://127.example.com:1235/v1", "http://lmstudio.localhost:1235/v1", "http://0.0.0.0:1235/v1", "not a url"] {
            lan.base_url = url.into();
            assert!(!is_pc_model(&lan, &os), "{url}");
        }
        for url in ["http://localhost:1235/v1", "http://LOCALHOST:1235/v1", "http://127.0.0.2:1235/v1", "http://[::1]:1235/v1"] {
            lan.base_url = url.into();
            assert!(is_pc_model(&lan, &os), "{url}");
        }
        // Anything named the droplet is never the PC, even on a loopback tunnel.
        let mut tunnel = by("lmstudio");
        tunnel.id = "droplet".into();
        assert!(!is_pc_model(&tunnel, &os));
        let mut hosted = by("lmstudio");
        hosted.kind = Kind::Cloud;
        assert!(!is_pc_model(&hosted, &os));
        // The default chain's PC-only plan is LM Studio alone.
        let plan: Vec<String> = super::super::dispatch::pc_only_plan(&cfg, &os).into_iter().map(|p| p.id).collect();
        assert_eq!(plan, vec!["lmstudio".to_string()]);
    }
}
