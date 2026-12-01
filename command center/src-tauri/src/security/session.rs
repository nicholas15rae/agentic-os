//! The session lifecycle as a pure state machine (time is passed in, so every rule is testable).
//!
//! - Cold start (`Startup`) unlocks with the PIN, or biometrics alone, unless the config makes
//!   entry need a second factor too.
//! - A live session suspends after `idleLockMinutes` without input (`Idle`) or `reauthMinutes`
//!   after its last verification regardless of input (`Reauth`); a manual lock or an external
//!   epoch change does the same (`Manual`, `Revoked`). Resuming needs DOUBLE verification:
//!   biometric-or-companion (fresh within 2 min) AND the PIN, with a PIN-only fallback when no
//!   second factor is reachable (if the config allows it).
//! - The phone app's base session never locks on a timer and survives every restart (urgent fix
//!   pass: "pairing never expires"); only its step-ups and vaults ask for the fingerprint / PIN.
//! - Remote readiness (`staySignedInWhileAway`, on by default on the desktop): the base session
//!   ignores the idle and re-verify windows, so it stays signed in while Nic uses the phone away
//!   from the PC (Windows' own lock screen guards the desk). Manual lock, revocation, PIN lockout
//!   and the hard lock still end it; step-ups keep their own timers either way.
//! - Activity from a signed-in remote device (`touch_remote`) counts as input for the idle window,
//!   but never refreshes a step-up: those lapse unless used here, on this desktop.
//! - `HardLock` (remote failsafe) can't be lifted here at all.
//! - Step-up elevation per module: the PIN again; it reverts to Read-Only after `idleMinutes`
//!   unused or `maxMinutes` in any case, and every lock drops it.
//! - Wrong PINs (unlock or step-up) share one counter: `maxAttempts` in a row → lockout.

use serde::Serialize;
use std::collections::BTreeMap;

use super::config::SecurityConfig;

/// A satisfied second factor stays usable for this long.
pub const SECOND_FACTOR_TTL: f64 = 120.0;

/// Section 25: wrong PINs in a row before a short pause starts.
pub const THROTTLE_AFTER: u32 = 3;
/// Seconds of pause per wrong PIN past `THROTTLE_AFTER - 1` (3rd: 5 s, 4th: 10 s, ...).
pub const THROTTLE_STEP_S: f64 = 5.0;

/// The short pause after `failures` wrong PINs in a row (pure; the full lockout is separate).
pub fn throttle_delay(failures: u32) -> Option<f64> {
    (failures >= THROTTLE_AFTER).then(|| THROTTLE_STEP_S * f64::from(failures + 1 - THROTTLE_AFTER))
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum LockReason {
    Startup,
    Idle,
    Reauth,
    Manual,
    Revoked,
    HardLock,
}

impl LockReason {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Startup => "startup",
            Self::Idle => "idle",
            Self::Reauth => "reauth",
            Self::Manual => "manual",
            Self::Revoked => "revoked",
            Self::HardLock => "hard-lock",
        }
    }
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum Factor {
    Pin,
    Biometric,
    Companion,
}

#[derive(Clone, Debug)]
pub struct Policy {
    pub idle_s: f64,
    pub reauth_s: f64,
    pub elev_idle_s: f64,
    pub elev_max_s: f64,
    pub max_attempts: u32,
    pub lockout_s: f64,
    pub entry_second: bool,
    pub resume_double: bool,
    pub pin_fallback: bool,
    /// A verified phone approval unlocks on its own (`companion.unlocksAlone`).
    pub companion_alone: bool,
    /// The base session never idles out or needs re-verification (`staySignedInWhileAway`).
    pub stay_signed_in: bool,
    /// The phone app: a restart always brings the signed-in session back, however long ago the
    /// last activity was (no `AWAY_RESTORE_S` bound). Pairing never expires.
    pub restore_forever: bool,
}

impl Policy {
    pub fn from_config(c: &SecurityConfig) -> Self {
        Self {
            idle_s: c.session.idle_lock_minutes * 60.0,
            reauth_s: c.session.reauth_minutes * 60.0,
            elev_idle_s: c.elevation.idle_minutes * 60.0,
            elev_max_s: c.elevation.max_minutes * 60.0,
            max_attempts: c.pin.max_attempts,
            lockout_s: c.pin.lockout_seconds,
            entry_second: c.entry.require_second_factor,
            resume_double: c.resume.require_double_verification,
            pin_fallback: c.resume.pin_fallback_when_offline,
            companion_alone: c.companion.enabled && c.companion.unlocks_alone,
            stay_signed_in: c.stay_signed_in(),
            restore_forever: super::config::MOBILE,
        }
    }

    /// The (idle, re-verify) windows in force for the base session, in seconds; infinite while
    /// "stay signed in while away" is on.
    pub fn base_windows(&self) -> (f64, f64) {
        if self.stay_signed_in {
            (f64::INFINITY, f64::INFINITY)
        } else {
            (self.idle_s, self.reauth_s)
        }
    }

