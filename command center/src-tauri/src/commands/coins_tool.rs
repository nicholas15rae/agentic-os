//! `tony.award_coins` (fix pass 12-01, item 5b): Tony's one way to give Gabagool coins. A built-in,
//! Tony-only tool like `tony.set_mode` (no MCP card): it names an ACTION from the fixed table and
//! never an amount; the gateway (coins_api.py) owns the ledger and the amounts. With evidence it can
//! check (a receipt / project / invoice id, `<ideaId>:<taskId>` for a to-do) the gateway pays at
//! once, one payout per record. Anything it can't check ("I hit the gym" with no check-in, "learned
//! my lines") becomes a claim card in the app that pays only on Nic's yes. Nothing here writes coins
//! itself, and the honesty guard (`honesty::guard_coins`) stops a reply that claims coins without a
//! paid call this turn.
//!
//! The tool's description is a constant in Tony's per-turn TOOLS line; his system message is
//! untouched (prefix cache).

use serde_json::{json, Value};

use super::dispatch::DispatchState;

pub(crate) const TOOL: &str = "tony.award_coins";

/// The fixed action table (coins_api.KINDS). The amounts live in the gateway (Settings can edit them).
pub(crate) const ACTIONS: [&str; 10] = ["task", "workout", "audition", "job", "invoice", "lines", "goodday", "receipt", "estimate", "gym"];

/// The TOOLS line text (constant: the prefix cache never sees it change).
pub(crate) const DESCRIPTION: &str = "Give Nic Gabagool coins when he tells you he finished something. action (one of): task|workout|audition|job|invoice|lines|goodday|receipt|estimate|gym. evidence (optional): the record id when one exists (receipt, project or invoice id; ideaId:taskId for a to-do). Never an amount. Only say he earned coins when the result says PAID; CONFIRM means a card is waiting for his yes.";

/// Tony's arguments → the gateway body (pure). Unknown actions and any amount are refused.
pub(crate) fn body(args: &Value) -> Result<Value, String> {
    let s = |k: &str| args.get(k).and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let action = s("action").to_ascii_lowercase();
    if !ACTIONS.contains(&action.as_str()) {
        return Err(format!("action must be one of {}", ACTIONS.join(", ")));
    }
    if ["coins", "amount", "points"].iter().any(|k| args.get(*k).is_some()) {
        return Err("no amount: the action decides the coins".into());
    }
    let evidence: String = s("evidence").chars().take(200).collect();
    let note: String = s("note").chars().take(200).collect();
    Ok(json!({ "action": action, "evidence": evidence, "note": note, "source": "tony" }))
}

/// The gateway's answer → Tony's tool text (pure). The first word is what the honesty guard reads.
pub(crate) fn summary(v: &Value) -> String {
    let gained = v["gained"].as_i64().unwrap_or(0);
    let label = v["label"].as_str().or_else(|| v["claim"]["label"].as_str()).unwrap_or("that");
    match v["status"].as_str().unwrap_or("") {
        "paid" => {
            let bonus = v["bonuses"].as_array().map(|b| b.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("; ")).filter(|b| !b.is_empty()).map(|b| format!(" ({b})")).unwrap_or_default();
            format!("PAID: +{gained} coins for {label}{bonus}. Balance {}.", v["balance"].as_i64().unwrap_or(0))
        }
        "needs_confirm" => format!("CONFIRM: the app can't see a record of {label}, so a card asks Nic to confirm before any coins are paid. Tell him it's on the card; don't say he earned them yet."),
        "duplicate" => format!("ALREADY: {label} was already counted today; nothing new was paid."),
        "capped" => format!("CAPPED: that's the most coins for {label} today; nothing was paid."),
        "off" => "OFF: coins are off or paused; nothing was paid.".into(),
        other => format!("NOT PAID: {other}"),
    }
}

/// What the coins tool did this turn, from the turn's tool steps (pure): `"{args}\n→ {result}"`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CoinTurn {
    /// Nothing called (or it failed / paid nothing).
    None,
    /// It paid coins.
    Paid,
    /// A claim card is waiting for Nic.
    Card,
}

