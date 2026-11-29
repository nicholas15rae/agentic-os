//! Section 29 step 5: the ID vault on the phone (plan: docs/section-29-vault-plan.md, section 8).
//!
//! - **Off unless the PC allows it** (`phone.json` beside the vault: view, keep). Changing it needs
//!   the vault open on the PC (so PIN / Hello was just used).
//! - **View-only:** the phone signs each request with the pairing key after its own fingerprint
//!   check (at most every 2 minutes); the PC checks the signature and freshness, reads the entry with
//!   its keychain key (the PC must be running, not unlocked: D4), and seals the answer with a one-time
//!   key derived from the pairing key and the request id. The gateway only relays ciphertext.
//! - **Keep on this phone** (opt-in): the phone stores what it viewed in its private storage,
//!   encrypted with an Android Keystore key that needs the fingerprint / phone PIN (VaultStorePlugin.kt).
//! - **Remote wipe:** the PC signs a wipe order; the phone deletes its copy and the Keystore key,
//!   then acknowledges (signed). It also wipes itself after 30 days without reaching the PC (D6).
//!
//! The same code runs on both sides: the PC answers (`serve_once`), the phone asks and opens.

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use super::id_vault;
use crate::security::token::{hmac_bytes, hmac_verify};

/// A request older or newer than this (s) is refused (replay window).
pub const FRESH_S: f64 = 120.0;
/// The phone asks for the fingerprint again after this long (s).
pub const BIO_REUSE_S: f64 = 120.0;
/// D6: the phone's kept copy deletes itself after this long without reaching the PC.
pub const SELF_WIPE_DAYS: f64 = 30.0;
const SETTINGS_FILE: &str = "phone.json";

// ── Messages (pure) ──────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct VaultRequest {
    pub id: String,
    pub kind: String,
    #[serde(default)]
    pub entry: String,
    #[serde(default)]
    pub side: String,
    pub ts: f64,
    pub device: String,
    #[serde(default)]
    pub sig: String,
}

fn req_message(r: &VaultRequest) -> String {
    format!("vault|{}|{}|{}|{}|{:.0}|{}", r.id, r.kind, r.entry, r.side, r.ts, r.device)
}

pub fn sign_request(key: &[u8], r: &VaultRequest) -> String {
    crate::security::hex(&hmac_bytes(key, req_message(r).as_bytes()))
}

/// The PC's check: signed with the pairing key, fresh, a known kind.
pub fn check_request(key: &[u8], r: &VaultRequest, now: f64) -> Result<(), String> {
    if r.kind != "list" && r.kind != "image" {
        return Err("unknown request".into());
    }
    if (now - r.ts).abs() > FRESH_S {
        return Err("the request is too old (check the phone's clock)".into());
    }
    let sig = crate::security::unhex(&r.sig).ok_or("unsigned request")?;
    if !hmac_verify(key, req_message(r).as_bytes(), &sig) {
        return Err("the request wasn't signed by the paired phone".into());
    }
    Ok(())
}

/// The one-time key that seals the answer to request `id`.
pub fn answer_key(key: &[u8], id: &str) -> [u8; 32] {
    let mut k = [0u8; 32];
    k.copy_from_slice(&hmac_bytes(key, format!("vault-answer|{id}").as_bytes())[..32]);
    k
}

pub fn seal_answer(key: &[u8], id: &str, payload: &[u8]) -> Result<String, String> {
    let k = zeroize::Zeroizing::new(answer_key(key, id));
    Ok(base64::engine::general_purpose::STANDARD.encode(id_vault::seal(&k, id, payload)?))
}

pub fn open_answer(key: &[u8], id: &str, blob_b64: &str) -> Result<zeroize::Zeroizing<Vec<u8>>, String> {
    let k = zeroize::Zeroizing::new(answer_key(key, id));
    let blob = base64::engine::general_purpose::STANDARD.decode(blob_b64.as_bytes()).map_err(|_| "bad answer".to_string())?;
    id_vault::open(&k, id, &blob)
}

