//! Gateway supervisor (remote readiness, item 6): while Nic is out on the phone, a gateway that died
//! comes back on its own.
//!
//! - It rides on the lifecycle heartbeat (`lifecycle::health_loop`, a ping every 10 s, 5 s while
//!   failing): no second poller. After each probe, `after_probe` folds the result into a small
//!   pure state machine (`decide`).
//! - A gateway that has not answered for `down_after` (60 s) is restarted through
//!   `services::gateway_ensure`, the same path as startup and Master Reset: providers.json's command
//!   line only, CREATE_NO_WINDOW, serialised by its lock, and it never spawns next to a port another
//!   process holds (a hung gateway that still holds :8080 is waited on and then left alone, never
//!   killed), so there is only ever one gateway.
//! - Backoff between attempts that don't bring it back (30 s, 60 s, 120 s... capped at 10 min), at most
//!   5 attempts in 30 min; past that it gives up, then tries one more round after a 30-min cool-off.
//! - It never fights a manual stop: nothing happens while providers.json `gateway.autostart` is off
//!   or `logs/gateway.hold` exists in the gateway's folder (stop-command-center.ps1 -KeepDesktopApp
//!   writes it; start-command-center.ps1 removes it, and so does this supervisor once a gateway
//!   answers with a hold older than 5 min, so a stale hold can't switch supervision off), or while
//!   a Master Reset is running.
//! - Every event goes to `<gateway workdir>/logs/watchdog.log` (the engine watchdog writes there too):
//!   time, what died and why, the exit code when this app spawned that gateway, the result.
//! - The phone build never runs any of it (it has no gateway to start).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Manager};

use super::dispatch::DispatchState;
use super::lifecycle::{Health, HealthSnapshot, LifecycleState};

/// A file in the gateway's `logs/` folder that means "stopped on purpose, leave it down".
pub const HOLD_FILE: &str = "gateway.hold";
pub const LOG_FILE: &str = "watchdog.log";
const LOG_MAX_BYTES: u64 = 1_000_000;

// ── Pure policy (unit-tested) ───────────────────────────────────────────────

#[derive(Clone, Copy, Debug)]
pub struct Policy {
    /// Not answering this long (ms) before the first restart.
    pub down_after_ms: i64,
    pub backoff_first_ms: i64,
    pub backoff_max_ms: i64,
    /// At most this many attempts within `window_ms`, then give up.
    pub max_attempts: usize,
    pub window_ms: i64,
    /// After giving up, one more round this long later.
    pub cooloff_ms: i64,
}

pub const POLICY: Policy = Policy {
    down_after_ms: 60_000,
    backoff_first_ms: 30_000,
    backoff_max_ms: 600_000,
    max_attempts: 5,
    window_ms: 30 * 60_000,
    cooloff_ms: 30 * 60_000,
};

#[derive(Debug, Default)]
pub struct Sup {
    down_since: Option<i64>,
    attempts: Vec<i64>,
    last_attempt: Option<i64>,
    /// Attempts in a row with no answer between them (drives the backoff).
    consecutive: u32,
    gave_up_at: Option<i64>,
    /// The reason we're holding off, once logged (so a long hold logs one line).
    held_noted: bool,
}

