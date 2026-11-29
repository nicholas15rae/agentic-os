//! Tony's latency fast path (Section 26 round 2). Three switches in `fastpath.json` beside
//! providers.json, ALL OFF by default (missing or broken file = all off, today's behaviour):
//!
//!   smallTalkSkipsTools  a whole-line greeting / thanks / "how's it going" never runs the tool
//!                        planner or the router (the TOOLS line in his prompt is kept as is, so
//!                        the cached prompt prefix still holds). Today a small-talk line that
//!                        names a tool word ("thanks for the weather") can wake the router.
//!   instantCues          a whole-line time / date / weather / PC-stats ask is answered with no
//!                        model run (from the clock or the stats cache); anything the cache can't
//!                        answer falls through to the normal turn. Same idea as the desktop
//!                        voice path's S20.10 cues, now on every turn (phone, inbox, typed).
//!   stableHistory        (latency pass) the history window moves in steps of 6 messages, so
//!                        most turns only append to Tony's prompt and the engine re-reads ~150
//!                        tokens instead of the whole history (~650, 0.5-0.7 s on Nic's turns).
//!   statsCache           a background job keeps CPU / RAM / GPU / VRAM / GPU temperature and
//!                        network throughput (every 5 s) and home weather (every 10 min) in
//!                        memory; Tony's home `weather.current`, the stats cue and the webview's
//!                        LIVE DASHBOARD read it instead of a live lookup, and a turn that comes
//!                        with no dashboard (phone, inbox) gets one built from it
//!                        (`cached_dashboard`), so Tony never guesses the time or the weather.
//!                        (No CPU temperature: Windows exposes none on this PC without a
//!                        hardware-monitor driver; GPU temperature comes from nvidia-smi.)
//!
//! Development mode (`modes::Effective::debug_info`): Tony's turn also carries a DEV DEBUG part
//! (`dev_block`): the cached stats, this turn's timings so far, the route and the last turn's
//! total, so he can mention them. Every other mode never sees it (his STYLE line already keeps
//! dashboard facts out of a reply unless they matter to what Nic asked).
//!
//! "What's pending" is deliberately NOT a cue: it stays Tony's live Finance read (Nic's S20.10
//! decision). Music controls already answer without the model (the Spotify verbatim path).

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::RwLock;
use std::time::{Duration, Instant};

use super::routing::{normalize, strip_address};

pub const FILE: &str = "fastpath.json";
pub const STATS_EVERY: Duration = Duration::from_secs(5);
pub const WEATHER_EVERY: Duration = Duration::from_secs(600);
/// A cached weather reading older than this is never used (the live tool runs instead).
pub const WEATHER_FRESH: Duration = Duration::from_secs(1800);
/// Stats older than this are never used.
pub const STATS_FRESH: Duration = Duration::from_secs(30);

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct FastPath {
    pub small_talk_skips_tools: bool,
    pub instant_cues: bool,
    pub stats_cache: bool,
    /// Latency pass: Tony's history window moves in steps instead of sliding every turn, so the
    /// engine keeps the conversation cached (agents::stable_history). Desktop turns only.
    pub stable_history: bool,
}

/// fastpath.json in `dir`; missing / unreadable = everything off.
pub fn read(dir: &Path) -> FastPath {
    std::fs::read_to_string(dir.join(FILE)).ok().and_then(|t| serde_json::from_str(t.strip_prefix('\u{feff}').unwrap_or(&t)).ok()).unwrap_or_default()
}