pub fn wipe_sig(key: &[u8], wipe_id: &str, ts: f64) -> String {
    crate::security::hex(&hmac_bytes(key, format!("vault-wipe|{wipe_id}|{ts:.0}").as_bytes()))
}

pub fn ack_sig(key: &[u8], wipe_id: &str) -> String {
    crate::security::hex(&hmac_bytes(key, format!("vault-wipe-ack|{wipe_id}").as_bytes()))
}

fn sig_ok(key: &[u8], msg: &str, sig_hex: &str) -> bool {
    crate::security::unhex(sig_hex).is_some_and(|s| hmac_verify(key, msg.as_bytes(), &s))
}

pub fn wipe_order_valid(key: &[u8], wipe_id: &str, ts: f64, sig: &str) -> bool {
    sig_ok(key, &format!("vault-wipe|{wipe_id}|{ts:.0}"), sig)
}

pub fn ack_valid(key: &[u8], wipe_id: &str, sig: &str) -> bool {
    sig_ok(key, &format!("vault-wipe-ack|{wipe_id}"), sig)
}

/// D6 (pure): the kept copy is due to delete itself.
pub fn self_wipe_due(last_contact: f64, now: f64) -> bool {
    last_contact > 0.0 && now - last_contact > SELF_WIPE_DAYS * 86_400.0
}

// ── PC side ────────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhoneAccess {
    /// The phone may view IDs (view-only).
    #[serde(default)]
    pub view: bool,
    /// The phone may also keep an encrypted copy.
    #[serde(default)]
    pub keep: bool,
}

fn settings_path() -> Option<PathBuf> {
    id_vault::dir().map(|d| d.join(SETTINGS_FILE))
}

pub fn access() -> PhoneAccess {
    settings_path().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// The answer to one checked request (payload before sealing). Reads with the keychain key, so the
/// PC needn't be unlocked (D4). Pure apart from the vault files.
pub fn answer_payload(store: &id_vault::Store, dk: &[u8; 32], r: &VaultRequest, acc: &PhoneAccess) -> Result<Vec<u8>, String> {
    if !acc.view {
        return Err("phone viewing is off on the PC".into());
    }
    let idx = store.load_index(dk)?;
    match r.kind.as_str() {
        "list" => {
            let entries: Vec<Value> = idx
                .entries
                .iter()
                .map(|e| json!({ "id": e.id, "kind": e.kind, "category": e.category, "label": e.label, "expiry": e.expiry, "sides": e.sides.iter().map(|s| json!({ "side": s.side, "mime": s.mime })).collect::<Vec<_>>() }))
                .collect();
            serde_json::to_vec(&json!({ "entries": entries, "allowKeep": acc.keep })).map_err(|e| e.to_string())
        }
        _ => {
            let e = idx.entries.iter().find(|e| e.id == r.entry).ok_or("no such entry")?;
            let s = e.sides.iter().find(|s| s.side == r.side).ok_or("no such side")?;
            let bytes = store.read_image(dk, &s.file)?;
            serde_json::to_vec(&json!({ "mime": s.mime, "category": e.category, "data": base64::engine::general_purpose::STANDARD.encode(&*bytes) })).map_err(|e| e.to_string())
        }
    }
}

fn gateway_base() -> String {
    crate::security::config::get().companion.gateway_url.trim_end_matches('/').to_string()
}

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().timeout(Duration::from_secs(10)).build().map_err(|e| e.to_string())
}

/// One pass: take the phone's requests from the local gateway and answer each.
pub async fn serve_once() -> Result<usize, String> {
    let acc = access();
    let c = http()?;
    let base = gateway_base();
    let v: Value = c.get(format!("{base}/api/security/vault/requests")).send().await.map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    let reqs: Vec<VaultRequest> = serde_json::from_value(v["requests"].clone()).unwrap_or_default();
    if reqs.is_empty() {
        return Ok(0);
    }
    let key = crate::security::companion::pair_key(&crate::security::dir()).ok_or("no phone is paired")?;
    let now = crate::security::now();
    let mut n = 0;
    for r in reqs {
        let res = check_request(&key, &r, now).and_then(|_| {
            let store = id_vault::store()?;
            let dk = id_vault::keychain_dk()?;
            answer_payload(&store, &dk, &r, &acc)
        });
        let body = match res {
            Ok(payload) => {
                id_vault::audit_pub("vault_phone_view", json!({ "kind": r.kind, "side": r.side, "device": r.device }));
                json!({ "id": r.id, "blob": seal_answer(&key, &r.id, &payload)? })
            }
            Err(e) => {
                id_vault::audit_fail("vault_phone_refused", json!({ "kind": r.kind, "device": r.device, "why": e }));
                json!({ "id": r.id, "blob": "", "error": e })
            }
        };
        let _ = c.post(format!("{base}/api/security/vault/response")).json(&body).send().await;
        n += 1;
    }
    Ok(n)
}

