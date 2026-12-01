# TWS auto-restart check (remote readiness, item 7), 2026-12-01

This was a read-only check. No TWS setting, live data file or startup script was changed. TWS was running
(pid 23600, started 08:38 today) and the bridge was CONNECTED on PAPER 7497 at the time of the check.

## Answer

**Auto-restart is OFF.** TWS is set to **Auto log off at 05:00 AM**. Each morning at 05:00 it logs
out and stays logged out until someone types the password, so the trading bridge and the heartbeat get
no data until then.

**The bridge reconnects by itself** once TWS's API port is back, whether after a restart, a re-login or a
dropped socket. The code and the logs both show this. The only thing missing is the TWS setting.

## Evidence

### TWS settings (what I could read)

| File | Readable? | What it says |
|---|---|---|
| `C:\Jts\jts.ini` | yes (plain text) | `tradingMode=p` (paper), `TimeZone=America/Toronto`. No auto-restart key. A `Restart=OK` line is present, but nothing ties it to the daily restart. |
| `C:\Jts\amkapcamaeepojnkgcckadjijfcmdncaghanepfk\tws.xml` (the active paper profile, written 12-01 08:39) | yes (plain XML) | line 3629, `<SystemSettings ...>`: **`autoLogoffTime="05:00,AM"`**, `autoLockTimeout="0"` (the TWS screen lock is off). Neither the file nor the profile has an attribute for auto-restart. |
| `C:\Jts\eeobjpdkbihjpjieagdkpcpfboolfdnjjcbjjjcg\tws.xml` (an older profile, last used 11-23) | yes | no logoff or restart settings at all |
| `tws.*.ibgzenc`, `audit.*.ibgzenc`, `jxbrowser.ibgzenc` | **no** (IBKR encrypts them) | only the file times can be read (see below) |
| IBC (`C:\IBC`, `%USERPROFILE%\Documents\IBC`, `%USERPROFILE%\IBC`) | not installed | the repo has no IBC config either |

### TWS's own log says it plainly

After every login, `C:\Jts\launcher*.log` writes one line about the daily restart:

```
2026-11-24 11:35:10  Daily auto-restart is not enabled.
2026-11-26 16:16:54  Daily auto-restart is not enabled.
2026-11-27 10:53:34  Daily auto-restart is not enabled.
2026-11-30 16:20:37  Daily auto-restart is not enabled.
2026-12-01 08:39:03  Daily auto-restart is not enabled.
```

Note: TWS writes the `---- TWS RESTART ----` banner every time it launches, so that banner is not
evidence of an auto-restart.

### The 05:00 log-off in action (11-27)

TWS was logged in overnight from 11-26 16:16 to 11-27:

- 11-27 00:17:19 to 00:17:49: IBKR's nightly server reset. TWS reported error 1100 (connectivity lost),
  then 1102 (restored, data maintained) 30 s later. **The bridge stayed connected and handled it in-session**, with no reconnect needed.
- **11-27 05:00:01**: the bridge logged `Peer closed connection`, then `[WinError 1225] refused` every few
  seconds and later every ~60 s. That was TWS's auto log-off. The encrypted profile log
  `tws.20261127.000006.ibgzenc` and `audit.20261127.000007.ibgzenc` both stop at 05:00:04, which matches.
- 11-27 10:53: Nic logged in by hand. **10:55:02: the bridge reconnected by itself** (`connected to 127.0.0.1:7497 as client 11`).
  So data was missing for about 6 hours, and on a weekday that would cover the open.

### Other daily disconnects in the last week (`data/trading/bridge.log`, `logs/tws-start.log`, System event 1074)