    /// The (idle, re-verify) windows a restart snapshot must still be inside to come back. The
    /// same as `base_windows`, except that "stay signed in while away" is bounded here: a session
    /// comes back after a crash or a watchdog / Windows restart only when it saw activity (desktop
    /// input or the phone through the gateway) within `AWAY_RESTORE_S`. Without this, a snapshot
    /// left behind by quitting the app would sign it back in days or months later.
    pub fn restore_windows(&self) -> (f64, f64) {
        if self.stay_signed_in && self.restore_forever {
            (f64::INFINITY, f64::INFINITY)
        } else if self.stay_signed_in {
            (AWAY_RESTORE_S, f64::INFINITY)
        } else {
            (self.idle_s, self.reauth_s)
        }
    }
}

/// Away mode: the longest gap since the last activity (desktop or phone) after which a restart
/// still comes back signed in.
pub const AWAY_RESTORE_S: f64 = 24.0 * 3600.0;

#[derive(Clone, Debug)]
struct Elev {
    granted: f64,
    used: f64,
}

#[derive(Clone, Debug)]
struct Live {
    id: String,
    verified: f64,
    activity: f64,
    elevations: BTreeMap<String, Elev>,
}

#[derive(Debug, PartialEq)]
pub enum Refusal {
    LockedOut { until: f64 },
    BadPin { remaining: u32 },
    SecondFactorRequired,
    HardLocked,
    NotLocked,
    NoSession,
}

impl Refusal {
    /// Stable error text for the webview (prefix = machine code).
    pub fn message(&self) -> String {
        match self {
            Self::LockedOut { until } => format!("LOCKED_OUT:{until:.0}: too many wrong PINs; try again later"),
            Self::BadPin { remaining } => format!("BAD_PIN:{remaining}: wrong PIN ({remaining} attempt(s) left before the lockout)"),
            Self::SecondFactorRequired => "SECOND_FACTOR_REQUIRED: confirm with biometrics or the companion phone first, then the PIN".into(),
            Self::HardLocked => "HARD_LOCKED: the remote failsafe locked this app; release it with `gabagool-cli clear-lock`".into(),
            Self::NotLocked => "NOT_LOCKED: the session is already unlocked".into(),
            Self::NoSession => "LOCKED: unlock the app first".into(),
        }
    }
}

#[derive(Debug, PartialEq)]
pub struct Unlocked {
    pub resumed: bool,
    pub fallback: bool,
    pub second: Option<Factor>,
}

#[derive(Debug, PartialEq)]
pub enum BioOutcome {
    Unlocked,
    SecondNoted,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ElevationView {
    pub module: String,
    pub expires_at: f64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub locked: bool,
    pub reason: Option<LockReason>,
    pub session_id: Option<String>,
    pub verified_at: Option<f64>,
    pub reauth_at: Option<f64>,
    pub idle_at: Option<f64>,
    pub needs_second_factor: bool,
    pub second_factor: Option<Factor>,
    pub failures: u32,
    pub lockout_until: Option<f64>,
    pub elevations: Vec<ElevationView>,
}

#[derive(Debug)]
pub struct Sessions {
    live: Option<Live>,
    reason: LockReason,
    resuming: Option<String>,
    second: Option<(Factor, f64)>,
    failures: u32,
    lockout_until: f64,
    /// Modules whose elevation lapsed in `tick` (for the audit), drained by `take_expired`.
    expired: Vec<String>,
}

impl Default for Sessions {
    fn default() -> Self {
        Self { live: None, reason: LockReason::Startup, resuming: None, second: None, failures: 0, lockout_until: 0.0, expired: vec![] }
    }
}

impl Sessions {
    pub fn is_live(&self) -> bool {
        self.live.is_some()
    }

    /// The live session's (id, verified, activity), for the restart snapshot (`persist`).
    pub fn snapshot(&self) -> Option<(String, f64, f64)> {
        self.live.as_ref().map(|l| (l.id.clone(), l.verified, l.activity))
    }

    /// Bring a verified snapshot back (app restart): live again with no elevations. Never over a
    /// hard lock or an already-live session.
    pub fn restore(&mut self, id: String, verified: f64, activity: f64) -> bool {
        if self.is_live() || self.is_hard_locked() {
            return false;
        }
        self.live = Some(Live { id, verified, activity, elevations: BTreeMap::new() });
        self.resuming = None;
        self.second = None;
        true
    }

    /// Why it's locked (None while live).
    pub fn reason(&self) -> Option<LockReason> {
        (!self.is_live()).then_some(self.reason)
    }

    pub fn session_id(&self) -> Option<&str> {
        self.live.as_ref().map(|l| l.id.as_str())
    }

    fn needs_second(&self, p: &Policy) -> bool {
        match self.reason {
            LockReason::Startup => p.entry_second,
            LockReason::HardLock => true,
            _ => p.resume_double,
        }
    }