static SERVING: AtomicBool = AtomicBool::new(false);

/// PC: answer the phone every 2 s while phone viewing is on (stops itself when it's turned off).
pub fn start_serving() {
    if SERVING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| {
        loop {
            if !access().view {
                break;
            }
            let _ = tauri::async_runtime::block_on(serve_once());
            std::thread::sleep(Duration::from_secs(2));
        }
        SERVING.store(false, Ordering::SeqCst);
    });
}

#[tauri::command]
pub fn vault_phone_access() -> PhoneAccess {
    access()
}

/// PC: turn phone viewing / keeping on or off (the vault must be open, so PIN / Hello was just used).
#[tauri::command]
pub fn vault_phone_access_set(view: bool, keep: bool) -> Result<PhoneAccess, String> {
    id_vault::require_open()?;
    let acc = PhoneAccess { view, keep: view && keep };
    let p = settings_path().ok_or("the ID vault isn't ready")?;
    std::fs::write(&p, serde_json::to_vec(&acc).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    id_vault::audit_pub("vault_phone_access", json!({ "view": acc.view, "keep": acc.keep }));
    if acc.view {
        start_serving();
    }
    Ok(acc)
}

/// PC: order the phone to delete its kept copy (signed; it acts on its next contact).
#[tauri::command]
pub async fn vault_phone_wipe() -> Result<Value, String> {
    id_vault::require_open()?;
    let key = crate::security::companion::pair_key(&crate::security::dir()).ok_or("no phone is paired")?;
    let wipe_id = crate::security::token::random_hex(12);
    let ts = crate::security::now().round();
    let body = json!({ "wipeId": wipe_id, "ts": ts, "sig": wipe_sig(&key, &wipe_id, ts) });
    let r = http()?.post(format!("{}/api/security/vault/wipe", gateway_base())).json(&body).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        return Err(format!("the gateway refused the wipe order ({})", r.status()));
    }
    id_vault::audit_pub("vault_phone_wipe_ordered", json!({ "wipeId": wipe_id }));
    Ok(json!({ "ordered": true, "wipeId": wipe_id }))
}

/// PC: the last wipe order and whether the phone confirmed it (signature checked).
#[tauri::command]
pub async fn vault_phone_wipe_status() -> Result<Value, String> {
    let v: Value = http()?.get(format!("{}/api/security/vault/wipe", gateway_base())).send().await.map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    let o = &v["order"];
    if o.is_null() {
        return Ok(json!({ "ordered": false }));
    }
    let key = crate::security::companion::pair_key(&crate::security::dir()).unwrap_or_default();
    let wid = o["wipeId"].as_str().unwrap_or("");
    let acked = o["ackedAt"].as_f64().filter(|_| ack_valid(&key, wid, o["ackSig"].as_str().unwrap_or("")));
    Ok(json!({ "ordered": true, "orderedAt": o["ts"], "wipedAt": acked }))
}

// ── Phone side ─────────────────────────────────────────────────────────────────

static LAST_BIO: std::sync::Mutex<f64> = std::sync::Mutex::new(0.0);

fn device_key() -> Result<Vec<u8>, String> {
    crate::security::companion::device_key(&crate::security::dir()).ok_or_else(|| "this phone isn't paired with the PC".into())
}

