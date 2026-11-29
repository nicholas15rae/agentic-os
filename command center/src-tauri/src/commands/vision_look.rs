//! `vision.look`: Tony's eyes (Section 33, "point and ask"). One read-only tool on the builtin
//! `vision` server, granted to Tony only.
//!
//! It takes a screenshot of the desktop (or an image already in the app, by its file id) and asks
//! Tony's OWN model about it (his engine with its projector, the Vision switch in Settings → Engine
//! / Models; no second model), through the gateway's `/api/engine/vision/look` (engine/vision.py).
//! `auto` describes only what is visible and stages one next step (Finance, an estimate, a
//! translation, a script) for Nic's yes: nothing is logged, sent or saved by a look.
//!
//! Privacy: the request goes to a loopback gateway / sidecar only (never over the mesh, kill
//! switch or not), the tool has no path argument (so it can't be pointed into the ID vault; the
//! gateway refuses vault files too), the screenshot stays in the gateway's memory, and a chart
//! read is a description only (no trading tool is reachable from here).

use serde_json::{json, Value};

use super::dispatch::DispatchState;

/// The server id (os.json `mcps[].id`) and its one tool.
pub(crate) const SERVER: &str = "vision";
pub(crate) const TOOL: &str = "vision.look";
/// What a look is for (engine/vision.py `PURPOSES`).
pub(crate) const PURPOSES: [&str; 7] = ["auto", "ask", "translate", "receipt", "measure", "script", "chart"];
/// Two image requests on Tony's engine (describe, then the staged step): seconds, not minutes.
const LOOK_SECS: u64 = 120;
/// Tony's tool answer stays under this many characters.
const MAX_CHARS: usize = 1500;

/// Only a loopback URL ever gets an image (pure). Stricter than `os_core::is_loopback_host`:
/// the host must parse as a loopback IP, or be `localhost`.
pub(crate) fn is_loopback_url(url: &str) -> bool {
    let Ok(u) = url::Url::parse(url) else { return false };
    match u.host() {
        Some(url::Host::Domain(d)) => d.eq_ignore_ascii_case("localhost"),
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

/// The line is about something Tony could look at (`norm` is `routing::normalize`d): the screen,
/// a screenshot, "what am I looking at", or reading / translating a sign, menu, receipt, chart,
/// page in front of Nic. Gates the router's offer and `plan`.
pub(crate) fn vision_line(norm: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(r"\b((my|the|this|your) (screen|monitor|display)|on screen|screenshot|screen ?shot|what am i looking at|what (is|s) this (picture|photo|image)|look at (this|that|my|the) (picture|photo|image|screen|chart|sign|menu|receipt|page|wall)|(read|translate|describe) (this|that|my|the) (sign|menu|chart|receipt|page|pages|document|label|picture|photo|image|screen))\b").unwrap()
    })
    .is_match(norm)
}