impl Sup {
    pub const fn new() -> Self {
        Self { down_since: None, attempts: Vec::new(), last_attempt: None, consecutive: 0, gave_up_at: None, held_noted: false }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    /// Answering; nothing to do.
    Up,
    /// Answering again after being down `down_ms`; `attempts` restarts were made.
    Recovered { down_ms: i64, attempts: u32 },
    /// Down, but a manual stop / autostart off says leave it. `first` = log it (once per hold).
    Held { first: bool },
    /// Down, but a restart or a Master Reset is already running.
    Busy,
    /// Down for less than `down_after`.
    Waiting { down_ms: i64 },
    /// Down; the next attempt is allowed in `wait_ms`.
    Backoff { wait_ms: i64 },
    /// Restart now (attempt n in a row; `retry` = first one after a cool-off).
    Restart { attempt: u32, down_ms: i64, retry: bool },
    /// Hit the cap just now: log it once.
    GiveUp { attempts: usize },
    /// Still within the cool-off after giving up.
    GaveUp,
}

/// The wait before attempt `consecutive + 1` in a row: 0, then first, 2x, 4x… capped (pure).
pub fn backoff_ms(p: &Policy, consecutive: u32) -> i64 {
    if consecutive == 0 {
        return 0;
    }
    let shift = (consecutive - 1).min(20);
    p.backoff_first_ms.saturating_mul(1i64 << shift).min(p.backoff_max_ms)
}

/// Fold one heartbeat into the supervisor (pure apart from `s`). `held`: a manual stop or autostart
/// off. `busy`: a restart or Master Reset is in flight. Only `Restart` should lead to a spawn.
pub fn decide(s: &mut Sup, p: &Policy, now: i64, up: bool, held: bool, busy: bool) -> Verdict {
    if up {
        s.held_noted = false;
        let was = s.down_since.take();
        let attempts = std::mem::take(&mut s.consecutive);
        s.gave_up_at = None;
        return match was {
            Some(t) if now - t >= p.down_after_ms || attempts > 0 => Verdict::Recovered { down_ms: now - t, attempts },
            _ => Verdict::Up,
        };
    }
    if held {
        // A deliberate stop doesn't count as down time; when the hold goes, the 60 s start over.
        s.down_since = None;
        s.consecutive = 0;
        let first = !s.held_noted;
        s.held_noted = true;
        return Verdict::Held { first };
    }
    s.held_noted = false;
    let since = *s.down_since.get_or_insert(now);
    let down_ms = now - since;
    if busy {
        return Verdict::Busy;
    }
    if down_ms < p.down_after_ms {
        return Verdict::Waiting { down_ms };
    }
    let mut retry = false;
    if let Some(g) = s.gave_up_at {
        if now - g < p.cooloff_ms {
            return Verdict::GaveUp;
        }
        s.gave_up_at = None;
        s.attempts.clear();
        s.consecutive = 0;
        retry = true;
    }
    if let Some(last) = s.last_attempt {
        let wait = backoff_ms(p, s.consecutive) - (now - last);
        if s.consecutive > 0 && wait > 0 {
            return Verdict::Backoff { wait_ms: wait };
        }
    }
    s.attempts.retain(|t| now - t < p.window_ms);
    if s.attempts.len() >= p.max_attempts {
        s.gave_up_at = Some(now);
        return Verdict::GiveUp { attempts: s.attempts.len() };
    }
    s.attempts.push(now);
    s.last_attempt = Some(now);
    s.consecutive += 1;
    Verdict::Restart { attempt: s.consecutive, down_ms, retry }
}

/// A hold this old with the gateway answering is left over from an earlier stop (pure).
pub const HOLD_STALE_MS: i64 = 5 * 60_000;

pub fn hold_is_stale(up: bool, hold_age_ms: Option<i64>) -> bool {
    up && hold_age_ms.is_some_and(|a| a >= HOLD_STALE_MS)
}

/// "62 s", "4 min 10 s" (pure).
pub fn dur_text(ms: i64) -> String {
    let s = (ms.max(0) + 500) / 1000;
    if s < 60 {
        format!("{s} s")
    } else if s % 60 == 0 {
        format!("{} min", s / 60)
    } else {
        format!("{} min {} s", s / 60, s % 60)
    }
}

/// One plain log line (pure): `2026-12-01 14:05:10 [gateway] <text>`.
pub fn log_line(at: &str, text: &str) -> String {
    format!("{at} [gateway] {text}\n")
}

// ── Effects ─────────────────────────────────────────────────────────────────

static SUP: Mutex<Sup> = Mutex::new(Sup::new());
static RESTARTING: AtomicBool = AtomicBool::new(false);

fn logs_dir(workdir: &str) -> PathBuf {
    Path::new(workdir).join("logs")
}

/// Append one line to `<workdir>/logs/watchdog.log` (rotated once at ~1 MB). Best-effort.
pub fn write_log(workdir: &str, text: &str) {
    let dir = logs_dir(workdir);
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join(LOG_FILE);
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > LOG_MAX_BYTES) {
        let _ = std::fs::rename(&path, dir.join("watchdog.log.1"));
    }
    let at = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = f.write_all(log_line(&at, text).as_bytes());
    }
    eprintln!("[gateway] {text}");
}

