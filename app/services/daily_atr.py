"""Wilder ATR(14) from completed daily OHLC sessions (TickerChart's default ATR)."""

from __future__ import annotations

from datetime import date
from typing import Any

ATR_PERIOD = 14


def wilder_atr(bars: list[dict[str, Any]], *, today: date | None = None, period: int = ATR_PERIOD) -> float | None:
    """Return None unless `period + 1` completed sessions carry high, low, and close.

    Today's bar is excluded so a partial session never shrinks the average range.
    """

    cutoff = today.isoformat() if today is not None else None
    sessions: dict[str, tuple[float, float, float]] = {}
    for bar in bars:
        if not isinstance(bar, dict):
            continue
        day_raw = bar.get("date") or bar.get("session_date")
        day = day_raw.isoformat() if isinstance(day_raw, date) else str(day_raw or "").strip()[:10]
        if len(day) < 10 or (cutoff is not None and day >= cutoff):
            continue
        high = _positive(bar.get("high"))
        low = _positive(bar.get("low"))
        close = _positive(bar.get("close"))
        if high is None or low is None or close is None or high < low or not low <= close <= high:
            continue
        sessions[day] = (high, low, close)
    ordered = [sessions[day] for day in sorted(sessions)]
    if period < 1 or len(ordered) < period + 1:
        return None
    ranges: list[float] = []
    for index in range(1, len(ordered)):
        high, low, _ = ordered[index]
        prev_close = ordered[index - 1][2]
        ranges.append(max(high - low, abs(high - prev_close), abs(low - prev_close)))
    atr = sum(ranges[:period]) / period
    for true_range in ranges[period:]:
        atr = (atr * (period - 1) + true_range) / period
    return atr if atr > 0 else None


def _positive(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number <= 0 or abs(number) == float("inf"):
        return None
    return number