pub fn write(dir: &Path, f: &FastPath) -> Result<(), String> {
    let path = dir.join(FILE);
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(f).map_err(|e| e.to_string())?).map_err(|e| format!("write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("save {}: {e}", path.display()))
}

fn core(text: &str, os_name: &str) -> String {
    normalize(&strip_address(text, os_name)).trim().to_string()
}

/// A whole line of small talk (pure). Anything with a request in it is not.
pub fn small_talk(text: &str, os_name: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let c = core(text, os_name);
    if c.is_empty() {
        // "Hey Tony" is all address: nothing but a greeting (or his name) was said.
        return !normalize(text).trim().is_empty();
    }
    if c.split(' ').count() > 8 {
        return false;
    }
    RE.get_or_init(|| {
        regex::Regex::new(r"^(?:(?:hey|hi|hello|yo|sup|morning|good (?:morning|afternoon|evening|night)|evening|night)(?: there| man| buddy| bud| pal)?|how(?:'?s| is| are)? (?:it going|you|you doing|things|life|your day)(?: today)?|what'?s up|whats up|how are you(?: doing)?|thanks?(?: you)?(?: so much| a lot)?(?: man| buddy)?(?:,? that'?s all(?: for now)?)?|thank you(?: so much)?|cheers|cool|nice|great|awesome|perfect|ok(?:ay)?|got it|sounds good|that'?s all(?: for now)?|never ?mind|nevermind|see you(?: later)?|later|bye|good ?bye|talk (?:to you )?later|you there|are you there)$").unwrap()
    })
    .is_match(&c)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cue {
    Time,
    Date,
    Weather,
    Stats,
}

/// A whole-line ask an instant cue answers (pure).
pub fn instant_cue(text: &str, os_name: &str) -> Option<Cue> {
    static RE: std::sync::OnceLock<[regex::Regex; 4]> = std::sync::OnceLock::new();
    let c = core(text, os_name);
    let re = RE.get_or_init(|| {
        [
            regex::Regex::new(r"^(?:what(?:'?s| is)? (?:the )?time(?: is it)?(?: now| right now)?|what time is it(?: now| right now)?|time|(?:got|do you have) the time|tell me the time)$").unwrap(),
            regex::Regex::new(r"^(?:what(?:'?s| is)? (?:the |today'?s )?date(?: today)?|what day is (?:it|today)|what'?s today|what is today|which day is it)$").unwrap(),
            regex::Regex::new(r"^(?:what(?:'?s| is)? the weather(?: like)?(?: (?:today|now|right now|outside|out there))?|how'?s the weather(?: (?:today|now|outside))?|weather|is it (?:cold|hot|warm|raining|snowing) (?:out|outside)(?: today)?|how cold is it(?: out| outside)?|what'?s it like (?:out|outside))$").unwrap(),
            regex::Regex::new(r"^(?:how'?s|how is|check|what'?s|what is)? ?(?:my |the )?(?:gpu|cpu|vram|pc|computer|system)(?: (?:doing|load|usage|temp|temperature|stats|status))?(?: (?:doing|looking|like))?|(?:gpu|cpu) (?:temp|temperature|usage|load)|how hot is (?:my |the )?(?:gpu|pc|computer)$").unwrap(),
        ]
    });
    [Cue::Time, Cue::Date, Cue::Weather, Cue::Stats].into_iter().zip(re.iter()).find(|(_, r)| r.is_match(&c)).map(|(cue, _)| cue)
}

// ── The cache ─────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default)]
pub struct Stats {
    pub at: Option<Instant>,
    pub cpu_pct: f32,
    pub mem_used_mb: u64,
    pub mem_total_mb: u64,
    pub gpu: Option<super::system::GpuStats>,
    /// Bytes/s over the real uplinks since the previous tick (None on the first tick).
    pub net_down_bps: Option<f64>,
    pub net_up_bps: Option<f64>,
}

impl Stats {
    fn age(&self) -> Duration {
        self.at.map_or(Duration::MAX, |t| t.elapsed())
    }
}

/// The last finished Tony turn, for Development mode's DEV DEBUG part.
#[derive(Clone, Debug, PartialEq)]
pub struct LastTurn {
    pub latency_ms: u128,
    pub provider: String,
    pub reason: String,
    pub tool: Option<String>,
}

#[derive(Default)]
struct Cache {
    stats: Option<Stats>,
    /// (when, the weather tool's full text for home)
    weather: Option<(Instant, String)>,
    last_turn: Option<LastTurn>,
}

fn cache() -> &'static RwLock<Cache> {
    static C: std::sync::OnceLock<RwLock<Cache>> = std::sync::OnceLock::new();
    C.get_or_init(RwLock::default)
}

pub fn put_stats(s: Stats) {
    cache().write().unwrap().stats = Some(s);
}

pub fn put_weather(text: String) {
    cache().write().unwrap().weather = Some((Instant::now(), text));
}

/// Home weather, if a fresh enough reading is cached.
pub fn cached_weather() -> Option<String> {
    cache().read().unwrap().weather.as_ref().filter(|(at, _)| at.elapsed() < WEATHER_FRESH).map(|(_, t)| t.clone())
}

pub fn cached_stats() -> Option<Stats> {
    cache().read().unwrap().stats.clone().filter(|s| s.age() < STATS_FRESH)
}

pub fn note_turn(t: LastTurn) {
    cache().write().unwrap().last_turn = Some(t);
}

pub fn last_turn() -> Option<LastTurn> {
    cache().read().unwrap().last_turn.clone()
}

#[cfg(test)]
pub fn clear_cache() {
    *cache().write().unwrap() = Cache::default();
}

// ── Answers (pure) ────────────────────────────────────────────────────────────

/// "Toronto: 3°C (feels -1°C), overcast, …\n<forecast>" → "In Toronto it's 3°C (feels -1°C), overcast, …"
pub fn weather_brief(full: &str) -> Option<String> {
    let first = full.lines().next()?.trim();
    let (label, rest) = first.split_once(": ")?;
    (!rest.is_empty() && !rest.contains("NaN")).then(|| format!("In {label} it's {rest}"))
}

pub fn stats_brief(s: &Stats) -> String {
    let mut out = format!("CPU at {:.0}%, RAM {:.1} of {:.0} GB", s.cpu_pct, s.mem_used_mb as f64 / 1024.0, s.mem_total_mb as f64 / 1024.0);
    if let Some(g) = &s.gpu {
        out.push_str(&format!("; GPU {:.0}% busy, VRAM {:.1} of {:.0} GB", g.util_pct, g.vram_used_mb as f64 / 1024.0, g.vram_total_mb as f64 / 1024.0));
        if let Some(t) = g.temp_c {
            out.push_str(&format!(", {t:.0}°C"));
        }
    }
    out.push('.');
    out
}

fn mbps(bps: f64) -> String {
    let m = bps * 8.0 / 1_000_000.0;
    if m < 10.0 {
        format!("{m:.1}")
    } else {
        format!("{m:.0}")
    }
}

/// The LIVE DASHBOARD "System" line from the cache (pure): CPU, RAM, GPU, VRAM, GPU temperature
/// and network, in the webview line's own shape.
pub fn system_line(s: &Stats) -> String {
    let mut out = format!("System (desktop): CPU {:.0}%, RAM {:.1}/{:.0} GB", s.cpu_pct, s.mem_used_mb as f64 / 1024.0, s.mem_total_mb as f64 / 1024.0);
    if let Some(g) = &s.gpu {
        out.push_str(&format!(", GPU {} {:.0}% · VRAM {:.1}/{:.0} GB", g.name, g.util_pct, g.vram_used_mb as f64 / 1024.0, g.vram_total_mb as f64 / 1024.0));
        if let Some(t) = g.temp_c {
            out.push_str(&format!(" · {t:.0}°C"));
        }
    }
    if let (Some(d), Some(u)) = (s.net_down_bps, s.net_up_bps) {
        out.push_str(&format!(", network down {} / up {} Mbps", mbps(d), mbps(u)));
    }
    out
}

/// The local clock line, in the webview dashboard's shape (pure).
pub fn time_line(now: chrono::DateTime<chrono::Local>) -> String {
    format!("Local time: {}", now.format("%A, %B %-d, %Y, %-I:%M %p"))
}

/// A LIVE DASHBOARD for a turn that came without one (phone, inbox), from the clock and the
/// cache only: never a live lookup (pure). Missing readings are left out.
pub fn cached_dashboard(now: chrono::DateTime<chrono::Local>, weather: Option<&str>, stats: Option<&Stats>) -> String {
    let mut lines = vec![time_line(now)];
    if let Some((place, rest)) = weather.and_then(|w| w.lines().next()).and_then(|l| l.trim().split_once(": ")).filter(|(_, r)| !r.is_empty() && !r.contains("NaN")) {
        lines.push(format!("Weather ({place}): {rest}"));
    }
    if let Some(s) = stats {
        lines.push(system_line(s));
    }
    lines.join("\n")
}

/// What Development mode's DEV DEBUG part reports about this turn.
#[derive(Default)]
pub struct DevFacts<'a> {
    /// Milliseconds from the turn's start to the model call.
    pub before_model_ms: u128,
    pub route_kind: &'a str,
    pub route_reason: &'a str,
    /// (name, ms, ok) of the tool / delegation steps that ran before the model.
    pub steps: Vec<(String, u128, bool)>,
    /// Tony's model (first in the chain).
    pub model: Option<&'a str>,
    pub stats: Option<&'a Stats>,
    pub stats_cache_on: bool,
    pub last: Option<&'a LastTurn>,
}

