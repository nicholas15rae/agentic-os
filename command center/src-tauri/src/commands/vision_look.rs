//! `vision.look`: Tony's eyes (Section 33, "point and ask"). One read-only tool on the builtin
//! `vision` server, granted to Tony only.
//!
//! It takes a screenshot of the desktop (or an image already in the app, by its file id) and asks
//! the local vision model about it, through the gateway's `/api/engine/vision/look`
//! (engine/vision.py: the VL model loads on demand on the built-in engine, unloads when idle, and
//! steps Tony's model aside on a 3060 only for the look).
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
pub(crate) const PURPOSES: [&str; 6] = ["ask", "translate", "receipt", "measure", "script", "chart"];
/// A swap on the 3060 (Tony out, the VL model in, the answer, Tony back) can take a minute or two.
const LOOK_SECS: u64 = 300;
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
    p.iter().find(|(re, _)| re.is_match(norm)).map(|(_, k)| *k).unwrap_or("ask")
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
    let purpose = Some(s("purpose").to_ascii_lowercase()).filter(|x| !x.is_empty()).unwrap_or_else(|| "ask".into());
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

/// The gateway's answer → Tony's tool text (pure): the answer, the purpose's key fields, and what
/// he must not do with it.
pub(crate) fn summary(v: &Value) -> String {
    let purpose = v["purpose"].as_str().unwrap_or("ask");
    let mut out = format!("VISION LOOK ({purpose}): {}", v["answer"].as_str().unwrap_or("").trim());
    let d = &v["draft"];
    match purpose {
        "translate" => {
            if let Some(o) = d["original"].as_str().filter(|o| !o.trim().is_empty()) {
                out.push_str(&format!("\nOriginal ({}): {}", d["language"].as_str().unwrap_or("?"), o.trim()));
            }
        }
        "receipt" => out.push_str("\nThis is a DRAFT: nothing is logged. Tell Nic the vendor, date and total, and that he logs it from Finance → Scan."),
        "measure" => out.push_str("\nRough numbers from a photo: say so, and that he measures on site before quoting. Nothing is sent to a client."),
        "script" => {
            if let Some(t) = d["text"].as_str() {
                out.push_str("\nScript text:\n");
                out.push_str(t);
            }
        }
        "chart" => out.push_str("\nREAD-ONLY: describe the chart; never recommend a trade or place an order."),
        _ => {}
    }
    if v["swappedTony"].as_bool() == Some(true) {
        out.push_str("\n(The vision model swapped in for this look; Tony's model is back.)");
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
        assert_eq!(body(&json!({})).unwrap(), json!({"purpose": "ask", "question": "", "lang": "English", "source": "screen"}));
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
            ("what's on my screen?", "ask"),
            ("Tony, look at my screen", "ask"),
            ("what am I looking at", "ask"),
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
        assert!(chart.contains("never recommend a trade") && chart.contains("SPY"));
        let r = summary(&json!({"purpose": "receipt", "answer": "Esso, total 56.50.", "draft": {}}));
        assert!(r.contains("nothing is logged"));
        let s = summary(&json!({"purpose": "script", "answer": "Read 3 lines.", "draft": {"text": "MARA\nYou're late.".to_string() + &"x".repeat(3000)}}));
        assert!(s.contains("MARA") && s.chars().count() <= MAX_CHARS);
        let t = summary(&json!({"purpose": "translate", "answer": "It's in French: Exit", "draft": {"language": "French", "original": "Sortie"}, "swappedTony": true}));
        assert!(t.contains("Original (French): Sortie") && t.contains("swapped in"));
    }
}
