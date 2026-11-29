//! Section 29: the signatures + ID vault (plan: docs/section-29-vault-plan.md, Nic's OK 11-28).
//!
//! - **At rest:** one random 256-bit data key (DK). Every file (one per image side, plus the index)
//!   is sealed with AES-256-GCM, a fresh random nonce each, and the file name as associated data
//!   (files can't be swapped). Files have random names; the folder holds ciphertext only.
//! - **The DK** lives in the Windows keychain under its own service (`agentic-os-id-vault`), and a
//!   second copy is sealed by a recovery code (Argon2id) that Nic prints once: only that restores a
//!   backup on another PC.
//! - **Opening** needs the keypad PIN (same attempt counter, pause and lockout as the login) or
//!   Windows Hello (`security::commands::vault_factor`). It locks again after 2 minutes idle, when
//!   the app locks, or on Lock; locking drops the key and the decrypted index (zeroized).
//! - **Images** are decrypted one at a time, only when asked, and returned as bytes for the screen to
//!   hold in memory: nothing is written to temp files, caches or thumbnails.
//! - **Agents** only ever get `expiries.json`: category + expiry date. No labels, numbers or images.
//! - **Every** open, failed open, view, save, delete and export goes to the security audit log.

use aes_gcm::aead::{rand_core::RngCore, Aead, KeyInit, OsRng, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

pub const KEY_SERVICE: &str = "agentic-os-id-vault";
const KEY_ACCOUNT: &str = "data-key";
const INDEX_FILE: &str = "index.gbv";
const RECOVERY_FILE: &str = "recovery.gbv";
const EXPIRIES_FILE: &str = "expiries.json";
const MAGIC: &[u8; 4] = b"GBV1";
/// D2: locks after this long unused.
pub const IDLE_SECS: u64 = 120;
/// Largest image side accepted (bytes).
pub const IMAGE_MAX: usize = 12 * 1024 * 1024;
pub const SIDES: [&str; 3] = ["front", "back", "image"];

type Key = Zeroizing<[u8; 32]>;

// ── Sealing ─────────────────────────────────────────────────────────────────────

/// `GBV1 | nonce(12) | AES-256-GCM(data, aad = name)` (pure apart from the random nonce).
pub fn seal(key: &[u8; 32], name: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    let mut nonce = [0u8; 12];
    OsRng.fill_bytes(&mut nonce);
    let ct = cipher.encrypt(Nonce::from_slice(&nonce), Payload { msg: data, aad: name.as_bytes() }).map_err(|_| "seal failed".to_string())?;
    let mut out = Vec::with_capacity(16 + ct.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// Open a sealed blob; refuses a wrong key, a tampered file or one renamed from another.
pub fn open(key: &[u8; 32], name: &str, blob: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    if blob.len() < 16 + 16 || &blob[..4] != MAGIC {
        return Err("not a vault file".into());
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    cipher
        .decrypt(Nonce::from_slice(&blob[4..16]), Payload { msg: &blob[16..], aad: name.as_bytes() })
        .map(Zeroizing::new)
        .map_err(|_| "the vault file doesn't open (wrong key, or it was changed)".into())
}

fn random_key() -> Key {
    let mut k = Zeroizing::new([0u8; 32]);
    OsRng.fill_bytes(k.as_mut());
    k
}

fn random_name() -> String {
    let mut b = [0u8; 16];
    OsRng.fill_bytes(&mut b);
    format!("{}.gbv", b.iter().map(|x| format!("{x:02x}")).collect::<String>())
}

// ── Recovery code (D3) ──────────────────────────────────────────────────────────

const B32: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// A fresh recovery code: 32 random characters (160 bits) in 8 groups of 4, no look-alikes.
pub fn new_recovery_code() -> Zeroizing<String> {
    let mut b = [0u8; 32];
    OsRng.fill_bytes(&mut b);
    let chars: String = b.iter().map(|x| B32[(*x % 32) as usize] as char).collect();
    Zeroizing::new(chars.as_bytes().chunks(4).map(|c| std::str::from_utf8(c).unwrap_or("")).collect::<Vec<_>>().join("-"))
}

/// "abcd efgh-..." → "ABCDEFGH..." (pure).
pub fn norm_code(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_uppercase()).collect()
}

fn code_key(code: &str, salt: &[u8]) -> Result<Key, String> {
    use argon2::{Algorithm, Argon2, Params, Version};
    #[cfg(not(test))]
    let p = Params::new(64 * 1024, 3, 1, Some(32)).map_err(|e| e.to_string())?;
    #[cfg(test)]
    let p = Params::new(1024, 1, 1, Some(32)).map_err(|e| e.to_string())?;
    let mut k = Zeroizing::new([0u8; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, p).hash_password_into(norm_code(code).as_bytes(), salt, k.as_mut()).map_err(|e| e.to_string())?;
    Ok(k)
}

/// The DK sealed under the recovery code: `salt(16) | seal(...)`.
pub fn wrap_for_recovery(dk: &[u8; 32], code: &str) -> Result<Vec<u8>, String> {
    let mut salt = [0u8; 16];
    OsRng.fill_bytes(&mut salt);
    let k = code_key(code, &salt)?;
    let mut out = salt.to_vec();
    out.extend(seal(&k, RECOVERY_FILE, dk)?);
    Ok(out)
}

pub fn unwrap_recovery(blob: &[u8], code: &str) -> Result<Key, String> {
    if blob.len() < 16 {
        return Err("no recovery copy".into());
    }
    let k = code_key(code, &blob[..16])?;
    let raw = open(&k, RECOVERY_FILE, &blob[16..]).map_err(|_| "that recovery code doesn't match".to_string())?;
    let mut dk = Zeroizing::new([0u8; 32]);
    if raw.len() != 32 {
        return Err("bad recovery copy".into());
    }
    dk.copy_from_slice(&raw);
    Ok(dk)
}

// ── The index ───────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Side {
    /// "front", "back", or "image" (a signature).
    pub side: String,
    pub file: String,
    pub mime: String,
    pub bytes: usize,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    /// "id" or "signature".
    pub kind: String,
    /// "Passport", "Driver's licence", "HST number"... (custom allowed).
    pub category: String,
    /// Nic's own label ("Passport (renewed 2024)"). Never leaves the vault.
    #[serde(default)]
    pub label: String,
    /// `YYYY-MM-DD`.
    #[serde(default)]
    pub expiry: Option<String>,
    #[serde(default = "default_remind")]
    pub remind_days: u32,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub sides: Vec<Side>,
    pub updated: f64,
}

fn default_remind() -> u32 {
    60
}

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
pub struct Index {
    pub entries: Vec<Entry>,
}

/// What agents and reminders may know: category + expiry, nothing else (pure).
pub fn expiries_of(idx: &Index) -> Vec<Value> {
    let mut v: Vec<Value> = idx
        .entries
        .iter()
        .filter(|e| e.kind == "id")
        .map(|e| json!({ "category": e.category, "expiry": e.expiry, "remindDays": e.remind_days }))
        .collect();
    v.sort_by(|a, b| a["expiry"].as_str().unwrap_or("9999").cmp(b["expiry"].as_str().unwrap_or("9999")));
    v
}

fn valid_date(s: &str) -> bool {
    s.len() == 10 && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-' && s.chars().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

fn clean(s: &str, max: usize) -> String {
    s.chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect::<String>().trim().to_string()
}

// ── The vault on disk (pure apart from the files in `dir`) ─────────────────────────

pub struct Store {
    pub dir: PathBuf,
}

impl Store {
    pub fn is_set_up(&self) -> bool {
        self.dir.join(INDEX_FILE).exists()
    }

    fn write(&self, name: &str, data: &[u8]) -> Result<(), String> {
        std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let tmp = self.dir.join(format!("{name}.tmp"));
        std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, self.dir.join(name)).map_err(|e| e.to_string())
    }

    /// First run: a new DK, an empty index, the recovery copy. Returns the DK (the caller keeps it
    /// in the keychain) and the code to print.
    pub fn create(&self) -> Result<(Key, Zeroizing<String>), String> {
        if self.is_set_up() {
            return Err("the ID vault is already set up".into());
        }
        let dk = random_key();
        let code = new_recovery_code();
        self.write(RECOVERY_FILE, &wrap_for_recovery(&dk, &code)?)?;
        self.save_index(&dk, &Index::default())?;
        Ok((dk, code))
    }

    pub fn load_index(&self, dk: &[u8; 32]) -> Result<Index, String> {
        let blob = std::fs::read(self.dir.join(INDEX_FILE)).map_err(|e| e.to_string())?;
        let raw = open(dk, INDEX_FILE, &blob)?;
        serde_json::from_slice(&raw).map_err(|e| e.to_string())
    }

    pub fn save_index(&self, dk: &[u8; 32], idx: &Index) -> Result<(), String> {
        let raw = Zeroizing::new(serde_json::to_vec(idx).map_err(|e| e.to_string())?);
        self.write(INDEX_FILE, &seal(dk, INDEX_FILE, &raw)?)?;
        let exp = serde_json::to_vec_pretty(&json!({ "note": "Category and expiry only: what agents and reminders may know.", "items": expiries_of(idx) })).map_err(|e| e.to_string())?;
        self.write(EXPIRIES_FILE, &exp)
    }

    pub fn put_image(&self, dk: &[u8; 32], data: &[u8]) -> Result<String, String> {
        if data.is_empty() || data.len() > IMAGE_MAX {
            return Err(format!("an image must be 1 byte to {} MB", IMAGE_MAX / 1024 / 1024));
        }
        let name = random_name();
        self.write(&name, &seal(dk, &name, data)?)?;
        Ok(name)
    }

    pub fn read_image(&self, dk: &[u8; 32], file: &str) -> Result<Zeroizing<Vec<u8>>, String> {
        if !file.ends_with(".gbv") || file.contains(['/', '\\']) || file == INDEX_FILE || file == RECOVERY_FILE {
            return Err("not an image file".into());
        }
        let blob = std::fs::read(self.dir.join(file)).map_err(|e| e.to_string())?;
        open(dk, file, &blob)
    }

    pub fn remove_file(&self, file: &str) {
        if file.ends_with(".gbv") && !file.contains(['/', '\\']) && file != INDEX_FILE && file != RECOVERY_FILE {
            let _ = std::fs::remove_file(self.dir.join(file));
        }
    }

    pub fn expiries(&self) -> Value {
        std::fs::read(self.dir.join(EXPIRIES_FILE)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).and_then(|v| v.get("items").cloned()).unwrap_or(json!([]))
    }

    /// The DK from the printed recovery code (restoring a backup on a new PC).
    pub fn recover(&self, code: &str) -> Result<Key, String> {
        let blob = std::fs::read(self.dir.join(RECOVERY_FILE)).map_err(|_| "this vault has no recovery copy".to_string())?;
        let dk = unwrap_recovery(&blob, code)?;
        self.load_index(&dk)?;
        Ok(dk)
    }
}

// ── Saving an entry (pure on the index) ────────────────────────────────────────────

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EntryInput {
    #[serde(default)]
    pub id: Option<String>,
    pub kind: String,
    pub category: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub expiry: Option<String>,
    #[serde(default)]
    pub remind_days: Option<u32>,
    #[serde(default)]
    pub notes: String,
    /// New images (base64), by side; a side left out keeps its current image.
    #[serde(default)]
    pub images: Vec<ImageInput>,
    /// Sides to remove.
    #[serde(default)]
    pub drop_sides: Vec<String>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct ImageInput {
    pub side: String,
    pub mime: String,
    pub data: String,
}

pub fn validate_input(i: &EntryInput) -> Result<(), String> {
    if i.kind != "id" && i.kind != "signature" {
        return Err("kind must be id or signature".into());
    }
    if clean(&i.category, 60).is_empty() {
        return Err("pick a category".into());
    }
    if let Some(e) = i.expiry.as_deref().filter(|e| !e.is_empty()) {
        if !valid_date(e) {
            return Err("expiry must be YYYY-MM-DD".into());
        }
    }
    for im in &i.images {
        if !SIDES.contains(&im.side.as_str()) {
            return Err(format!("unknown side {}", im.side));
        }
        if !matches!(im.mime.as_str(), "image/png" | "image/jpeg" | "image/webp" | "application/pdf" | "image/svg+xml") {
            return Err(format!("{} isn't a supported type (PNG, JPEG, WebP, PDF, SVG)", im.mime));
        }
    }
    Ok(())
}

/// Apply `input` to `idx` (new images already sealed as `sealed`: side → (file, mime, bytes)).
/// Returns the entry and the files it no longer uses (to delete). Pure.
pub fn apply_input(idx: &mut Index, input: &EntryInput, sealed: Vec<(String, String, String, usize)>, now: f64, new_id: String) -> (Entry, Vec<String>) {
    let pos = input.id.as_ref().and_then(|id| idx.entries.iter().position(|e| &e.id == id));
    let mut e = pos.map(|p| idx.entries[p].clone()).unwrap_or(Entry {
        id: new_id,
        kind: input.kind.clone(),
        category: String::new(),
        label: String::new(),
        expiry: None,
        remind_days: default_remind(),
        notes: String::new(),
        sides: vec![],
        updated: now,
    });
    e.kind = input.kind.clone();
    e.category = clean(&input.category, 60);
    e.label = clean(&input.label, 120);
    e.expiry = input.expiry.clone().filter(|x| !x.is_empty());
    e.remind_days = input.remind_days.unwrap_or(e.remind_days).min(365);
    e.notes = clean(&input.notes, 2000);
    e.updated = now;
    let mut stale = vec![];
    for d in &input.drop_sides {
        if let Some(i) = e.sides.iter().position(|s| &s.side == d) {
            stale.push(e.sides.remove(i).file);
        }
    }
    for (side, file, mime, bytes) in sealed {
        if let Some(i) = e.sides.iter().position(|s| s.side == side) {
            stale.push(std::mem::replace(&mut e.sides[i], Side { side, file, mime, bytes }).file);
        } else {
            e.sides.push(Side { side, file, mime, bytes });
        }
    }
    match pos {
        Some(p) => idx.entries[p] = e.clone(),
        None => idx.entries.push(e.clone()),
    }
    (e, stale)
}

// ── Open state (Tauri side) ─────────────────────────────────────────────────────

struct Open {
    dk: Key,
    index: Index,
    used: Instant,
}

static STATE: OnceLock<Mutex<Option<Open>>> = OnceLock::new();
static DIR: OnceLock<PathBuf> = OnceLock::new();

fn state() -> &'static Mutex<Option<Open>> {
    STATE.get_or_init(|| Mutex::new(None))
}

pub fn init(config_dir: &Path) {
    let _ = DIR.set(config_dir.join("vault").join("ids"));
}

/// Inside the ID vault's folder (never uploaded anywhere; Google Drive pushes refuse it).
pub fn is_vault_path(p: &Path) -> bool {
    let Some(dir) = DIR.get() else { return false };
    let canon = |x: &Path| x.canonicalize().unwrap_or_else(|_| x.to_path_buf());
    canon(p).starts_with(canon(dir))
}

pub(crate) fn dir() -> Option<PathBuf> {
    DIR.get().cloned()
}

pub(crate) fn store() -> Result<Store, String> {
    Ok(Store { dir: DIR.get().cloned().ok_or("the ID vault isn't ready")? })
}

fn keychain() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEY_SERVICE, KEY_ACCOUNT).map_err(|e| e.to_string())
}

pub(crate) fn keychain_dk() -> Result<Key, String> {
    let b64 = Zeroizing::new(keychain()?.get_password().map_err(|_| "this PC has no key for the ID vault (restore it with the recovery code)".to_string())?);
    let raw = Zeroizing::new(base64::engine::general_purpose::STANDARD.decode(b64.as_bytes()).map_err(|e| e.to_string())?);
    if raw.len() != 32 {
        return Err("bad vault key in the keychain".into());
    }
    let mut dk = Zeroizing::new([0u8; 32]);
    dk.copy_from_slice(&raw);
    Ok(dk)
}

fn keep_in_keychain(dk: &[u8; 32]) -> Result<(), String> {
    let b64 = Zeroizing::new(base64::engine::general_purpose::STANDARD.encode(dk));
    keychain()?.set_password(&b64).map_err(|e| e.to_string())
}

fn audit(event: &str, outcome: crate::security::audit::Outcome, detail: Value) {
    use crate::security::audit::Severity;
    let sev = if matches!(outcome, crate::security::audit::Outcome::Failure) { Severity::Warn } else { Severity::Info };
    crate::security::audit::log(event, sev, outcome, Some("vault"), "desktop-ui", detail);
}

/// For the phone module (source "phone").
pub(crate) fn audit_pub(event: &str, detail: Value) {
    use crate::security::audit::{Outcome, Severity};
    crate::security::audit::log(event, Severity::Info, Outcome::Success, Some("vault"), "phone", detail);
}

pub(crate) fn audit_fail(event: &str, detail: Value) {
    use crate::security::audit::{Outcome, Severity};
    crate::security::audit::log(event, Severity::Warn, Outcome::Failure, Some("vault"), "phone", detail);
}

/// The vault is open right now (PIN / Hello used within the idle window).
pub(crate) fn require_open() -> Result<(), String> {
    with_open(|_, _| Ok(()))
}

/// Lock: drop the key and the decrypted index (zeroized on drop).
pub fn lock() -> bool {
    let was = state().lock().unwrap_or_else(|p| p.into_inner()).take().is_some();
    if was {
        audit("vault_lock", crate::security::audit::Outcome::Info, json!({}));
    }
    was
}

/// Use the open vault (refreshes its idle timer); locks it first when it sat unused too long.
fn with_open<T>(f: impl FnOnce(&mut Open, &Store) -> Result<T, String>) -> Result<T, String> {
    let st = store()?;
    let mut g = state().lock().unwrap_or_else(|p| p.into_inner());
    if g.as_ref().is_some_and(|o| o.used.elapsed() > Duration::from_secs(IDLE_SECS)) {
        *g = None;
        drop(g);
        audit("vault_lock", crate::security::audit::Outcome::Info, json!({ "reason": "idle" }));
        return Err("VAULT_LOCKED: the ID vault locked itself (idle)".into());
    }
    let o = g.as_mut().ok_or("VAULT_LOCKED: open the ID vault first")?;
    o.used = Instant::now();
    f(o, &st)
}

fn spawn_relock() {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(10));
        let mut g = state().lock().unwrap_or_else(|p| p.into_inner());
        match g.as_ref() {
            None => return,
            Some(o) if o.used.elapsed() > Duration::from_secs(IDLE_SECS) => {
                *g = None;
                drop(g);
                audit("vault_lock", crate::security::audit::Outcome::Info, json!({ "reason": "idle" }));
                return;
            }
            _ => {}
        }
    });
}