pub const DEV_HEAD: &str = "DEV DEBUG (Development mode: the app's own measurements, quote numbers exactly):";

/// Development mode's per-turn part (pure; it rides in the turn-context block).
pub fn dev_block(f: &DevFacts) -> String {
    let clip = |s: &str, n: usize| -> String {
        let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
        if one.chars().count() > n {
            format!("{}…", one.chars().take(n).collect::<String>())
        } else {
            one
        }
    };
    let mut lines = vec![DEV_HEAD.to_string()];
    let route = if f.route_reason.trim().is_empty() { f.route_kind.to_string() } else { format!("{} ({})", f.route_kind, clip(f.route_reason, 80)) };
    lines.push(format!("This turn: {} ms before the model; route {route}", f.before_model_ms));
    if !f.steps.is_empty() {
        let s: Vec<String> = f.steps.iter().take(6).map(|(n, ms, ok)| format!("{} {ms} ms{}", clip(n, 40), if *ok { "" } else { " (failed)" })).collect();
        lines.push(format!("Steps: {}", s.join(", ")));
    }
    if let Some(m) = f.model {
        lines.push(format!("Model: {}", clip(m, 60)));
    }
    if let Some(l) = f.last {
        let tool = l.tool.as_deref().map(|t| format!(", tool {t}")).unwrap_or_default();
        lines.push(format!("Last turn: {:.2} s total via {} ({}){tool}", l.latency_ms as f64 / 1000.0, clip(&l.provider, 40), clip(&l.reason, 60)));
    }
    match (f.stats, f.stats_cache_on) {
        (Some(s), _) => lines.push(format!("{} (cached {:.0} s ago)", system_line(s), s.age().as_secs_f64())),
        (None, true) => lines.push("Stats cache: on, no fresh reading yet".into()),
        (None, false) => lines.push("Stats cache: off (Settings → Engine / Models → Fast replies)".into()),
    }
    lines.join("\n")
}