| When | What happened | Bridge |
|---|---|---|
| 11-27 20:32 | TWS closed (`Peer closed connection`); the PC powered off 11-28 00:39 | refused until the next login |
| 11-28, 11-29 | TWS was opened at logon (09:23, 14:38, 11:32, 13:01, 14:33) but never logged in (no "Daily auto-restart" line) | refused all day, retrying every ~60 s |
| 11-30 15:51 / 16:20 | TWS opened and was logged in at 16:20. **At 16:38:58 Windows Update restarted the PC** (`MoNotificationUx.exe`, "Service pack (Planned)") | no bridge log lines 16:16 to 16:40, then refused |
| 12-01 01:06 | PC powered off from the Start menu | refused 00:00 to 01:06 |
| 12-01 08:39 | Nic logged in after the 08:36 boot. At 08:39:21 the first attempt hit `clientId 11 already in use?` | **08:39:43: reconnected by itself** |

The PC was also shut down from the Start menu on most nights (11-24, 11-25, 11-28 ×2, 11-29, 12-01).
TWS's auto-restart cannot survive the PC powering off. Leaving the PC on (item 2) is the other half of the fix.

### Bridge reconnect logic (code)

- `trading/ibkr_bridge.py:168-194` `Bridge.run()`: an endless loop. Any failure (refused, timeout, peer
  closed) goes to `RECONNECTING`, then retries with backoff from `BACKOFF_MIN_S=2` doubling to `BACKOFF_MAX_S=60`
  (lines 54-56). A session that reached CONNECTED resets the backoff (line 180).
- `trading/ibkr_bridge.py:224`: the session ends as soon as `ib.isConnected()` goes false, which is what
  a TWS restart or log-off does, and the loop dials again. After a TWS auto-restart (about 1 to 2 min
  without the API port), the bridge should be back within 60 s of the port opening.
- `trading/ibkr_bridge.py:84-97` `down_alert`: down for more than 120 s **during the regular session**
  shows the red "bridge down" banner. Overnight downtime causes no alert.
- Tests: `tests/test_trading_bridge.py` `test_drop_goes_to_reconnecting_and_retries`,
  `test_refused_connection_backs_off`. 18/18 BridgeState + PortLock tests pass on this branch.

### Heartbeat stale handling

- `trading_heartbeat.py` runs only during NYSE hours (09:30 to close, NY clock). Off hours it does nothing,
  so a 05:00 restart cannot cause an alert by itself.
- If the bridge is down at a check, the record says `bridge disconnected` or `bridge not reachable` (lines
  297-300, 332-333). No bars arrive, so `lastDataAt` stops moving, and about 25 min into the session on the
  delayed feed the data goes STALE: **one** phone notification per stale spell ("Trading health"), kept on
  disk so a restart doesn't send it twice (lines 571-600).
- Overseer (`trading/overseer.py:138-216`, not running now since there is no `overseer_heartbeat.json`): if it is
  armed, a lost TWS heartbeat past `grace_s` (45 s, clamped 30 to 60) locks the desk and cancels unfilled entries.
  A daily TWS auto-restart while the overseer is armed would therefore lock the desk each night. That is the
  intended fail-safe, but Nic needs to know if he ever arms it overnight.

## What Nic needs to click (TWS paper, while logged in)

1. In TWS: **File → Global Configuration** (or the gear icon) **→ Lock and Exit**.
2. Under **Auto Log Off Time / Auto Restart**, change the choice from **"Auto log off"** to **"Auto restart"**.
3. Keep the time at **05:00 AM** (it is outside market hours and after IBKR's ~00:00 ET server reset), then click **Apply** and **OK**.
4. Check after the next login: the newest `C:\Jts\launcher*.log` should no longer say "Daily auto-restart is not enabled".

Limits that remain after the change:

- IBKR still requires a **full login once a week** (after the weekend reset, Sunday). Auto-restart does not cover
  that login, and IBKR has no supported unattended login. From the phone the only route is a remote desktop session
  (Parsec's virtual display driver is installed on this PC) to type the password into TWS.
- Auto-restart does not survive a PC shutdown or a Windows Update restart (11-30 16:38). See items 2 and 3 of the
  remote readiness check (no sleep, Windows Update active hours).