fn open_with(dk: Key, st: &Store) -> Result<usize, String> {
    let index = st.load_index(&dk)?;
    let n = index.entries.len();
    *state().lock().unwrap_or_else(|p| p.into_inner()) = Some(Open { dk, index, used: Instant::now() });
    spawn_relock();
    Ok(n)
}

fn now_s() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

// ── Commands ────────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn vault_ids_status() -> Value {
    let st = store();
    let set_up = st.as_ref().map(|s| s.is_set_up()).unwrap_or(false);
    let open = state().lock().unwrap_or_else(|p| p.into_inner()).as_ref().map(|o| o.used.elapsed() <= Duration::from_secs(IDLE_SECS)).unwrap_or(false);
    let key_here = keychain().ok().map(|e| e.get_password().is_ok()).unwrap_or(false);
    json!({ "setUp": set_up, "open": open, "keyOnThisPc": key_here, "idleSecs": IDLE_SECS })
}

/// First run (step-up first): creates the vault and returns the recovery code to print, once.
#[tauri::command]
pub async fn vault_ids_setup(app: tauri::AppHandle, pin: Option<String>) -> Result<Value, String> {
    crate::security::commands::vault_factor(&app, pin, "vault_setup").await?;
    let st = store()?;
    let (dk, code) = st.create()?;
    keep_in_keychain(&dk)?;
    open_with(dk, &st)?;
    audit("vault_setup", crate::security::audit::Outcome::Success, json!({}));
    Ok(json!({ "recoveryCode": code.as_str() }))
}

