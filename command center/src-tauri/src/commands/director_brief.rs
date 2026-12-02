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
//!   No single model name is hard-coded (12-02: Google retired `gemini-2.5-flash` for new keys and
//!   answered 503 "busy" on most Flash models): the key's own model list is ranked
//!   (`brief_model_plan`), a retired model (404) is skipped for the rest of the run, a busy one
//!   (429 / 5xx / timeout) moves on to the next, and the one that answered goes first next time.
//! - Local: a model on this PC only (`dispatch::run_chat_pc_only`: Local providers on loopback,
//!   e.g. LM Studio or the built-in llama.cpp engine). Never the droplet or a cloud model, even
//!   when the PC's model fails (Nic 12-02); then it says "The PC's model isn't available right
//!   now." and the panel offers the typed start. Never Tony's turn path.
//!
//! Errors start with a code the page turns into plain words: `NO_KEY:`, `OFFLINE:`, `BUSY:`.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::State;

use super::dispatch::{pc_only_plan, run_chat_pc_only, ChatMessage, DispatchState};
use super::os_core::OsState;

pub(crate) const GEMINI_BASE: &str = "https://generativelanguage.googleapis.com";
/// One model call's cap, except the turn's last try, which gets what's left. A brief is a few
/// hundred tokens: Flash-Lite answers in ~1 s; on 12-02 an overloaded thinking model took 30 s
/// while a lighter one was free.
pub(crate) const GEMINI_SECS: u64 = 15;
/// The whole Gemini turn, every model tried (the page waits 60 s).
pub(crate) const GEMINI_DEADLINE_SECS: u64 = 50;
/// Reading the key's model list.
pub(crate) const GEMINI_LIST_SECS: u64 = 8;
/// At most this many models per turn.
pub(crate) const MAX_MODEL_TRIES: usize = 6;
/// Google's own rolling aliases, used when the model list can't be read.
pub(crate) const GEMINI_FALLBACK_MODELS: [&str; 2] = ["gemini-flash-latest", "gemini-flash-lite-latest"];
/// What the page says when every model Google offers was busy.
pub(crate) const GEMINI_BUSY: &str = "BUSY: Gemini is busy right now";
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

// ── Which Gemini model ──────────────────────────────────────────────────────

/// What a run has learned about the key's models (kept for the app's run; tests use their own).
#[derive(Default, Debug)]
pub(crate) struct ModelMemory {
    /// The key's text models (`None` until read; a failed read is retried next turn).
    pub listed: Option<Vec<String>>,
    /// The model that last answered: tried first.
    pub good: Option<String>,
    /// Models Google said are gone for this key (404): never tried again this run.
    pub dead: std::collections::HashSet<String>,
}

static MEMORY: std::sync::LazyLock<std::sync::Mutex<ModelMemory>> = std::sync::LazyLock::new(Default::default);

/// `gemini-3.8-flash` -> [3, 8] (pure); `None` for an alias like `gemini-flash-latest`.
fn model_version(name: &str) -> Option<Vec<u32>> {
    let v = name.strip_prefix("gemini-")?.split('-').next()?;
    let parts: Option<Vec<u32>> = v.split('.').map(|p| p.parse().ok()).collect();
    parts.filter(|p| !p.is_empty())
}

