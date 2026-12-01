"""Engine R's rule, as pure stdlib functions: bar cleaning, the daily-bar preparation and the
`trend_breakout` signal. One definition, used by the live engine (rule_engine.py re-exports
signal_at / signal), the backtest (backtest.py re-exports norm_date / prepare), Engine A
(engines/common.py re-exports clean_bars) and, read-only, the gateway's trading heartbeat
(trading_heartbeat.py loads this file by path: no trading-venv import, no I/O, nothing that can
place, change or cancel an order).

Moved here unchanged from those modules (trading heartbeat, 12-01); tests check the re-exports are
the same objects.
"""

from __future__ import annotations

import math
from typing import Any


def clean_bars(bars: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for b in bars:
        try:
            row = {k: float(b[k]) for k in ("open", "high", "low", "close", "volume")}
        except (KeyError, TypeError, ValueError):
            continue
        if all(math.isfinite(v) for v in row.values()) and row["close"] > 0 and row["high"] >= row["low"] > 0:
            row["date"] = str(b.get("date", ""))
            out.append(row)
    return out


def norm_date(s: Any) -> str:
    """IBKR daily bars come as '2026-11-24' or '20261124'; compare them as ISO dates."""
    s = str(s or "").strip()[:10]
    if len(s) >= 8 and s[:8].isdigit():
        return f"{s[:4]}-{s[4:6]}-{s[6:8]}"
    return s


def prepare(bars_by_symbol: dict[str, list[dict[str, Any]]], until: str | None = None) -> dict[str, list[dict[str, Any]]]:
    out = {}
    for sym, bars in bars_by_symbol.items():
        b = []
        for x in clean_bars(bars):
            x = {**x, "date": norm_date(x["date"])}
            if until is None or x["date"] < until:
                b.append(x)
        b.sort(key=lambda x: x["date"])
        dedup = {x["date"]: x for x in b}  # a re-fetched bar replaces the cached one
        out[sym] = [dedup[k] for k in sorted(dedup)]
    return out


def signal_at(bars: list[dict[str, Any]], i: int, p: dict[str, Any]) -> dict[str, Any]:
    """Signal on the completed bar `i` of clean daily bars (oldest first). Pure; reads bars[..i] only."""
    f, s, lb, n = p["sma_fast"], p["sma_slow"], p["breakout_lookback"], p["atr_period"]
    need = max(s, lb + 1, n + 1)
    if i + 1 < need:
        return {"signal": False, "why": f"only {i + 1} bars (need {need})"}
    close = bars[i]["close"]
    sma_f = sum(b["close"] for b in bars[i - f + 1:i + 1]) / f
    sma_s = sum(b["close"] for b in bars[i - s + 1:i + 1]) / s
    prior = bars[i - lb:i]
    prior_high = max(b["high"] for b in prior)
    avg_vol = sum(b["volume"] for b in prior) / lb
    rel_vol = bars[i]["volume"] / avg_vol if avg_vol > 0 else 0.0
    trs = [max(bars[k]["high"] - bars[k]["low"], abs(bars[k]["high"] - bars[k - 1]["close"]), abs(bars[k]["low"] - bars[k - 1]["close"]))
           for k in range(i - n + 1, i + 1)]
    atr = sum(trs) / n
    atr_pct = atr / close * 100
    momentum = (close / bars[i - lb]["close"] - 1) * 100
    conds = {"trend": close > sma_f > sma_s, "breakout": close >= prior_high * 0.999,
             "volume": rel_vol >= p["min_rel_volume"], "volatility": atr_pct <= p["max_atr_pct"]}
    ok = all(conds.values())
    return {"signal": ok, "conditions": conds, "close": close, "date": bars[i].get("date"), "smaFast": sma_f, "smaSlow": sma_s,
            "priorHigh": prior_high, "relVolume": rel_vol, "atr": atr, "atrPct": atr_pct, "momentum": momentum,
            "why": "trend breakout" if ok else "no setup: " + ", ".join(k for k, v in conds.items() if not v)}


def signal(bars: list[dict[str, Any]], p: dict[str, Any]) -> dict[str, Any]:
    b = prepare({"_": bars})["_"]
    return signal_at(b, len(b) - 1, p) if b else {"signal": False, "why": "no usable bars"}