/// The instant answer, or None when this cue can't be answered from what's loaded (the normal
/// turn runs instead). `now` is the local clock.
pub fn answer(cue: Cue, now: chrono::DateTime<chrono::Local>, weather: Option<&str>, stats: Option<&Stats>) -> Option<String> {
    match cue {
        Cue::Time => Some(format!("It's {}.", now.format("%-I:%M %p"))),
        Cue::Date => Some(format!("It's {}.", now.format("%A, %B %-d"))),
        Cue::Weather => weather.and_then(weather_brief),
        Cue::Stats => stats.map(stats_brief),
    }
}

/// The tool name the turn's step and result report for a cue.
pub fn cue_tool(cue: Cue) -> &'static str {
    match cue {
        Cue::Time | Cue::Date => "time.now",
        Cue::Weather => "weather.current",
        Cue::Stats => "system.stats",
    }
}

// ── The background job ────────────────────────────────────────────────────────

/// Started once at app start-up. Does nothing while `statsCache` is off (checked every tick).
pub fn spawn(app: tauri::AppHandle) {
    use tauri::Manager;
    tauri::async_runtime::spawn(async move {
        let mut last_weather: Option<Instant> = None;
        // Our own network counters (the Gateway popover's sampler keeps its own previous reading).
        let mut nets: Option<(sysinfo::Networks, Option<(Instant, u64, u64)>)> = None;
        loop {
            tokio::time::sleep(STATS_EVERY).await;
            let st = app.state::<super::dispatch::DispatchState>();
            let Some(dir) = st.config_dir() else { continue };
            if !read(&dir).stats_cache {
                nets = None;
                continue;
            }
            let (n, prev) = nets.get_or_insert_with(|| (sysinfo::Networks::new_with_refreshed_list(), None));
            n.refresh(true);
            let (rx, tx) = n.list().iter().filter(|(name, _)| !super::net_telemetry::is_virtual(name)).fold((0u64, 0u64), |(r, t), (_, d)| (r + d.total_received(), t + d.total_transmitted()));
            let (down, up) = match prev.replace((Instant::now(), rx, tx)) {
                Some((at, r0, t0)) if at.elapsed().as_secs_f64() < 60.0 => {
                    let secs = at.elapsed().as_secs_f64();
                    (Some(super::net_telemetry::rate(r0, rx, secs)), Some(super::net_telemetry::rate(t0, tx, secs)))
                }
                _ => (None, None),
            };
            // `ram_cpu` never touches the GPU; the GPU reading is the resident sampler's (this
            // tick's read also keeps that sampler alive, so a turn never waits on nvidia-smi).
            let (cpu_pct, mem_used_mb, mem_total_mb) = super::system::ram_cpu(&app.state::<super::system::SysState>());
            if mem_total_mb > 0 {
                put_stats(Stats { at: Some(Instant::now()), cpu_pct, mem_used_mb, mem_total_mb, gpu: super::system::gpu_cached(), net_down_bps: down, net_up_bps: up });
            }
            if last_weather.is_none_or(|t| t.elapsed() >= WEATHER_EVERY) {
                last_weather = Some(Instant::now());
                if let Ok(w) = super::mcp::weather(&st, "").await {
                    put_weather(w);
                }
            }
        }
    });
}

