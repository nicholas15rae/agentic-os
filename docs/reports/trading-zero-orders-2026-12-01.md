# Trading: zero orders on 2026-12-01 (fix pass item 1)

Read-only investigation at about 12:35 ET. No order was placed, changed or cancelled. No safety setting was touched.
Live sources: `data/trading/` (state.json, audit.db, desk.db, bridge.log, healthcheck/latest.json, rules/,
bars_cache/), `logs/tws-start.log`, and GETs to `127.0.0.1:8080/api/trading/{status,desk,rules,engines,agent}`.
The live checkout's `trading/` code is the same as this branch's base (78e4ac9). The bridge started at 08:38 today.

## The cause

Nothing is broken. Nothing that places orders was due before 15:45 ET.

1. **In FULL_AUTO, only Engine R places orders, and it runs once a day at 15:45 ET.** `rules/limits.json` sets
   `scan_time_et: "15:45"`. The scan is due from 15:45 to 15:55 (`SCAN_GRACE_S`) on trading days. Before then,
   nothing in the system makes an order:
   - The LLM Trading Agent stopped trading on 11-25. The bridge never starts its loop, and the desk refuses any
     intent from `trading_agent`.
   - Discord, Quantgress and Congress signals are stored as context only ("External Signal Hypothesis, NOT a
     trade instruction"). By design, they never become orders.
   - Engine A's auto-scan is off (`autoScanMinutes: 0`). Engine B (options) only runs when you start it by hand.
2. **The 15:45 scan will very likely find nothing today either.** Engine R is long-only `trend_breakout`: it needs
   close > SMA20 > SMA50, a new 20-session high and 1.2x relative volume. All 7 symbols in the universe are in a
   downtrend on the cached bars (last bar 11-27), for example SPY 728 against SMA20 738, SMA50 757 and a prior
   high of 776. SPY closed near 737.8 today, still below its SMA50. Today's health check agrees: "SPY: no setup:
   trend, breakout, volume". Zero entries is the rule's correct answer in this market.
3. **FULL_AUTO only started at 11:17:42 ET today.** The audit row is `mode_change SEMI_AUTO -> FULL_AUTO`, from
   ui:desktop.
4. **Misleading display (fixed on this branch, commit 8430842).** System Map, Deep Inspector, "Trading Agent ·
   active configuration" showed the retired agent as "ON · next run Tue 12:00" with an "hourly 10:00–15:00 ET"
   schedule. In FULL_AUTO, that reads as an hourly trader that is failing.

## Checks that passed (not the cause)

| Check | Live value |
|---|---|
| Kill switch | unlocked (`lock: null`), `agentHalted: false`, posture normal |
| Mode | `FULL_AUTO` in state.json and in GET /desk (the UI matches) |
| Port | PAPER, 127.0.0.1:7497, account DU…047 (paper). LIVE 7496 is locked in code |
| Bridge | CONNECTED since 08:39:43 ET (client 11, read-only by design; orders go through the executor, client 13) |
| Engine R | enabled, `blocked: null`, 0 entries today, hard limits valid, heartbeat fresh |
| Risk caps | daily P&L 0.00, 0 positions, 0 open orders: no daily-loss, trades-per-day or open-position cap is hit |
| IBKR errors today | none of 321 (read-only), 163 (price constraint) or 201 (rejected). Only 10141 at 08:39 (paper disclaimer, accepted at login) |
| Health check 12:34 | WARN 19/1: only "qwen/qwen3.5-9b not loaded" (the after-hours analyst, not used for trading) |

The health check was not re-run: the gateway's own run at 12:34 was fresh.

## Timeline, 2026-12-01 (ET)

- 00:00–08:38: TWS closed, so the bridge got "connection refused" on every retry.
- 08:38:01: TWS opened by the startup task. 08:38:54: bridge started.
- 08:39:20: IBKR 10141 (paper disclaimer must be accepted). 08:39:43: connected to 7497.
- 09:40: Quantgress ingested 443 disclosures (context only).
- 11:17:42: desk mode SEMI_AUTO -> FULL_AUTO (ui:desktop).
- 08:40, 09:00, 11:24, 12:34: health check and kill-switch dry runs, all OK.
- No signals, intents, refusals or order attempts all day. desk.db has no intent since 11-24. Next: the Engine R
  scan at 15:45.

## History: Engine R has never placed an order

- 11-26 (Thanksgiving): a scan row "blocked: bridge not connected" (the bridge was running code from before the
  NYSE calendar existed).
- 11-27 (half day): a scan at 15:45 ran on old code; no signals on any of the 7 symbols.
- 11-30 (Monday): **no scan.** TWS opened at 15:51 and the bridge at 16:15, after the 15:45–15:55 window, so the day
  was skipped.
- The last real order attempts were the manual rehearsals on 11-24. They hit 321 Read-Only, then 163 (3% price
  constraint), then went through at 14:56 once Read-Only was unticked.

## What needs Nic

- **Decide whether you expect intraday trades.** As configured, the system trades at most once a day at 15:45 ET,
  long-only breakouts. In a pullback, that means no trades for days. More activity needs one of these, all
  safety or strategy settings I did not change:
  - Engine A auto-scan (Trading → Engines → auto-scan: 15/30/60 min)
  - an earlier or second Engine R scan time (`rules/limits.json scan_time_et`)
  - different rule parameters (approve a rule change in the Engine R panel)
- **Keep TWS and the gateway up at 15:45–15:55 ET.** If TWS is late, that day's scan is skipped, as on 11-30.
- **TWS Read-Only API.** I can't verify it from disk (the TWS profile is encrypted). The last evidence is that it
  was unticked on 11-24 at 14:56. If the 15:45 scan sends an order and the desk shows "321 Read-Only", untick
  TWS → Global Configuration → API → Settings → "Read-Only API". Also check Precautionary Settings: the 3% price
  cap caused a 163 error on 11-24.
- **Load qwen3.5-9b in LM Studio** if you want the after-hours analyst's rule suggestions. Trading doesn't need it.