    fn second_fresh(&self, now: f64) -> Option<Factor> {
        self.second.filter(|(_, at)| now - at <= SECOND_FACTOR_TTL).map(|(f, _)| f)
    }

    fn suspend(&mut self, r: LockReason) {
        if let Some(l) = self.live.take() {
            self.resuming = Some(l.id);
        }
        self.reason = r;
        self.second = None;
    }

    /// Expire elevations and auto-lock; returns the new lock reason when the session just locked.
    pub fn tick(&mut self, p: &Policy, now: f64) -> Option<LockReason> {
        let l = self.live.as_mut()?;
        let expired = &mut self.expired;
        l.elevations.retain(|m, e| {
            let keep = now - e.used < p.elev_idle_s && now - e.granted < p.elev_max_s;
            if !keep {
                expired.push(m.clone());
            }
            keep
        });
        let (idle_s, reauth_s) = p.base_windows();
        let r = if now - l.verified >= reauth_s {
            Some(LockReason::Reauth)
        } else if now - l.activity >= idle_s {
            Some(LockReason::Idle)
        } else {
            None
        };
        if let Some(r) = r {
            self.suspend(r);
        }
        r
    }

    /// User input (the caller ticks first, so an expired session stays locked). Section pass: it
    /// also keeps every live step-up elevation alive while Nic is active (its idle timer), still
    /// capped by the elevation's max lifetime; only an unused elevation lapses.
    pub fn touch(&mut self, now: f64) {
        if let Some(l) = self.live.as_mut() {
            l.activity = now;
            for e in l.elevations.values_mut() {
                e.used = now;
            }
        }
    }

    /// Activity from a signed-in remote device at `at` (the gateway's last-seen for the phone).
    /// Counts for the base session's idle window only: step-up elevations are NOT refreshed, so a
    /// phone in use never keeps a desktop step-up open. Never revives a locked session, ignores a
    /// timestamp from the future (clamped to `now`) or one older than what is already recorded,
    /// and ignores activity that came after the idle window had already run out (the session was
    /// due to lock before it). Returns true when it moved the activity time.
    pub fn touch_remote(&mut self, p: &Policy, at: f64, now: f64) -> bool {
        let Some(l) = self.live.as_mut() else { return false };
        let at = at.min(now);
        let (idle_s, _) = p.base_windows();
        if !at.is_finite() || at <= l.activity || at - l.activity >= idle_s {
            return false;
        }
        l.activity = at;
        true
    }

    /// Manual / revocation lock; true when a live session was locked. Never downgrades a hard lock.
    pub fn lock(&mut self, r: LockReason) -> bool {
        if self.reason == LockReason::HardLock && !self.is_live() {
            return false;
        }
        let was = self.is_live();
        self.suspend(r);
        was
    }

    pub fn hard_lock(&mut self) {
        self.live = None;
        self.resuming = None;
        self.second = None;
        self.reason = LockReason::HardLock;
    }

    /// The CLI released the hard lock: stay locked, now as `Revoked` (double verification).
    pub fn release_hard_lock(&mut self) {
        if self.reason == LockReason::HardLock {
            self.reason = LockReason::Revoked;
        }
    }

    pub fn is_hard_locked(&self) -> bool {
        self.reason == LockReason::HardLock && !self.is_live()
    }

    pub fn check_lockout(&self, now: f64) -> Result<(), Refusal> {
        if now < self.lockout_until {
            return Err(Refusal::LockedOut { until: self.lockout_until });
        }
        Ok(())
    }

    /// Count one PIN check (shared by unlock and step-up).
    fn pin_attempt(&mut self, ok: bool, p: &Policy, now: f64) -> Result<(), Refusal> {
        self.check_lockout(now)?;
        if ok {
            self.failures = 0;
            return Ok(());
        }
        self.failures += 1;
        if self.failures >= p.max_attempts {
            self.failures = 0;
            self.lockout_until = now + p.lockout_s;
            return Err(Refusal::LockedOut { until: self.lockout_until });
        }
        // Section 25: a short, growing pause once several are wrong (before the full lockout).
        if let Some(d) = throttle_delay(self.failures) {
            self.lockout_until = now + d.min(p.lockout_s);
        }
        Err(Refusal::BadPin { remaining: p.max_attempts - self.failures })
    }

    fn open(&mut self, now: f64, new_id: String) -> bool {
        let resumed = self.resuming.is_some();
        let id = self.resuming.take().unwrap_or(new_id);
        self.live = Some(Live { id, verified: now, activity: now, elevations: BTreeMap::new() });
        self.second = None;
        resumed
    }