/// The cached reading for the webview's LIVE DASHBOARD (never blocks, never spawns).
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CachedStatsView {
    pub cpu_pct: f32,
    pub mem_used_mb: u64,
    pub mem_total_mb: u64,
    pub gpu: Option<super::system::GpuStats>,
    pub net_down_bps: Option<f64>,
    pub net_up_bps: Option<f64>,
    pub age_ms: u128,
}

pub fn stats_view(s: &Stats) -> CachedStatsView {
    CachedStatsView { cpu_pct: s.cpu_pct, mem_used_mb: s.mem_used_mb, mem_total_mb: s.mem_total_mb, gpu: s.gpu.clone(), net_down_bps: s.net_down_bps, net_up_bps: s.net_up_bps, age_ms: s.age().as_millis() }
}

/// The stats cache's latest fresh reading; `null` while the cache is off or has nothing fresh
/// (the webview then takes its own reading, as before).
#[tauri::command]
pub fn fastpath_stats(state: tauri::State<'_, super::dispatch::DispatchState>) -> Option<CachedStatsView> {
    state.config_dir().filter(|d| read(d).stats_cache)?;
    cached_stats().as_ref().map(stats_view)
}

#[tauri::command]
pub fn fastpath_get(state: tauri::State<'_, super::dispatch::DispatchState>) -> Result<FastPath, String> {
    Ok(state.config_dir().map(|d| read(&d)).unwrap_or_default())
}

