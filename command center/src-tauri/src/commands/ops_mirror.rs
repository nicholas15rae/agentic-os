//! Operations mirror (mobile pass 12-01, item 4): the desktop publishes its businesses, review
//! queue, audit state, rules integrity and digest settings to the loopback gateway
//! (`PUT /api/ops/mirror`, ops_mirror_api.py) so the phone can show them.
//!
//! Why: the registry (businesses.json), the quarantine, the hash-chained audit db and the
//! integrity check run in this process. The phone's Rust side has its own, empty copies, so the
//! phone showed "0 businesses" while the desktop had 3. The desktop stays the owner: the phone
//! only reads the mirror (GET /api/ops/mirror) and never writes it.
//!
//! Publisher (desktop only, spawned in lib.rs): every 30 s it rebuilds the snapshot from the same
//! commands the Operations page calls and PUTs it when it changed, else every 5 min as a
//! heartbeat (so the phone's "updated N ago" stays honest). A failing command leaves its section
//! `null` with the reason under `errors`; a gateway that's down is retried on the next tick.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use super::dispatch::DispatchState;
use super::os_core::{self, OsState};

pub(crate) const MIRROR_PATH: &str = "/api/ops/mirror";
/// The gateway refuses bigger bodies (ops_mirror_api.SNAPSHOT_MAX); stay under it with margin.
pub(crate) const MAX_BYTES: usize = 480 * 1024;
pub(crate) const AUDIT_ROWS: usize = 150;
const TICK: Duration = Duration::from_secs(30);
pub(crate) const HEARTBEAT: Duration = Duration::from_secs(300);
const START_DELAY: Duration = Duration::from_secs(20);

/// One section's command result: its value, or `null` and the reason under `errors`.
fn section(errors: &mut Map<String, Value>, name: &str, r: Result<Value, String>) -> Value {
    match r {
        Ok(v) => v,
        Err(e) => {
            errors.insert(name.into(), Value::String(e));
            Value::Null
        }
    }
}

/// The snapshot from the commands' results. Pure. The integrity check's local rules dir is left
/// out (a PC path the phone has no use for).
pub(crate) fn build_snapshot(businesses: Result<Value, String>, review: Result<Value, String>, audit: Result<Value, String>, integrity: Value, settings: Value, published_at_ms: u64) -> Value {
    let mut errors = Map::new();
    let businesses = match section(&mut errors, "businesses", businesses) {
        Value::Object(mut o) => o.remove("businesses").filter(Value::is_array).unwrap_or_else(|| json!([])),
        _ => json!([]),
    };
    let review = section(&mut errors, "review", review);
    let audit = section(&mut errors, "audit", audit);
    let mut integrity = integrity;
    if let Some(o) = integrity.as_object_mut() {
        o.remove("dir");
    }
    json!({
        "businesses": businesses,
        "review": review,
        "audit": audit,
        "integrity": integrity,
        "settings": settings,
        "errors": errors,
        "publishedAtMs": published_at_ms,
    })
}

/// Keeps the body under `max` bytes. Pure. First halves the audit rows (newest first, so the
/// oldest go), then caps each review reason at 20 items (the group's `count` keeps the real
/// total), then drops `recentlyResolved`. Businesses are never cut.
pub(crate) fn fit(mut snap: Value, max: usize) -> Value {
    let size = |v: &Value| serde_json::to_vec(v).map(|b| b.len()).unwrap_or(usize::MAX);
    while size(&snap) > max {
        let Some(rows) = snap.pointer_mut("/audit/rows").and_then(Value::as_array_mut) else { break };
        if rows.is_empty() {
            break;
        }
        let keep = rows.len() / 2;
        rows.truncate(keep);
    }
    if size(&snap) > max {
        if let Some(groups) = snap.pointer_mut("/review/groups").and_then(Value::as_array_mut) {
            for g in groups {
                if let Some(reasons) = g.get_mut("reasons").and_then(Value::as_array_mut) {
                    for r in reasons {
                        if let Some(items) = r.get_mut("items").and_then(Value::as_array_mut) {
                            items.truncate(20);
                        }
                    }
                }
            }
        }
    }
    if size(&snap) > max {
        if let Some(r) = snap.pointer_mut("/review/recentlyResolved") {
            *r = json!([]);
        }
    }
    // Last resort: the review groups keep their counts but no items. Without it an oversize
    // snapshot would be refused (413) on every tick and the phone would stay on an old copy.
    if size(&snap) > max {
        if let Some(groups) = snap.pointer_mut("/review/groups").and_then(Value::as_array_mut) {
            for g in groups {
                if let Some(reasons) = g.get_mut("reasons").and_then(Value::as_array_mut) {
                    for r in reasons {
                        if let Some(items) = r.get_mut("items").and_then(Value::as_array_mut) {
                            items.clear();
                        }
                    }
                }
            }
        }
    }
    snap
}