/// Phone: a signed request (fingerprint first, at most every 2 minutes). The page sends it through
/// the gateway and polls for the answer.
#[tauri::command]
pub async fn vault_phone_request(app: tauri::AppHandle, kind: String, entry: Option<String>, side: Option<String>) -> Result<VaultRequest, String> {
    let key = device_key()?;
    let now = crate::security::now();
    let fresh = now - *LAST_BIO.lock().unwrap_or_else(|p| p.into_inner()) < BIO_REUSE_S;
    if !fresh {
        crate::security::biometric::verify_with(&app, "View your IDs", true).await?;
        *LAST_BIO.lock().unwrap_or_else(|p| p.into_inner()) = crate::security::now();
    }
    let mut r = VaultRequest {
        id: crate::security::token::random_hex(12),
        kind,
        entry: entry.unwrap_or_default(),
        side: side.unwrap_or_default(),
        ts: now.round(),
        device: crate::security::device_id(&crate::security::dir()),
        sig: String::new(),
    };
    r.sig = sign_request(&key, &r);
    Ok(r)
}

/// Phone: open the PC's sealed answer (JSON: the list, or `{mime, category, data}`).
#[tauri::command]
pub fn vault_phone_open(id: String, blob: String) -> Result<Value, String> {
    let raw = open_answer(&device_key()?, &id, &blob)?;
    serde_json::from_slice(&raw).map_err(|e| e.to_string())
}

/// Phone: check a wipe order from the gateway; when it's genuine (signed by the PC) the page wipes
/// the kept copy and sends back this acknowledgement.
#[tauri::command]
pub fn vault_phone_wipe_ack(wipe_id: String, ts: f64, sig: String) -> Result<String, String> {
    let key = device_key()?;
    if !wipe_order_valid(&key, &wipe_id, ts, &sig) {
        return Err("that wipe order wasn't signed by the paired PC".into());
    }
    Ok(ack_sig(&key, &wipe_id))
}

// ── Phone: the kept copy (VaultStorePlugin.kt) ────────────────────────────────────────

#[cfg(target_os = "android")]
pub struct KeepStore<R: tauri::Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(mobile)]
pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("vault-keep")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("os.agentic.commandcenter", "VaultStorePlugin")?;
                _app.manage(KeepStore(handle));
            }
            Ok(())
        })
        .build()
}

/// Phone: ask for the fingerprint / phone PIN unless it was given in the last 2 minutes.
async fn fingerprint(app: &tauri::AppHandle, force: bool) -> Result<(), String> {
    let last = *LAST_BIO.lock().unwrap_or_else(|p| p.into_inner());
    if force || crate::security::now() - last >= BIO_REUSE_S {
        crate::security::biometric::verify_with(app, "Your IDs on this phone", true).await?;
        *LAST_BIO.lock().unwrap_or_else(|p| p.into_inner()) = crate::security::now();
    }
    Ok(())
}

/// Phone: the kept copy (`put`, `get`, `remove`, `list`, `wipe`, `state`, `touch`, `secure`).
/// `put` / `get` need the fingerprint (the Keystore key itself refuses without it, too).
#[tauri::command]
pub async fn vault_keep(app: tauri::AppHandle, op: String, args: Option<Value>) -> Result<Value, String> {
    if !matches!(op.as_str(), "put" | "get" | "list" | "remove" | "wipe" | "state" | "touch" | "secure") {
        return Err("unknown op".into());
    }
    let needs_auth = matches!(op.as_str(), "put" | "get");
    if needs_auth {
        fingerprint(&app, false).await?;
    }
    let args = args.unwrap_or(json!({}));
    let first = keep_call(&app, &op, args.clone());
    match first {
        Err(e) if needs_auth && e.contains("AUTH_NEEDED") => {
            fingerprint(&app, true).await?;
            keep_call(&app, &op, args).map_err(|e| if e.contains("AUTH_NEEDED") { "Use your fingerprint or the phone's PIN (face unlock can't open the kept copy)".into() } else { e })
        }
        other => other,
    }
}