/// The purpose a line asks for (pure): translate / chart / receipt / measure / script / ask.
pub(crate) fn purpose_of(norm: &str) -> &'static str {
    static P: std::sync::OnceLock<[(regex::Regex, &'static str); 5]> = std::sync::OnceLock::new();
    let p = P.get_or_init(|| {
        let r = |s: &str| regex::Regex::new(s).unwrap();
        [
            (r(r"\b(translate|translation|in english|what does (it|this|that) say in)\b"), "translate"),
            (r(r"\b(chart|candles?|candlesticks?|ticker|price action|support|resistance)\b"), "chart"),
            (r(r"\b(receipt|invoice|bill)\b"), "receipt"),
            (r(r"\b(measure|measurement|how (big|long|wide|tall)|square feet|sq ft|quote|estimate)\b"), "measure"),
            (r(r"\b(script|sides|screenplay|scene pages?)\b"), "script"),
        ]
    });
    p.iter().find(|(re, _)| re.is_match(norm)).map(|(_, k)| *k).unwrap_or("auto")
}

/// "what's on my screen", "look at my screen", "translate what's on my screen", "read this chart
/// on my screen" → `vision.look` on a screenshot, with no model round trip. Only lines naming
/// the screen (a photo needs the phone's camera, which a typed line can't take). Pure.
pub(crate) fn plan(original: &str, tools: &[super::mcp::ToolInfo]) -> Option<(String, Value)> {
    if !tools.iter().any(|t| t.name == TOOL) {
        return None;
    }
    let norm = super::routing::normalize(original);
    static SCREEN: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let screen = SCREEN.get_or_init(|| regex::Regex::new(r"\b((my|the|this) (screen|monitor|display)|on screen|screenshot|screen ?shot|what am i looking at)\b").unwrap());
    if !screen.is_match(&norm) {
        return None;
    }
    let question: String = original.trim().chars().take(400).collect();
    Some((TOOL.to_string(), json!({ "source": "screen", "purpose": purpose_of(&norm), "question": question })))
}

/// `vision.look`'s arguments → the gateway body (validated). Pure.
pub(crate) fn body(args: &Value) -> Result<Value, String> {
    let s = |k: &str| args.get(k).and_then(|v| v.as_str()).map(str::trim).unwrap_or("").to_string();
    let source = Some(s("source").to_ascii_lowercase()).filter(|x| !x.is_empty()).unwrap_or_else(|| "screen".into());
    let purpose = Some(s("purpose").to_ascii_lowercase()).filter(|x| !x.is_empty()).unwrap_or_else(|| "auto".into());
    if !PURPOSES.contains(&purpose.as_str()) {
        return Err(format!("vision.look: purpose must be one of {}", PURPOSES.join(", ")));
    }
    let question = s("question");
    if question.chars().count() > 500 {
        return Err("vision.look: question is too long (at most 500 characters)".into());
    }
    let lang = s("lang");
    if lang.chars().count() > 40 {
        return Err("vision.look: lang is too long".into());
    }
    let mut b = json!({ "purpose": purpose, "question": question, "lang": if lang.is_empty() { "English".to_string() } else { lang } });
    match source.as_str() {
        "screen" => b["source"] = json!("screen"),
        "file" => {
            let fid = Some(s("file_id")).filter(|x| !x.is_empty()).unwrap_or_else(|| s("fileId"));
            if fid.len() != 32 || !fid.bytes().all(|c| c.is_ascii_hexdigit()) {
                return Err("vision.look: file_id must be an app file id (32 hex characters)".into());
            }
            b["fileId"] = json!(fid.to_ascii_lowercase());
        }
        _ => return Err("vision.look: source must be screen or file (a photo comes from the phone's camera button)".into()),
    }
    Ok(b)
}

/// The gateway's answer → Tony's tool text (pure): what he saw, the staged next step with its
/// draft, and the rules (describe only what is in the image; do nothing until Nic says yes).
pub(crate) fn summary(v: &Value) -> String {
    let purpose = v["purpose"].as_str().unwrap_or("auto");
    let mut out = format!("VISION LOOK ({purpose}): {}", v["answer"].as_str().unwrap_or("").trim());
    out.push_str("\nSay only what is in the image; never add details it doesn't show.");
    let d = &v["draft"];
    let step = v["next"]["step"].as_str();
    if let Some(offer) = v["next"]["offer"].as_str() {
        out.push_str(&format!("\nSTAGED, NOT DONE: offer \"{offer}\" and do nothing until Nic says yes."));
    }
    match step.unwrap_or(purpose) {
        "translate" => {
            if let Some(tr) = d["translation"].as_str().filter(|x| !x.trim().is_empty()) {
                out.push_str(&format!("\nOn yes, say the translation ({} → English): {}", d["language"].as_str().unwrap_or("?"), tr.trim()));
            }
        }
        "finance" | "receipt" => out.push_str(&format!(
            "\nOn yes: the receipt draft (vendor {}, date {}, total {}) is logged from the Point and ask card or Finance → Scan; you can't log it yourself.",
            d["fields"]["vendor"].as_str().unwrap_or("?"),
            d["fields"]["date"].as_str().unwrap_or("?"),
            d["fields"]["total"].as_f64().map(|x| format!("{x:.2}")).unwrap_or_else(|| "?".into())
        )),
        "estimate" | "measure" => {
            let est: Vec<String> = d["estimates"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|e| !e["value"].is_null())
                .map(|e| format!("{} {} {}", e["what"].as_str().unwrap_or("?"), e["value"], e["unit"].as_str().unwrap_or("")))
                .collect();
            let nums = if est.is_empty() { "none: no scale reference".to_string() } else { est.join("; ") };
            out.push_str(&format!("\nOn yes, give the rough numbers ({nums}) and say: {}", d["caveat"].as_str().unwrap_or("measure on site before quoting")));
        }
        "scene-reader" | "script" => {
            if let Some(tx) = d["text"].as_str() {
                out.push_str("\nOn yes, the script text (Scene Reader takes it from the Point and ask card):\n");
                out.push_str(tx);
            }
        }
        "chart" => out.push_str("\nREAD-ONLY: describe the chart; never recommend a trade or place an order."),
        _ => {}
    }
    out.chars().take(MAX_CHARS).collect()
}

/// `vision.look`: POST the gateway's look (loopback only), Tony's summary of the answer.
pub(crate) async fn look(state: &DispatchState, args: &Value) -> Result<String, String> {
    let b = body(args)?;
    let v = super::engine_route::engine_request(state, "POST", "/api/engine/vision/look", Some(b), LOOK_SECS, true)
        .await
        .map_err(|e| format!("Vision: {}", e.trim_start_matches("409 ")))?;
    Ok(summary(&v))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_only() {
        for u in ["http://127.0.0.1:8080", "http://localhost:8081", "http://[::1]:8080"] {
            assert!(is_loopback_url(u), "{u}");
        }
        for u in ["http://100.84.1.36:8080", "https://api.openai.com", "http://127.0.0.1.evil.com:8080", "http://192.168.1.4:8080", "not a url"] {
            assert!(!is_loopback_url(u), "{u}");
        }
    }

    #[test]
    fn args_are_validated_and_never_take_a_path() {
        assert_eq!(body(&json!({})).unwrap(), json!({"purpose": "auto", "question": "", "lang": "English", "source": "screen"}));
        let b = body(&json!({"source": "file", "file_id": "ABCDEF0123456789abcdef0123456789", "purpose": "receipt"})).unwrap();
        assert_eq!(b["fileId"], "abcdef0123456789abcdef0123456789");
        assert!(b.get("source").is_none());
        for bad in [
            json!({"source": "path", "path": "C:/Users/n/AppData/Roaming/os.agentic.commandcenter/vault/ids/passport.png"}),
            json!({"source": "file", "file_id": "../vault/x"}),
            json!({"purpose": "trade"}),
            json!({"source": "camera"}),
            json!({"question": "x".repeat(501)}),
        ] {
            assert!(body(&bad).is_err(), "{bad}");
        }
        // A stray path argument is simply not sent.
        let b = body(&json!({"path": "C:/vault/ids/a.png"})).unwrap();
        assert!(b.get("path").is_none() && b["source"] == "screen");
    }

    #[test]
    fn screen_lines_plan_a_look_with_the_right_purpose() {
        let tools = super::super::mcp::builtin_tools(SERVER);
        for (t, p) in [
            ("what's on my screen?", "auto"),
            ("Tony, look at my screen", "auto"),
            ("what am I looking at", "auto"),
            ("translate what's on my screen", "translate"),
            ("read this chart on my screen", "chart"),
            ("check the receipt on my screen", "receipt"),
            ("read the script on my screen", "script"),
        ] {
            let got = plan(t, &tools).unwrap_or_else(|| panic!("{t}"));
            assert_eq!(got.0, TOOL);
            assert_eq!((got.1["source"].as_str(), got.1["purpose"].as_str()), (Some("screen"), Some(p)), "{t}");
        }
        for t in ["tell me a joke", "translate hello into French", "what's the weather", "screen my calls"] {
            assert_eq!(plan(t, &tools), None, "{t}");
        }
        assert_eq!(plan("what's on my screen", &[]), None, "not offered this turn: no plan");
    }

    #[test]
    fn vision_lines_gate_the_router() {
        for t in ["what's on my screen", "read this sign", "translate this menu", "look at this photo", "describe the chart", "take a screenshot"] {
            assert!(vision_line(&super::super::routing::normalize(t)), "{t}");
        }
        for t in ["what's up", "is the droplet up", "play some music", "read my email", "translate hello"] {
            assert!(!vision_line(&super::super::routing::normalize(t)), "{t}");
        }
    }

    #[test]
    fn summaries_carry_the_rules() {
        let chart = summary(&json!({"purpose": "chart", "answer": "SPY, 1D: trend up.", "draft": {"readOnly": true}}));
        assert!(chart.contains("never recommend a trade") && chart.contains("SPY") && chart.contains("only what is in the image"));
        let r = summary(&json!({"purpose": "auto", "answer": "A Home Hardware receipt. Want me to log it in Finance?",
            "next": {"step": "finance", "offer": "Want me to log it in Finance?", "staged": true},
            "draft": {"fields": {"vendor": "HOME HARDWARE", "date": "2026-11-27", "total": 57.02}}}));
        assert!(r.contains("STAGED, NOT DONE") && r.contains("total 57.02") && r.contains("can't log it yourself"), "{r}");
        let t = summary(&json!({"purpose": "auto", "answer": "A French exit sign. Want the translation into English?",
            "next": {"step": "translate", "offer": "Want the translation into English?"}, "draft": {"language": "French", "translation": "EMERGENCY EXIT"}}));
        assert!(t.contains("On yes, say the translation (French → English): EMERGENCY EXIT"), "{t}");
        let w = summary(&json!({"purpose": "auto", "answer": "A brick wall.", "next": {"step": "estimate", "offer": "Want me to draft a rough estimate?"},
            "draft": {"estimates": [{"what": "visible width", "value": 6, "unit": "ft"}, {"what": "height", "value": null, "unit": "ft"}], "caveat": "Measure on site before quoting."}}));
        assert!(w.contains("visible width 6 ft") && !w.contains("height") && w.contains("Measure on site"), "{w}");
        let s = summary(&json!({"purpose": "script", "answer": "Read 3 lines.", "next": {"step": "scene-reader", "offer": "Want it as a script for Scene Reader?"},
            "draft": {"text": "MARA\nYou're late.".to_string() + &"x".repeat(3000)}}));
        assert!(s.contains("MARA") && s.chars().count() <= MAX_CHARS);
        let plain = summary(&json!({"purpose": "auto", "answer": "A plain grey background.", "next": null, "draft": null}));
        assert!(!plain.contains("STAGED"));
    }
}