/// What changed means: everything but the publish time. Pure.
pub(crate) fn fingerprint(snap: &Value) -> u64 {
    let mut v = snap.clone();
    if let Some(o) = v.as_object_mut() {
        o.remove("publishedAtMs");
    }
    let mut h = DefaultHasher::new();
    v.to_string().hash(&mut h);
    h.finish()
}

/// Publish now? Never published (or the last PUT failed), the content changed, or the heartbeat
/// is due. Pure.
pub(crate) fn should_publish(last: Option<(u64, Duration)>, fp: u64) -> bool {
    match last {
        None => true,
        Some((prev, since)) => prev != fp || since >= HEARTBEAT,
    }
}

fn collect(app: &tauri::AppHandle) -> Value {
    use tauri::Manager;
    let os = app.state::<OsState>();
    build_snapshot(
        super::business_registry::business_list(),
        super::review_queue::review_list(),
        super::ops_audit::ops_audit_recent(Some(AUDIT_ROWS)),
        super::integrity::integrity_status(),
        super::review_queue::review_settings(os),
        super::arbiter::now_ms(),
    )
}

async fn publish(http: &reqwest::Client, gateway_url: &str, bearer: Option<String>, body: &Value) -> Result<(), String> {
    let base = super::trips::loopback_base(gateway_url)?;
    let mut rb = http.put(format!("{base}{MIRROR_PATH}")).timeout(Duration::from_secs(5)).json(body);
    if let Some(t) = bearer {
        rb = rb.bearer_auth(t);
    }
    let r = rb.send().await.map_err(super::dispatch::short)?;
    if r.status().is_success() {
        Ok(())
    } else {
        Err(format!("gateway HTTP {}", r.status().as_u16()))
    }
}

