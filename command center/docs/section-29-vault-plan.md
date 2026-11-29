# Section 29: Signatures and ID vault, the encryption and PIN plan

**Status: proposal, nothing built.** Waiting for Nic's OK on the decisions at the end. Until then no real
document is stored anywhere; every test uses generated fake IDs marked SAMPLE.

It follows the pattern the Finance vault already uses (`finance_vault.rs`: AES-256-GCM, a random key in the
Windows keychain under its own service, locked by default, re-seals when idle, kept apart from the agents),
and Section 25's PIN / Windows Hello.

## 1. What goes in

- **Signatures:** full signature and initials, drawn, typed or uploaded; several versions.
- **IDs:** driver's licence, passport, SIN / work permit, ACTRA card, OHIP card, insurance cards (car, health,
  liability), business registration, and custom categories (for example the HST number). Each entry has a front
  and back image, a label, an expiry date and a reminder (for example 60 days before).

## 2. Encryption at rest

- **One data key (DK):** a random 256-bit key. Every vault file is sealed with **AES-256-GCM** (the `aes-gcm`
  crate the app already uses), with a fresh random nonce per file and the file's id as associated data, so files
  can't be swapped around.
- **One file per image side** plus an encrypted index (labels, categories, notes), in
  `<data>\vault\ids\` with random file names. The folder holds ciphertext only.
- **The DK is never stored in the clear.** It's kept wrapped twice:
  1. **On this PC:** wrapped by a device key in the Windows keychain (Credential Manager, DPAPI-backed, tied to
     your Windows login), under its own service `agentic-os-id-vault`, not the shared secrets one.
  2. **For recovery:** wrapped by a **recovery key** you print once (24 short words). It's needed only to restore
     a backup on a new PC. It's never stored digitally.
- **Expiry reminders while it's locked:** a small separate file holds only category + expiry date
  ("Passport · 2029-03-14"), no numbers, names or images. That's also the only thing Tony and the agents can
  ever see (section 6).

## 3. Opening it: PIN and step-up

- The vault is a protected module like Trading and Finance. Opening it needs a **step-up**: the keypad PIN
  (Argon2id, checked in Rust, Section 25's lockout and growing pause apply) **or** Windows Hello. Only after that
  does Rust unwrap the DK.
- The PIN is the gate, **not** the encryption key: a 6-digit PIN is too small to be a key by itself. The
  strength at rest comes from the 256-bit DK and the keychain (see decision D1 for an optional extra
  passphrase).
- **Locks again** after a short idle timeout (default 2 minutes, adjustable 1 to 10), when the app locks, or
  when you press Lock. Locking drops the key and every decrypted byte.
- **Access log:** every unlock, failed unlock, view (which entry and side), copy and export is written to the
  security audit trail (the hash-chained `security_audit.jsonl` the app already keeps).

## 4. Load on demand, then clear

- Rust decrypts one image only when you open it, and hands it to the vault screen **in memory** (a blob held by
  the page). Nothing is written to temp folders, caches or thumbnails; previews are drawn from the same memory.
- Closing the view or locking the vault revokes those blobs and wipes the Rust buffers (`zeroize`).
- While an ID is on screen, the window is excluded from screenshots and screen sharing (Windows
  `WDA_EXCLUDEFROMCAPTURE`; Android `FLAG_SECURE`). See decision D5.

## 5. Signatures in documents

Inserting a signature into a PDF, contract, invoice or email signature needs the vault unlocked. The inserted
copy becomes part of that document (that's the point), and each insert is logged.

## 6. Never sent to models

- The vault lives in its own Rust module with no path to Tony, the other agents, cloud models, n8n, AnythingLLM,
  llama.cpp, the memory tiers, tasks.db or the gateway's stores. Only the vault screen can ask for content.
- Agents get **one read-only fact list**: which categories exist and when each expires ("you have a passport on
  file, it expires March 2029"). No numbers, no images.
- The isolation check the Finance vault already runs gets a vault line, so a misconfiguration shows up in
  Settings.

## 7. Sharing a copy

- **Export:** a watermarked copy ("For [purpose] only, [date]") rendered in Rust, as PDF or image.
- Nothing leaves without the **confirmation card**, which shows the purpose, the file and where it goes. The
  export is logged. Emailing it uses the normal send confirmation too.

## 8. Phone

- **Default: desktop only.** The phone shows nothing.
- **Online view-only** (if you turn it on): the phone asks; you confirm on the phone with your fingerprint (the
  paired phone's Keystore key, as phone approvals already work); the PC decrypts that one image and sends it
  **end-to-end encrypted** to the phone, with a key derived from the pairing key, so the gateway only ever
  carries ciphertext. The phone shows it in memory, with no offline cache and no screenshots (`FLAG_SECURE`). It
  needs the PC app running.
- **"Keep on this phone"** (your addition; **off by default**, opt-in per entry or for all):
  - The phone keeps an encrypted copy in the app's **private storage only**: never the gallery, Downloads or
    shared storage, and excluded from Android backup / device transfer.
  - The files are sealed with a phone key held in the **Android Keystore**, marked "user authentication
    required", so the key itself won't work until you unlock with your **fingerprint or the phone's PIN**. Even
    someone with the files can't open them.
  - **Remote wipe from the desktop:** a "Wipe the phone's copy" button sends a signed wipe order (signed with the
    pairing key) through the gateway mailbox. On its next contact the phone deletes the files **and the Keystore
    key** (so any leftover bytes are useless), then confirms; the desktop shows "wiped at …". Unpairing the phone
    wipes it too.
  - Optional safety net: the phone wipes its copy by itself if it hasn't reached the PC for 30 days (D6).

## 9. Backups

- Vault files go into the versioned backups **as they are** (already ciphertext), together with the DK wrapped by
  the recovery key, so a restore on a new PC needs the printed recovery key and never the old PC's keychain.
- The vault folder is excluded from any plain Google Drive copy; only the encrypted backup archive may go there.

## 10. Google Wallet

No reading cards from Google Wallet (there's no proper way for an app to do it). There's an **"Open Google
Wallet"** shortcut instead: the Wallet app on the phone, wallet.google.com on the PC.

## 11. Testing

Only generated sample IDs (fake names and numbers, a big SAMPLE watermark) in throwaway test folders. Tests check:
- ciphertext on disk only
- wrong or tampered files are refused
- locking clears memory and blobs
- every access is logged
- agents only ever see category + expiry
- the phone copy can't open without the Keystore key
- remote wipe deletes the files and the key

## Decisions for Nic

| | Question | Recommended |
|---|---|---|
| D1 | The vault key is protected by the Windows keychain + your PIN / Hello as the gate. Add an **extra vault passphrase** on top (stronger against someone signed into your Windows account; you'd type it at each unlock)? | No extra passphrase (PIN / Hello + keychain), plus the printed recovery key |
| D2 | Idle lock | 2 minutes |
| D3 | Print a recovery key once (needed to restore on a new PC) | Yes |
| D4 | Phone online view: your fingerprint on the phone is enough, the PC just needs to be running (it doesn't have to be unlocked) | Yes |
| D5 | Block screenshots and screen sharing while an ID is on screen | Yes, on both |
| D6 | "Keep on this phone": self-wipe after 30 days without reaching the PC | Yes, 30 days |