#[tauri::command]
pub fn fastpath_set(state: tauri::State<'_, super::dispatch::DispatchState>, value: FastPath) -> Result<FastPath, String> {
    let dir = state.config_dir().ok_or("no config folder yet")?;
    write(&dir, &value)?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn off_by_default_and_fails_closed() {
        let dir = std::env::temp_dir().join(format!("cc-fastpath-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(read(&dir), FastPath::default());
        std::fs::write(dir.join(FILE), "{broken").unwrap();
        assert_eq!(read(&dir), FastPath::default());
        let on = FastPath { small_talk_skips_tools: true, instant_cues: true, stats_cache: false, stable_history: false };
        write(&dir, &on).unwrap();
        assert_eq!(read(&dir), on);
        std::fs::write(dir.join(FILE), r#"{"instantCues":true}"#).unwrap();
        assert_eq!(read(&dir), FastPath { instant_cues: true, ..Default::default() });
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn small_talk_is_whole_line_only() {
        for t in ["Hey Tony", "hi", "How's it going?", "Thanks, that's all for now", "thank you so much", "good morning", "you there?", "ok", "Tony, how are you doing?"] {
            assert!(small_talk(t, "Tony"), "{t} -> {:?}", core(t, "Tony"));
        }
        for t in ["thanks for the weather, what about tomorrow", "hey can you check my email", "how's the weather", "what time is it", "play some music", "hi tony what's on my calendar", ""] {
            assert!(!small_talk(t, "Tony"), "{t}");
        }
    }

    #[test]
    fn instant_cues_match_whole_simple_asks_only() {
        assert_eq!(instant_cue("What time is it?", "Tony"), Some(Cue::Time));
        assert_eq!(instant_cue("Tony, what's the time", "Tony"), Some(Cue::Time));
        assert_eq!(instant_cue("What day is it", "Tony"), Some(Cue::Date));
        assert_eq!(instant_cue("What's the weather like?", "Tony"), Some(Cue::Weather));
        assert_eq!(instant_cue("is it cold outside", "Tony"), Some(Cue::Weather));
        assert_eq!(instant_cue("how's my GPU doing", "Tony"), Some(Cue::Stats));
        assert_eq!(instant_cue("gpu temp", "Tony"), Some(Cue::Stats));
        for t in ["what time is my meeting", "what's the weather in Paris", "what time does the store close", "weather for the weekend", "remind me what day the party is", "how's the droplet", "what's pending"] {
            assert_eq!(instant_cue(t, "Tony"), None, "{t}");
        }
    }

    #[test]
    fn answers_come_from_the_clock_and_the_cache_or_not_at_all() {
        use chrono::TimeZone;
        let now = chrono::Local.with_ymd_and_hms(2026, 11, 27, 17, 46, 0).unwrap();
        assert_eq!(answer(Cue::Time, now, None, None).as_deref(), Some("It's 5:46 PM."));
        assert_eq!(answer(Cue::Date, now, None, None).as_deref(), Some("It's Friday, November 27."));
        assert_eq!(answer(Cue::Weather, now, None, None), None, "no cached reading: the live tool runs");
        let w = "Toronto: 3°C (feels -1°C), overcast, humidity 80%, wind 12 km/h.\n2026-11-27: overcast, 0–5°C, precip 10%";
        assert_eq!(answer(Cue::Weather, now, Some(w), None).as_deref(), Some("In Toronto it's 3°C (feels -1°C), overcast, humidity 80%, wind 12 km/h."));
        assert_eq!(weather_brief("Toronto: NaN°C"), None);
        let s = Stats { at: Some(Instant::now()), cpu_pct: 12.4, mem_used_mb: 20_480, mem_total_mb: 65_536, gpu: Some(super::super::system::GpuStats { name: "RTX 3060".into(), util_pct: 23.0, vram_used_mb: 10_749, vram_total_mb: 12_288, temp_c: Some(54.0) }), ..Default::default() };
        assert_eq!(answer(Cue::Stats, now, None, Some(&s)).as_deref(), Some("CPU at 12%, RAM 20.0 of 64 GB; GPU 23% busy, VRAM 10.5 of 12 GB, 54°C."));
        assert_eq!(answer(Cue::Stats, now, None, None), None);
    }

    #[test]
    fn the_cache_expires() {
        clear_cache();
        assert!(cached_weather().is_none() && cached_stats().is_none());
        put_weather("Toronto: 3°C".into());
        assert_eq!(cached_weather().as_deref(), Some("Toronto: 3°C"));
        put_stats(Stats { at: Some(Instant::now() - STATS_FRESH - Duration::from_secs(1)), cpu_pct: 1.0, mem_used_mb: 1, mem_total_mb: 2, ..Default::default() });
        assert!(cached_stats().is_none(), "stale stats are never used");
        put_stats(Stats { at: None, cpu_pct: 1.0, mem_used_mb: 1, mem_total_mb: 2, ..Default::default() });
        assert!(cached_stats().is_none(), "stale stats are never used");
        clear_cache();
    }

    fn sample_stats() -> Stats {
        Stats {
            at: Some(Instant::now()),
            cpu_pct: 12.4,
            mem_used_mb: 20_480,
            mem_total_mb: 65_536,
            gpu: Some(super::super::system::GpuStats { name: "RTX 3060".into(), util_pct: 23.0, vram_used_mb: 10_749, vram_total_mb: 12_288, temp_c: Some(54.0) }),
            net_down_bps: Some(1_500_000.0),
            net_up_bps: Some(40_000.0),
        }
    }

    #[test]
    fn a_turn_with_no_dashboard_gets_one_from_the_clock_and_the_cache_only() {
        use chrono::TimeZone;
        let now = chrono::Local.with_ymd_and_hms(2026, 11, 27, 22, 15, 0).unwrap();
        // Nothing cached: the clock alone (so Tony never guesses the time).
        assert_eq!(cached_dashboard(now, None, None), "Local time: Friday, November 27, 2026, 10:15 PM");
        let w = "Toronto: 3°C (feels -1°C), overcast\n2026-11-27: overcast, 0–5°C";
        let d = cached_dashboard(now, Some(w), Some(&sample_stats()));
        assert_eq!(
            d,
            "Local time: Friday, November 27, 2026, 10:15 PM\nWeather (Toronto): 3°C (feels -1°C), overcast\nSystem (desktop): CPU 12%, RAM 20.0/64 GB, GPU RTX 3060 23% · VRAM 10.5/12 GB · 54°C, network down 12 / up 0.3 Mbps"
        );
        // A broken weather reading is left out, not passed on.
        assert!(!cached_dashboard(now, Some("Toronto: NaN°C"), None).contains("Weather"));
        // No network rate yet (the first tick): the line just stops after the GPU.
        let first = Stats { net_down_bps: None, net_up_bps: None, ..sample_stats() };
        assert!(system_line(&first).ends_with("· 54°C"), "{}", system_line(&first));
    }

    #[test]
    fn the_dev_block_reports_real_numbers_and_says_when_the_cache_is_off() {
        let s = sample_stats();
        let last = LastTurn { latency_ms: 912, provider: "llamacpp".into(), reason: "chain · streamed".into(), tool: Some("weather.current".into()) };
        let b = dev_block(&DevFacts {
            before_model_ms: 41,
            route_kind: "Self",
            route_reason: "no trigger matched",
            steps: vec![("weather.current".into(), 230, true), ("gmail".into(), 0, false)],
            model: Some("qwen/qwen3.5-9b"),
            stats: Some(&s),
            stats_cache_on: true,
            last: Some(&last),
        });
        assert!(b.starts_with(DEV_HEAD), "{b}");
        for want in ["This turn: 41 ms before the model; route Self (no trigger matched)", "Steps: weather.current 230 ms, gmail 0 ms (failed)", "Model: qwen/qwen3.5-9b", "Last turn: 0.91 s total via llamacpp (chain · streamed), tool weather.current", "System (desktop): CPU 12%", "(cached 0 s ago)"] {
            assert!(b.contains(want), "{want:?} in {b}");
        }
        let off = dev_block(&DevFacts { route_kind: "Self", ..Default::default() });
        assert!(off.contains("Stats cache: off") && !off.contains("Steps:") && !off.contains("Last turn"), "{off}");
        let none = dev_block(&DevFacts { route_kind: "Self", stats_cache_on: true, ..Default::default() });
        assert!(none.contains("Stats cache: on, no fresh reading yet"), "{none}");
        // A long route reason (it can quote Nic) is clipped to one short line.
        let long = dev_block(&DevFacts { route_kind: "Domain", route_reason: &"word ".repeat(60), ..Default::default() });
        assert!(long.lines().nth(1).unwrap().chars().count() < 160, "{long}");
    }

    #[test]
    fn the_last_turn_is_remembered_and_the_view_carries_the_age() {
        note_turn(LastTurn { latency_ms: 1, provider: "p".into(), reason: "r".into(), tool: None });
        assert_eq!(last_turn().map(|t| t.latency_ms), Some(1));
        let v = stats_view(&sample_stats());
        assert_eq!((v.cpu_pct, v.mem_total_mb, v.net_up_bps), (12.4, 65_536, Some(40_000.0)));
        assert!(v.age_ms < 1000);
    }
}