/// Open it: the keypad PIN, or Windows Hello when no PIN is given.
#[tauri::command]
pub async fn vault_ids_unlock(app: tauri::AppHandle, pin: Option<String>) -> Result<Value, String> {
    let factor = match crate::security::commands::vault_factor(&app, pin, "vault_open").await {
        Ok(f) => f,
        Err(e) => {
            audit("vault_open_failure", crate::security::audit::Outcome::Failure, json!({ "error": e.split(':').next().unwrap_or("") }));
            return Err(e);
        }
    };
    let st = store()?;
    let n = open_with(keychain_dk()?, &st)?;
    audit("vault_open", crate::security::audit::Outcome::Success, json!({ "factor": factor, "entries": n }));
    Ok(json!({ "open": true, "entries": n }))
}

/// Restore on a new PC: the printed recovery code (after the step-up) puts the key back in this
/// PC's keychain.
#[tauri::command]
pub async fn vault_ids_recover(app: tauri::AppHandle, pin: Option<String>, code: String) -> Result<Value, String> {
    crate::security::commands::vault_factor(&app, pin, "vault_recover").await?;
    let st = store()?;
    let dk = match st.recover(&code) {
        Ok(k) => k,
        Err(e) => {
            audit("vault_recover_failure", crate::security::audit::Outcome::Failure, json!({}));
            return Err(e);
        }
    };
    keep_in_keychain(&dk)?;
    let n = open_with(dk, &st)?;
    audit("vault_recover", crate::security::audit::Outcome::Success, json!({ "entries": n }));
    Ok(json!({ "open": true, "entries": n }))
}