    /// A verified biometric / companion approval while locked: unlocks a cold start on its own
    /// (when the config allows), otherwise it is held as the second factor for the PIN.
    pub fn second_factor(&mut self, f: Factor, p: &Policy, now: f64, new_id: String) -> Result<BioOutcome, Refusal> {
        if self.is_hard_locked() {
            return Err(Refusal::HardLocked);
        }
        if self.is_live() {
            return Err(Refusal::NotLocked);
        }
        self.check_lockout(now)?;
        if f == Factor::Biometric && self.reason == LockReason::Startup && !p.entry_second {
            self.failures = 0;
            self.open(now, new_id);
            return Ok(BioOutcome::Unlocked);
        }
        // Phone approval login: the paired phone's signed, one-time approval (its own fingerprint
        // check) logs in on its own, at start or after any lock; the PIN is the fallback.
        if f == Factor::Companion && p.companion_alone && self.reason != LockReason::Revoked && !(self.reason == LockReason::Startup && p.entry_second) {
            self.failures = 0;
            self.open(now, new_id);
            return Ok(BioOutcome::Unlocked);
        }
        self.second = Some((f, now));
        Ok(BioOutcome::SecondNoted)
    }

    /// Unlock with the PIN (`ok` = it verified). `second_available` = a second factor could be
    /// used right now (for the offline fallback).
    pub fn unlock_pin(&mut self, ok: bool, second_available: bool, p: &Policy, now: f64, new_id: String) -> Result<Unlocked, Refusal> {
        if self.is_hard_locked() {
            return Err(Refusal::HardLocked);
        }
        if self.is_live() {
            return Err(Refusal::NotLocked);
        }
        self.pin_attempt(ok, p, now)?;
        let second = self.second_fresh(now);
        let mut fallback = false;
        if self.needs_second(p) && second.is_none() {
            if !second_available && p.pin_fallback {
                fallback = true;
            } else {
                return Err(Refusal::SecondFactorRequired);
            }
        }
        let resumed = self.open(now, new_id);
        Ok(Unlocked { resumed, fallback, second })
    }

    /// Step-up for `module` (`ok` = the PIN verified); returns when the elevation expires.
    pub fn elevate(&mut self, module: &str, ok: bool, p: &Policy, now: f64) -> Result<f64, Refusal> {
        if !self.is_live() {
            return Err(Refusal::NoSession);
        }
        self.pin_attempt(ok, p, now)?;
        let l = self.live.as_mut().ok_or(Refusal::NoSession)?;
        l.elevations.insert(module.to_string(), Elev { granted: now, used: now });
        l.activity = now;
        Ok(now + p.elev_idle_s.min(p.elev_max_s))
    }

    /// Section 29: a PIN check for the ID vault. Needs a live session; spends from the same
    /// attempt counter, short pause and lockout as unlock and step-up; grants no module elevation.
    pub fn check_pin(&mut self, ok: bool, p: &Policy, now: f64) -> Result<(), Refusal> {
        if !self.is_live() {
            return Err(Refusal::NoSession);
        }
        self.pin_attempt(ok, p, now)?;
        if let Some(l) = self.live.as_mut() {
            l.activity = now;
        }
        Ok(())
    }

    /// Step-up approved by the paired phone (its own biometric; signature checked by the caller):
    /// no PIN attempt is spent.
    pub fn elevate_companion(&mut self, module: &str, p: &Policy, now: f64) -> Result<f64, Refusal> {
        if self.is_hard_locked() {
            return Err(Refusal::HardLocked);
        }
        let l = self.live.as_mut().ok_or(Refusal::NoSession)?;
        l.elevations.insert(module.to_string(), Elev { granted: now, used: now });
        l.activity = now;
        Ok(now + p.elev_idle_s.min(p.elev_max_s))
    }

    fn expiry(e: &Elev, p: &Policy) -> f64 {
        (e.used + p.elev_idle_s).min(e.granted + p.elev_max_s)
    }

    /// Use a live elevation (refreshes its idle timer); None when there is none.
    pub fn use_elevation(&mut self, module: &str, p: &Policy, now: f64) -> Option<f64> {
        let l = self.live.as_mut()?;
        let e = l.elevations.get_mut(module)?;
        if now >= Self::expiry(e, p) {
            l.elevations.remove(module);
            return None;
        }
        e.used = now;
        Some(Self::expiry(e, p))
    }

    /// Elevations that lapsed since the last call.
    pub fn take_expired(&mut self) -> Vec<String> {
        std::mem::take(&mut self.expired)
    }

    pub fn drop_elevation(&mut self, module: &str) -> bool {
        self.live.as_mut().is_some_and(|l| l.elevations.remove(module).is_some())
    }