/// The order to try the key's models in (pure): Flash text models only (no TTS, image, live,
/// audio, embedding, omni or experimental ones), a mix of kinds so one busy family can't use up
/// every try: the two newest stable Flash, Google's Flash alias, the newest Flash preview, the
/// newest Flash-Lite, the Lite alias, the newest Lite preview.
pub(crate) fn rank_brief_models(listed: &[String]) -> Vec<String> {
    const SKIP: [&str; 10] = ["tts", "image", "live", "audio", "embedding", "customtools", "exp", "omni", "thinking", "8b"];
    let mut stable = Vec::new();
    let mut preview = Vec::new();
    let mut lite = Vec::new();
    let mut lite_preview = Vec::new();
    let (mut alias, mut lite_alias) = (false, false);
    let pinned = |s: &str| s.is_empty() || (s.len() == 4 && s.starts_with('-') && s[1..].bytes().all(|b| b.is_ascii_digit()));
    for raw in listed {
        let n = raw.trim().trim_start_matches("models/");
        // Only a plain name goes into the request path.
        if n.len() > 64 || !n.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-') {
            continue;
        }
        if !n.starts_with("gemini-") || !n.contains("flash") || SKIP.iter().any(|w| n.contains(w)) {
            continue;
        }
        if n == "gemini-flash-latest" {
            alias = true;
            continue;
        }
        if n == "gemini-flash-lite-latest" {
            lite_alias = true;
            continue;
        }
        let Some(ver) = model_version(n) else { continue };
        let Some(suffix) = n.split_once("-flash").map(|(_, s)| s) else { continue };
        let bucket = if pinned(suffix) {
            &mut stable
        } else if suffix.starts_with("-preview") {
            &mut preview
        } else if let Some(l) = suffix.strip_prefix("-lite") {
            if pinned(l) {
                &mut lite
            } else if l.starts_with("-preview") {
                &mut lite_preview
            } else {
                continue;
            }
        } else {
            continue;
        };
        bucket.push((ver, n.to_string()));
    }
    for b in [&mut stable, &mut preview, &mut lite, &mut lite_preview] {
        // Newest first; one name per version (the plain one before a pinned `-001`).
        b.sort_by(|a, c| c.0.cmp(&a.0).then(a.1.len().cmp(&c.1.len())));
        b.dedup_by(|a, c| a.0 == c.0);
    }
    let mut out: Vec<String> = Vec::new();
    out.extend(stable.iter().take(2).map(|x| x.1.clone()));
    if alias {
        out.push("gemini-flash-latest".into());
    }
    out.extend(preview.iter().take(1).map(|x| x.1.clone()));
    out.extend(lite.iter().take(1).map(|x| x.1.clone()));
    if lite_alias {
        out.push("gemini-flash-lite-latest".into());
    }
    out.extend(lite_preview.iter().take(1).map(|x| x.1.clone()));
    out
}

/// This turn's models in order (pure): the one that answered last, then the ranked list (or
/// Google's aliases when the list couldn't be read or had no Flash model), never one Google said
/// is gone, at most `MAX_MODEL_TRIES`.
pub(crate) fn brief_model_plan(mem: &ModelMemory) -> Vec<String> {
    let ranked = mem.listed.as_deref().map(rank_brief_models).unwrap_or_default();
    let ranked = if ranked.is_empty() { GEMINI_FALLBACK_MODELS.iter().map(|s| s.to_string()).collect() } else { ranked };
    let mut out: Vec<String> = Vec::new();
    for m in mem.good.iter().cloned().chain(ranked) {
        if !mem.dead.contains(&m) && !out.contains(&m) {
            out.push(m);
        }
    }
    if out.is_empty() {
        out.extend(GEMINI_FALLBACK_MODELS.iter().map(|m| m.to_string()).filter(|m| !mem.dead.contains(m)));
    }
    out.truncate(MAX_MODEL_TRIES);
    out
}

/// The key's models that can answer a chat (names without `models/`). `None` if unreadable.
pub(crate) async fn list_models(http: &reqwest::Client, base: &str, key: &str) -> Option<Vec<String>> {
    let r = http
        .get(format!("{base}/v1beta/models?pageSize=200"))
        .header("x-goog-api-key", key)
        .timeout(Duration::from_secs(GEMINI_LIST_SECS))
        .send()
        .await
        .ok()?;
    if !r.status().is_success() {
        return None;
    }
    let v: Value = r.json().await.ok()?;
    let names: Vec<String> = v["models"]
        .as_array()?
        .iter()
        .filter(|m| m["supportedGenerationMethods"].as_array().is_some_and(|a| a.iter().any(|x| x == "generateContent")))
        .filter_map(|m| m["name"].as_str().map(|n| n.trim_start_matches("models/").to_string()))
        .collect();
    Some(names)
}

/// How one model call failed.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum GeminiFail {
    /// This model is gone for the key (404): skip it for the rest of the run.
    Retired(String),
    /// Busy, rate-limited, timed out or refused this one request: try the next model.
    Next(String),
    /// No point trying another model (no key, the PC is offline, the answer was declined).
    Stop(String),
}