pub(crate) fn turn_outcome<'a>(steps: impl IntoIterator<Item = (&'a str, &'a str, bool)>) -> CoinTurn {
    let mut out = CoinTurn::None;
    for (to, text, ok) in steps {
        if to != TOOL || !ok {
            continue;
        }
        let result = text.rsplit_once("→ ").map(|(_, r)| r).unwrap_or(text);
        if result.starts_with("PAID") {
            return CoinTurn::Paid;
        }
        if result.starts_with("CONFIRM") {
            out = CoinTurn::Card;
        }
    }
    out
}

/// `tony.award_coins`: POST the gateway's award (the configured gateway; the network-lock token
/// when the lock is on).
pub(crate) async fn award(state: &DispatchState, os: &super::os_core::OsConfig, args: &Value) -> Result<String, String> {
    let b = body(args)?;
    let base = state.snapshot().gateway.url.trim_end_matches('/').to_string();
    let mut rq = state.http.post(format!("{base}/api/cc/coins/award")).timeout(std::time::Duration::from_secs(10)).json(&b);
    if let Some(t) = super::os_core::mesh_bearer(os) {
        rq = rq.bearer_auth(t);
    }
    let r = rq.send().await.map_err(|e| format!("Coins: {}", super::dispatch::short(e)))?;
    let code = r.status();
    let v = r.json::<Value>().await.unwrap_or(Value::Null);
    if !code.is_success() {
        return Err(format!("Coins: {} {}", code.as_u16(), v["detail"].as_str().unwrap_or("")));
    }
    Ok(summary(&v))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_fixed_actions_and_never_an_amount() {
        let b = body(&json!({"action": " Gym ", "note": "hit the gym"})).unwrap();
        assert_eq!(b["action"], "gym");
        assert_eq!(b["source"], "tony");
        assert!(body(&json!({"action": "jackpot"})).is_err());
        assert!(body(&json!({"action": "task", "coins": 50})).is_err());
        assert!(body(&json!({"action": "task", "amount": "5"})).is_err());
        assert!(body(&json!({})).is_err());
        let long = "x".repeat(500);
        assert_eq!(body(&json!({"action": "receipt", "evidence": long})).unwrap()["evidence"].as_str().unwrap().len(), 200);
    }

    #[test]
    fn summaries_lead_with_the_outcome() {
        assert!(summary(&json!({"status": "paid", "gained": 3, "label": "Gym visit", "balance": 12, "bonuses": ["3 days in a row: +5"]})).starts_with("PAID: +3 coins for Gym visit (3 days in a row: +5). Balance 12."));
        assert!(summary(&json!({"status": "needs_confirm", "claim": {"label": "Lines learned"}})).starts_with("CONFIRM:"));
        assert!(summary(&json!({"status": "duplicate", "kind": "gym"})).starts_with("ALREADY:"));
        assert!(summary(&json!({"status": "capped"})).starts_with("CAPPED:"));
        assert!(summary(&json!({"status": "off"})).starts_with("OFF:"));
    }

    #[test]
    fn the_turn_outcome_reads_the_tool_steps() {
        let paid = format!("{{\"action\":\"gym\"}}\n→ {}", summary(&json!({"status": "paid", "gained": 3, "label": "Gym visit", "balance": 3})));
        let card = "{\"action\":\"lines\"}\n→ CONFIRM: the app can't see…".to_string();
        assert_eq!(turn_outcome([(TOOL, paid.as_str(), true)]), CoinTurn::Paid);
        assert_eq!(turn_outcome([(TOOL, card.as_str(), true)]), CoinTurn::Card);
        assert_eq!(turn_outcome([(TOOL, "Coins: 500 boom", false)]), CoinTurn::None);
        assert_eq!(turn_outcome([("weather.current", "→ PAID", true)]), CoinTurn::None);
        assert_eq!(turn_outcome([(TOOL, card.as_str(), true), (TOOL, paid.as_str(), true)]), CoinTurn::Paid);
    }

    #[test]
    fn the_description_is_constant_and_lists_every_action() {
        for a in ACTIONS {
            assert!(DESCRIPTION.contains(a), "{a}");
        }
        assert!(!DESCRIPTION.contains("{"), "no per-turn data in the TOOLS line text");
    }
}