/// The background publisher (desktop): keeps the phone's copy of Operations current whether or
/// not the Operations page is open.
pub async fn publisher_loop(app: tauri::AppHandle) {
    use tauri::Manager;
    tokio::time::sleep(START_DELAY).await;
    let mut last: Option<(u64, Instant)> = None;
    let mut last_err: Option<String> = None;
    loop {
        // The commands hash the rules files, verify the whole audit chain and read the keychain:
        // blocking work, kept off the async runtime's worker threads.
        let h = app.clone();
        let snap = match tauri::async_runtime::spawn_blocking(move || fit(collect(&h), MAX_BYTES)).await {
            Ok(s) => s,
            Err(e) => {
                eprintln!("[ops-mirror] snapshot build failed: {e}");
                tokio::time::sleep(TICK).await;
                continue;
            }
        };
        let fp = fingerprint(&snap);
        if should_publish(last.map(|(f, at)| (f, at.elapsed())), fp) {
            let st = app.state::<DispatchState>();
            let os = app.state::<OsState>();
            let url = st.snapshot().gateway.url;
            let bearer = os_core::mesh_bearer(&os.snapshot());
            let res = publish(&st.http, &url, bearer, &snap).await.err();
            // A failed PUT is retried next tick (`last` stays as it was).
            if res.is_none() {
                last = Some((fp, Instant::now()));
            }
            if res != last_err {
                if let Some(e) = &res {
                    eprintln!("[ops-mirror] snapshot not published: {e}");
                }
                last_err = res;
            }
        }
        tokio::time::sleep(TICK).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn biz(id: &str) -> Value {
        json!({ "businessId": id, "displayName": id, "status": "active" })
    }

    #[test]
    fn ops_mirror_snapshot_carries_every_section() {
        let s = build_snapshot(
            Ok(json!({ "businesses": [biz("acting"), biz("trades_contracting"), biz("supplements_ecom")] })),
            Ok(json!({ "pending": 2, "groups": [], "recentlyResolved": [], "integrity": null })),
            Ok(json!({ "rows": [], "chain": { "ok": true, "rows": 4 } })),
            json!({ "dir": "C:\\Users\\x\\rules", "failClosed": null, "files": [] }),
            json!({ "config": { "digestHour": 9, "threshold": 10, "webhookEnabled": false }, "webhookConfigured": false, "webhookHost": null }),
            1_700_000_000_000,
        );
        assert_eq!(s["businesses"].as_array().unwrap().len(), 3);
        assert_eq!(s["review"]["pending"], 2);
        assert_eq!(s["audit"]["chain"]["ok"], true);
        assert!(s["integrity"].get("dir").is_none(), "the PC path stays on the PC");
        assert_eq!(s["errors"], json!({}));
        assert_eq!(s["publishedAtMs"], 1_700_000_000_000u64);
    }

    #[test]
    fn ops_mirror_failed_sections_are_null_with_a_reason() {
        let s = build_snapshot(Err("registry not open".into()), Ok(json!({})), Err("the audit log isn't open".into()), json!({}), json!({}), 1);
        assert_eq!(s["businesses"], json!([]));
        assert_eq!(s["audit"], Value::Null);
        assert_eq!(s["errors"]["businesses"], "registry not open");
        assert_eq!(s["errors"]["audit"], "the audit log isn't open");
        assert!(s["errors"].get("review").is_none());
    }

    #[test]
    fn ops_mirror_fingerprint_ignores_the_publish_time() {
        let a = build_snapshot(Ok(json!({ "businesses": [biz("acting")] })), Ok(json!({})), Ok(json!({})), json!({}), json!({}), 1);
        let b = build_snapshot(Ok(json!({ "businesses": [biz("acting")] })), Ok(json!({})), Ok(json!({})), json!({}), json!({}), 2);
        let c = build_snapshot(Ok(json!({ "businesses": [biz("acting"), biz("trades_contracting")] })), Ok(json!({})), Ok(json!({})), json!({}), json!({}), 2);
        assert_eq!(fingerprint(&a), fingerprint(&b));
        assert_ne!(fingerprint(&a), fingerprint(&c));
    }

    #[test]
    fn ops_mirror_publishes_on_change_or_heartbeat_only() {
        assert!(should_publish(None, 7));
        assert!(!should_publish(Some((7, Duration::from_secs(30))), 7));
        assert!(should_publish(Some((7, Duration::from_secs(30))), 8));
        assert!(should_publish(Some((7, HEARTBEAT)), 7));
    }

    #[test]
    fn ops_mirror_fit_trims_audit_then_review_never_businesses() {
        let rows: Vec<Value> = (0..AUDIT_ROWS).map(|i| json!({ "seq": i, "detail": "x".repeat(2000) })).collect();
        let items: Vec<Value> = (0..200).map(|i| json!({ "itemId": format!("q-{i}"), "reason": "y".repeat(500) })).collect();
        let s = build_snapshot(
            Ok(json!({ "businesses": [biz("acting"), biz("trades_contracting"), biz("supplements_ecom")] })),
            Ok(json!({ "pending": 200, "groups": [{ "businessId": "acting", "count": 200, "reasons": [{ "reasonCode": "empty_file", "items": items }] }], "recentlyResolved": [] })),
            Ok(json!({ "rows": rows, "chain": { "ok": true } })),
            json!({}),
            json!({}),
            1,
        );
        let max = 60 * 1024;
        let f = fit(s, max);
        assert!(serde_json::to_vec(&f).unwrap().len() <= max);
        assert_eq!(f["businesses"].as_array().unwrap().len(), 3);
        assert_eq!(f["review"]["groups"][0]["count"], 200, "the real total is kept");
        assert!(f["review"]["groups"][0]["reasons"][0]["items"].as_array().unwrap().len() <= 20);
        // Many groups too big even at 20 items each: counts stay, items go, the body fits.
        let groups: Vec<Value> = (0..40)
            .map(|g| json!({ "businessId": format!("b{g}"), "count": 20, "reasons": [{ "reasonCode": "empty_file", "items": (0..20).map(|i| json!({ "itemId": format!("q-{g}-{i}"), "reason": "z".repeat(400) })).collect::<Vec<_>>() }] }))
            .collect();
        let big = build_snapshot(Ok(json!({ "businesses": [biz("acting")] })), Ok(json!({ "pending": 800, "groups": groups, "recentlyResolved": [] })), Ok(json!({ "rows": [] })), json!({}), json!({}), 1);
        let f = fit(big, max);
        assert!(serde_json::to_vec(&f).unwrap().len() <= max, "the last resort makes it fit");
        assert_eq!(f["review"]["groups"].as_array().unwrap().len(), 40);
        assert_eq!(f["review"]["groups"][7]["count"], 20);
        // A small snapshot passes untouched.
        let small = build_snapshot(Ok(json!({ "businesses": [biz("acting")] })), Ok(json!({})), Ok(json!({ "rows": [{ "seq": 1 }] })), json!({}), json!({}), 1);
        assert_eq!(fit(small.clone(), MAX_BYTES), small);
    }
}