#[cfg(target_os = "android")]
fn keep_call(app: &tauri::AppHandle, op: &str, args: Value) -> Result<Value, String> {
    use tauri::Manager;
    let s = app.try_state::<KeepStore<tauri::Wry>>().ok_or("the phone store isn't ready")?;
    s.0.run_mobile_plugin::<Value>(op, args).map_err(|e| e.to_string())
}

#[cfg(not(target_os = "android"))]
fn keep_call(_app: &tauri::AppHandle, _op: &str, _args: Value) -> Result<Value, String> {
    Err("PHONE_ONLY: Keep on this phone runs on the Android app".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: [u8; 32] = [7u8; 32];

    fn req(now: f64) -> VaultRequest {
        let mut r = VaultRequest { id: "ab".repeat(12), kind: "image".into(), entry: "e1".into(), side: "front".into(), ts: now, device: "phone-1".into(), sig: String::new() };
        r.sig = sign_request(&KEY, &r);
        r
    }

    #[test]
    fn only_a_fresh_request_signed_with_the_pairing_key_is_answered() {
        let r = req(1000.0);
        assert!(check_request(&KEY, &r, 1010.0).is_ok());
        assert!(check_request(&KEY, &r, 1000.0 + FRESH_S + 1.0).is_err(), "too old (replay)");
        assert!(check_request(&[8u8; 32], &r, 1010.0).is_err(), "another key");
        let mut other = r.clone();
        other.side = "back".into();
        assert!(check_request(&KEY, &other, 1010.0).is_err(), "changed after signing");
        let mut bad = r.clone();
        bad.kind = "delete".into();
        assert!(check_request(&KEY, &bad, 1010.0).is_err());
    }

    #[test]
    fn answers_open_only_with_the_pairing_key_and_their_own_id() {
        let blob = seal_answer(&KEY, "id-1", b"{\"mime\":\"image/png\"}").unwrap();
        assert!(!blob.contains("mime"));
        assert_eq!(&open_answer(&KEY, "id-1", &blob).unwrap()[..], b"{\"mime\":\"image/png\"}");
        assert!(open_answer(&[9u8; 32], "id-1", &blob).is_err(), "the gateway can't read it");
        assert!(open_answer(&KEY, "id-2", &blob).is_err(), "not a different request's answer");
        assert_ne!(answer_key(&KEY, "a"), answer_key(&KEY, "b"));
    }

    #[test]
    fn wipe_orders_and_acks_are_signed() {
        let s = wipe_sig(&KEY, "w1", 50.0);
        assert!(wipe_order_valid(&KEY, "w1", 50.0, &s));
        assert!(!wipe_order_valid(&KEY, "w1", 51.0, &s));
        assert!(!wipe_order_valid(&[1u8; 32], "w1", 50.0, &s), "only the PC can order a wipe");
        assert!(ack_valid(&KEY, "w1", &ack_sig(&KEY, "w1")));
        assert!(!ack_valid(&KEY, "w2", &ack_sig(&KEY, "w1")));
    }

    #[test]
    fn self_wipe_after_30_days_without_contact() {
        assert!(!self_wipe_due(0.0, 1e9), "never kept anything");
        assert!(!self_wipe_due(1000.0, 1000.0 + 29.0 * 86_400.0));
        assert!(self_wipe_due(1000.0, 1000.0 + 31.0 * 86_400.0));
    }

    #[test]
    fn the_pc_answers_only_when_viewing_is_on() {
        let st = id_vault::Store { dir: std::env::temp_dir().join(format!("vphone-{}-{}", std::process::id(), crate::security::token::random_hex(4))) };
        let (dk, _) = st.create().unwrap();
        let r = VaultRequest { id: "cd".repeat(12), kind: "list".into(), entry: String::new(), side: String::new(), ts: 0.0, device: "p".into(), sig: String::new() };
        assert!(answer_payload(&st, &dk, &r, &PhoneAccess::default()).unwrap_err().contains("off"));
        let v: Value = serde_json::from_slice(&answer_payload(&st, &dk, &r, &PhoneAccess { view: true, keep: false }).unwrap()).unwrap();
        assert_eq!(v, json!({ "entries": [], "allowKeep": false }));
        let _ = std::fs::remove_dir_all(&st.dir);
    }
}