#[tauri::command]
pub fn vault_ids_lock() -> Value {
    json!({ "locked": lock() })
}

/// The entries (labels, categories, expiries, sides), open only.
#[tauri::command]
pub fn vault_ids_list() -> Result<Vec<Entry>, String> {
    with_open(|o, _| Ok(o.index.entries.clone()))
}

/// One image side, decrypted in memory, for the screen to show (never written anywhere).
#[tauri::command]
pub fn vault_ids_image(id: String, side: String) -> Result<tauri::ipc::Response, String> {
    let (bytes, category) = with_open(|o, st| {
        let e = o.index.entries.iter().find(|e| e.id == id).ok_or("no such entry")?;
        let s = e.sides.iter().find(|s| s.side == side).ok_or("no such side")?;
        Ok((st.read_image(&o.dk, &s.file)?, e.category.clone()))
    })?;
    audit("vault_view", crate::security::audit::Outcome::Info, json!({ "category": category, "side": side }));
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

/// Add or change an entry (new images arrive as base64 and are sealed straight away).
#[tauri::command]
pub fn vault_ids_save(input: EntryInput) -> Result<Entry, String> {
    validate_input(&input)?;
    let entry = with_open(|o, st| {
        let mut sealed = vec![];
        for im in &input.images {
            let raw = Zeroizing::new(base64::engine::general_purpose::STANDARD.decode(im.data.as_bytes()).map_err(|_| "bad image data".to_string())?);
            let file = st.put_image(&o.dk, &raw)?;
            sealed.push((im.side.clone(), file, im.mime.clone(), raw.len()));
        }
        let mut idx = o.index.clone();
        let (e, stale) = apply_input(&mut idx, &input, sealed, now_s(), random_name().trim_end_matches(".gbv")[..12].to_string());
        st.save_index(&o.dk, &idx)?;
        o.index = idx;
        for f in stale {
            st.remove_file(&f);
        }
        Ok(e)
    })?;
    audit("vault_save", crate::security::audit::Outcome::Success, json!({ "kind": entry.kind, "category": entry.category, "sides": entry.sides.len() }));
    Ok(entry)
}

#[tauri::command]
pub fn vault_ids_delete(id: String) -> Result<Value, String> {
    let category = with_open(|o, st| {
        let mut idx = o.index.clone();
        let pos = idx.entries.iter().position(|e| e.id == id).ok_or("no such entry")?;
        let e = idx.entries.remove(pos);
        st.save_index(&o.dk, &idx)?;
        o.index = idx;
        for s in &e.sides {
            st.remove_file(&s.file);
        }
        Ok(e.category)
    })?;
    audit("vault_delete", crate::security::audit::Outcome::Success, json!({ "category": category }));
    Ok(json!({ "deleted": true }))
}

/// Today, local time, `YYYY-MM-DD`.
pub fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

/// Days from `today` to `date` (both `YYYY-MM-DD`; pure).
fn days_between(today: &str, date: &str) -> Option<i64> {
    let a = chrono::NaiveDate::parse_from_str(today, "%Y-%m-%d").ok()?;
    let b = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?;
    Some((b - a).num_days())
}

/// Tony's `vault.ids` answer from the category + expiry list (pure).
pub fn format_expiries(items: &Value, today: &str) -> String {
    let rows: Vec<String> = items
        .as_array()
        .map(|a| {
            a.iter()
                .map(|i| {
                    let cat = i["category"].as_str().unwrap_or("Document");
                    match i["expiry"].as_str() {
                        Some(e) => match days_between(today, e) {
                            Some(d) if d < 0 => format!("- {cat}: EXPIRED on {e}"),
                            Some(d) if d <= i["remindDays"].as_i64().unwrap_or(60) => format!("- {cat}: expires {e} (in {d} days, renew soon)"),
                            _ => format!("- {cat}: expires {e}"),
                        },
                        None => format!("- {cat}: no expiry date"),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    if rows.is_empty() {
        return "Nic's ID vault has nothing in it yet (or isn't set up).".into();
    }
    format!("In Nic's ID vault (category and expiry only; the documents themselves never leave it):\n{}", rows.join("\n"))
}

pub fn expiries_text(today: String) -> String {
    format_expiries(&store().map(|s| s.expiries()).unwrap_or(json!([])), &today)
}

/// A safe file name for an export (pure): letters, digits, space, dash, underscore, dot.
pub fn export_name(raw: &str, ext: &str) -> String {
    let base: String = raw.chars().map(|c| if c.is_ascii_alphanumeric() || " -_".contains(c) { c } else { '_' }).collect::<String>().trim().chars().take(60).collect();
    format!("{} {}.{ext}", if base.is_empty() { "Document" } else { &base }, today())
}

/// Save a watermarked copy (made on screen from the open vault) to Downloads, after the
/// confirmation card. Only while the vault is open; logged with its purpose.
#[tauri::command]
pub fn vault_ids_export_save(app: tauri::AppHandle, id: String, purpose: String, format: String, data: String) -> Result<String, String> {
    use tauri::Manager;
    let ext = match format.as_str() {
        "pdf" => "pdf",
        "png" => "png",
        _ => return Err("export as PDF or PNG".into()),
    };
    let purpose = clean(&purpose, 80);
    if purpose.is_empty() {
        return Err("say what the copy is for (it goes in the watermark)".into());
    }
    let category = with_open(|o, _| Ok(o.index.entries.iter().find(|e| e.id == id).map(|e| e.category.clone()).ok_or("no such entry")?))?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(|_| "bad export data".to_string())?;
    if bytes.is_empty() || bytes.len() > 3 * IMAGE_MAX {
        return Err("the export is empty or too big".into());
    }
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    let path = dir.join(export_name(&format!("{category} for {purpose}"), ext));
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    audit("vault_export", crate::security::audit::Outcome::Success, json!({ "category": category, "purpose": purpose, "format": ext, "path": path.display().to_string() }));
    Ok(path.display().to_string())
}

/// D5: while an ID is on screen, keep the window out of screenshots, screen recordings and screen
/// sharing (Windows `WDA_EXCLUDEFROMCAPTURE`; the phone uses FLAG_SECURE). Best effort elsewhere.
#[tauri::command]
pub fn vault_ids_screen_guard(app: tauri::AppHandle, on: bool) -> bool {
    #[cfg(windows)]
    {
        use tauri::Manager;
        use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE};
        let Some(hwnd) = app.get_webview_window("main").and_then(|w| w.hwnd().ok()) else { return false };
        // SAFETY: a valid top-level window handle owned by this process.
        unsafe { SetWindowDisplayAffinity(hwnd.0 as _, if on { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE }) != 0 }
    }
    #[cfg(not(windows))]
    {
        let _ = (app, on);
        false
    }
}

/// Category + expiry only: what Tony, the agents and the reminders may know. No unlock needed.
#[tauri::command]
pub fn vault_ids_expiries() -> Value {
    store().map(|s| s.expiries()).unwrap_or(json!([]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("idvault-{tag}-{}-{}", std::process::id(), random_name()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    const SAMPLE_PNG: &[u8] = b"\x89PNG\r\n\x1a\nSAMPLE-ID-FRONT-NOT-REAL-JANE-DOE-0000";

    #[test]
    fn sealed_files_hold_no_plaintext_and_refuse_a_wrong_key_or_name() {
        let k = random_key();
        let blob = seal(&k, "a.gbv", SAMPLE_PNG).unwrap();
        assert!(!blob.windows(6).any(|w| w == b"SAMPLE"), "ciphertext only");
        assert_eq!(&open(&k, "a.gbv", &blob).unwrap()[..], SAMPLE_PNG);
        assert!(open(&random_key(), "a.gbv", &blob).is_err(), "wrong key");
        assert!(open(&k, "b.gbv", &blob).is_err(), "a file renamed from another doesn't open");
        let mut bad = blob.clone();
        let n = bad.len() - 1;
        bad[n] ^= 1;
        assert!(open(&k, "a.gbv", &bad).is_err(), "tampered");
        assert_ne!(seal(&k, "a.gbv", SAMPLE_PNG).unwrap(), blob, "fresh nonce every time");
    }

    #[test]
    fn create_save_read_delete_with_sample_ids() {
        let st = Store { dir: tmp("crud") };
        let (dk, code) = st.create().unwrap();
        assert!(st.is_set_up());
        assert_eq!(code.len(), 39, "8 groups of 4 with dashes");
        assert!(st.create().is_err(), "only once");
        let front = st.put_image(&dk, SAMPLE_PNG).unwrap();
        let mut idx = st.load_index(&dk).unwrap();
        let input = EntryInput {
            id: None,
            kind: "id".into(),
            category: "Passport".into(),
            label: "SAMPLE passport (Jane Doe)".into(),
            expiry: Some("2029-03-14".into()),
            remind_days: Some(90),
            notes: "fake test data".into(),
            images: vec![],
            drop_sides: vec![],
        };
        validate_input(&input).unwrap();
        let (e, stale) = apply_input(&mut idx, &input, vec![("front".into(), front.clone(), "image/png".into(), SAMPLE_PNG.len())], 1.0, "e1".into());
        assert!(stale.is_empty());
        st.save_index(&dk, &idx).unwrap();
        // On disk: no label, no notes, no image bytes in the clear anywhere.
        for f in std::fs::read_dir(&st.dir).unwrap() {
            let b = std::fs::read(f.unwrap().path()).unwrap();
            for needle in [&b"Jane Doe"[..], b"SAMPLE-ID", b"fake test data"] {
                assert!(!b.windows(needle.len()).any(|w| w == needle));
            }
        }
        // Agents' list: category + expiry only.
        assert_eq!(st.expiries(), json!([{ "category": "Passport", "expiry": "2029-03-14", "remindDays": 90 }]));
        let again = st.load_index(&dk).unwrap();
        assert_eq!(again.entries, vec![e.clone()]);
        assert_eq!(&st.read_image(&dk, &front).unwrap()[..], SAMPLE_PNG);
        assert!(st.read_image(&dk, INDEX_FILE).is_err() && st.read_image(&dk, "..\\x.gbv").is_err());
        // Replacing the front makes the old file stale.
        let front2 = st.put_image(&dk, b"\x89PNG second").unwrap();
        let input2 = EntryInput { id: Some(e.id.clone()), ..input };
        let (_, stale) = apply_input(&mut idx, &input2, vec![("front".into(), front2, "image/png".into(), 11)], 2.0, "unused".into());
        assert_eq!(stale, vec![front]);
        let _ = std::fs::remove_dir_all(&st.dir);
    }

    #[test]
    fn the_recovery_code_restores_the_key_and_only_that_code() {
        let st = Store { dir: tmp("rec") };
        let (dk, code) = st.create().unwrap();
        let typed = code.to_lowercase().replace('-', " ");
        assert_eq!(&*st.recover(&typed).unwrap(), &*dk);
        assert!(st.recover("AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA").is_err());
        let _ = std::fs::remove_dir_all(&st.dir);
    }

    #[test]
    fn input_is_checked() {
        let base = EntryInput { id: None, kind: "id".into(), category: "Passport".into(), label: String::new(), expiry: None, remind_days: None, notes: String::new(), images: vec![], drop_sides: vec![] };
        assert!(validate_input(&base).is_ok());
        assert!(validate_input(&EntryInput { kind: "photo".into(), ..base.clone() }).is_err());
        assert!(validate_input(&EntryInput { category: " ".into(), ..base.clone() }).is_err());
        assert!(validate_input(&EntryInput { expiry: Some("14/03/2029".into()), ..base.clone() }).is_err());
        assert!(validate_input(&EntryInput { images: vec![ImageInput { side: "front".into(), mime: "text/html".into(), data: String::new() }], ..base.clone() }).is_err());
        assert!(validate_input(&EntryInput { images: vec![ImageInput { side: "inside".into(), mime: "image/png".into(), data: String::new() }], ..base }).is_err());
    }

    #[test]
    fn tony_gets_category_and_expiry_only() {
        let items = json!([
            { "category": "Passport", "expiry": "2026-12-01", "remindDays": 60 },
            { "category": "OHIP", "expiry": "2026-10-01", "remindDays": 60 },
            { "category": "Driver's licence", "expiry": "2029-05-01", "remindDays": 60 },
            { "category": "HST number", "expiry": null, "remindDays": 60 },
        ]);
        let t = format_expiries(&items, "2026-11-28");
        assert!(t.contains("Passport: expires 2026-12-01 (in 3 days, renew soon)"), "{t}");
        assert!(t.contains("OHIP: EXPIRED on 2026-10-01"));
        assert!(t.contains("Driver's licence: expires 2029-05-01\n") || t.ends_with("Driver's licence: expires 2029-05-01") || t.contains("Driver's licence: expires 2029-05-01"));
        assert!(t.contains("HST number: no expiry date"));
        assert!(format_expiries(&json!([]), "2026-11-28").contains("nothing in it yet"));
        assert!(export_name("Passport for Bank: account / opening", "pdf").starts_with("Passport for Bank_ account _ opening "));
    }

    #[test]
    fn locking_drops_the_key() {
        let st = Store { dir: tmp("lock") };
        let (dk, _) = st.create().unwrap();
        let _ = DIR.set(st.dir.clone());
        if DIR.get() == Some(&st.dir) {
            open_with(dk, &st).unwrap();
            assert!(vault_ids_list().is_ok());
            assert!(lock());
            assert!(vault_ids_list().unwrap_err().starts_with("VAULT_LOCKED"));
        }
        let _ = std::fs::remove_dir_all(&st.dir);
    }
}