/// One brief turn on Gemini: the plan's models in order until one answers, inside `deadline`.
/// Returns the raw text and the model that answered. Errors never carry the key.
pub(crate) async fn gemini_turn(
    http: &reqwest::Client,
    base: &str,
    key: &str,
    req: &BriefTurnRequest,
    mem: &std::sync::Mutex<ModelMemory>,
    deadline: Duration,
) -> Result<(String, String), String> {
    let started = Instant::now();
    let need_list = mem.lock().map(|m| m.listed.is_none()).unwrap_or(true);
    if need_list {
        if let Some(l) = list_models(http, base, key).await {
            if let Ok(mut m) = mem.lock() {
                m.listed = Some(l);
            }
        }
    }
    let plan = mem.lock().map(|m| brief_model_plan(&m)).unwrap_or_default();
    let (mut busy, mut last) = (false, String::new());
    let tries = plan.len();
    for (i, model) in plan.into_iter().enumerate() {
        let left = deadline.saturating_sub(started.elapsed());
        if left < Duration::from_secs(2) {
            busy = true;
            break;
        }
        let secs = if i + 1 == tries { left.as_secs().max(1) } else { left.as_secs().clamp(1, GEMINI_SECS) };
        match gemini_call(http, base, key, &model, req, secs).await {
            Ok(raw) => {
                if let Ok(mut m) = mem.lock() {
                    m.good = Some(model.clone());
                }
                return Ok((raw, model));
            }
            Err(GeminiFail::Retired(e)) => {
                if let Ok(mut m) = mem.lock() {
                    m.dead.insert(model.clone());
                    if m.good.as_deref() == Some(model.as_str()) {
                        m.good = None;
                    }
                }
                last = e;
            }
            Err(GeminiFail::Next(e)) => {
                busy = true;
                last = e;
            }
            Err(GeminiFail::Stop(e)) => return Err(e),
        }
    }
    if busy {
        return Err(GEMINI_BUSY.into());
    }
    // Every model was gone: read the list again next turn.
    if let Ok(mut m) = mem.lock() {
        m.listed = None;
    }
    Err(if last.is_empty() { "Gemini has no model this key can use".into() } else { last })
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

/// One Gemini call to `model` at `base` (Google in the app, a local mock in tests). The key is
/// sent only as a header; every error is scrubbed of it.
pub(crate) async fn gemini_call(http: &reqwest::Client, base: &str, key: &str, model: &str, req: &BriefTurnRequest, secs: u64) -> Result<String, GeminiFail> {
    let url = format!("{base}/v1beta/models/{model}:generateContent");
    let r = match http.post(url).header("x-goog-api-key", key).json(&gemini_body(req)).timeout(Duration::from_secs(secs)).send().await {
        Ok(r) => r,
        // Can't connect at all: the PC is offline (checked first: on Windows a refused port can
        // also read as a timeout). A timeout, reset or dropped connection: try the next model.
        Err(e) if e.is_connect() || e.is_builder() => return Err(GeminiFail::Stop(scrub(&format!("OFFLINE: {}", e.without_url()), key))),
        Err(e) if e.is_timeout() => return Err(GeminiFail::Next(format!("Gemini {model} timed out"))),
        Err(e) => return Err(GeminiFail::Next(scrub(&format!("Gemini {model}: {}", e.without_url()), key))),
    };
    let status = r.status().as_u16();
    let text = r.text().await.unwrap_or_default();
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if !(200..300).contains(&status) {
        let m = v["error"]["message"].as_str().unwrap_or("error");
        let msg = scrub(&format!("Gemini {status} ({model}): {}", m.chars().take(200).collect::<String>()), key);
        let about_key = m.to_ascii_lowercase().contains("api key");
        return Err(match status {
            400 | 401 | 403 if about_key => GeminiFail::Stop(format!("NO_KEY: {msg}")),
            404 => GeminiFail::Retired(msg),
            408 | 429 | 500..=599 => GeminiFail::Next(msg),
            // The request, the project or the region (e.g. "API not enabled", "location not
            // supported"): another model won't help, and it isn't "busy".
            _ => GeminiFail::Stop(msg),
        });
    }
    if v.is_null() {
        return Err(GeminiFail::Next(format!("Gemini {model}'s answer was unreadable")));
    }
    let refused = v["promptFeedback"]["blockReason"].is_string();
    gemini_text(&v).map_err(|e| if refused { GeminiFail::Stop(scrub(&e, key)) } else { GeminiFail::Next(scrub(&e, key)) })
}

/// One brief-model turn (Settings → Director → Brief assistant picks `req.provider`).
#[tauri::command]
pub async fn director_brief_turn(state: State<'_, DispatchState>, os: State<'_, OsState>, req: BriefTurnRequest) -> Result<BriefTurnResult, String> {
    validate(&req)?;
    let started = Instant::now();
    if req.provider == "gemini" {
        // env / repo .env / keychain; never in a unit test (nothing reaches Google from a test).
        let key = super::envfile::live_cloud().then(|| super::envfile::os_key(&state, "gemini")).flatten().ok_or("NO_KEY: add a Gemini API key in Settings → Integrations → AI & models → Director")?;
        let (raw, model) = gemini_turn(&state.http, GEMINI_BASE, &key, &req, &MEMORY, Duration::from_secs(GEMINI_DEADLINE_SECS)).await?;
        return Ok(BriefTurnResult { raw, provider: "gemini".into(), provider_id: format!("gemini:{model}"), latency_ms: started.elapsed().as_millis() });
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
        let raw = gemini_call(&http, &base, KEY, "gemini-9.9-flash", &req("gemini", None), 5).await.unwrap();
        assert!(raw.contains("Any music in mind?"));
        let (head, body) = seen.lock().unwrap().clone().unwrap();
        assert!(head.starts_with("POST /v1beta/models/gemini-9.9-flash:generateContent "), "{head}");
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
        let GeminiFail::Stop(e) = gemini_call(&reqwest::Client::new(), &base, KEY, "m", &req("gemini", None), 5).await.unwrap_err() else { panic!("a bad key stops") };
        assert!(e.starts_with("NO_KEY: Gemini 400"), "{e}");
        assert!(!e.contains(KEY), "{e}");
        let (base, _) = mock(200, json!({ "promptFeedback": { "blockReason": "SAFETY" } })).await;
        let GeminiFail::Stop(e) = gemini_call(&reqwest::Client::new(), &base, KEY, "m", &req("gemini", None), 5).await.unwrap_err() else { panic!("a refusal stops") };
        assert!(e.contains("declined"), "{e}");
        // Retired (the real 12-02 answer for gemini-2.5-flash) vs busy.
        let (base, _) = mock(404, json!({ "error": { "message": "This model models/gemini-2.5-flash is no longer available to new users." } })).await;
        assert!(matches!(gemini_call(&reqwest::Client::new(), &base, KEY, "gemini-2.5-flash", &req("gemini", None), 5).await, Err(GeminiFail::Retired(_))));
        let (base, _) = mock(503, json!({ "error": { "message": "The model is overloaded." } })).await;
        assert!(matches!(gemini_call(&reqwest::Client::new(), &base, KEY, "m", &req("gemini", None), 5).await, Err(GeminiFail::Next(_))));
        });
    }

    #[test]
    fn an_unreachable_gemini_is_offline() {
        tauri::async_runtime::block_on(async {
        // A port nothing listens on.
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        drop(l);
        let GeminiFail::Stop(e) = gemini_call(&reqwest::Client::new(), &base, KEY, "m", &req("gemini", None), 8).await.unwrap_err() else { panic!("offline stops") };
        assert!(e.starts_with("OFFLINE:"), "{e}");
        assert!(!e.contains(KEY));
        // Offline is not "busy": the turn stops at once instead of trying every model.
        let mem = std::sync::Mutex::new(ModelMemory::default());
        let e = gemini_turn(&reqwest::Client::new(), &base, KEY, &req("gemini", None), &mem, Duration::from_secs(10)).await.unwrap_err();
        assert!(e.starts_with("OFFLINE:"), "{e}");
        });
    }

    // ── Which Gemini model (12-02: gemini-2.5-flash retired, most Flash busy) ──

    /// The key's real list on 12-02 (names only).
    const LIST_12_02: [&str; 32] = [
        "gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts", "gemini-flash-latest", "gemini-flash-lite-latest", "gemini-pro-latest",
        "gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-flash-image", "gemini-3-flash-preview",
        "gemini-3.1-pro-preview", "gemini-3.1-pro-preview-customtools", "gemini-3.1-flash-lite-preview", "gemini-3.1-flash-lite",
        "gemini-3-pro-image-preview", "gemini-3-pro-image", "nano-banana-pro-preview", "gemini-3.1-flash-image-preview", "gemini-3.1-flash-image",
        "gemini-3.1-flash-lite-image", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-omni-flash-preview", "gemini-omni-1.1-flash",
        "gemini-omni-1.2-flash", "gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash", "lyria-3-pro-preview",
        "gemini-3.1-flash-tts-preview", "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts",
    ];

    fn names(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| format!("models/{s}")).collect()
    }

    #[test]
    fn the_keys_flash_models_are_ranked_newest_first_with_a_mix_of_kinds() {
        assert_eq!(
            rank_brief_models(&names(&LIST_12_02)),
            vec!["gemini-3.8-flash", "gemini-3.7-flash", "gemini-flash-latest", "gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.1-flash-lite-preview"]
        );
        // Versions compare as numbers, a pinned -001 counts as stable, odd names are left out.
        let r = rank_brief_models(&names(&["gemini-3.10-flash", "gemini-3.9-flash-001", "gemini-3.9-flash", "gemini-pro-latest", "text-flash", "gemini-x.y-flash"]));
        assert_eq!(r, vec!["gemini-3.10-flash", "gemini-3.9-flash"]);
        // One name per version: a pinned twin never takes the second stable slot.
        let r = rank_brief_models(&names(&["gemini-4.0-flash", "gemini-4.0-flash-001", "gemini-3.9-flash"]));
        assert_eq!(r, vec!["gemini-4.0-flash", "gemini-3.9-flash"]);
        // Only plain names reach the URL path.
        let r = rank_brief_models(&names(&["gemini-9.0-flash/../../x", "gemini-9.1-flash?alt=1", "gemini-9.2-flash#a", "GEMINI-9.3-FLASH"]));
        assert!(r.is_empty(), "{r:?}");
        assert!(rank_brief_models(&[]).is_empty());
    }

    #[test]
    fn the_plan_puts_the_last_good_model_first_skips_retired_ones_and_falls_back_to_aliases() {
        let mut m = ModelMemory { listed: Some(names(&LIST_12_02)), ..Default::default() };
        assert_eq!(brief_model_plan(&m).len(), MAX_MODEL_TRIES);
        assert_eq!(brief_model_plan(&m)[0], "gemini-3.8-flash");
        m.good = Some("gemini-3-flash-preview".into());
        m.dead.insert("gemini-3.8-flash".into());
        let p = brief_model_plan(&m);
        assert_eq!(&p[..3], &["gemini-3-flash-preview", "gemini-3.7-flash", "gemini-flash-latest"]);
        assert!(!p.contains(&"gemini-3.8-flash".to_string()));
        assert_eq!(p.iter().filter(|x| *x == "gemini-3-flash-preview").count(), 1, "no model twice");
        // No list (unreadable) or no Flash model in it: Google's aliases.
        assert_eq!(brief_model_plan(&ModelMemory::default()), GEMINI_FALLBACK_MODELS.to_vec());
        let m = ModelMemory { listed: Some(names(&["gemini-2.5-pro"])), ..Default::default() };
        assert_eq!(brief_model_plan(&m), GEMINI_FALLBACK_MODELS.to_vec());
        // Every listed Flash model gone: still the aliases (minus any gone too).
        let mut m = ModelMemory { listed: Some(names(&["gemini-2.5-flash"])), ..Default::default() };
        m.dead.insert("gemini-2.5-flash".into());
        assert_eq!(brief_model_plan(&m), GEMINI_FALLBACK_MODELS.to_vec());
        m.dead.insert("gemini-flash-latest".into());
        assert_eq!(brief_model_plan(&m), vec!["gemini-flash-lite-latest"]);
    }

    /// A mock Gemini for many requests: the model list, then per model a status + body. Records
    /// every request line.
    async fn gemini_mock(list: Vec<&'static str>, answers: Vec<(&'static str, u16, Value)>) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let seen2 = seen.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else { return };
                let mut buf = Vec::new();
                let mut tmp = [0u8; 8192];
                let head_end = loop {
                    let n = sock.read(&mut tmp).await.unwrap_or(0);
                    if n == 0 {
                        break None;
                    }
                    buf.extend_from_slice(&tmp[..n]);
                    if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        break Some(i);
                    }
                };
                let Some(head_end) = head_end else { continue };
                let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
                let len = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                while buf.len() < head_end + 4 + len {
                    let n = sock.read(&mut tmp).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&tmp[..n]);
                }
                let line = head.lines().next().unwrap_or("").to_string();
                seen2.lock().unwrap().push(line.clone());
                let (status, out) = if line.starts_with("GET /v1beta/models?") {
                    let models: Vec<Value> = list.iter().map(|n| json!({ "name": format!("models/{n}"), "supportedGenerationMethods": ["generateContent"] })).collect();
                    (200, json!({ "models": models }).to_string())
                } else {
                    answers
                        .iter()
                        .find(|(m, _, _)| line.contains(&format!("/models/{m}:generateContent")))
                        .map(|(_, st, b)| (*st, b.to_string()))
                        .unwrap_or((404, json!({ "error": { "message": "not found" } }).to_string()))
                };
                let resp = format!("HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{out}", out.len());
                let _ = sock.write_all(resp.as_bytes()).await;
            }
        });
        (base, seen)
    }

    #[test]
    fn a_retired_model_is_skipped_a_busy_one_moves_on_and_the_one_that_answered_goes_first_next_time() {
        tauri::async_runtime::block_on(async {
            let busy = json!({ "error": { "message": "The model is overloaded. Please try again later." } });
            let gone = json!({ "error": { "message": "This model is no longer available to new users." } });
            let (base, seen) = gemini_mock(
                vec!["gemini-2.5-flash", "gemini-flash-latest", "gemini-3-flash-preview", "gemini-9.0-flash-tts"],
                vec![("gemini-2.5-flash", 404, gone), ("gemini-flash-latest", 503, busy), ("gemini-3-flash-preview", 200, answer(r#"{"questions":["Which platform?"],"brief":null}"#))],
            )
            .await;
            let http = reqwest::Client::new();
            let mem = std::sync::Mutex::new(ModelMemory::default());
            let (raw, model) = gemini_turn(&http, &base, KEY, &req("gemini", None), &mem, Duration::from_secs(20)).await.unwrap();
            assert!(raw.contains("Which platform?"));
            assert_eq!(model, "gemini-3-flash-preview");
            let lines = seen.lock().unwrap().clone();
            assert!(lines[0].starts_with("GET /v1beta/models?"), "{lines:?}");
            let tried: Vec<&str> = lines[1..].iter().filter_map(|l| l.split("/models/").nth(1)?.split(':').next()).collect();
            assert_eq!(tried, vec!["gemini-2.5-flash", "gemini-flash-latest", "gemini-3-flash-preview"], "never a TTS model");
            assert!(lines.iter().all(|l| !l.contains(KEY)), "the key is never in a URL");
            {
                let m = mem.lock().unwrap();
                assert_eq!(m.good.as_deref(), Some("gemini-3-flash-preview"));
                assert!(m.dead.contains("gemini-2.5-flash"));
                assert!(!m.dead.contains("gemini-flash-latest"), "busy is not retired");
            }
            // Next turn: no list read again, the good model first, nothing else.
            seen.lock().unwrap().clear();
            let (_, model) = gemini_turn(&http, &base, KEY, &req("gemini", None), &mem, Duration::from_secs(20)).await.unwrap();
            assert_eq!(model, "gemini-3-flash-preview");
            assert_eq!(seen.lock().unwrap().len(), 1, "{:?}", seen.lock().unwrap());
        });
    }

    #[test]
    fn when_every_model_is_busy_it_says_so_and_a_bad_key_stops_at_once() {
        tauri::async_runtime::block_on(async {
            let busy = json!({ "error": { "message": "overloaded" } });
            let (base, seen) = gemini_mock(
                vec!["gemini-3.8-flash", "gemini-flash-latest", "gemini-flash-lite-latest"],
                vec![("gemini-3.8-flash", 503, busy.clone()), ("gemini-flash-latest", 429, busy.clone()), ("gemini-flash-lite-latest", 500, busy)],
            )
            .await;
            let mem = std::sync::Mutex::new(ModelMemory::default());
            let e = gemini_turn(&reqwest::Client::new(), &base, KEY, &req("gemini", None), &mem, Duration::from_secs(20)).await.unwrap_err();
            assert_eq!(e, GEMINI_BUSY);
            assert_eq!(seen.lock().unwrap().iter().filter(|l| l.starts_with("POST")).count(), 3, "503, 429 and 500 each move on");
            assert!(mem.lock().unwrap().good.is_none());
            assert!(mem.lock().unwrap().dead.is_empty(), "busy is never retired");

            // A permanent refusal that isn't about the key ("API not enabled"): Google's words,
            // after one call, never "busy".
            let off = json!({ "error": { "message": "Generative Language API has not been used in project 123 before or it is disabled." } });
            let (base, seen) = gemini_mock(vec!["gemini-3.8-flash", "gemini-flash-latest"], vec![("gemini-3.8-flash", 403, off.clone()), ("gemini-flash-latest", 403, off)]).await;
            let mem = std::sync::Mutex::new(ModelMemory::default());
            let e = gemini_turn(&reqwest::Client::new(), &base, KEY, &req("gemini", None), &mem, Duration::from_secs(20)).await.unwrap_err();
            assert!(e.starts_with("Gemini 403") && e.contains("disabled"), "{e}");
            assert_eq!(seen.lock().unwrap().iter().filter(|l| l.starts_with("POST")).count(), 1);

            // A 200 with no text (not a refusal) moves on to the next model.
            let (base, _) = gemini_mock(
                vec!["gemini-3.8-flash", "gemini-flash-latest"],
                vec![("gemini-3.8-flash", 200, json!({ "candidates": [] })), ("gemini-flash-latest", 200, answer(r#"{"questions":[],"brief":null}"#))],
            )
            .await;
            let mem = std::sync::Mutex::new(ModelMemory::default());
            let (_, model) = gemini_turn(&reqwest::Client::new(), &base, KEY, &req("gemini", None), &mem, Duration::from_secs(20)).await.unwrap();
            assert_eq!(model, "gemini-flash-latest");

            let bad = json!({ "error": { "message": format!("API key not valid. {KEY}") } });
            let (base, seen) = gemini_mock(vec![], vec![("gemini-flash-latest", 400, bad.clone()), ("gemini-flash-lite-latest", 400, bad)]).await;
            let mem = std::sync::Mutex::new(ModelMemory::default());
            let e = gemini_turn(&reqwest::Client::new(), &base, KEY, &req("gemini", None), &mem, Duration::from_secs(20)).await.unwrap_err();
            assert!(e.starts_with("NO_KEY:"), "{e}");
            assert!(!e.contains(KEY), "{e}");
            assert_eq!(seen.lock().unwrap().iter().filter(|l| l.starts_with("POST")).count(), 1, "stops after the first");

            // Every model gone: a plain error, and the list is read again next turn.
            let (base, _) = gemini_mock(vec!["gemini-2.5-flash"], vec![]).await;
            let mem = std::sync::Mutex::new(ModelMemory::default());
            let e = gemini_turn(&reqwest::Client::new(), &base, KEY, &req("gemini", None), &mem, Duration::from_secs(20)).await.unwrap_err();
            assert!(e.starts_with("Gemini 404"), "{e}");
            assert!(mem.lock().unwrap().listed.is_none());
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