/// Called by the heartbeat after every probe. Never blocks it: a restart runs on its own task.
pub async fn after_probe(app: &AppHandle, snap: &HealthSnapshot) {
    if cfg!(mobile) || snap.state == Health::Unknown {
        return;
    }
    let gw = app.state::<DispatchState>().snapshot().gateway;
    let up = matches!(snap.state, Health::Online | Health::Slow);
    let hold_file = logs_dir(&gw.workdir).join(HOLD_FILE);
    let mut held = !gw.autostart || hold_file.exists();
    // A hold outlives its stop only until a gateway answers again (started by hand or by the
    // launcher): then it's stale, and leaving it would silently switch supervision off. Only an
    // old one: the stop script writes it a few seconds before the gateway actually goes.
    let hold_age_ms = std::fs::metadata(&hold_file).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).map(|d| d.as_millis() as i64);
    if hold_is_stale(up, hold_age_ms) && std::fs::remove_file(&hold_file).is_ok() {
        write_log(&gw.workdir, "answering again; cleared the manual-stop hold (logs/gateway.hold)");
        held = !gw.autostart;
    }
    if up {
        // The exit code logged with a later crash must belong to the gateway that crashed.
        super::services::forget_exited_gateway();
    }
    let busy = RESTARTING.load(Ordering::SeqCst) || app.state::<LifecycleState>().is_reconnecting();
    let now = chrono::Utc::now().timestamp_millis();
    let verdict = {
        let mut s = SUP.lock().unwrap_or_else(|e| e.into_inner());
        decide(&mut s, &POLICY, now, up, held, busy)
    };
    match verdict {
        Verdict::Recovered { down_ms, attempts } => write_log(
            &gw.workdir,
            &format!("answering again after {} down{}", dur_text(down_ms), if attempts > 0 { format!(" ({attempts} restart attempt(s))") } else { String::new() }),
        ),
        Verdict::Held { first: true } => write_log(
            &gw.workdir,
            &format!(
                "not answering ({}); left down: {}",
                snap.detail,
                if !gw.autostart { "gateway.autostart is off in providers.json".to_string() } else { format!("{} exists (stopped on purpose)", hold_file.display()) }
            ),
        ),
        Verdict::GiveUp { attempts } => write_log(
            &gw.workdir,
            &format!(
                "gave up after {attempts} restart attempts in {}; trying again in {} (or use Master Reset)",
                dur_text(POLICY.window_ms),
                dur_text(POLICY.cooloff_ms)
            ),
        ),
        Verdict::Restart { attempt, down_ms, retry } => {
            if RESTARTING.swap(true, Ordering::SeqCst) {
                return;
            }
            let exit = super::services::spawned_gateway_exit();
            write_log(
                &gw.workdir,
                &format!(
                    "{}not answering for {} ({}){}; restart attempt {attempt}",
                    if retry { "cool-off over: " } else { "" },
                    dur_text(down_ms),
                    snap.detail,
                    exit.map(|e| format!("; {e}")).unwrap_or_default()
                ),
            );
            let app = app.clone();
            let workdir = gw.workdir.clone();
            tauri::async_runtime::spawn(async move {
                let st = app.state::<DispatchState>();
                let result = match super::services::gateway_ensure(st).await {
                    Ok(s) if s.is_up() => format!("restart attempt {attempt}: up ({})", s.detail()),
                    Ok(s) => format!("restart attempt {attempt}: not up ({})", s.detail()),
                    Err(e) => format!("restart attempt {attempt} failed: {e}"),
                };
                write_log(&workdir, &result);
                RESTARTING.store(false, Ordering::SeqCst);
            });
        }
        Verdict::Up | Verdict::Held { first: false } | Verdict::Busy | Verdict::Waiting { .. } | Verdict::Backoff { .. } | Verdict::GaveUp => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: i64 = 1000;

    fn p() -> Policy {
        POLICY
    }

    #[test]
    fn waits_sixty_seconds_before_the_first_restart() {
        let mut s = Sup::new();
        assert_eq!(decide(&mut s, &p(), 0, false, false, false), Verdict::Waiting { down_ms: 0 });
        assert_eq!(decide(&mut s, &p(), 59 * S, false, false, false), Verdict::Waiting { down_ms: 59 * S });
        assert_eq!(decide(&mut s, &p(), 60 * S, false, false, false), Verdict::Restart { attempt: 1, down_ms: 60 * S, retry: false });
    }

    #[test]
    fn a_blip_shorter_than_the_threshold_is_just_up() {
        let mut s = Sup::new();
        decide(&mut s, &p(), 0, false, false, false);
        assert_eq!(decide(&mut s, &p(), 20 * S, true, false, false), Verdict::Up);
        // and the 60 s start over
        assert_eq!(decide(&mut s, &p(), 30 * S, false, false, false), Verdict::Waiting { down_ms: 0 });
    }

    #[test]
    fn backoff_doubles_and_caps() {
        let pol = p();
        let got: Vec<i64> = (0..8).map(|n| backoff_ms(&pol, n)).collect();
        assert_eq!(got, vec![0, 30 * S, 60 * S, 120 * S, 240 * S, 480 * S, 600 * S, 600 * S]);
        assert_eq!(backoff_ms(&pol, 500), 600 * S, "no overflow");
    }

    #[test]
    fn attempts_that_dont_stick_back_off() {
        let mut s = Sup::new();
        decide(&mut s, &p(), 0, false, false, false);
        assert!(matches!(decide(&mut s, &p(), 60 * S, false, false, false), Verdict::Restart { attempt: 1, .. }));
        assert_eq!(decide(&mut s, &p(), 80 * S, false, false, false), Verdict::Backoff { wait_ms: 10 * S });
        assert!(matches!(decide(&mut s, &p(), 90 * S, false, false, false), Verdict::Restart { attempt: 2, .. }));
        assert_eq!(decide(&mut s, &p(), 140 * S, false, false, false), Verdict::Backoff { wait_ms: 10 * S });
        assert!(matches!(decide(&mut s, &p(), 150 * S, false, false, false), Verdict::Restart { attempt: 3, .. }));
    }

    #[test]
    fn gives_up_at_the_cap_then_retries_after_the_cooloff() {
        let mut s = Sup::new();
        let mut t = 0;
        decide(&mut s, &p(), t, false, false, false);
        t = 60 * S;
        let mut restarts = 0;
        let mut gave_up_at = None;
        for _ in 0..200 {
            match decide(&mut s, &p(), t, false, false, false) {
                Verdict::Restart { .. } => restarts += 1,
                Verdict::GiveUp { attempts } => {
                    assert_eq!(attempts, 5);
                    gave_up_at = Some(t);
                    break;
                }
                _ => {}
            }
            t += 5 * S;
        }
        assert_eq!(restarts, 5, "the cap is 5 attempts in 30 min");
        let g = gave_up_at.expect("gave up");
        assert_eq!(decide(&mut s, &p(), g + 5 * S, false, false, false), Verdict::GaveUp);
        assert_eq!(decide(&mut s, &p(), g + 29 * 60 * S, false, false, false), Verdict::GaveUp);
        assert!(matches!(decide(&mut s, &p(), g + 30 * 60 * S, false, false, false), Verdict::Restart { attempt: 1, retry: true, .. }));
    }

    #[test]
    fn recovery_resets_backoff_and_give_up() {
        let mut s = Sup::new();
        decide(&mut s, &p(), 0, false, false, false);
        decide(&mut s, &p(), 60 * S, false, false, false);
        assert_eq!(decide(&mut s, &p(), 75 * S, true, false, false), Verdict::Recovered { down_ms: 75 * S, attempts: 1 });
        // A new outage later starts from scratch: 60 s, then an immediate first attempt.
        decide(&mut s, &p(), 1000 * S, false, false, false);
        assert!(matches!(decide(&mut s, &p(), 1060 * S, false, false, false), Verdict::Restart { attempt: 1, .. }));
    }

    #[test]
    fn a_manual_stop_is_never_fought() {
        let mut s = Sup::new();
        assert_eq!(decide(&mut s, &p(), 0, false, true, false), Verdict::Held { first: true });
        for t in 1..100 {
            assert_eq!(decide(&mut s, &p(), t * 60 * S, false, true, false), Verdict::Held { first: false }, "logged once, never restarted");
        }
        // Hold removed (start-command-center.ps1): the 60 s count starts now, not at the stop.
        assert_eq!(decide(&mut s, &p(), 6000 * S, false, false, false), Verdict::Waiting { down_ms: 0 });
    }

    #[test]
    fn busy_never_spawns_a_second_restart() {
        let mut s = Sup::new();
        decide(&mut s, &p(), 0, false, false, false);
        assert_eq!(decide(&mut s, &p(), 70 * S, false, false, true), Verdict::Busy);
        assert!(matches!(decide(&mut s, &p(), 75 * S, false, false, false), Verdict::Restart { attempt: 1, down_ms: 75_000, .. }));
    }

    #[test]
    fn only_an_old_hold_with_the_gateway_answering_is_stale() {
        assert!(!hold_is_stale(true, Some(10 * S)), "the stop script writes it seconds before the gateway goes");
        assert!(!hold_is_stale(false, Some(3600 * S)), "still down: the stop still holds");
        assert!(!hold_is_stale(true, None), "no hold file");
        assert!(hold_is_stale(true, Some(HOLD_STALE_MS)));
    }

    #[test]
    fn text_helpers() {
        assert_eq!(dur_text(62 * S), "1 min 2 s");
        assert_eq!(dur_text(45 * S), "45 s");
        assert_eq!(dur_text(30 * 60 * S), "30 min");
        assert_eq!(log_line("2026-12-01 14:05:10", "x"), "2026-12-01 14:05:10 [gateway] x\n");
    }

    #[test]
    fn restarts_only_through_gateway_ensure() {
        // One spawn path (providers.json command line, CREATE_NO_WINDOW, the ensure lock, the
        // held-port wait): the supervisor itself never spawns or kills anything.
        let src = include_str!("gateway_supervisor.rs");
        let body = src.split("// ── Effects").nth(1).unwrap().split("#[cfg(test)]").next().unwrap();
        for bad in ["Command::new", "taskkill", "TerminateProcess", ".kill("] {
            assert!(!body.contains(bad), "the supervisor must not {bad}");
        }
        assert!(body.contains("services::gateway_ensure(st)"));
        assert!(body.contains("cfg!(mobile)"), "the phone build never supervises");
    }

    #[test]
    fn log_goes_to_the_shared_watchdog_log() {
        let dir = std::env::temp_dir().join(format!("gw-sup-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        write_log(dir.to_str().unwrap(), "restart attempt 1: up (started)");
        let text = std::fs::read_to_string(dir.join("logs").join(LOG_FILE)).unwrap();
        assert!(text.ends_with(" [gateway] restart attempt 1: up (started)\n"), "{text}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