    pub fn view(&self, p: &Policy, now: f64) -> SessionView {
        let l = self.live.as_ref();
        SessionView {
            locked: l.is_none(),
            reason: self.reason(),
            session_id: l.map(|l| l.id.clone()),
            verified_at: l.map(|l| l.verified),
            reauth_at: l.filter(|_| !p.stay_signed_in).map(|l| l.verified + p.reauth_s),
            idle_at: l.filter(|_| !p.stay_signed_in).map(|l| l.activity + p.idle_s),
            needs_second_factor: l.is_none() && self.needs_second(p) && self.second_fresh(now).is_none(),
            second_factor: self.second_fresh(now),
            failures: self.failures,
            lockout_until: (now < self.lockout_until).then_some(self.lockout_until),
            elevations: l.map(|l| l.elevations.iter().map(|(m, e)| ElevationView { module: m.clone(), expires_at: Self::expiry(e, p) }).collect()).unwrap_or_default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The classic timers (stay signed in off), which most rules below are about.
    fn pol() -> Policy {
        Policy { stay_signed_in: false, ..Policy::from_config(&SecurityConfig::default()) }
    }

    fn away() -> Policy {
        Policy { stay_signed_in: true, ..pol() }
    }

    fn unlocked(at: f64) -> Sessions {
        let mut s = Sessions::default();
        s.unlock_pin(true, true, &pol(), at, "s1".into()).unwrap();
        s
    }

    #[test]
    fn cold_start_pin_or_biometric_alone() {
        let p = pol();
        let mut s = Sessions::default();
        assert_eq!(s.reason(), Some(LockReason::Startup));
        assert_eq!(s.unlock_pin(true, true, &p, 0.0, "a".into()).unwrap(), Unlocked { resumed: false, fallback: false, second: None });
        assert!(s.is_live());
        let mut s = Sessions::default();
        assert_eq!(s.second_factor(Factor::Biometric, &p, 0.0, "b".into()).unwrap(), BioOutcome::Unlocked);
        // With `companion.unlocksAlone` off, the phone alone is never enough: it's held for the PIN.
        let held = Policy { companion_alone: false, ..pol() };
        let mut s = Sessions::default();
        assert_eq!(s.second_factor(Factor::Companion, &held, 0.0, "c".into()).unwrap(), BioOutcome::SecondNoted);
        assert!(!s.is_live());
        // By default (section pass) the phone's approval logs in on its own, at start and after a lock.
        let mut s = Sessions::default();
        assert_eq!(s.second_factor(Factor::Companion, &p, 0.0, "c".into()).unwrap(), BioOutcome::Unlocked);
        assert!(s.is_live());
        s.lock(LockReason::Idle);
        assert_eq!(s.second_factor(Factor::Companion, &p, 5.0, "c".into()).unwrap(), BioOutcome::Unlocked);
        assert!(s.is_live());
        let mut hard = Sessions::default();
        hard.hard_lock();
        assert_eq!(hard.second_factor(Factor::Companion, &p, 0.0, "c".into()).unwrap_err(), Refusal::HardLocked, "never over the remote failsafe");
        // After a revocation (or a released hard lock) the phone is only the second factor again.
        hard.release_hard_lock();
        assert_eq!(hard.second_factor(Factor::Companion, &p, 1.0, "c".into()).unwrap(), BioOutcome::SecondNoted);
        assert!(!hard.is_live());
        let strict = Policy { entry_second: true, ..p.clone() };
        let mut s = Sessions::default();
        assert_eq!(s.second_factor(Factor::Companion, &strict, 0.0, "c".into()).unwrap(), BioOutcome::SecondNoted, "entry needs two factors");
    }

    #[test]
    fn idle_and_hourly_locks_need_double_verification() {
        let p = pol();
        let mut s = unlocked(0.0);
        assert_eq!(s.tick(&p, 14.0 * 60.0), None);
        s.touch(14.0 * 60.0);
        assert_eq!(s.tick(&p, 28.0 * 60.0), None, "activity at 14 min keeps it open");
        assert_eq!(s.tick(&p, 29.5 * 60.0), Some(LockReason::Idle));
        // PIN alone is refused while a second factor is reachable…
        assert_eq!(s.unlock_pin(true, true, &p, 1800.0, "x".into()).unwrap_err(), Refusal::SecondFactorRequired);
        // …biometric + PIN resumes the same session.
        assert_eq!(s.second_factor(Factor::Biometric, &p, 1801.0, "x".into()).unwrap(), BioOutcome::SecondNoted);
        let u = s.unlock_pin(true, true, &p, 1802.0, "x".into()).unwrap();
        assert_eq!(u, Unlocked { resumed: true, fallback: false, second: Some(Factor::Biometric) });
        assert_eq!(s.session_id(), Some("s1"));
        // Hourly: activity can't stop the hard re-verification window.
        for m in (31..=100).step_by(5) {
            s.touch(m as f64 * 60.0);
            if let Some(r) = s.tick(&p, m as f64 * 60.0 + 1.0) {
                assert_eq!(r, LockReason::Reauth);
                assert!(m as f64 * 60.0 + 1.0 >= 1802.0 + 3600.0);
                return;
            }
        }
        panic!("the 60-minute re-verification never fired");
    }

    #[test]
    fn stale_second_factor_and_offline_fallback() {
        let p = Policy { companion_alone: false, ..pol() };
        let mut s = unlocked(0.0);
        s.lock(LockReason::Manual);
        s.second_factor(Factor::Companion, &p, 10.0, "x".into()).unwrap();
        assert_eq!(s.unlock_pin(true, true, &p, 10.0 + SECOND_FACTOR_TTL + 1.0, "x".into()).unwrap_err(), Refusal::SecondFactorRequired);
        let u = s.unlock_pin(true, false, &p, 200.0, "x".into()).unwrap();
        assert!(u.fallback && u.resumed);
        let strict = Policy { pin_fallback: false, ..pol() };
        let mut s = unlocked(0.0);
        s.lock(LockReason::Manual);
        assert_eq!(s.unlock_pin(true, false, &strict, 5.0, "x".into()).unwrap_err(), Refusal::SecondFactorRequired);
    }

    #[test]
    fn wrong_pins_lock_out_across_unlock_and_step_up() {
        let p = pol();
        let mut s = Sessions::default();
        // Each try lands after any short cooldown (those are covered below).
        let mut t = 1.0;
        for left in (1..p.max_attempts).rev() {
            assert_eq!(s.unlock_pin(false, true, &p, t, "x".into()).unwrap_err(), Refusal::BadPin { remaining: left });
            t += 60.0;
        }
        let until = t + p.lockout_s;
        assert_eq!(s.unlock_pin(false, true, &p, t, "x".into()).unwrap_err(), Refusal::LockedOut { until });
        assert_eq!(s.unlock_pin(true, true, &p, 2.0, "x".into()).unwrap_err(), Refusal::LockedOut { until }, "even the right PIN waits");
        assert!(s.unlock_pin(true, true, &p, until, "x".into()).is_ok());
        assert_eq!(s.elevate("trading", false, &p, until + 1.0).unwrap_err(), Refusal::BadPin { remaining: p.max_attempts - 1 });
    }

    #[test]
    fn several_wrong_pins_add_a_short_growing_pause() {
        let p = pol();
        let mut s = Sessions::default();
        assert!(s.unlock_pin(false, true, &p, 0.0, "x".into()).is_err());
        assert!(s.unlock_pin(false, true, &p, 0.5, "x".into()).is_err());
        assert!(s.check_lockout(0.6).is_ok(), "two slips: no pause");
        let r = s.unlock_pin(false, true, &p, 1.0, "x".into()).unwrap_err();
        assert!(matches!(r, Refusal::BadPin { .. }), "still a wrong-PIN answer, with the attempts left");
        let first = throttle_delay(3).unwrap();
        assert_eq!(s.check_lockout(1.5).unwrap_err(), Refusal::LockedOut { until: 1.0 + first });
        // A try during the pause isn't counted.
        assert_eq!(s.unlock_pin(true, true, &p, 2.0, "x".into()).unwrap_err(), Refusal::LockedOut { until: 1.0 + first });
        let t = 1.0 + first;
        assert!(s.unlock_pin(false, true, &p, t, "x".into()).is_err());
        assert!(throttle_delay(4).unwrap() > first, "the pause grows");
        assert!(throttle_delay(4).unwrap() < p.lockout_s, "and stays short of the full lockout");
        assert!(s.check_lockout(t + throttle_delay(4).unwrap()).is_ok());
        assert_eq!(throttle_delay(1), None);
    }

    #[test]
    fn a_restored_session_is_live_without_elevations_and_never_over_a_hard_lock() {
        let p = pol();
        let mut s = unlocked(0.0);
        s.elevate("trading", true, &p, 1.0).unwrap();
        let (id, verified, activity) = s.snapshot().unwrap();
        let mut fresh = Sessions::default();
        assert!(fresh.restore(id.clone(), verified, activity));
        assert_eq!(fresh.session_id(), Some(id.as_str()));
        assert_eq!(fresh.use_elevation("trading", &p, 2.0), None, "step-ups never survive a restart");
        assert!(!fresh.restore("again".into(), 0.0, 0.0), "already live");
        let mut hard = Sessions::default();
        hard.hard_lock();
        assert!(!hard.restore(id, verified, activity));
        assert!(Sessions::default().snapshot().is_none());
    }

    #[test]
    fn activity_keeps_a_step_up_alive_until_its_max() {
        // The defaults (section pass): 15 min unused, 60 min max.
        let p = pol();
        assert_eq!((p.elev_idle_s, p.elev_max_s), (900.0, 3600.0));
        let mut s = unlocked(0.0);
        s.elevate("settings", true, &p, 0.0).unwrap();
        // Nic keeps working (input every 10 min, never touching Settings): the step-up stays.
        for t in [600.0, 1200.0, 1800.0, 2400.0, 3000.0] {
            assert_eq!(s.tick(&p, t), None);
            s.touch(t);
        }
        assert!(s.use_elevation("settings", &p, 3300.0).is_some(), "still elevated after 55 min of activity");
        assert_eq!(s.use_elevation("settings", &p, 3600.0), None, "the max lifetime still caps it");
        // Without activity it lapses after the idle window.
        let mut s = unlocked(0.0);
        s.elevate("finance", true, &p, 0.0).unwrap();
        s.tick(&p, 901.0);
        assert_eq!(s.use_elevation("finance", &p, 901.0), None);
    }

    #[test]
    fn elevation_reverts_to_read_only() {
        let p = Policy { elev_idle_s: 300.0, elev_max_s: 600.0, ..pol() }; // 5 min idle, 10 min max
        let mut s = unlocked(0.0);
        assert_eq!(s.use_elevation("trading", &p, 1.0), None, "read-only by default");
        assert_eq!(s.elevate("trading", true, &p, 10.0).unwrap(), 310.0);
        assert!(s.use_elevation("trading", &p, 250.0).is_some());
        assert!(s.use_elevation("trading", &p, 500.0).is_some(), "idle timer restarts on use");
        assert_eq!(s.use_elevation("trading", &p, 609.0), Some(610.0), "max lifetime caps it");
        assert_eq!(s.use_elevation("trading", &p, 611.0), None);
        assert_eq!(s.use_elevation("finance", &p, 20.0), None, "per module");
        s.elevate("settings", true, &p, 700.0).unwrap();
        s.touch(700.0);
        assert_eq!(s.tick(&p, 1001.0), None);
        assert!(s.view(&p, 1001.0).elevations.is_empty(), "5 min unused → dropped");
        assert_eq!(s.take_expired(), vec!["settings".to_string()]);
        assert!(s.take_expired().is_empty());
        s.elevate("settings", true, &p, 1001.0).unwrap();
        s.lock(LockReason::Manual);
        s.second_factor(Factor::Biometric, &p, 1002.0, "x".into()).unwrap();
        s.unlock_pin(true, true, &p, 1003.0, "x".into()).unwrap();
        assert_eq!(s.use_elevation("settings", &p, 1004.0), None, "a lock drops every elevation");
    }

    #[test]
    fn hard_lock_cannot_be_unlocked_in_app() {
        let p = pol();
        let mut s = unlocked(0.0);
        s.hard_lock();
        assert_eq!(s.unlock_pin(true, false, &p, 1.0, "x".into()).unwrap_err(), Refusal::HardLocked);
        assert_eq!(s.second_factor(Factor::Biometric, &p, 1.0, "x".into()).unwrap_err(), Refusal::HardLocked);
        assert!(!s.lock(LockReason::Idle), "a lock never downgrades the hard lock");
        assert!(s.is_hard_locked());
        s.release_hard_lock();
        assert_eq!(s.reason(), Some(LockReason::Revoked));
        assert_eq!(s.unlock_pin(true, true, &p, 2.0, "x".into()).unwrap_err(), Refusal::SecondFactorRequired);
        let v = s.view(&p, 2.0);
        assert!(v.locked && v.needs_second_factor && v.session_id.is_none());
    }

    #[test]
    fn stay_signed_in_is_the_desktop_default() {
        let p = Policy::from_config(&SecurityConfig::default());
        assert!(p.stay_signed_in);
        assert_eq!(p.restore_forever, cfg!(any(target_os = "android", target_os = "ios")));
    }

    /// Pairing never expires: the phone app's base session (stay signed in + restore forever)
    /// never idles out, never needs re-verifying and comes back after any restart, even days
    /// later; step-ups still lapse and Lock now / revocation / the failsafe still end it.
    #[test]
    fn pairing_phone_base_session_never_locks_and_always_comes_back() {
        use crate::security::persist::{refuse, Snapshot};
        let phone = Policy { stay_signed_in: true, restore_forever: true, ..pol() };
        let mut s = unlocked(0.0);
        s.elevate("finance", true, &phone, 0.0).unwrap();
        // 24 h+ simulated with no input at all, then three days.
        for h in 1..=72 {
            assert_eq!(s.tick(&phone, h as f64 * 3600.0), None, "hour {h}");
        }
        let v = s.view(&phone, 72.0 * 3600.0);
        assert!(s.is_live() && !v.locked && v.idle_at.is_none() && v.reauth_at.is_none());
        assert!(v.elevations.is_empty(), "step-ups keep their own timers");
        assert_eq!(s.use_elevation("finance", &phone, 72.0 * 3600.0), None);
        // Android killed the app; reopened a week later: same session, no PIN / fingerprint.
        let (idle, reauth) = phone.restore_windows();
        let snap = Snapshot { v: 1, id: "s".into(), verified: 0.0, activity: 3600.0, epoch: 5 };
        assert_eq!(refuse(&snap, 8.0 * 24.0 * 3600.0, 5, idle, reauth), None);
        assert_eq!(refuse(&snap, 365.0 * 24.0 * 3600.0, 5, idle, reauth), None);
        // An explicit lock or revocation since still wins.
        assert_eq!(refuse(&snap, 8.0 * 24.0 * 3600.0, 6, idle, reauth), Some("locked or revoked since"));
        assert!(s.lock(LockReason::Manual));
    }

    #[test]
    fn away_mode_keeps_the_base_session_for_hours_but_never_a_step_up() {
        let p = away();
        let mut s = unlocked(0.0);
        s.elevate("finance", true, &p, 0.0).unwrap();
        s.elevate("settings", true, &p, 0.0).unwrap();
        // Eight hours out of the house, no input on the desktop at all: still signed in.
        for m in (1..=480).step_by(7) {
            assert_eq!(s.tick(&p, m as f64 * 60.0), None, "minute {m}");
        }
        assert!(s.is_live());
        let v = s.view(&p, 8.0 * 3600.0);
        assert!(!v.locked && v.idle_at.is_none() && v.reauth_at.is_none());
        // …but the step-ups lapsed after 15 min unused, as always.
        assert!(v.elevations.is_empty());
        assert_eq!(s.use_elevation("finance", &p, 8.0 * 3600.0), None);
        let mut expired = s.take_expired();
        expired.sort();
        assert_eq!(expired, vec!["finance".to_string(), "settings".to_string()]);
        // Lock now, the failsafe and revocation still end it.
        assert!(s.lock(LockReason::Manual));
        assert!(!s.is_live());
        let mut s = unlocked(0.0);
        s.hard_lock();
        assert!(s.is_hard_locked());
        assert_eq!(s.tick(&p, 1.0), None);
        let mut s = unlocked(0.0);
        assert!(s.lock(LockReason::Revoked));
    }

    #[test]
    fn away_mode_restart_comes_back_only_within_a_day_of_activity() {
        use crate::security::persist::{refuse, Snapshot};
        let snap = Snapshot { v: 1, id: "s".into(), verified: 0.0, activity: 7.0 * 24.0 * 3600.0, epoch: 3 };
        let (idle, reauth) = away().restore_windows();
        // A crash while the phone was in use a minute ago, a week after unlocking: comes back.
        assert_eq!(refuse(&snap, snap.activity + 60.0, 3, idle, reauth), None);
        // A snapshot left by quitting the app, opened again two days later: unlock again.
        assert_eq!(refuse(&snap, snap.activity + 2.0 * 24.0 * 3600.0, 3, idle, reauth), Some("idle too long"));
        // Any lock or revocation since still wins.
        assert_eq!(refuse(&snap, snap.activity + 60.0, 4, idle, reauth), Some("locked or revoked since"));
        // Timers on: unchanged.
        assert_eq!(pol().restore_windows(), pol().base_windows());
    }

    #[test]
    fn phone_activity_counts_as_input_but_never_keeps_a_step_up_open() {
        let p = pol(); // timers on: 15 min idle, 60 min re-verify
        let mut s = unlocked(0.0);
        s.elevate("trading", true, &p, 0.0).unwrap();
        // The phone is used every 10 minutes; nobody touches the desktop.
        for t in [600.0, 1200.0, 1800.0] {
            assert!(s.touch_remote(&p, t, t + 5.0));
            assert_eq!(s.tick(&p, t + 5.0), None, "phone activity at {t} keeps the base session");
        }
        assert_eq!(s.use_elevation("trading", &p, 1805.0), None, "the step-up lapsed: phone activity never refreshes it");
        // Never revives a locked session, ignores the future, the past and post-deadline activity.
        assert!(!s.touch_remote(&p, 1000.0, 1900.0), "older than what is recorded");
        assert!(s.touch_remote(&p, 1e12, 1900.0), "a future stamp is clamped to now");
        let mut idle = unlocked(0.0);
        assert!(!idle.touch_remote(&p, 2000.0, 2000.0), "the idle window ran out before it");
        assert_eq!(idle.tick(&p, 2000.0), Some(LockReason::Idle));
        assert!(!idle.touch_remote(&p, 2001.0, 2001.0), "locked: never revived");
        assert!(!idle.is_live());
    }

    #[test]
    fn phone_step_up_needs_a_live_session_and_spends_no_pin_attempt() {
        let p = pol();
        let mut locked = Sessions::default();
        assert_eq!(locked.elevate_companion("trading", &p, 1.0).unwrap_err(), Refusal::NoSession);
        let mut s = unlocked(0.0);
        assert_eq!(s.elevate_companion("trading", &p, 10.0).unwrap(), 910.0, "15 min unused by default");
        assert!(s.use_elevation("trading", &p, 20.0).is_some());
        assert_eq!(s.use_elevation("finance", &p, 20.0), None, "only the approved module");
        s.hard_lock();
        assert_eq!(s.elevate_companion("trading", &p, 30.0).unwrap_err(), Refusal::HardLocked);
    }
}
